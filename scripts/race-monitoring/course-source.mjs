import { scopedCourse } from "./course-properties.mjs";
import { publicHash } from "../../src/lib/cms-runtime-schema.mjs";

const targetFields = ["map", "elevation", "start", "finish", "assembly", "aid", "medical"];
const youthDate = /比賽日期\s*(20\d\d)年(\d{1,2})月(\d{1,2})日/;
const comparable = (value) => publicHash(value);

export function discoverYouthEdition(catalog, page) {
  const match = page.text?.match(youthDate);
  if (!match || !page.text.includes("躍動少年跑")) return null;
  const [, year, month, day] = match;
  if (catalog.some((race) => race.id === "schkm-youth-" + year)) return null;
  const date = [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-");
  if (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)
    return null;
  return {
    editionId: "candidate-schkm-youth-" + year,
    seriesId: "schkm-youth",
    candidateEdition: true,
    year: Number(year),
    raceName: "渣打香港馬拉松 · 躍動少年跑",
    groupId: null,
    groupName: "",
    channelId: null,
    channelName: "",
    field: "date",
    previous: null,
    candidate: date,
    status: "unverified",
    evidence: [
      {
        url: page.finalUrl ?? page.url,
        quote: match[0],
        value: date,
        checkedAt: page.checkedAt,
        digest: page.digest,
      },
    ],
    sources: [{ url: page.url, status: page.status, checkedAt: page.checkedAt }],
  };
}

export async function courseRows(race, group, page, loadAsset) {
  const year = Number(race.date.slice(0, 4));
  const isYouth =
    race.id === "schkm-youth-2027" && /比賽日期\s*2027年1月16日/.test(page.text ?? "");
  const place = isYouth && page.text.match(/起[／/]終點\s*(九龍啟德青年運動場)/);
  const maps = isYouth
    ? (page.anchors?.filter(
        ({ url, title }) =>
          title === "賽道路線圖" && /^https:\/\/resources\.hkmarathon\.com\//.test(url),
      ) ?? [])
    : [];
  const routeVersion = group.course?.version ?? "edition-" + year;
  const base = {
    editionId: race.id,
    year,
    raceName: race.name,
    groupId: group.id,
    groupName: group.name,
    channelId: null,
    channelName: "",
    routeVersion,
  };
  return Promise.all(
    targetFields.map(async (field) => {
      const previous = group.course?.[field] ?? null;
      let status = page.status === "read" ? "unverified" : page.status;
      const evidence = [];
      const cite = (quote, value, extra = {}) =>
        evidence.push({
          url: page.finalUrl ?? page.url,
          quote,
          value,
          checkedAt: page.checkedAt,
          digest: page.digest,
          ...extra,
        });
      let candidate = null;
      if (place && ["start", "finish"].includes(field)) {
        candidate = { name: place[1], englishName: "Kai Tak Youth Sports Ground" };
        cite(place[0], candidate);
        status = comparable(previous) === comparable(candidate) ? "same" : "change";
      }
      if (field === "map" && maps.length) {
        const mapYear = ({ url }) =>
          Number(/SCHKM(20\d\d)_Youth_Run_Map/i.exec(new URL(url).pathname)?.[1]);
        const historical = maps.find((map) => mapYear(map) < year);
        const current = maps.filter((map) => mapYear(map) === year);
        if (current.length === 1) {
          const { url, title } = current[0];
          try {
            const digest = await loadAsset(url);
            candidate = { url, digest };
            cite(title, candidate);
            status = comparable(previous) === comparable(candidate) ? "same" : "change";
          } catch {
            cite(title, null, { unverifiedAssetUrl: url });
          }
        } else if (current.length > 1) {
          status = "conflict";
          for (const { url, title } of current) cite(title, { url });
        } else if (historical) {
          status = "past-edition";
          cite(historical.title, null, { historicalUrl: historical.url });
        }
      }
      if (field === "elevation" && isYouth) {
        const promise = page.text.match(/(?:高低圖|海拔圖)\s*(?:將於.{1,18}公布|稍後公布)/);
        if (promise) {
          status = "announced-later";
          cite(promise[0], null);
        } else status = "not-found";
      }
      const scoped = await scopedCourse(race, group, page, field, loadAsset);
      if (scoped) {
        const value = scoped.value ?? null;
        cite(scoped.quote.slice(0, 300), value, scoped.extra);
        if (candidate !== null && value !== null && comparable(candidate) !== comparable(value)) {
          status = "conflict";
          candidate = null;
        } else if (value !== null) {
          candidate = value;
          status = comparable(previous) === comparable(value) ? "same" : "change";
          // Choose the proof that supports the field actually proposed.
          if (evidence[0].value === null) evidence.reverse();
        } else if (candidate === null) status = scoped.status;
      }
      return {
        ...base,
        field: "course." + field,
        previous,
        candidate,
        status,
        evidence,
        sources: [{ url: page.url ?? null, status: page.status, checkedAt: page.checkedAt }],
      };
    }),
  );
}
