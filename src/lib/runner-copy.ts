import { readFileSync } from "node:fs";
import { join } from "node:path";
import selected from "../../content/cms-runtime/selected.json";
import scored from "../../content/cms-runtime/selected-scored.json";
import { validateRuntimeRecord, validateScoredSelection } from "./cms-runtime-schema.mjs";
export interface RunnerCopySection {
  topic: string;
  body: string;
  limitations: string;
  urls: string[];
  sourceLabels?: string[];
  missingSources?: string;
}

export interface RunnerCopy {
  groupId?: string;
  revision: number;
  raceId: string;
  sourceWebsiteId: string;
  sourceContentHash: string;
  markdown: string;
  sections: RunnerCopySection[];
  sha256: string;
}
// Only explicit public content selections are loaded. Never open the private CMS here.
export function runnerCopyForRace(raceId: string, editionYear: number): RunnerCopy | null {
  const records = selected.records as Record<
    string,
    { file: string; hash: string; format: string; groupId?: string }
  >;
  const pin = Object.hasOwn(records, raceId) ? records[raceId] : null;
  if (!pin) return null;
  if (!/^(runner-copies|cms-runtime)\/[a-zA-Z0-9-]+\.json$/.test(pin.file))
    throw Error("Invalid public runtime path");
  const copy: RunnerCopy = validateRuntimeRecord(
    JSON.parse(readFileSync(join(process.cwd(), "content", ...pin.file.split("/")), "utf8")),
    pin,
    raceId,
    editionYear,
  );
  return { ...copy, groupId: pin.groupId };
}

export interface ScoredRunnerCopy extends RunnerCopy {
  year: number;
  title: string;
  groupId: string;
  selectionHash: string;
  highlights?: Record<"strength" | "limitation", { text: string; topic: string }>;
  assessment: {
    group: string;
    revision: number;
    items: {
      topic: string;
      score: number | null;
      reason: string;
      limitations: string;
      urls: string[];
    }[];
  };
}

export function scoredRunnerCopies(race: import("./types").Race): ScoredRunnerCopy[] {
  const selections = scored as unknown as { record: { public_copy: { race_id: string } } }[];
  return selections
    .filter((item) => item.record.public_copy.race_id === race.id)
    .map(validateScoredSelection)
    .filter((copy) => {
      if (
        !race.groups.some(({ id }) => id === copy.groupId) ||
        copy.year > Number(race.date.slice(0, 4))
      )
        throw Error("Invalid published score group or edition");
      return true;
    })
    .sort((a, b) => b.year - a.year);
}
