import { researchBasis } from "./research-state.mjs";
import { materials } from "./materials.mjs";
import { ReviewError } from "../threads/review-store.mjs";

export const editorialSteps = {
  scan: "新賽事及狀態巡查",
  details: "賽事詳細資料",
  research: "往年跑手評價",
  assessment: "五項分析及評分",
  review: "網頁更新稿審核",
};
export const editorialNavigation = Object.entries(editorialSteps).map(([key, label]) =>
  key === "scan"
    ? { key: "monitoring", label: "賽事待跟進", href: "/race-monitoring" }
    : { key, label, href: key === "details" ? "/races" : "/editorial?step=" + key },
);
export const topicKeys = ["course", "supplies", "baggage", "transport", "organization"];

export function scopedMaterials(content, { race_id, year, group }) {
  const race = content.catalog.find((item) => item.id === race_id);
  const match = race?.groups.find((item) => item.id === group || item.name === group);
  const groups = new Set([group, ...(match ? [match.id, match.name] : [])]);
  return materials(content, race_id).filter(
    (item) => item.year === year && groups.has(item.group.trim()),
  );
}

export function assessmentMaterials(content, scope) {
  const rows = scopedMaterials(content, scope);
  const decisions = new Map(
    researchBasis(
      content,
      rows.map((row) => row.id),
    ).map((entry) => [entry.material_id, entry]),
  );
  return rows.map((row) => ({ ...row, review: decisions.get(row.id) }));
}

export function validateAssessment(content, data, topics, exact, validateUrl) {
  exact(data, ["race_id", "year", "group", "items"]);
  if (typeof data.group !== "string" || !data.group.trim() || data.group.length > 120)
    throw new ReviewError(400, "請指定組別。");
  if (!Array.isArray(data.items) || data.items.length !== topics.length)
    throw new ReviewError(400, "請填寫五項分析。");
  const evidence = new Map(assessmentMaterials(content, data).map((item) => [item.id, item]));
  return data.items.map((item, index) => {
    exact(item, ["topic", "score", "body", "reason", "limitations", "material_ids"]);
    if (
      item.topic !== topics[index] ||
      (item.score !== null &&
        (!Number.isInteger(item.score) || item.score < 1 || item.score > 5)) ||
      ![item.body, item.reason, item.limitations].every(
        (value) => typeof value === "string" && value.trim() && value.length <= 2000,
      ) ||
      !Array.isArray(item.material_ids) ||
      item.material_ids.length > 30 ||
      new Set(item.material_ids).size !== item.material_ids.length ||
      item.material_ids.some((id) => {
        const source = evidence.get(id);
        return source?.topic !== topicKeys[index] || source.review.decision !== "keep";
      }) ||
      (item.score !== null && !item.material_ids.length)
    )
      throw new ReviewError(
        400,
        "請核對分析內容、1–5 分及獲保留嘅同屆同組同主題來源。證據不足請留未評。",
      );
    return {
      ...item,
      urls: [...new Set(item.material_ids.map((id) => validateUrl(evidence.get(id).url)))],
    };
  });
}

export function publicAssessment(record) {
  return {
    group: record.data.group,
    revision: record.revision,
    items: record.data.items.map(({ topic, score, reason, limitations }, index) => ({
      topic,
      score,
      reason,
      limitations,
      urls: record.basis.urls[index],
    })),
  };
}
