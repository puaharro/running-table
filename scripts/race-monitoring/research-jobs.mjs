import { EditorialJobs } from "../content-management/editorial-jobs.mjs";

const day = 86400000;
const rounds = [2, 7];
const since = "2026-12-01";

export const hongKongDate = (at) =>
  new Date(Date.parse(at) + 8 * 3600000).toISOString().slice(0, 10);

export function dueResearch(catalog, at) {
  const today = hongKongDate(at);
  const due = [];
  for (const race of catalog) {
    if (
      race.publication !== "published" ||
      (race.country ?? "香港") !== "香港" ||
      ["cancelled", "postponed"].includes(race.status)
    )
      continue;
    for (const group of race.groups) {
      const date = group.endDate ?? group.date;
      if (!date || date < since) continue;
      for (const round of rounds) {
        if (Date.parse(today) - Date.parse(date) < round * day) continue;
        due.push({
          race_id: race.id,
          year: Number(race.date.slice(0, 4)),
          group: group.id,
          date,
          round,
        });
      }
    }
  }
  return due;
}

export function queuePostRaceResearch(
  content,
  at,
  candidates = dueResearch(content.baseCatalog, at),
) {
  const eligible = new Set(dueResearch(content.baseCatalog, at).map(researchDueKey));
  const jobs = new EditorialJobs(content);
  for (const item of candidates) {
    if (!eligible.has(researchDueKey(item))) continue;
    const { race_id, year, group, round } = item;
    jobs.start({ step: "research", race_id, year, group }, { round, nested: true });
  }
}

function researchDueKey({ race_id, year, group, date, round }) {
  return JSON.stringify([race_id, year, group, date, round]);
}
