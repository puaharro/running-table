import { EditorialJobs } from "../content-management/editorial-jobs.mjs";

const day = 86400000;
const rounds = [2, 7];
export function queuePostRaceResearch(content, at, since = "2026-12-01") {
  const today = new Date(Date.parse(at) + 8 * 3600000).toISOString().slice(0, 10);
  const jobs = new EditorialJobs(content);
  for (const race of content.baseCatalog) {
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
        jobs.start(
          {
            step: "research",
            race_id: race.id,
            year: Number(race.date.slice(0, 4)),
            group: group.id,
          },
          { round, nested: true },
        );
      }
    }
  }
}
