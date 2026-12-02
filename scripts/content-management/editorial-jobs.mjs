import { createHash } from "node:crypto";
import { Workflow } from "./workflow.mjs";
import { assessmentMaterials, scopedMaterials } from "./editorial-data.mjs";
import { ReviewError } from "../threads/review-store.mjs";

const fail = (message, status = 400) => {
  throw new ReviewError(status, message);
};
const shortText = (value, max) => typeof value === "string" && value.trim() && value.length <= max;
export const jobStates = {
  queued: "排隊",
  running: "處理中",
  awaiting_login: "待登入",
  review: "待覆核",
  complete: "完成",
};

export const completedSource = ({ data }) => ["reviewed", "no_results"].includes(data.state);

export function researchDueDate(date, round) {
  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp)
    ? new Date(timestamp + round * 86400000).toISOString().slice(0, 10)
    : null;
}

export function researchCoverage(workflow, job) {
  const rows = workflow.coverage(job.race_id, job.year, job.round);
  if (!job.round) return rows.map((row) => ({ ...row, roundComplete: completedSource(row) }));
  const race = workflow.race(job.race_id);
  const group = race.groups.find(({ id }) => id === job.group_id);
  const date = job.race_end_date ?? researchEndDate(group, race);
  const dueDate = researchDueDate(date, job.round);
  const cutoff = Date.parse(dueDate + "T00:00:00+08:00");
  return rows.map((row) => ({
    ...row,
    roundComplete: completedSource(row) && Date.parse(row.data.checked_at) >= cutoff,
    checkedThisRound: Date.parse(row.data.checked_at) >= cutoff,
  }));
}

export const isResearchRace = (race) =>
  race?.publication === "published" &&
  (race.country ?? "香港") === "香港" &&
  !["cancelled", "postponed"].includes(race.status);

export const researchEndDate = (group, race) =>
  group && (group.endDate ?? group.date ?? race.endDate ?? race.date);
const jobId = (scope) => createHash("sha256").update(JSON.stringify(scope)).digest("hex");

export class EditorialJobs {
  constructor(content) {
    this.content = content;
    this.db = content.db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS editorial_jobs (
      id TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS editorial_job_versions (
      id TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(id, revision));`);
  }

  list({ includeInactive = false } = {}) {
    return this.db
      .prepare("SELECT payload FROM editorial_jobs ORDER BY rowid DESC")
      .all()
      .map((row) => JSON.parse(row.payload))
      .filter((job) => includeInactive || this.isActive(job));
  }

  isActive(job) {
    if (!job.round) return true;
    const race = this.content.baseCatalog.find(({ id }) => id === job.race_id);
    if (!isResearchRace(race) || Number(race.date.slice(0, 4)) !== job.year) return false;
    const group = race.groups.find(({ id }) => id === job.group_id);
    return Boolean(job.race_end_date && job.race_end_date === researchEndDate(group, race));
  }

  history(id) {
    return this.db
      .prepare("SELECT payload FROM editorial_job_versions WHERE id=? ORDER BY revision DESC")
      .all(id)
      .map((row) => JSON.parse(row.payload));
  }

  get(id) {
    const row = this.db.prepare("SELECT payload FROM editorial_jobs WHERE id=?").get(id);
    if (!row) fail("找不到工作。", 404);
    return JSON.parse(row.payload);
  }

  start(input, { nested = false } = {}) {
    if (!input || typeof input !== "object") fail("請指定工作。");
    let { step, race_id, year, group } = input;
    if (!["scan", "details", "research", "assessment"].includes(step)) fail("請選擇工作。");
    if (step === "scan") {
      race_id = null;
      year = null;
      group = "";
    } else {
      const race = new Workflow(this.content).race(race_id);
      if (step === "details") {
        if (race.private) fail("請選擇已收錄賽事。");
        year = Number(race.date.slice(0, 4));
        group = "";
      }
      if (!Number.isInteger(year) || year < 1900 || year > 2200) fail("請選擇屆次年份。");
      if (step !== "details") {
        if (!shortText(group, 120)) fail("請選擇組別。");
        group = group.trim();
        group = race.groups.find((item) => item.id === group)?.name ?? group;
      }
    }
    const scope = { step, race_id, year, group };
    const id = jobId(scope);
    const row = this.db.prepare("SELECT payload FROM editorial_jobs WHERE id=?").get(id);
    const current = row && JSON.parse(row.payload);
    const job = {
      ...scope,
      id,
      revision: (current?.revision ?? 0) + 1,
      state: "queued",
      updated_at: new Date().toISOString(),
      items: [],
      note: "",
    };
    return this.write(job, current?.revision ?? 0, { nested });
  }

  scheduleResearch({ race_id, year, group: group_id, date, round }) {
    const race = this.content.baseCatalog.find(({ id }) => id === race_id);
    const group = race.groups.find(({ id }) => id === group_id);
    const scope = { step: "research", race_id, year, group_id, round };
    const stableId = jobId(scope);
    const stable = this.db.prepare(
      `SELECT payload FROM editorial_jobs
       WHERE json_extract(payload, '$.race_id')=?
         AND json_extract(payload, '$.year')=?
         AND json_extract(payload, '$.group_id')=?
         AND json_extract(payload, '$.round')=?
       LIMIT 1`,
    ).get(race_id, year, group_id, round);
    // The original queue used the group label as the identifier. Link it only
    // when the current catalog uniquely identifies that label.
    const legacy = !stable && race.groups.filter(({ name }) => name === group.name).length === 1
      ? this.db.prepare(
          "SELECT payload FROM editorial_jobs WHERE id=? AND json_extract(payload, '$.group_id') IS NULL",
        ).get(jobId({ step: "research", race_id, year, group: group.name, round }))
      : null;
    const current = stable || legacy ? JSON.parse((stable || legacy).payload) : null;
    if (current?.group_id === group_id && current.group === group.name &&
        current.race_end_date === date) return current;

    return this.write({
      state: "queued",
      items: [],
      note: "",
      ...current,
      ...(current?.state === "complete" && current.race_end_date &&
        current.race_end_date !== date ? { state: "running" } : {}),
      ...scope,
      group: group.name,
      race_end_date: date,
      id: current?.id ?? stableId,
      revision: (current?.revision ?? 0) + 1,
      updated_at: new Date().toISOString(),
    }, current?.revision ?? 0, { nested: true });
  }

  update(input, { nested = false } = {}) {
    if (!input || typeof input !== "object") fail("請指定工作進度。");
    const { id, expected_revision, state, note, items } = input;
    const job = this.get(id);
    if (job.revision !== expected_revision || job.state === "complete" || !this.isActive(job))
      fail("工作版本已更新。", 409);
    if (
      !["running", "awaiting_login", "review", "complete"].includes(state) ||
      !shortText(note, 4000) ||
      !Array.isArray(items) ||
      items.length > 100
    )
      fail("請填處理進度及依據。");
    const checked = items.map((item) => this.validateItem(job, item));
    if (state === "complete") {
      if (
        ["scan", "details"].includes(job.step) &&
        checked.some(({ before, after }) => before !== after)
      )
        fail("有資料差異須交營運者覆核。");
      if (
        job.step === "research" &&
        researchCoverage(new Workflow(this.content), job).some(({ roundComplete }) => !roundComplete)
      )
        fail(job.round ? "本輪仍有來源未完成。" : "屆次仍有來源未完成。");
      if (
        job.step === "assessment" &&
        !new Workflow(this.content)
          .list("assessment")
          .some(
            ({ data, basis }) =>
              data.race_id === job.race_id &&
              data.year === job.year &&
              data.group === job.group &&
              !new Workflow(this.content).changedAssessmentTopics({ basis, data }).length,
          )
      )
        fail("請先保存同一範圍的分析。");
    }
    if (
      state === "review" &&
      ["scan", "details"].includes(job.step) &&
      !checked.some(({ before, after }) => before !== after)
    )
      fail("請列明要覆核的資料差異。");
    if (job.state === "review") fail("待覆核工作須由營運者處理。", 409);
    return this.write(
      {
        ...job,
        revision: job.revision + 1,
        state,
        note,
        items: checked,
        updated_at: new Date().toISOString(),
      },
      expected_revision,
      { nested },
    );
  }

  validateItem(job, item) {
    if (
      !item ||
      !["scan", "details"].includes(job.step) ||
      !shortText(item.race, 160) ||
      !shortText(item.field, 120) ||
      !["group", "before", "after"].every(
        (key) => typeof item[key] === "string" && item[key].length <= 1000,
      )
    )
      fail("請填賽事、組別、欄位及新舊資料。");
    if (job.step === "details") {
      const race = new Workflow(this.content).race(job.race_id);
      if (![race.id, race.name].includes(item.race)) fail("詳細資料必須屬所選賽事。");
    }
    const catalogRace = this.content.catalog.find(({ id, name }) => [id, name].includes(item.race));
    if (
      item.field === "new_race" &&
      (job.step !== "scan" || catalogRace || item.before.trim() || !item.after.trim())
    )
      fail("新賽事須未收錄並有官方資料。");
    const group = catalogRace?.groups.find(({ id, name }) => [id, name].includes(item.group));
    const channelId = item.channel_id;
    if (channelId !== undefined && !group?.channels.some((channel) => channel.id === channelId))
      fail("請指定所選組別嘅報名渠道。");
    const canonical = [
      catalogRace?.id ?? item.race,
      group?.id ?? item.group,
      item.field,
      channelId ?? "",
    ].map((value) => value.normalize("NFKC").trim().toLowerCase());
    const key = JSON.stringify(canonical);
    const timestamp = Date.parse(item.checked_at);
    if (!Number.isFinite(timestamp) || timestamp > Date.now()) fail("請填實際核實時間。");
    let link;
    try {
      link = new URL(item.url);
    } catch {
      fail("請填官方來源網址。");
    }
    if (link.protocol !== "https:" || link.username || link.password)
      fail("請填公開 HTTPS 官方來源。");
    return {
      key,
      ...(catalogRace ? { race_id: catalogRace.id } : {}),
      ...(group ? { group_id: group.id } : {}),
      ...(channelId ? { channel_id: channelId } : {}),
      race: catalogRace?.name ?? item.race,
      group: group?.name ?? item.group,
      field: item.field,
      before: item.before,
      after: item.after,
      checked_at: new Date(timestamp).toISOString(),
      url: link.href,
    };
  }

  decide(input) {
    if (!input || typeof input !== "object") fail("請指定資料變更。");
    const { id, expected_revision, index, decision } = input;
    const job = this.get(id);
    if (job.revision !== expected_revision || job.state !== "review") fail("覆核版本已更新。", 409);
    const item = job.items[index];
    if (
      !Number.isSafeInteger(index) ||
      !item ||
      item.before === item.after ||
      item.decision ||
      !["accepted", "rejected"].includes(decision)
    )
      fail("請指定尚待確認的資料變更。");
    item.decision = decision;
    if (job.items.every((entry) => entry.before === entry.after || entry.decision))
      job.state = "complete";
    return this.write(
      { ...job, revision: job.revision + 1, updated_at: new Date().toISOString() },
      expected_revision,
    );
  }

  write(job, revision, { nested = false } = {}) {
    this.db.exec(nested ? "SAVEPOINT editorial_job" : "BEGIN IMMEDIATE");
    try {
      const current = this.db
        .prepare("SELECT revision, payload FROM editorial_jobs WHERE id=?")
        .get(job.id);
      if (!job.round && job.state === "queued" && current && JSON.parse(current.payload).state !== "complete") {
        this.db.exec(nested ? "RELEASE editorial_job" : "COMMIT");
        return JSON.parse(current.payload);
      }
      if ((current?.revision ?? 0) !== revision) fail("工作版本已更新。", 409);
      if (job.state === "review" && ["scan", "details"].includes(job.step)) {
        const pending = this.list()
          .filter((other) => other.id !== job.id && other.state === "review")
          .flatMap((other) => other.items)
          .filter((item) => !item.decision && item.before !== item.after);
        const keys = new Set(pending.map((item) => item.key));
        for (const item of job.items.filter(
          ({ before, after, decision }) => before !== after && !decision,
        )) {
          if (keys.has(item.key)) fail("同一賽事、組別及欄位已有待覆核紀錄，請沿用該紀錄。", 409);
          keys.add(item.key);
        }
      }
      const payload = JSON.stringify(job);
      this.db
        .prepare(
          `INSERT INTO editorial_jobs VALUES(?,?,?) ON CONFLICT(id)
        DO UPDATE SET revision=excluded.revision,payload=excluded.payload`,
        )
        .run(job.id, job.revision, payload);
      this.db
        .prepare("INSERT INTO editorial_job_versions VALUES(?,?,?)")
        .run(job.id, job.revision, payload);
      this.db.exec(nested ? "RELEASE editorial_job" : "COMMIT");
      return job;
    } catch (error) {
      this.db.exec(nested ? "ROLLBACK TO editorial_job; RELEASE editorial_job" : "ROLLBACK");
      throw error;
    }
  }

  context(id) {
    const job = this.get(id);
    const workflow = new Workflow(this.content);
    const race = this.content.catalog.find(({ id }) => id === job.race_id);
    const active = this.isActive(job);
    const evidence = race && ["research", "assessment"].includes(job.step);
    return {
      job,
      ...(job.round ? { active } : {}),
      catalog: job.race_id ? (race ? [race] : []) : this.content.catalog,
      ...(evidence
        ? {
            coverage: job.step === "research"
              ? researchCoverage(workflow, job)
              : workflow.coverage(job.race_id, job.year),
            materials: scopedMaterials(this.content, job),
          }
        : {}),
    };
  }
}

export function createScoredCopy(content, input) {
  if (!input || typeof input !== "object") fail("請指定分析版本。");
  const { id, expected_revision } = input;
  const workflow = new Workflow(content);
  const analysis = workflow.get(id);
  const { race_id, year, group, items } = analysis.data;
  if (analysis.kind !== "assessment" || analysis.revision !== expected_revision)
    fail("請選擇指定分析版本。", 409);
  const websiteId = id.replace(/^assessment-/, "website-");
  const existing = workflow.list("website").find((row) => row.id === websiteId);
  const prior = existing && workflow.history(id).find(
    (row) => row.revision === existing.data.assessment_revision,
  );
  const data = {
    race_id,
    year,
    group,
    assessment_id: id,
    assessment_revision: expected_revision,
    title: existing?.data.title ?? (workflow.race(race_id).name + "｜跑手分享").slice(0, 160),
    draft_id: null,
    sections: items.map(({ topic, body, limitations }, index) => {
      const unchanged = prior && JSON.stringify(prior.data.items[index]) === JSON.stringify(items[index]) &&
        JSON.stringify(prior.basis.urls[index]) === JSON.stringify(analysis.basis.urls[index]) &&
        prior.basis.topics?.[index] === analysis.basis.topics?.[index];
      return unchanged ? existing.data.sections[index] : { topic, body, limitations, urls: analysis.basis.urls[index] };
    }),
  };
  if (existing?.data.highlights) {
    const evidence = new Map(assessmentMaterials(content, data).map((item) => [item.id, item]));
    data.highlights = Object.fromEntries(Object.entries(existing.data.highlights).map(([key, item]) =>
      [key, { ...item, material_ids: item.material_ids.filter((id) => evidence.get(id)?.review.decision === "keep") }],
    ));
  }
  workflow.websiteAssessment(data);
  if (existing?.data.assessment_revision === expected_revision) return existing;
  return workflow.save({
    id: websiteId,
    expected_revision: existing?.revision ?? 0,
    kind: "website",
    data,
  });
}
