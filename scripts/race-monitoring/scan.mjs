import {
  discoverEvents,
  directoryLinks,
  documentLinks,
  offerObservations,
  groupObservations,
  raceObservations,
} from "./discovery.mjs";
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { publicHash } from "../../src/lib/cms-runtime-schema.mjs";
import { registrationTargets, fields } from "../content-management/registration-review.mjs";
import {
  checkPartnerLink,
  charityDirectory,
  extractRegistration,
  isLinkOnly,
  readOfficialPage,
  sourceOverrides,
  readOfficialCourseAsset,
} from "../content-management/registration-sources.mjs";
import { courseRows, discoverYouthEdition } from "./course-source.mjs";
import config from "./sources.json" with { type: "json" };

const hkDay = (time) => new Date(time + 8 * 3600000).toISOString().slice(0, 10);
const registrationFields = [...Object.keys(fields), "registrationNote", "priceNote"];
const scheduledRaces = (catalog, date) =>
  catalog.filter(
    (race) =>
      race.publication === "published" &&
      (race.country ?? "香港") === "香港" &&
      (race.endDate ?? race.date) >= date &&
      race.status !== "completed",
  );

export const fieldKey = (row) =>
  publicHash([row.editionId, row.groupId, row.channelId, row.routeVersion ?? null, row.field]);

export function catalogTarget(catalog, row) {
  const race = catalog.find(
    (item) => item.id === (row.field === "new_race" ? row.candidate?.id : row.editionId),
  );
  if (!race) return null;
  const group = row.groupId ? race.groups.find((item) => item.id === row.groupId) : race;
  if (!group) return null;
  return row.channelId
    ? (group.channels?.find((item) => item.id === row.channelId) ?? null)
    : group;
}

export function observedValue(target, field) {
  if (field === "new_race") return target;
  if (field === "schedule") return target.date ?? null;
  if (field.startsWith("course.")) return target.course?.[field.slice(7)] ?? null;
  if (field === "partnerLink") return target.registrationUrl ?? null;
  if (field === "status" && target.publicFormUnavailableSourceId) return "not-listed";
  if (field === "registrationClosesAt")
    return (
      target[field] ??
      target.deadline ??
      (target.registrationDeadlineCondition === "until-full" ? "額滿即止" : null)
    );
  if (field === "registrationOpensAt") return target[field] ?? target.registrationStart ?? null;
  return target[field] ?? null;
}

export function sameValue(a, b) {
  if (a === b) return true;
  if (a && b && typeof a === "object" && typeof b === "object") return isDeepStrictEqual(a, b);
  return (
    typeof a === "string" &&
    typeof b === "string" &&
    /^\d{4}-\d{2}-\d{2}T/.test(a) &&
    /^\d{4}-\d{2}-\d{2}T/.test(b) &&
    Date.parse(a) === Date.parse(b)
  );
}

export async function scanCatalog(
  catalog,
  {
    load = readOfficialPage,
    loadAsset = readOfficialCourseAsset,
    clock = Date.now,
    id = randomUUID(),
    raceId,
    year,
    groupId,
    source,
    previousRuns = [],
  } = {},
) {
  const now = clock();
  const races = (
    raceId || year
      ? catalog.filter(
          (race) => race.publication === "published" && (race.country ?? "香港") === "香港",
        )
      : scheduledRaces(catalog, hkDay(now))
  ).filter(
    (race) => (!raceId || race.id === raceId) && (!year || Number(race.date.slice(0, 4)) === year),
  );
  if ((raceId || year) && !races.length) throw new Error("找不到指定香港賽事屆次");
  const attempts = new Map();
  async function read(url) {
    if (!url) return { status: "missing", checkedAt: new Date(clock()).toISOString() };
    if (!attempts.has(url)) {
      attempts.set(
        url,
        (async () => {
          try {
            const result = await load(new URL(url));
            return { ...result, url, status: "read", checkedAt: new Date(clock()).toISOString() };
          } catch (error) {
            return {
              url,
              status: error.kind ?? "network",
              checkedAt: new Date(clock()).toISOString(),
            };
          }
        })(),
      );
    }
    return attempts.get(url);
  }

  async function readDocument(url) {
    if (!attempts.has(url))
      attempts.set(
        url,
        (async () => {
          try {
            return {
              url,
              digest: await loadAsset(url),
              status: "read",
              checkedAt: new Date(clock()).toISOString(),
            };
          } catch (error) {
            return {
              url,
              status: error.kind === "unverified" ? "unsupported" : (error.kind ?? "network"),
              checkedAt: new Date(clock()).toISOString(),
            };
          }
        })(),
      );
    return attempts.get(url);
  }

  const rows = [];
  const pending = new Map();
  const knownPlans = registrationTargets(races, now);
  const tasks = races.flatMap((race) =>
    race.groups.flatMap((group) =>
      (groupId && group.id !== groupId ? [] : group.channels).map((channel) => ({
        race,
        group,
        channel,
      })),
    ),
  );
  if (groupId && !tasks.length) throw new Error("找不到指定組別");
  for (const { race, group, channel } of tasks) {
    const plans = knownPlans.filter((target) => target.channel.id === channel.id);
    const primary = isLinkOnly(channel)
      ? channel.registrationUrl
      : (sourceOverrides[race.id] ?? channel.registrationUrl ?? race.sourceUrl);
    if (!plans.length) plans.push({ url: primary, baseline: {} });
    if (race.sourceUrl && !plans.some((plan) => plan.url === race.sourceUrl))
      plans.push({ url: race.sourceUrl, baseline: {} });
    if (primary && !plans.some((plan) => plan.url === primary))
      plans.push({ url: primary, baseline: {} });
    const evidenceByField = new Map();
    const checked = [];
    for (const plan of plans) {
      if (source && plan.url !== source) continue;
      const page = await read(plan.url);
      checked.push(page);
      if (page.status !== "read") {
        if (page.status === "missing" && race.sourceUrl && race.sourceUrl !== plan.url) {
          const homepage = await read(race.sourceUrl);
          const alternatives = (homepage.anchors ?? [])
            .filter(
              ({ title, url }) =>
                /報名|enrol|register|registration/i.test(title) && url !== plan.url,
            )
            .slice(0, 4);
          for (const replacement of alternatives) {
            const alternative = await read(replacement.url);
            checked.push(alternative);
          }
        }
        continue;
      }
      const directory =
        isLinkOnly(channel) && race.id === "standard-chartered-hk-marathon-2027"
          ? await read(charityDirectory)
          : null;
      const observations = isLinkOnly(channel)
        ? {
            partnerLink: checkPartnerLink(race, channel, page.text, directory?.text ?? ""),
          }
        : config.registrationParsers.includes(race.id) &&
            group.channels.filter((item) => item.type === channel.type).length === 1
          ? extractRegistration(race, group, channel, page.text, plan.url, now)
          : {};
      for (const [field, observation] of [
        ...Object.entries(observations),
        ...Object.entries(offerObservations(race, group, channel, page)),
      ]) {
        if (!observation || !registrationFields.includes(field)) continue;
        const evidence = {
          url: page.finalUrl ?? page.url,
          quote: observation.quote.slice(0, 220),
          value: observation.value,
          checkedAt: page.checkedAt,
          digest: page.digest,
        };
        evidenceByField.set(field, [...(evidenceByField.get(field) ?? []), evidence]);
      }
    }
    if (!checked.length) continue;
    const scope = {
      editionId: race.id,
      year: Number(race.date.slice(0, 4)),
      raceName: race.name,
      groupId: group.id,
      groupName: group.name,
      channelId: channel.id,
      channelName: channel.name,
    };
    const expected = isLinkOnly(channel)
      ? ["partnerLink"]
      : [
          "registrationUrl",
          "registrationOpensAt",
          "registrationClosesAt",
          "status",
          "price",
          ...(channel.type === "priority"
            ? ["eligibility", "resultAnnouncedAt", "paymentClosesAt"]
            : []),
        ];
    for (const field of new Set([...expected, ...evidenceByField.keys()])) {
      const previous = observedValue(channel, field);
      const evidence = evidenceByField.get(field) ?? [];
      const status = evidence.length
        ? evidence.some((item) => !sameValue(item.value, evidence[0].value))
          ? "conflict"
          : sameValue(previous, evidence[0].value)
            ? "same"
            : "change"
        : (checked.find((page) => page.status !== "read")?.status ?? "unverified");
      const row = {
        ...scope,
        field,
        status,
        previous,
        candidate: ["change", "same"].includes(status) ? evidence[0].value : null,
        evidence,
        sources: checked.map(({ url, status, checkedAt }) => ({
          url: url ?? null,
          status,
          checkedAt,
        })),
      };
      row.key = fieldKey(row);
      rows.push(row);
      if (status !== "same") pending.set(row.key, row);
    }
  }

  for (const race of races) {
    const urls = [...new Set([sourceOverrides[race.id], race.sourceUrl].filter(Boolean))].filter(
      (url) => !source || url === source,
    );
    if (!urls.length) continue;
    const pages = await Promise.all(urls.map(read));
    const page = pages.find((entry) => entry.status === "read") ?? pages[0];
    const { url } = page;
    if (!groupId) {
      const scopeEvidence = new Map();
      for (const result of pages) {
        for (const [field, { value, quote }] of Object.entries(raceObservations(race, result))) {
          const evidence = {
            value,
            quote,
            url: result.finalUrl ?? result.url,
            checkedAt: result.checkedAt,
            digest: result.digest,
          };
          scopeEvidence.set(field, [...(scopeEvidence.get(field) ?? []), evidence]);
        }
      }
      for (const [field, evidence] of scopeEvidence) {
        const previous = observedValue(race, field);
        const value = evidence[0].value;
        const conflict = evidence.some((entry) => !sameValue(entry.value, value));
        const row = {
          editionId: race.id,
          year: Number(race.date.slice(0, 4)),
          raceName: race.name,
          groupId: null,
          groupName: "",
          channelId: null,
          channelName: "",
          field,
          previous,
          candidate: conflict ? null : value,
          status: conflict ? "conflict" : sameValue(previous, value) ? "same" : "change",
          evidence,
          sources: pages.map(({ url, status, checkedAt }) => ({ url, status, checkedAt })),
        };
        row.key = fieldKey(row);
        rows.push(row);
      }
    }
    for (const group of race.groups.filter((group) => !groupId || group.id === groupId)) {
      for (const row of await courseRows(race, group, page, loadAsset)) {
        row.key = fieldKey(row);
        rows.push(row);
      }
      for (const [field, { value, quote }] of Object.entries(
        groupObservations(race, group, page),
      )) {
        const previous = observedValue(group, field);
        const row = {
          editionId: race.id,
          year: Number(race.date.slice(0, 4)),
          raceName: race.name,
          groupId: group.id,
          groupName: group.name,
          channelId: null,
          channelName: "",
          field,
          previous,
          candidate: value,
          status: sameValue(previous, value) ? "same" : "change",
          evidence: [
            {
              value,
              quote: quote.slice(0, 400),
              url: page.finalUrl ?? url,
              checkedAt: page.checkedAt,
              digest: page.digest,
            },
          ],
          sources: [{ url, status: page.status, checkedAt: page.checkedAt }],
        };
        row.key = fieldKey(row);
        rows.push(row);
      }
    }
    if (race.id === "schkm-youth-2027" && !year && !groupId) {
      const candidate = discoverYouthEdition(catalog, page);
      if (candidate) {
        candidate.key = fieldKey(candidate);
        rows.push(candidate);
        pending.set(candidate.key, candidate);
      }
    }
  }
  if (!raceId && !year && !groupId) {
    for (const entry of config.discovery.filter((item) => !source || source === item.url)) {
      const directory = await read(entry.url);
      if (!source) for (const url of directoryLinks(directory)) await read(url);
    }
  }
  const discovery = new Map();
  for (const page of await Promise.all([...attempts.values()])) {
    for (const candidate of discoverEvents(catalog, page, hkDay(now))) {
      candidate.key = fieldKey(candidate);
      const existing = discovery.get(candidate.key);
      if (existing) {
        if (existing.evidence.length < 20) existing.evidence.push(...candidate.evidence);
        if (existing.sources.length < 20) existing.sources.push(...candidate.sources);
        if (!sameValue(existing.candidate, candidate.candidate)) existing.status = "conflict";
      } else discovery.set(candidate.key, candidate);
    }
  }
  for (const candidate of discovery.values())
    if (!rows.some((row) => row.key === candidate.key)) rows.push(candidate);
  for (const race of races) {
    if (source || groupId || !race.sourceUrl) continue;
    const until = (Date.parse(race.date) - Date.parse(hkDay(now))) / 86400000;
    const page = await read(race.sourceUrl);
    const previous = previousRuns.find((attempt) => attempt.url === page.url && attempt.digest);
    if (!raceId && !year && (until < 0 || until > 14) && previous?.digest === page.digest) continue;
    for (const link of documentLinks(page)) {
      const target = /\.(?:pdf|jpg|png)(?:$|[?#])/i.test(link.url)
        ? await readDocument(link.url)
        : await read(link.url);
      const row = {
        editionId: race.id,
        year: Number(race.date.slice(0, 4)),
        raceName: race.name,
        groupId: null,
        groupName: "",
        channelId: null,
        channelName: "",
        field: "document." + publicHash(link.url).slice(0, 20),
        status: target.status === "read" ? "unverified" : target.status,
        previous: null,
        candidate: link.url,
        evidence: [
          {
            url: page.finalUrl ?? page.url,
            quote: link.title.slice(0, 220),
            value: link.url,
            checkedAt: target.checkedAt,
            digest: target.digest,
          },
        ],
        sources: [{ url: link.url, status: target.status, checkedAt: target.checkedAt }],
      };
      row.key = fieldKey(row);
      rows.push(row);
    }
  }
  for (const row of rows) if (row.status !== "same") pending.set(row.key, row);
  if (source && !attempts.has(source)) throw new Error("所選來源不在本輪設定範圍");
  return {
    version: 1,
    id,
    at: new Date(now).toISOString(),
    rows,
    pending: [...pending.keys()],
    attempts: await Promise.all(
      [...attempts.values()].map(async (attempt) => {
        const { text, anchors, events, tableRows, ...metadata } = await attempt;
        return metadata;
      }),
    ),
  };
}

export function preview(run) {
  return {
    attempts: run.attempts.map(({ checkedAt, ...attempt }) => attempt),
    changes: run.rows.filter((row) => row.status === "change"),
    followUps: run.rows.filter((row) => !["change", "same"].includes(row.status)),
  };
}
