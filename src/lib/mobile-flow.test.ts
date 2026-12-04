import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { races } from "@/data/races";
import { PublicRegistrationCountdown, RegistrationGroups } from "@/components/live-registration";
import { RegistrationSummary } from "@/components/registration-summary";
import { defaultFilters, parseFilters, selectRaces } from "./races";
import { normalizeRaceSearch, raceSearchText } from "./race-search";
import { quickSearchResultsHref, resultsHref, safeResultsHref } from "./results-location";

const race = races.find((r) => r.id === "standard-chartered-hk-marathon-2027")!;
describe("mobile list and registration journey", () => {
  it("finds the same marathon by its bilingual aliases in quick search and the distance-filtered calendar", () => {
    for (const keyword of ["渣馬", "SCHKM", "ＳＣＨＫＭ", "Standard Chartered"]) {
      expect(normalizeRaceSearch(raceSearchText(race))).toContain(normalizeRaceSearch(keyword));
      const matches = selectRaces(
        [race],
        { ...defaultFilters, q: keyword, view: "all", distances: ["10K"] },
        "2026-11-20T00:00:00Z",
      );
      expect(matches[0]?.groups.map(({ id }) => id)).toEqual(["schkm-2027-10k"]);
    }
  });
  it("restores the quick-search term to the local calendar and includes past editions", () => {
    for (const keyword of ["渣馬", "Standard Chartered", "test & # fragment"]) {
      const href = quickSearchResultsHref(keyword);
      expect(href).not.toBeNull();
      const url = new URL(href!, "https://test.invalid");
      expect(url.pathname).toBe("/races/");
      expect(url.hash).toBe("#race-list");
      expect(parseFilters(url.searchParams)).toMatchObject({ q: keyword, view: "all" });
    }
    expect(quickSearchResultsHref(" ")).toBeNull();
  });
  it("links each bilingual category to its own entry options", () => {
    for (const english of [false, true]) {
      const html = renderToStaticMarkup(
        createElement(RegistrationGroups, { race, english, initialNow: "2026-11-20T00:00:00Z" }),
      );
      expect(html).toContain(english ? "Jump to entry options" : "跳到報名渠道");
      for (const group of race.groups) {
        expect(html).toContain(`href="#entry-options-${group.id}"`);
        expect(html).toContain(`id="entry-options-${group.id}"`);
      }
    }
  });
  it("returns to the selected race with the same combined filters and sort order", () => {
    const filters = {
      ...defaultFilters,
      q: "主賽事",
      channels: ["charity" as const],
      statuses: ["open" as const],
      distances: ["半馬"],
      sort: "deadline" as const,
    };
    const href = resultsHref(filters, race.id);
    const url = new URL(safeResultsHref(href), "https://test.invalid");
    expect(parseFilters(url.searchParams)).toEqual(filters);
    expect(url.pathname).toBe("/races/");
    expect(url.hash).toBe(`#race-${race.id}`);
  });
  it("keeps stored return destinations on the local list and provides a safe direct-entry fallback", () => {
    for (const unsafe of [
      null,
      "https://evil.invalid/",
      "//evil.invalid/",
      "/races/elsewhere/",
      "/\\evil.invalid/",
    ]) {
      expect(safeResultsHref(unsafe)).toBe("/races/#race-list");
    }
    expect(safeResultsHref("/?channel=charity#unexpected")).toBe(
      "/races/?channel=charity#race-list",
    );
    expect(resultsHref(defaultFilters)).toBe("/races/#race-list");
  });
  it("uses the calendar's verified registration wording and deadline in the detail page", () => {
    const global6k = structuredClone(races.find(({ id }) => id === "world-vision-global-6k-2027")!);
    const initialNow = "2026-12-04T04:00:00Z";
    const render = () =>
      renderToStaticMarkup(
        createElement(PublicRegistrationCountdown, { race: global6k, initialNow }),
      );
    const verified = render();
    expect(verified).toContain("接受報名");
    expect(verified).toContain('data-entry-status="open"><time dateTime="2026-12-15">');

    global6k.sources = [];
    const unverified = render();
    expect(unverified).toContain('data-entry-status="unknown"');
    expect(unverified).not.toContain("接受報名");
    expect(unverified).not.toContain('<time dateTime="2026-12-15">');
  });
  it("makes each multi-channel distance collapsible while showing price, deadline and qualification together", () => {
    const html = renderToStaticMarkup(
      createElement(RegistrationSummary, { race, initialNow: "2026-10-27T01:00:00+08:00" }),
    );
    expect(html.match(/class="summary-distance"/g) ?? []).toHaveLength(3);
    expect(html).not.toContain('class="summary-distance" open=""');
    expect(html).toContain("最低籌款額");
    expect(html).toContain("套票價格");
    expect(html).toContain("HK$ 2,500");
    expect(html).toContain("申請截止 · 香港時間");
    expect(html).toContain("查看完整條件及官方資料");
    expect(html).toContain("待核實");
    expect(html).toContain("2–3人");
    expect(html).toContain("HK$100");
    expect(html.indexOf("channel-schkm-2027-half-charity-herfund")).toBeLessThan(
      html.indexOf("channel-schkm-2027-half-general"),
    );
  });
});

describe("collapsed detail channels", () => {
  it("keeps every channel closed with status, price and deadline in its summary", () => {
    const html = renderToStaticMarkup(
      createElement(RegistrationGroups, { race, initialNow: "2026-10-27T01:00:00+08:00" }),
    );
    const disclosures = [
      ...html.matchAll(/<details class="channel-details"([^>]*)>([\s\S]*?)<\/article>/g),
    ];
    expect(disclosures).toHaveLength(race.groups.reduce((n, g) => n + g.channels.length, 0));
    for (const [, attrs, content] of disclosures) {
      expect(attrs).not.toContain("open");
      const summary = content.slice(0, content.indexOf("</summary>"));
      expect(summary).toContain("status-badge");
      expect(summary).toContain("channel-toggle-facts");
      expect(summary).toMatch(/截止：(?:<time dateTime="[^"]+">|待核實)/);
      expect(summary).not.toContain("申請資格／條件");
      expect(summary).not.toContain("申請截止");
      expect(content).toContain("申請資格／條件");
      expect(content).toContain("此渠道最後核對");
      expect(content).toContain("此渠道核實依據");
    }
    expect(html).toContain("最低籌款額：HK$ 4,000");
    expect(html).toContain("套票價格：HK$ 2,942");
    expect(html).toContain("每位／一晚");
    expect(html).toContain('截止：<time dateTime="2026-09-20T19:00:00+08:00">');
  });
  it("preserves free and unverified prices without treating missing costs as zero", () => {
    for (const [price, label] of [
      [0, "免費"],
      [null, "待核實"],
    ] as const) {
      const clone = structuredClone(race);
      clone.groups = clone.groups.slice(0, 1);
      clone.groups[0].channels = clone.groups[0].channels.slice(0, 1);
      clone.groups[0].channels[0].price = price;
      const html = renderToStaticMarkup(
        createElement(RegistrationGroups, { race: clone, initialNow: "2026-10-27T01:00:00+08:00" }),
      );
      const summary = html
        .slice(html.indexOf('<summary class="channel-toggle">'))
        .split("</summary>")[0];
      expect(summary).toContain(label);
    }
  });
});

describe("consolidated race overview", () => {
  it("shows the date, distances and start location without duplicating entry status or shortcuts", async () => {
    const { RaceOverview } = await import("@/components/live-registration");
    const html = renderToStaticMarkup(
      createElement(RaceOverview, {
        race,
      }),
    );
    for (const text of ["比賽日期", "<dt>距離</dt>", "地區／起點"]) expect(html).toContain(text);
    expect(html).toContain(`dateTime="${race.date}"`);
    expect(html).not.toContain("報名概況");
    expect(html).not.toContain('<a href="#');
    expect(html).toContain("全馬 / 半馬 / 10K");
  });
});
