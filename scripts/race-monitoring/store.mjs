import { EditorialJobs } from "../content-management/editorial-jobs.mjs";
import { hongKongDate, queuePostRaceResearch } from "./research-jobs.mjs";
import { ReviewError } from "../threads/review-store.mjs";
import { applyFinding, validateCatalog } from "../content-management/catalog-release.mjs";
import { publicHash } from "../../src/lib/cms-runtime-schema.mjs";
import { fieldKey, sameValue } from "./scan.mjs";
import { publicationResult, submitEdition, suggestionId } from "./publish.mjs";

const fail = (message, status = 400) => {
  throw new ReviewError(status, message);
};
const bounded = (value, limit) => typeof value === "string" && value.length <= limit;
const iso = (value) => bounded(value, 32) && Number.isFinite(Date.parse(value));
const id = (value) => bounded(value, 150) && /^[\w.-]+$/.test(value);
const safeUrl = (value) => {
  if (!bounded(value, 2000) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.port;
};
const sourceStates = new Set([
  "read",
  "login",
  "blocked",
  "missing",
  "rate-limited",
  "network",
  "unsupported",
  "empty",
]);
const rowStates = new Set([
  ...sourceStates,
  "same",
  "change",
  "unverified",
  "conflict",
  "not-found",
  "announced-later",
  "past-edition",
]);
function validateRow(row) {
  if (
    !row ||
    !id(row.editionId) ||
    !Number.isInteger(row.year) ||
    row.year < 1900 ||
    row.year > 2200 ||
    !bounded(row.raceName, 240) ||
    !(row.groupId === null || id(row.groupId)) ||
    !bounded(row.groupName, 240) ||
    !(row.channelId === null || id(row.channelId)) ||
    !bounded(row.channelName, 240) ||
    !id(row.field) ||
    row.key !== fieldKey(row) ||
    !rowStates.has(row.status) ||
    !Array.isArray(row.evidence) ||
    row.evidence.length > 20 ||
    row.evidence.some(
      (entry) =>
        !safeUrl(entry?.url) ||
        !bounded(entry?.quote, 4000) ||
        !iso(entry.checkedAt) ||
        (entry.digest !== undefined && !bounded(entry.digest, 256)) ||
        [entry.historicalUrl, entry.unverifiedAssetUrl].some(
          (link) => link !== undefined && !safeUrl(link),
        ),
    ) ||
    !Array.isArray(row.sources) ||
    row.sources.length > 20 ||
    row.sources.some(
      (entry) =>
        !sourceStates.has(entry?.status) ||
        !(entry.url === null || safeUrl(entry.url)) ||
        !iso(entry.checkedAt),
    )
  )
    fail("私人巡查欄位記錄格式無效");
  if (JSON.stringify(row).length > 64000) fail("私人巡查欄位記錄過大");
}

export class MonitoringStore {
  constructor(content) {
    this.content = content;
    this.db = content.db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS monitoring_events(path TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_rows(key TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_decisions(key TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_decision_history(id INTEGER PRIMARY KEY, key TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_publications(id TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_matches(candidate TEXT PRIMARY KEY, edition TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS monitoring_deployments(commit_sha TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_sync(id INTEGER PRIMARY KEY CHECK(id=1), at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS monitoring_months(
        repository TEXT NOT NULL, month TEXT NOT NULL, sha TEXT NOT NULL,
        PRIMARY KEY(repository, month)
      );
    `);
  }

  transaction(work) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  get(key) {
    const entry = this.db.prepare("SELECT payload FROM monitoring_rows WHERE key=?").get(key);
    if (!entry) fail("找不到巡查欄位", 404);
    return JSON.parse(entry.payload);
  }

  records() {
    return this.db
      .prepare("SELECT payload FROM monitoring_rows")
      .all()
      .map((entry) => JSON.parse(entry.payload));
  }

  lastSync() {
    return this.db.prepare("SELECT at FROM monitoring_sync WHERE id=1").get()?.at ?? null;
  }

  latestRun({ scheduled = false } = {}) {
    const entry = this.db
      .prepare(
        `SELECT json_extract(payload, '$.summary') AS summary FROM monitoring_events
       WHERE json_extract(payload, '$.kind')='summary'
         AND (?=0 OR json_extract(payload, '$.summary.scheduled')=1)
       ORDER BY json_extract(payload, '$.summary.at') DESC LIMIT 1`,
      )
      .get(Number(scheduled));
    return entry ? JSON.parse(entry.summary) : null;
  }

  sourceCosts(runId) {
    const entry = this.db.prepare(
      `SELECT json_extract(payload, '$.payload.sourceCosts') AS costs FROM monitoring_events
       WHERE json_extract(payload, '$.kind')='run' AND json_extract(payload, '$.payload.id')=?
       LIMIT 1`,
    ).get(runId);
    return entry?.costs ? JSON.parse(entry.costs) : [];
  }

  decision(key) {
    const entry = this.db.prepare("SELECT payload FROM monitoring_decisions WHERE key=?").get(key);
    return entry ? JSON.parse(entry.payload) : null;
  }

  publication(row) {
    const entry = this.db
      .prepare("SELECT payload FROM monitoring_publications WHERE id=?")
      .get(suggestionId(row));
    return entry ? JSON.parse(entry.payload).result : null;
  }

  fieldPublication(row, decision, matches) {
    if (decision?.evidence && ["evidence", "listing"].includes(decision.action)) {
      const proposal = this.manualProposal(row, decision, matches.get(row.editionId));
      const submission = this.publication(proposal);
      if (submission) return submission;
    }
    return this.publication(row);
  }

  manualProposal(row, decision, matched) {
    return {
      ...row,
      candidate: decision.evidence.value,
      evidence: [decision.evidence],
      editionId: matched ?? row.editionId,
      ...(decision.action === "listing" ? { field: "new_race", previous: null } : {}),
    };
  }

  history(key) {
    return this.db
      .prepare("SELECT payload FROM monitoring_events ORDER BY path DESC")
      .all()
      .map((entry) => JSON.parse(entry.payload))
      .filter((event) => (event.payload?.rows ?? [event.row]).some((row) => row?.key === key))
      .map((event) =>
        event.kind === "run"
          ? { at: event.payload.at, row: event.payload.rows.find((row) => row.key === key) }
          : { row: event.row, result: event.result },
      );
  }

  matches() {
    return new Map(
      this.db
        .prepare("SELECT candidate,edition FROM monitoring_matches")
        .all()
        .map(({ candidate, edition }) => [candidate, edition]),
    );
  }

  match({ candidate, edition, actor, reason }) {
    if (
      !id(candidate) ||
      !id(edition) ||
      !this.records().some(
        (row) =>
          row.editionId === candidate &&
          row.candidateEdition &&
          this.content.baseCatalog.some(
            (race) => race.id === edition && Number(race.date.slice(0, 4)) === row.year,
          ),
      )
    )
      fail("候選屆次同正式賽事年份必須相符");
    if (!bounded(actor, 120) || !actor.trim() || !bounded(reason, 2000) || !reason.trim())
      fail("請填操作者同配對原因");
    return this.transaction(() => {
      this.db.prepare("INSERT INTO monitoring_matches VALUES(?,?)").run(candidate, edition);
      this.db
        .prepare("INSERT INTO monitoring_decision_history(key,payload) VALUES(?,?)")
        .run(candidate, JSON.stringify({ edition, actor, reason, at: new Date().toISOString() }));
      return { candidate, edition };
    });
  }

  saveResult(row, result) {
    const fingerprint = suggestionId(row);
    const previous = this.publication(row);
    if (
      ["merged", "closed", "not-adopted"].includes(previous?.state) &&
      !["merged", "closed", "not-adopted"].includes(result.state)
    )
      return;
    this.db
      .prepare(
        `INSERT INTO monitoring_publications VALUES(?,?)
      ON CONFLICT(id) DO UPDATE SET payload=excluded.payload`,
      )
      .run(fingerprint, JSON.stringify({ row, result }));
  }

  ingest(path, event) {
    if (!bounded(path, 240) || !/^race-monitoring\/v1\/\d{4}-\d{2}\/[-\w.]+\.json$/.test(path))
      fail("私人巡查記錄路徑無效");
    return this.transaction(() => {
      if (this.db.prepare("SELECT 1 FROM monitoring_events WHERE path=?").get(path)) return false;
      if (event?.kind === "run") {
        const run = event.payload;
        if (
          run?.version !== 1 ||
          !id(run.id) ||
          !iso(run.at) ||
          !Array.isArray(run.rows) ||
          run.rows.length > 3000 ||
          !Array.isArray(run.attempts) ||
          run.attempts.length > 600 ||
          (run.sourceCosts !== undefined && (!Array.isArray(run.sourceCosts) ||
            run.sourceCosts.length > 600 || run.sourceCosts.some((cost) =>
              !safeUrl(cost?.url) || !Number.isSafeInteger(cost.requests) || cost.requests < 0 ||
              !Number.isSafeInteger(cost.bytes) || cost.bytes < 0 ||
              (cost.lastChangeAt !== undefined && !iso(cost.lastChangeAt)))))
        )
          fail("私人巡查執行記錄格式無效");
        queuePostRaceResearch(this.content, run.at);
        for (const row of run.rows) {
          validateRow(row);
          const prior = this.db
            .prepare("SELECT payload FROM monitoring_rows WHERE key=?")
            .get(row.key);
          const old = prior ? JSON.parse(prior.payload) : null;
          if (old && old.at > run.at) continue;
          const lastVerified = ["change", "same"].includes(row.status)
            ? { value: row.candidate, at: row.evidence[0]?.checkedAt ?? run.at }
            : (old?.lastVerified ?? null);
          const sameDocumentVersion = row.field.startsWith("document.") &&
            row.evidence[0]?.digest && row.evidence[0].digest === old?.evidence[0]?.digest;
          this.db
            .prepare(
              `INSERT INTO monitoring_rows VALUES(?,?)
            ON CONFLICT(key) DO UPDATE SET payload=excluded.payload`,
            )
            .run(
              row.key,
              JSON.stringify({
                ...row,
                ...(sameDocumentVersion && old.priorDigest && !row.priorDigest
                  ? { priorDigest: old.priorDigest } : {}),
                at: run.at,
                lastVerified,
                previousVerified: old?.lastVerified ?? null,
              }),
            );
        }
      } else if (event?.kind === "research_due") {
        if (
          event.version !== 1 || !iso(event.at) ||
          !path.endsWith("/research-due-" + hongKongDate(event.at) + ".json") ||
          !Array.isArray(event.items) || event.items.length > 3000 ||
          event.items.some((item) =>
            !id(item?.race_id) || !id(item.group) ||
            !Number.isInteger(item.year) || item.year < 1900 || item.year > 2200 ||
            ![2, 7].includes(item.round) || !iso(item.date) ||
            !/^\d{4}-\d{2}-\d{2}$/.test(item.date))
        ) fail("私人賽後研究交接格式無效");
        queuePostRaceResearch(this.content, event.at, event.items);
      } else if (event?.kind === "summary") {
        const summary = event.summary;
        if (
          !id(summary?.id) ||
          !iso(summary.at) ||
          typeof summary.scheduled !== "boolean" ||
          (summary.researchDue !== undefined &&
            (!Number.isSafeInteger(summary.researchDue) || summary.researchDue < 0)) ||
          ["read", "unavailable", "changes", "followUps", "linked", "conflicts", "manual"].some(
            (field) => !Number.isSafeInteger(summary[field]) || summary[field] < 0,
          ) ||
          (summary.efficiency !== undefined &&
            (!summary.efficiency || typeof summary.efficiency !== "object" ||
            Object.values(summary.efficiency).some((value) => !Number.isSafeInteger(value) || value < 0)))
        )
          fail("私人巡查摘要格式無效");
      } else if (event?.kind === "publication") {
        validateRow(event.row);
        if (
          !bounded(event.result?.state, 60) ||
          (event.result.number !== undefined &&
            (!Number.isSafeInteger(event.result.number) || event.result.number < 1))
        )
          fail("私人 PR 記錄格式無效");
        this.saveResult(event.row, event.result);
      } else fail("私人巡查記錄類型無效");
      this.db.prepare("INSERT INTO monitoring_events VALUES(?,?)").run(path, JSON.stringify(event));
      return true;
    });
  }

  async sync(journal) {
    const checkpoints = new Map(this.db
      .prepare("SELECT month,sha FROM monitoring_months WHERE repository=?")
      .all(journal.repo?.toLowerCase() ?? "")
      .map(({ month, sha }) => [month, sha]));
    const batch = journal.incrementalRecords
      ? await journal.incrementalRecords(checkpoints)
      : { files: await journal.records(), completedMonths: [] };
    let imported = 0;
    const known = this.db.prepare("SELECT 1 FROM monitoring_events WHERE path=?");
    for (const file of batch.files) {
      if (!known.get(file.path) && this.ingest(file.path, await file.read())) imported++;
    }
    const checkpoint = this.db.prepare(
      `INSERT INTO monitoring_months VALUES(?,?,?)
       ON CONFLICT(repository,month) DO UPDATE SET sha=excluded.sha`,
    );
    this.transaction(() => {
      // Reconcile recorded rounds after catalog updates, even for unchanged journal months.
      const researchBatches = this.db.prepare(
        "SELECT payload FROM monitoring_events WHERE json_extract(payload, '$.kind')='research_due'"
      ).iterate();
      for (const { payload } of researchBatches) {
        const event = JSON.parse(payload);
        queuePostRaceResearch(this.content, event.at, event.items);
      }
      // Older CMS rows were queued from official runs without a group ID.
      const jobs = new EditorialJobs(this.content);
      if (jobs.list({ includeInactive: true }).some((job) => job.round && !job.group_id)) {
        const lastRun = this.db.prepare(
          `SELECT json_extract(payload, '$.payload.at') AS at FROM monitoring_events
           WHERE json_extract(payload, '$.kind')='run' ORDER BY julianday(at) DESC LIMIT 1`,
        ).get();
        if (lastRun) queuePostRaceResearch(this.content, lastRun.at);
      }
      for (const { month, sha } of batch.completedMonths)
        checkpoint.run(batch.repository, month, sha);
    });
    const at = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO monitoring_sync VALUES(1,?)
      ON CONFLICT(id) DO UPDATE SET at=excluded.at`,
      )
      .run(at);
    return { imported, at };
  }

  async decide({ key, actor, reason, action, value, url, quote, publicEvidence, reviewAt }) {
    if (
      !id(key) ||
      !bounded(actor, 120) ||
      !actor.trim() ||
      !bounded(reason, 2000) ||
      !reason.trim() ||
      !["evidence", "listing", "rejected", "not-applicable", "recheck", "unchanged"].includes(
        action,
      )
    )
      fail("請填操作、操作者及原因");
    const row = this.get(key);
    const at = new Date().toISOString();
    const decision = { action, actor, reason, at, basis: observationBasis(row), reviewEvidence: reviewEvidence(row) };
    if (action === "recheck") {
      if (!bounded(reviewAt, 10) || !/^\d{4}-\d{2}-\d{2}$/.test(reviewAt) || !iso(reviewAt))
        fail("請填覆查日期");
      decision.reviewAt = reviewAt;
    }
    if (["evidence", "listing", "unchanged"].includes(action)) {
      if (
        !safeUrl(url) ||
        !bounded(quote, 4000) ||
        !quote.trim() ||
        value === undefined ||
        JSON.stringify(value).length > (action === "listing" ? 44000 : 12000)
      )
        fail("請提供候選值及 HTTPS 證據");
      if (action === "unchanged" && !sameValue(row.previous, value)) fail("結案現值同已收錄值不符");
      if (action === "listing") {
        if (
          !row.candidateEdition ||
          row.field !== "date" ||
          this.matches().has(row.editionId) ||
          !value ||
          typeof value !== "object" ||
          !row.evidence.some((item) => item.value === value.date && item.url === url) ||
          publicEvidence !== true
        )
          fail("完整刊登資料需要同一候選屆次嘅官方日期證據");
        const catalog = structuredClone(this.content.baseCatalog);
        applyFinding(
          catalog,
          { step: "scan" },
          { field: "new_race", race: value.name, url },
          value,
        );
        await validateCatalog(catalog);
      }
      decision.evidence = { value, url, quote, checkedAt: at, public: publicEvidence === true };
    }
    return this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO monitoring_decisions VALUES(?,?)
        ON CONFLICT(key) DO UPDATE SET payload=excluded.payload`,
        )
        .run(key, JSON.stringify(decision));
      this.db
        .prepare("INSERT INTO monitoring_decision_history(key,payload) VALUES(?,?)")
        .run(key, JSON.stringify(decision));
      return decision;
    });
  }

  recordDeployment({ commit, url, actor, reason, deployedAt }) {
    if (this.content.mode !== "manual") fail("示範工作只供測試", 403);
    if (
      !bounded(commit, 40) ||
      !/^[0-9a-f]{40}$/.test(commit) ||
      !safeUrl(url) ||
      !bounded(actor, 120) ||
      !actor.trim() ||
      !bounded(reason, 2000) ||
      !reason.trim() ||
      !iso(deployedAt) ||
      Date.parse(deployedAt) > Date.now()
    )
      fail("請填已核對嘅部署 commit、HTTPS 網址、時間、操作者同證據");
    const receipt = {
      commit,
      url,
      actor,
      reason,
      deployedAt,
      recordedAt: new Date().toISOString(),
    };
    return this.transaction(() => {
      const existing = this.db
        .prepare("SELECT payload FROM monitoring_deployments WHERE commit_sha=?")
        .get(commit);
      if (existing) {
        const prior = JSON.parse(existing.payload);
        if (
          prior.url === url &&
          prior.deployedAt === deployedAt &&
          prior.actor === actor &&
          prior.reason === reason
        )
          return prior;
        fail("呢個 commit 已有部署核對紀錄", 409);
      }
      this.db
        .prepare("INSERT INTO monitoring_deployments VALUES(?,?)")
        .run(commit, JSON.stringify(receipt));
      return receipt;
    });
  }

  deployments() {
    return this.db
      .prepare("SELECT payload FROM monitoring_deployments ORDER BY rowid DESC LIMIT 20")
      .all()
      .map(({ payload }) => JSON.parse(payload));
  }

  async submit(api, key) {
    if (this.content.mode !== "manual") fail("示範工作只供測試", 403);
    const row = this.get(key);
    const decision = this.decision(key);
    if (!["evidence", "listing"].includes(decision?.action) || !decision.evidence.public)
      fail("請先儲存可公開嘅官方補證");
    const matched = this.matches().get(row.editionId);
    const proposal = this.manualProposal(row, decision, matched);
    const existing = this.publication(proposal);
    if (decision.basis !== observationBasis(row) && !existing)
      fail("巡查依據已更新，請重新覆核", 409);
    if (existing?.number) {
      const resolved = await publicationResult(api, existing.number, proposal);
      if (resolved)
        this.transaction(() => {
          this.saveResult(proposal, resolved);
          if (proposal.field === "new_race" && resolved.state === "merged")
            this.db
              .prepare("INSERT OR IGNORE INTO monitoring_matches VALUES(?,?)")
              .run(row.editionId, proposal.candidate.id);
        });
      return resolved ?? existing;
    }
    this.saveResult(proposal, {
      state: "pending",
      basis: decision.basis,
      main: existing?.main ?? null,
      baseline: proposal.previous,
    });
    const result = (await submitEdition(api, [proposal])).get(suggestionId(proposal));
    this.saveResult(proposal, result);
    return result;
  }
}

export const observationBasis = (row) =>
  publicHash([
    row.previous,
    row.candidate,
    row.status,
    row.evidence.map(({ value, url, quote, digest }) => [value, url, quote, digest]),
    row.sources.map(({ url, status }) => [url, status]),
  ]);

const documentUrl = (url) => /\.(?:pdf|jpe?g|png|webp|svg|gpx|kml)(?:$|[?#])/i.test(url);

function reviewEvidence(row) {
  return row.evidence.flatMap(({ url, value, digest, quote }) => {
    const asset = typeof value?.url === "string" ? value.url : url;
    const fileDigest = value?.digest ?? (documentUrl(asset) ? digest : undefined);
    const version = typeof fileDigest === "string" ? fileDigest : undefined;
    if (
      !["same", "change", "conflict", "unverified"].includes(row.status) ||
      (row.status === "unverified" && !version)
    ) return [];
    return [{ value, version, asset, ...(value == null && row.status === "conflict" && { quote }) }];
  });
}

export function newReviewEvidence(store, row, decision) {
  if (!decision || decision.basis === observationBasis(row)) return "";
  const current = reviewEvidence(row);
  if (!current.length) return "";
  // Older decisions only stored the original fingerprint. Recover their evidence from the journal.
  const baseline = decision.reviewEvidence ?? store.history(row.key)
    .find(({ at, row: old }) => at && observationBasis(old) === decision.basis)?.row;
  const previous = Array.isArray(baseline) ? baseline : baseline ? reviewEvidence(baseline) : null;
  if (!previous) return "";
  const replacement = current.find(({ asset, version }) => version && previous.some(
    (old) => old.asset === asset && old.version && old.version !== version,
  ));
  if (replacement) {
    return /\.pdf(?:$|[?#])/i.test(replacement.asset) ? "官方 PDF 有新版本" : "官方附件有新版本";
  }
  if (!current.some((entry) => !previous.some((old) =>
    entry.quote === old.quote && entry.version === old.version &&
    sameValue(entry.value, old.value),
  ))) return "";
  if (row.status === "conflict" || current.some(({ value }) => value != null && !sameValue(value, row.previous))) {
    return "新證據與現值有衝突";
  }
  return "有新官方證據";
}
