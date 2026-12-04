import { describe, expect, it } from "vitest";
import { publicRaces } from "@/data/races";
import { englishRaceTerm } from "./race-terms.en";
import { raceHref } from "./site";
import rawCatalog from "../data/catalog.json";
import { assertCatalog, publishedRaces } from "./catalog";
import { registrationFormOmissionSource } from "./registration-availability.mjs";
import { defaultFilters, groupStatus, channelStatus, selectRaces } from "./races";
import { releaseIssues } from "./release";
import { raceStructuredData, safeJsonLd } from "./structured-data";
import type { Race } from "./types";
const now = "2026-10-27T01:00:00+08:00";
function catalog() {
  const data: unknown = structuredClone(rawCatalog);
  assertCatalog(data);
  return data;
}
describe("real catalog publication and provenance", () => {
  it("validates deadlines as Hong Kong dates even when stored in UTC", () => {
    const data = catalog();
    const group = data.find((r) => r.id === "schkm-harbourfront-2027")!.groups[0].channels[0];
    group.registrationClosesAt = "2026-10-25T16:30:00Z";
    expect(() => assertCatalog(data)).not.toThrow();
  });
  it("requires registration-specific field evidence for known statuses", () => {
    const data = catalog();
    for (const source of data[0].sources!)
      source.fields = source.fields.filter((field) => field !== "channels.registration").length
        ? source.fields.filter((field) => field !== "channels.registration")
        : ["date"];
    expect(() => assertCatalog(data)).toThrow("field evidence");
  });
  it("requires a verified source and matching status before accepting a race announcement", () => {
    const data = catalog();
    const race = data[0];
    const source = race.sources![0];
    race.announcement = { kind: "cancelled", summary: "測試公告", sourceId: source.id };
    expect(() => assertCatalog(data)).toThrow("race announcement");
    race.status = "cancelled";
    expect(() => assertCatalog(data)).toThrow("race announcement");
    source.fields.push("announcement");
    expect(() => assertCatalog(data)).not.toThrow();
  });
  it("requires the sold-out notice to belong to a full channel", () => {
    const data = catalog();
    const channel = data.find((race) => race.id === "tai-po-half-2026")!.groups[0].channels[0];
    const notice = channel.soldOutSourceId;
    channel.soldOutSourceId = "unrelated-source";
    expect(() => assertCatalog(data)).toThrow("sold-out notice");
    channel.soldOutSourceId = notice;
    channel.status = "open";
    expect(() => assertCatalog(data)).toThrow("sold-out notice");
  });
  it("publishes source-backed real events and no fixtures", () => {
    const data = catalog();
    expect(publishedRaces(data)).toHaveLength(data.length);
    expect(data.every((r) => r.verification === "verified" && r.sources!.length > 0)).toBe(true);
  });
  it("rejects publication without evidence for the race date", () => {
    const data = catalog();
    for (const source of data[0].sources!) {
      source.fields = source.fields.filter((field) => field !== "date");
    }
    expect(() => assertCatalog(data)).toThrow("published race requires event date evidence");
  });
  it("rejects duplicate IDs and broken source references", () => {
    const data = catalog();
    data[1].id = data[0].id;
    expect(() => assertCatalog(data)).toThrow("duplicate");
    const other = catalog();
    other[0].groups[0].sourceIds = ["missing"];
    expect(() => assertCatalog(other)).toThrow("source");
  });
  it("keeps drafts, demo and pending records out of published results", () => {
    const data = catalog();
    data[0].publication = "draft";
    expect(publishedRaces(data)).toHaveLength(data.length - 1);
    data[1].verification = "demo";
    expect(publishedRaces(data)).toHaveLength(data.length - 2);
    data[2].verification = "pending";
    expect(publishedRaces(data)).toHaveLength(data.length - 3);
    expect(() => assertCatalog(data)).toThrow("verified");
  });
  it("rejects unsafe links, invalid timestamps and mismatched deadlines", () => {
    const data = catalog();
    data[0].groups[0].channels[0].registrationUrl = "javascript:alert(1)";
    expect(() => assertCatalog(data)).toThrow("HTTPS");
    const other = catalog();
    other[0].verifiedAt = "2026-10-21";
    expect(() => assertCatalog(other)).toThrow("timestamp");
    const wrong = catalog();
    wrong[0].groups[0].channels[0].deadline = "2026-07-03";
    expect(() => assertCatalog(wrong)).toThrow("disagree");
  });
  it("rejects negative fees and a registration window in reverse", () => {
    const data = catalog();
    data[0].groups[0].channels[0].price = -1;
    expect(() => assertCatalog(data)).toThrow("price");
    const other = catalog();
    other[0].groups[0].channels[0].registrationOpensAt = "2027-01-01T00:00:00+08:00";
    expect(() => assertCatalog(other)).toThrow("reversed");
  });
});
describe("exact deadlines, freshness and truthful channel statuses", () => {
  it("closes the 5K ballot exactly at noon HK time", () => {
    const r = catalog().find((r) => r.id === "schkm-harbourfront-2027")!;
    const g = {
      ...r.groups[0].channels[0],
      status: "open" as const,
      registrationVerifiedAt: "2026-10-26T11:00:00+08:00",
    };
    expect(channelStatus(r, r.groups[0], g, "2026-10-26T11:59:59+08:00")).toBe("open");
    expect(channelStatus(r, r.groups[0], g, "2026-10-26T04:00:00Z")).toBe("closed");
  });
  it("keeps verified open entry available beyond 72 hours without accepting future verification", () => {
    const r = catalog().find((r) => r.id === "schkm-youth-2027")!;
    const group = {
      ...r.groups[0].channels[0],
      status: "open" as const,
      registrationVerifiedAt: "2026-10-21T13:22:07+08:00",
    };
    expect(channelStatus(r, r.groups[0], group, "2026-10-24T13:22:07+08:00")).toBe("open");
    expect(channelStatus(r, r.groups[0], group, "2026-10-24T13:22:08+08:00")).toBe("open");
    expect(channelStatus(r, r.groups[0], group, "2026-10-21T13:22:06+08:00")).toBe("unknown");
  });
  it("keeps an official sellout scoped to its own channel", () => {
    const race = catalog().find((race) => race.id === "tai-po-half-2026")!;
    const [half, ten] = race.groups;
    const full = half.channels[0];
    const afterRecheckWindow = "2026-12-03T12:00:00+08:00";
    const status = (channel: typeof full, record = race, at = afterRecheckWindow) =>
      channelStatus(record, half, channel, at);
    expect(status(full)).toBe("full");
    expect(status({ ...full, soldOutSourceId: undefined })).toBe("unknown");
    expect(
      status({ ...full, soldOutSourceId: undefined, registrationVerifiedAt: afterRecheckWindow }),
    ).toBe("unknown");
    expect(groupStatus(race, ten, afterRecheckWindow)).toBe("open");
    expect(status(full, race, "2026-11-27T12:00:00+08:00")).toBe("unknown");
    expect(status(full, { ...race, status: "postponed" })).toBe("unknown");
    expect(status(full, { ...race, status: "completed" })).toBe("closed");
    expect(status({ ...full, status: "open", registrationVerifiedAt: afterRecheckWindow })).toBe(
      "open",
    );
  });
  it("keeps an unlisted category out of open entry and closes it only at the official deadline", () => {
    const records = catalog();
    const race = records.find(({ id }) => id === "kai-tak-run-2027")!;
    const group = race.groups[0];
    const channel = group.channels[0];
    channel.status = "unknown";
    delete channel.soldOutSourceId;
    channel.publicFormUnavailableSourceId = "kai-tak-run-2027-registration-20261130";
    const checked = "2026-11-30T14:00:00+08:00";
    expect(registrationFormOmissionSource(race, channel, Date.parse(checked))?.url).toBe(
      channel.registrationUrl,
    );
    expect(
      selectRaces([race], { ...defaultFilters, statuses: ["open"] }, checked)[0].groups,
    ).not.toContainEqual(group);
    const cutoff = { ...channel, registrationClosesAt: "2026-12-02T12:00:00+08:00" };
    expect(channelStatus(race, group, cutoff, "2026-12-02T11:59:59+08:00")).toBe("unknown");
    expect(channelStatus(race, group, cutoff, "2026-12-02T12:00:00+08:00")).toBe("closed");
    channel.publicFormUnavailableSourceId = "unrelated";
    expect(() => assertCatalog(records)).toThrow(/matching official form evidence/);
  });
  it("preserves deadline closure even when its source is older", () => {
    const r = catalog()[0];
    expect(groupStatus(r, r.groups[0], now)).toBe("closed");
  });
  it("keeps unavailable UNICEF categories unknown and distinguishes minimum fundraising from entry fees", () => {
    const r = catalog().find((r) => r.id === "unicef-powerun-2027")!;
    expect(r.groups.map((g) => g.channels[0].price)).toEqual([600, 550, 500, 400]);
    expect(r.groups.every((g) => g.channels[0].priceType === "minimum-donation")).toBe(true);
    expect(groupStatus(r, r.groups[0], now)).toBe("unknown");
    expect(r.groups.slice(1).every((g) => groupStatus(r, g, now) === "open")).toBe(true);
    expect(
      selectRaces([r], { ...defaultFilters, distances: ["半馬"], statuses: ["open"] }, now),
    ).toEqual([]);
  });
  it("honours an official sold-out notice rather than a directory tag", () => {
    const r = catalog().find((r) => r.id === "mizuno-hk-run-fest-2026")!;
    for (const group of r.groups) {
      expect(groupStatus(r, group, group.channels[0].registrationVerifiedAt!)).toBe("full");
    }
  });
  it("matches the region and distance on the same group", () => {
    const r = catalog().find((r) => r.id === "standard-chartered-hk-marathon-2027")!;
    expect(
      selectRaces([r], { ...defaultFilters, regions: ["九龍"], distances: ["10K"] }, now),
    ).toHaveLength(0);
    expect(
      selectRaces([r], { ...defaultFilters, regions: ["九龍"], distances: ["全馬"] }, now),
    ).toHaveLength(1);
  });
});
describe("search release readiness and structured data", () => {
  it("allows private staging but gates public indexing on real site details", () => {
    expect(releaseIssues({ indexable: false })).toEqual([]);
    expect(releaseIssues({ indexable: true })).toHaveLength(3);
    expect(
      releaseIssues({
        indexable: true,
        origin: "https://rundates.test",
        contactEmail: "team@rundates.test",
        operatorName: "Test operator",
      }),
    ).toEqual([]);
    expect(
      releaseIssues({
        indexable: true,
        origin: "https://rundates.test/sub/",
        contactEmail: "invalid",
        operatorName: "",
      }),
    ).toHaveLength(3);
  });
  it("emits facts without guessed times, prices or availability", () => {
    const r = catalog()[0];
    const schema = raceStructuredData(r, "https://rundates.test")!;
    expect(schema.startDate).toBe("2026-11-15");
    expect(schema).not.toHaveProperty("offers");
    expect(raceStructuredData({ ...r, verification: "demo" }, "https://rundates.test")).toBeNull();
    expect(raceStructuredData(r)).toBeNull();
  });
  it("keeps public English race descriptions and their structured data in the same locale", () => {
    const origin = "https://rundates.test";
    for (const race of publicRaces) {
      const description = englishRaceTerm(race.summary, true);
      expect(description, race.id).toMatch(/[A-Za-z]/);
      expect(description, race.id).not.toMatch(/\p{Script=Han}/u);
      if (!race.region) continue;
      const schema = raceStructuredData(race, origin, true);
      expect(schema, race.id).toMatchObject({
        name: race.englishName,
        description,
        url: new URL(`/en${raceHref(race)}`, origin).href,
      });
    }
  });

  it("escapes script delimiters in JSON-LD", () => {
    expect(safeJsonLd({ title: "</script>" })).not.toContain("<");
    expect(JSON.parse(safeJsonLd({ title: "</script>" }))).toEqual({ title: "</script>" });
  });
});
