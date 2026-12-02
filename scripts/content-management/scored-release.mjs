import { readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { confirmedHandoff } from "./handoff.mjs";
import { publicHash, validateScoredSelection } from "../../src/lib/cms-runtime-schema.mjs";
import { ReviewError } from "../threads/review-store.mjs";

const index = new URL("../../content/cms-runtime/selected-scored.json", import.meta.url);

export function selectedScoredCopies() {
  return JSON.parse(readFileSync(index, "utf8")).map(validateScoredSelection);
}

export function scoredSelection(content, input, { file = index } = {}) {
  if (!input || !Number.isSafeInteger(input.revision))
    throw new ReviewError(400, "請指定已確認稿件版本。");
  const bundle = confirmedHandoff(content, input.id, input.revision);
  if (!bundle.assessment) throw new ReviewError(400, "請使用原有文字稿接入流程。");
  if (bundle.manifest.demo) throw new ReviewError(403, "示範稿只供測試。");
  const copy = bundle.public_copy;
  const race = content.baseCatalog.find(
    (item) => item.id === copy.race_id && item.publication === "published",
  );
  const group = race?.groups.find((item) => [item.id, item.name].includes(bundle.assessment.group));
  if (!group || copy.year > Number(race.date.slice(0, 4)))
    throw new ReviewError(409, "請將評分稿連到已收錄賽事及可辨識嘅組別。");
  const record = {
    group_id: group.id,
    manifest: {
      source_website_id: input.id,
      source_revision: input.revision,
      source_content_hash: bundle.manifest.source_content_hash,
      public_content_hash: bundle.manifest.public_content_hash,
    },
    public_copy: copy,
    assessment: bundle.assessment,
    ...(bundle.highlights ? { highlights: bundle.highlights } : {}),
  };
  const selection = { hash: publicHash(record), record };
  validateScoredSelection(selection);
  const current = JSON.parse(readFileSync(file, "utf8"));
  current.forEach(validateScoredSelection);
  const matches = ({ record: other }) =>
    other.public_copy.race_id === copy.race_id &&
    other.public_copy.year === copy.year &&
    other.group_id === group.id;
  const hash = publicHash({
    candidate: selection.hash,
    current: current.find(matches)?.hash ?? null,
  });
  if (input.approval !== undefined) {
    if (input.approval !== hash) throw new ReviewError(409, "稿件已改，請重新核對公開版本。");
    const next = current.filter((entry) => !matches(entry));
    next.push(selection);
    const temporary = new URL(file.href + "." + randomUUID() + ".tmp");
    try {
      writeFileSync(temporary, JSON.stringify(next, null, 2) + "\n", { flag: "wx" });
      renameSync(temporary, file);
    } finally {
      try {
        unlinkSync(temporary);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
  }
  return { hash, record, applied: input.approval !== undefined };
}
