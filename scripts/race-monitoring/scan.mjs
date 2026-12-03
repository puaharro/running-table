import {
  discoverEvents,
  directoryLinks,
  documentLinks,
  offerObservations,
  groupObservations,
  raceObservations,
  mergeDiscoveredEditions,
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
import { carryRequestState, compactRequestState, shouldCheck, steadyRegistration } from "./efficiency.mjs";

const hkDay = (time) => new Date(time + 8 * 3600000).toISOString().slice(0, 10);
const registrationFields = [...Object.keys(fields), "registrationNote", "priceNote"].filter(
  isMonitoredField,
);
const dayMs = 86400000;
const isDocumentAsset = (url) => /\.(?:pdf|jpe?g|png|webp|svg|gpx|kml)(?:$|[?#])/i.test(url);

export function isMonitoredField(field) {
  return field !== "registrationOpensAt" && field !== "course.assembly";
}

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

function compareOfficialRows(rows) {
  const usable = rows.filter(({ status }) => status === "same" || status === "change");
  const chosen =
    usable[0] ??
    rows.find(({ status }) => ["announced-later", "past-edition", "not-found"].includes(status)) ??
    rows.find(({ sources }) => sources[0].status === "read") ??
    rows[0];
  const conflict =
    rows.some(({ status }) => status === "conflict") ||
    usable.some(({ candidate }) => !sameValue(candidate, chosen.candidate));
  const proofRows = conflict ? rows : [chosen, ...rows.filter((row) => row !== chosen)];
  return {
    ...chosen,
    status: conflict ? "conflict" : chosen.status,
    candidate: conflict ? null : chosen.candidate,
    evidence: proofRows.flatMap(({ evidence }) => evidence).slice(0, 20),
    sources: proofRows.flatMap(({ sources }) => sources).slice(0, 20),
  };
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
    previousRun,
    dueOnly = false,
    scheduled = false,
  } = {},
) {
  const started = Date.now();
  const now = clock();
  const requestState = carryRequestState(previousRun, now);
  const deferred = new Set();
  const sourceCosts = new Map();
  const measure = (url) => {
    if (!sourceCosts.has(url)) sourceCosts.set(url, { url, requests: 0, bytes: 0 });
    const cost = sourceCosts.get(url);
    return {
      onRequest: () => cost.requests++,
      onBytes: (size) => { cost.bytes += size; },
    };
  };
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
  const documentKey = (editionId, url) => editionId + ":" + url;
  const documentChecks = new Map(
    (previousRun?.documentChecks ?? [])
      .filter(({ checkedAt }) => Date.parse(checkedAt) >= now - 45 * dayMs)
      .map((attempt) => [documentKey(attempt.editionId, attempt.url), attempt]),
  );
  async function check(url, kind, fetchValue, { critical = false, weekly = false } = {}) {
    if (!url) return { status: "missing", checkedAt: new Date(clock()).toISOString() };
    if (attempts.has(url)) return attempts.get(url);
    const key = kind + ":" + url;
    const last = requestState.get(key);
    const checkedToday = dueOnly && last?.status === "read" &&
      hkDay(Date.parse(last.checkedAt)) === hkDay(now);
    if (checkedToday || !shouldCheck(last, { now, scheduled: scheduled || dueOnly, critical, weekly })) {
      deferred.add(url);
      return { url, deferred: true };
    }
    deferred.delete(url);
    const task = (async () => {
      const checkedAt = () => new Date(clock()).toISOString();
      try {
        const { reused, ...value } = await fetchValue(last?.cached, measure(url));
        const result = { ...value, url, status: "read", checkedAt: checkedAt(), reused };
        requestState.set(key, {
          url, kind, status: "read", checkedAt: result.checkedAt,
          lastChangeAt: last?.lastChangeAt,
          lastFindingDigest: last?.lastFindingDigest,
          ...(result.digest && result.finalUrl && { cached: { ...value, url } }),
        });
        return result;
      } catch (error) {
        const status = error.kind === "unverified" ? "unsupported" : (error.kind ?? "network");
        const result = { url, status, checkedAt: checkedAt() };
        requestState.set(key, {
          ...last, ...result, kind, retryAt: error.retryAt,
          failures: last?.status === status ? (last.failures ?? 1) + 1 : 1,
        });
        return result;
      }
    })();
    attempts.set(url, task);
    return task;
  }

  function read(url, options) {
    return check(url, "page", (cached, metric) => load(new URL(url), { cached, ...metric }), options);
  }

  function readDocument(url, options) {
    return check(url, "asset", async (cached, metric) => {
      const value = await loadAsset(url, undefined, { cached, withMetadata: true, ...metric });
      return typeof value === "string" ? { digest: value } : value;
    }, options);
  }

  async function courseAsset(url, options) {
    const result = await readDocument(url, options);
    if (result.status !== "read") throw new Error("官方路線附件未能核實");
    return result.digest;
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
    const critical = Date.parse(race.date) - Date.parse(hkDay(now)) <= 14 * dayMs;
    for (const plan of plans) {
      if (source && plan.url !== source) continue;
      const editionPage = [race.sourceUrl, sourceOverrides[race.id]].includes(plan.url);
      const weekly = !editionPage && !critical && steadyRegistration(channel, now);
      const page = await read(plan.url, { weekly, critical });
      if (page.deferred) continue;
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
            if (!alternative.deferred) checked.push(alternative);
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

  const discovered = [];
  for (const race of races) {
    const urls = [...new Set([sourceOverrides[race.id], race.sourceUrl].filter(Boolean))].filter(
      (url) => !source || url === source,
    );
    if (!urls.length) continue;
    const dueSoon = Date.parse(race.date) - Date.parse(hkDay(now)) <= 14 * dayMs;
    const sourcePages = await Promise.all(urls.map((url) => read(url, { critical: dueSoon })));
    const pages = sourcePages.filter((entry) => !entry.deferred);
    const page = pages.find((entry) => entry.status === "read") ?? pages[0];
    const links = new Map(pages.flatMap(documentLinks).map((link) => [link.url, link]));
    if (sourcePages.some((entry) => entry.status !== "read")) {
      for (const check of documentChecks.values()) {
        if (check.editionId === race.id && isDocumentAsset(check.url) && !links.has(check.url))
          links.set(check.url, check);
      }
    }
    const noticePages = [];
    if (!source) {
      for (const link of links.values()) {
        const historicalMap = race.id.startsWith("schkm-youth-") &&
          /\/SCHKM(20\d\d)_Youth_Run_Map[^/]*\./i.exec(new URL(link.url).pathname);
        if (historicalMap && Number(historicalMap[1]) < Number(race.date.slice(0, 4))) continue;
        const key = documentKey(race.id, link.url);
        const last = documentChecks.get(key);
        const due =
          raceId ||
          year ||
          groupId ||
          dueSoon ||
          last?.status !== "read" ||
          Date.parse(last.checkedAt) <= now - 7 * dayMs;
        if (!due && isDocumentAsset(link.url)) continue;
        const target = isDocumentAsset(link.url)
          ? await readDocument(link.url, { critical: dueSoon })
          : await read(link.url, { critical: dueSoon });
        if (target.deferred) continue;
        const priorDigest = last?.digest ?? last?.lastSuccessfulDigest;
        if (isDocumentAsset(link.url)) {
          const { url, status, checkedAt, digest } = target;
          documentChecks.set(key, {
            editionId: race.id,
            title: link.title,
            url,
            status,
            checkedAt,
            digest,
            lastSuccessfulDigest: digest ?? priorDigest,
          });
        }
        if (!isDocumentAsset(link.url) && target.status === "read" && !pages.includes(target))
          noticePages.push(target);
        if (groupId) continue;
        rows.push({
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
          ...(priorDigest && target.digest && priorDigest !== target.digest && { priorDigest }),
          evidence: [
            {
              url: link.url,
              quote: link.title.slice(0, 220),
              value: link.url,
              checkedAt: target.checkedAt,
              digest: target.digest,
            },
          ],
          sources: [{ url: link.url, status: target.status, checkedAt: target.checkedAt }],
        });
      }
    }
    const officialPages = [...pages, ...noticePages];
    if (!groupId) {
      const scopeEvidence = new Map();
      for (const result of officialPages) {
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
          evidence: evidence.slice(0, 20),
          sources: officialPages
            .slice(0, 20)
            .map(({ url, status, checkedAt }) => ({ url, status, checkedAt })),
        };
        row.key = fieldKey(row);
        rows.push(row);
      }
    }
    for (const group of race.groups.filter((group) => !groupId || group.id === groupId)) {
      const byField = new Map();
      for (const result of officialPages) {
        const { url, status, checkedAt } = result;
        const groupRows = await courseRows(race, group, result, (asset) =>
          courseAsset(asset, { critical: dueSoon }),
        );
        for (const [field, { value, quote }] of Object.entries(
          groupObservations(race, group, result),
        )) {
          const previous = observedValue(group, field);
          groupRows.push({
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
                url: result.finalUrl ?? url,
                checkedAt,
                digest: result.digest,
              },
            ],
            sources: [{ url, status, checkedAt }],
          });
        }
        for (const row of groupRows)
          byField.set(row.field, [...(byField.get(row.field) ?? []), row]);
      }
      rows.push(...[...byField.values()].map(compareOfficialRows));
    }
    if (page && race.id === "schkm-youth-2027" && !year && !groupId) {
      const candidate = discoverYouthEdition(catalog, page);
      if (candidate) {
        discovered.push(candidate);
      }
    }
  }
  if (!raceId && !year && !groupId) {
    for (const entry of config.discovery.filter((item) => !source || source === item.url)) {
      const directory = await read(entry.url, { critical: true });
      if (!source && entry.id !== "sportsoho-calendar")
        for (const url of directoryLinks(directory)) await read(url);
    }
  }
  for (const page of await Promise.all([...attempts.values()])) {
    discovered.push(...discoverEvents(catalog, page, hkDay(now)));
  }
  const discovery = mergeDiscoveredEditions(discovered, previousRun, hkDay(now));
  rows.push(...discovery.rows);
  for (const row of rows) {
    row.key ??= fieldKey(row);
    if (row.status !== "same") pending.set(row.key, row);
  }
  if (source && !attempts.has(source) && !deferred.has(source))
    throw new Error("所選來源不在本輪設定範圍");
  const previousIds = new Set(previousRun?.discoveryIndex?.map(({ editionId }) => editionId) ?? []);
  const findings = new Map();
  for (const row of rows) {
    if (row.status !== "change" && !row.priorDigest &&
      (!row.candidateEdition || previousIds.has(row.editionId))) continue;
    for (const proof of row.evidence) {
      if (!sameValue(proof.value, row.candidate)) continue;
      const fingerprint = publicHash([row.key, row.candidate, row.priorDigest ? proof.digest : null]);
      if (!findings.has(proof.url)) findings.set(proof.url, new Set());
      findings.get(proof.url).add(fingerprint);
    }
  }
  for (const entry of requestState.values()) {
    const proof = findings.get(entry.url) ?? findings.get(entry.cached?.finalUrl);
    if (!proof) continue;
    const fingerprint = publicHash([...proof].sort());
    if (fingerprint !== entry.lastFindingDigest) {
      entry.lastChangeAt = new Date(now).toISOString();
      entry.lastFindingDigest = fingerprint;
    }
  }
  const results = await Promise.all([...attempts.values()]);
  const sourceCostsWithFindings = [...sourceCosts.values()].map((cost) => ({
    ...cost,
    lastChangeAt: requestState.get("page:" + cost.url)?.lastChangeAt ??
      requestState.get("asset:" + cost.url)?.lastChangeAt,
  }));
  return {
    version: 1,
    id,
    at: new Date(now).toISOString(),
    rows,
    pending: [...pending.keys()],
    discoveryIndex: discovery.index,
    documentChecks: [...documentChecks.values()],
    requestState: compactRequestState(requestState),
    sourceCosts: sourceCostsWithFindings,
    efficiency: {
      durationMs: Date.now() - started,
      requests: sourceCostsWithFindings.reduce((sum, source) => sum + source.requests, 0),
      bytes: sourceCostsWithFindings.reduce((sum, source) => sum + source.bytes, 0),
      reused: results.filter(({ reused }) => reused).length,
      deferred: deferred.size,
    },
    attempts: results.map(({ text, anchors, events, tableRows, etag, lastModified, reused, ...metadata }) => metadata),
  };
}

export function preview(run) {
  return {
    attempts: run.attempts.map(({ checkedAt, ...attempt }) => attempt),
    changes: run.rows.filter((row) => row.status === "change"),
    followUps: run.rows.filter((row) => !["change", "same"].includes(row.status)),
  };
}
