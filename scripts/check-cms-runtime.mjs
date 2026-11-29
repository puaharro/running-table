import { validateScoredSelection } from "../src/lib/cms-runtime-schema.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkRuntimeRunnerCopy, englishRunnerTopics } from "./site-qa/content.mjs";
import { runtimeTargets } from "./site-qa/runtime-targets.mjs";

for (const target of runtimeTargets()) {
  for (const locale of ["", "en"]) {
    const path = join("out", locale, target.urlPath.slice(1), "index.html");
    const html = readFileSync(path, "utf8");
    if (html.includes(".editorial-private")) throw Error("Private path leaked: " + path);
    checkRuntimeRunnerCopy(html, target.copy, locale ? englishRunnerTopics : undefined, target);
  }
}
const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
const selections = read("../content/cms-runtime/selected-scored.json").map(validateScoredSelection);
const catalog = read("../src/data/catalog.json");
const scopes = new Set();
for (const copy of selections) {
  const race = catalog.find(
    (entry) => entry.id === copy.raceId && entry.publication === "published",
  );
  if (
    !race?.groups.some(({ id }) => id === copy.groupId) ||
    copy.year > Number(race.date.slice(0, 4))
  )
    throw Error("Five-score publication scope does not match the catalog: " + copy.raceId);
  const anchor = `scored-${copy.groupId}-${copy.year}`;
  const scope = `${copy.raceId}/${anchor}`;
  if (scopes.has(scope)) throw Error("Duplicate five-score publication scope: " + scope);
  scopes.add(scope);
  for (const locale of ["", "en"]) {
    const path = join("out", locale, "races", race.date.slice(0, 4), race.slug, "index.html");
    const html = readFileSync(path, "utf8");
    if (
      !html.includes(
        `id="${anchor}" data-copy-revision="${copy.revision}" data-copy-hash="${copy.selectionHash}"`,
      )
    )
      throw Error("Missing selected five-score revision: " + path);
  }
}
console.log(
  "CMS runner accounts verified in both languages: edition, group, revision, layout and content.",
);
