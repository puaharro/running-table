import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { HomeView } from "@/app/(zh)/home-view";
import { HomeHighlights } from "@/components/home-highlights";
import { publicRaces as races } from "@/data/races";
import { homeNewsCandidates, homeRaceNews } from "@/lib/home-race-news";

const initialNow = "2026-11-16T12:00:00+08:00";
const historicalRaces = races.map((race) => {
  if (race.id !== "sai-kung-district-run-2026" && race.id !== "schkm-youth-2027") return race;
  const historical = structuredClone(race);
  for (const group of historical.groups) {
    for (const channel of group.channels) {
      channel.status = "open";
      channel.registrationVerifiedAt = initialNow;
    }
  }
  return historical;
});

it("places the localised calendar link before the banner and links deadlines to registration details", () => {
  for (const english of [false, true]) {
    const home = renderToStaticMarkup(createElement(HomeView, { english }));
    const intro = home.split('class="shell home-intro"')[1].split("</header>")[0];
    expect(intro).not.toContain('role="search"');
    expect(intro.match(/<a\b/g)).toHaveLength(1);
    expect(intro).toMatch(english ? /href="\/en\/races\/?"/ : /href="\/races\/?"/);
    expect(home).toContain("home-focus-banner");
    expect(home.indexOf("home-intro-links")).toBeLessThan(home.indexOf("home-focus-banner"));
  }

  const html = renderToStaticMarkup(
    createElement(HomeHighlights, { races: historicalRaces, initialNow }),
  );
  expect(html).toContain("最新消息");
  const news = html.split('class="home-news-sheet"')[1].split("<aside")[0];
  expect(news).toMatch(/sai-kung-district-run-2026\/?#registration-groups/);
  expect(news).toContain("距報名截止尚餘 2 日");
  expect(news).not.toContain("ocean-park-run-for-survival-2026");

  const english = renderToStaticMarkup(
    createElement(HomeHighlights, { races: historicalRaces, initialNow, english: true }),
  );
  expect(english).toContain("Latest news");
  expect(english).toMatch(/sai-kung-district-run-2026\/?#registration-groups/);
  expect(english).toContain("/en/races/2026/sai-kung-district-run-2026");
  expect(english).toContain("entries close in 2 days");
});

it("uses Hong Kong midnight for date-only deadlines and drops timed entries at cutoff", () => {
  const id = "sai-kung-district-run-2026-deadline";
  const itemsAt = (now: string) => homeRaceNews(historicalRaces, now);
  expect(itemsAt("2026-11-18T15:59:00Z").find((item) => item.id === id)?.headline).toContain(
    "今日截止",
  );
  expect(itemsAt("2026-11-18T16:00:00Z").map((item) => item.id)).not.toContain(id);
  expect(
    itemsAt("2026-11-27T23:58:00+08:00").some((item) => item.id === "schkm-youth-2027-deadline"),
  ).toBe(true);
  expect(
    itemsAt("2026-11-27T23:59:00+08:00").some((item) => item.id === "schkm-youth-2027-deadline"),
  ).toBe(false);
});

it("shows new races for seven Hong Kong calendar days and ignores course-map updates", () => {
  const race = structuredClone(races.find((item) => item.id === "schkm-youth-2027")!);
  race.changes = [
    { date: "2026-11-16", note: "首次收錄" },
    { date: "2026-11-22", note: "核對路線圖" },
  ];
  race.sources!.push({
    id: "test-course-map",
    title: "Test organiser course map",
    url: "https://example.com/test-map",
    checkedAt: initialNow,
    fields: ["courseMap"],
  });
  const fullCatalog = [race, ...races.filter((entry) => entry.id !== race.id)];
  const candidates = homeNewsCandidates(fullCatalog, initialNow);
  expect(candidates.length).toBeLessThan(fullCatalog.length);
  expect(
    candidates.find(({ id }) => id === race.id)?.sources?.some((s) => s.id === "test-course-map"),
  ).toBe(false);
  for (const clock of [
    initialNow,
    "2026-11-18T16:00:00Z",
    "2026-11-22T15:59:59Z",
    "2026-11-22T16:00:00Z",
    "2026-11-27T23:59:00+08:00",
    "2026-12-17T12:00:00+08:00",
  ]) {
    for (const english of [false, true]) {
      expect(homeRaceNews(candidates, clock, english)).toEqual(
        homeRaceNews(fullCatalog, clock, english),
      );
    }
  }
  const newRaceAt = (clock: string, english = false) =>
    homeRaceNews([race], clock, english).find(({ kind }) => kind === "new-race");
  expect(newRaceAt("2026-11-15T15:59:59Z")).toBeUndefined();
  expect(newRaceAt("2026-11-15T16:00:00Z", true)).toMatchObject({
    category: "New race",
    href: "/en/races/2027/schkm-youth-2027/",
  });
  expect(newRaceAt("2026-11-22T15:59:59Z")?.category).toBe("新增賽事");
  expect(newRaceAt("2026-11-22T16:00:00Z")).toBeUndefined();
  expect(homeRaceNews([race], "2026-12-17T12:00:00+08:00")).toEqual([]);

  const afterSeason = renderToStaticMarkup(
    createElement(HomeHighlights, { races, initialNow: "2028-01-01T12:00:00+08:00" }),
  );
  expect(afterSeason).toContain("暫無已核實的最新消息");
  expect(afterSeason).toMatch(/href="\/races\/?"/);
});

it("lets more recent additions replace older news before the seven days expire", () => {
  const base = races.find((item) => item.id === "schkm-youth-2027")!;
  const additions = ["14", "16", "12", "15", "16"].map((day, index) => ({
    ...base,
    id: `new-${index}`,
    groups: [],
    changes: [{ date: `2026-11-${day}`, note: "首次收錄" }],
  }));
  expect(homeRaceNews(additions, initialNow).map(({ id }) => id)).toEqual([
    "new-4-new-race",
    "new-1-new-race",
    "new-3-new-race",
    "new-0-new-race",
  ]);
});
