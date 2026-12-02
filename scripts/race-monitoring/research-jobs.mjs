import { EditorialJobs, researchDueDate } from "../content-management/editorial-jobs.mjs";

const rounds = [2, 7];

export function postRaceRounds(catalog, at, since = "2026-12-01") {
  const today = new Date(Date.parse(at) + 8 * 3600000).toISOString().slice(0, 10);
  const work = [];
  for (const race of catalog) {
    if (
      race.publication !== "published" ||
      (race.country ?? "香港") !== "香港" ||
      ["cancelled", "postponed"].includes(race.status)
    )
      continue;
    for (const group of race.groups) {
      const date = group.endDate ?? group.date ?? race.endDate ?? race.date;
      if (!date || date < since) continue;
      for (const round of rounds) {
        const dueDate = researchDueDate(date, round);
        if (!dueDate || today < dueDate) continue;
        work.push({
          scope: { step: "research", race_id: race.id, year: Number(race.date.slice(0, 4)), group: group.id },
          round,
          due: today === dueDate,
        });
      }
    }
  }
  return work;
}

export function queuePostRaceResearch(content, at) {
  const work = postRaceRounds(content.baseCatalog, at);
  if (!work.length) return;
  const jobs = new EditorialJobs(content);
  for (const { scope, round } of work) jobs.start(scope, { round, nested: true });
}
