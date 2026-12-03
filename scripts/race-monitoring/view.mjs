import { fields } from "../content-management/registration-review.mjs";
import { isMonitoredField } from "./scan.mjs";
import { MonitoringStore, newReviewEvidence } from "./store.mjs";
import {
  hasPublicationIssue,
  hongKongDay,
  isDueToday,
  reviewStatus,
  todayPriority,
  verifiedDeadlines,
} from "./today.mjs";

const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const valueText = (value) =>
  value === null || value === undefined
    ? "未有資料"
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
const labels = {
  same: "已核實",
  change: "有差異",
  login: "需登入",
  blocked: "自動查閱受阻",
  missing: "舊連結失效",
  unverified: "待核實",
  conflict: "待核實 · 來源矛盾",
  unsupported: "待人工查閱",
  empty: "頁面無可讀內容",
  network: "來源連線失敗",
  "rate-limited": "來源限制存取",
  read: "已查閱",
  "not-found": "資料不全 · 暫未搵到",
  "announced-later": "待公布",
  "past-edition": "只有往屆資料",
};
export const monitoringReasons = {
  incomplete: { label: "資料不全", states: ["not-found", "announced-later", "past-edition"] },
  login: { label: "需登入", states: ["login"] },
  verify: { label: "待核實", states: ["unverified", "conflict", "change", "unsupported"] },
  access: {
    label: "來源受阻／失效",
    states: ["blocked", "missing", "rate-limited", "network", "empty"],
  },
};
export function monitoringMatchesReason(row, reason) {
  return (
    !reason ||
    (Object.hasOwn(monitoringReasons, reason)
      ? monitoringReasons[reason].states.includes(row.status)
      : row.status === reason)
  );
}
export const monitoringLabel = (row) => labels[row.status] ?? row.status;

const fieldLabels = {
  ...fields,
  date: "賽事日期",
  schedule: "賽期",
  logistics: "大會安排",
  transport: "交通",
  "course.map": "路線圖",
  "course.elevation": "高低圖",
  "course.start": "起點",
  "course.finish": "終點",
  "course.assembly": "集合區",
  "course.aid": "補給",
  "course.medical": "醫療",
};
function fieldLabel(row) {
  if (row.field.startsWith("document.")) return row.evidence[0]?.quote || "官方附件";
  if (row.field === "status" && !row.groupId && !row.channelId) return "賽事狀態";
  return Object.hasOwn(fieldLabels, row.field) ? fieldLabels[row.field] : row.field;
}

const documentVersion = (row) => {
  const digest = row.evidence[0]?.digest;
  return row.field.startsWith("document.") && typeof digest === "string" ? digest.slice(0, 12) : "";
};

const publicationLabels = {
  pending: "提交結果待確認，請重試",
  linked: "已連結 PR",
  merged: "已合併",
  closed: "PR 已關閉",
  "not-adopted": "未採用",
  conflict: "現值已變，請重新核對",
  "already-current": "現值已一致",
  "existing-review": "已有待審 PR",
  "branch-needs-review": "工作分支需核對",
  "refresh-main": "main 已更新，請重試",
  unmatched: "未配對正式欄位",
  manual: "需要人工處理",
};

function publicationStatus({ state, number }) {
  const label = escape(publicationLabels[state] ?? state);
  if (!Number.isSafeInteger(number) || number < 1) return label;
  return `${label} · <a href="https://github.com/puaharro/running-table/pull/${number}" rel="noopener noreferrer" target="_blank">PR #${number}</a>`;
}
const decisions = {
  evidence: "本機已儲存",
  listing: "本機已儲存完整新屆次",
  rejected: "拒絕候選",
  "not-applicable": "不適用",
  recheck: "已安排覆查",
  unchanged: "維持原值",
};

export const monitoringScript = `
async function monitoringPost(path, input, form) {
  const output = form.querySelector('[role=status]');
  const button = form.querySelector('button');
  button.disabled = true;
  output.textContent = '處理中';
  try {
    const response = await fetch('/api/content/monitoring/' + path, {
      method: 'POST',
      headers: {'Content-Type':'application/json','X-Import-Token':document.querySelector('meta[name=import-token]').content},
      body: JSON.stringify(input),
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || '操作失敗');
    if (path === "match") location.href = "/race-monitoring?race=" + encodeURIComponent(result.edition);
    else location.reload();
  } catch (error) {
    output.textContent = error.message;
    button.disabled = false;
  }
}
document.querySelectorAll('form[data-monitoring]').forEach(form => form.addEventListener('submit', event => {
  event.preventDefault();
  const input = Object.fromEntries(new FormData(form));
  if (input.value !== undefined) {
    try { input.value = JSON.parse(input.value); } catch { /* Accept a text field value. */ }
    input.publicEvidence = input.publicEvidence === 'on';
  }
  monitoringPost(form.dataset.monitoring, input, form);
}));`;

export function monitoringDashboard(content) {
  const store = new MonitoringStore(content);
  const latest = store.latestRun();
  const scheduled = store.latestRun({ scheduled: true });
  const efficiency = latest?.efficiency;
  const costs = efficiency
    ? store
        .sourceCosts(latest.id)
        .sort((a, b) => b.bytes - a.bytes || b.requests - a.requests)
        .slice(0, 10)
    : [];
  return `<section id="race-monitoring" class="panel"><h2>賽事巡查</h2>
    <p>最近成功同步 ${escape(store.lastSync() ?? "尚未同步")}</p>
    <p>最近完成定時巡查 ${escape(scheduled?.at ?? "尚無紀錄")}</p>
    ${
      latest
        ? `<p>最近完成${latest.scheduled ? "定時" : "手動"}巡查 ${escape(latest.at)} · 私人紀錄已保存</p>
    <p>已讀來源 ${latest.read} · 未能讀取 ${latest.unavailable} · 資料差異 ${latest.changes} · 待跟進欄位 ${latest.followUps} · 已連結 PR ${latest.linked} · 提交衝突 ${latest.conflicts} · 其他待人工提交 ${latest.manual}</p>`
        : ""
    }
    ${Number.isSafeInteger(latest?.researchDue)
      ? `<p>該日到期嘅賽後研究工作 ${latest.researchDue} 個 · <a href="/editorial?step=research">查看研究工作</a></p>`
      : ""}
    ${efficiency ? `<p>耗時 ${escape(efficiency.durationMs)} ms · 官方請求 ${escape(efficiency.requests ?? 0)} · 下載 ${escape(efficiency.bytes ?? 0)} bytes · 重用 ${escape(efficiency.reused ?? 0)} · 延後 ${escape(efficiency.deferred ?? 0)} · GitHub API ${escape(efficiency.githubRequests)}</p>` : ""}
    ${
      costs.length
        ? `<details><summary>下載量最高嘅來源</summary><ul>${costs
            .map(
              (cost) =>
                `<li>${escape(cost.url)} · ${escape(cost.requests)} 次請求 · ${escape(cost.bytes)} bytes · 最近發現 ${escape(cost.lastChangeAt ?? "未記錄")}</li>`,
            )
            .join("")}</ul></details>`
        : ""
    }
    <form data-monitoring="sync"><button>同步賽事紀錄</button> <span role="status"></span></form>
    <p><a href="/race-monitoring">待跟進 · 今日待辦</a></p>
    <details><summary>已核對嘅網站部署</summary>
      <ul>${store
        .deployments()
        .map(
          (receipt) =>
            `<li><a href="${escape(receipt.url)}" rel="noopener noreferrer" target="_blank">${escape(receipt.commit)}</a> · ${escape(receipt.deployedAt)} · ${escape(receipt.reason)}</li>`,
        )
        .join("")}</ul>
      <form data-monitoring="deployment">
      <label>已部署 commit<input name="commit" required pattern="[0-9a-f]{40}"></label>
      <label>網站網址<input name="url" type="url" required></label>
      <label>部署時間（ISO 8601，包含時區）<input name="deployedAt" required placeholder="2026-12-01T10:00:00+08:00"></label>
      <label>操作者<input name="actor" required maxlength="120"></label>
      <label>已核對嘅證據<input name="reason" required maxlength="2000"></label>
      <button>記錄已核對嘅部署</button> <span role="status"></span></form></details></section>`;
}

function followUp(store, row, matches) {
  const decision = store.decision(row.key);
  const publication = store.fieldPublication(row, decision, matches);
  const newEvidence = newReviewEvidence(store, row, decision);
  const closed =
    !newEvidence &&
    (["merged", "already-current"].includes(publication?.state) ||
      ["rejected", "not-applicable", "unchanged"].includes(decision?.action));
  return {
    row,
    decision,
    publication,
    newEvidence,
    open: row.status !== "same" && (!closed || hasPublicationIssue(publication)),
    edition: matches.get(row.editionId) ?? row.editionId,
  };
}

export function monitoringSummary(content) {
  const store = new MonitoringStore(content);
  const matches = store.matches();
  const result = new Map();
  for (const row of store.records()) {
    if (!isMonitoredField(row.field)) continue;
    const { edition, open } = followUp(store, row, matches);
    if (open) {
      if (!result.has(edition)) result.set(edition, []);
      result.get(edition).push(row);
    }
  }
  return result;
}

export function monitoringDetail(content, search, now = Date.now()) {
  const store = new MonitoringStore(content);
  const matches = store.matches();
  const requestedRace = search.get("race");
  const race = matches.get(requestedRace) ?? requestedRace;
  const reason = search.get("reason");
  const historyView = search.get("history") === "1";
  const todayView = !historyView && search.get("view") !== "all";
  const today = hongKongDay(now);
  const records = store.records();
  const catalog = content.catalog;
  const editions = new Map(catalog.map((edition) => [edition.id, edition]));
  const deadlines = todayView ? verifiedDeadlines(records, catalog, matches) : null;
  const all = records
    .filter((row) => historyView || isMonitoredField(row.field))
    .map((row) => followUp(store, row, matches))
    .filter(({ edition }) => !race || edition === race);
  const eligible = all.filter(
    (item) => historyView || (item.open && (!todayView || isDueToday(item, today))),
  );
  const matchesReason = (item, key) =>
    key === "submission"
      ? hasPublicationIssue(item.publication)
      : monitoringMatchesReason(item.row, key);
  const rows = eligible.filter((item) => matchesReason(item, reason));
  if (todayView) {
    for (const item of rows)
      item.priority = todayPriority(item, editions.get(item.edition), deadlines, today);
    rows.sort(
      (a, b) =>
        a.priority.rank - b.priority.rank ||
        (a.priority.date || "9999").localeCompare(b.priority.date || "9999") ||
        a.row.key.localeCompare(b.row.key),
    );
  }
  const groups = new Map();
  const blockedGroups = new Map();
  for (const item of rows) {
    if (todayView && item.row.status === "blocked") {
      const sources = [
        ...new Set(
          item.row.sources
            .filter(({ status, url }) => status === "blocked" && url)
            .map(({ url }) => url),
        ),
      ].sort();
      const key = JSON.stringify(sources);
      if (!blockedGroups.has(key)) blockedGroups.set(key, { sources, items: [] });
      blockedGroups.get(key).items.push(item);
      continue;
    }
    if (!groups.has(item.edition)) groups.set(item.edition, []);
    groups.get(item.edition).push(item);
  }
  function href({
    view = historyView ? "history" : todayView ? "today" : "all",
    edition = race,
    filter = reason,
  } = {}) {
    const params = new URLSearchParams();
    if (view === "history") params.set("history", "1");
    if (view === "all") params.set("view", "all");
    if (edition) params.set("race", edition);
    if (filter) params.set("reason", filter);
    return "/race-monitoring" + (params.size ? "?" + escape(params) : "");
  }
  const active = (value) => (value ? ' aria-current="page"' : "");
  const filters = [["", "全部原因"], ...Object.entries(labels), ["submission", "提交待處理"]]
    .map(
      ([key, label]) =>
        `<a href="${href({ filter: key })}"${active(key === (reason ?? ""))}>${escape(label)}（${eligible.filter((item) => matchesReason(item, key)).length}）</a>`,
    )
    .join(" · ");
  const candidate = all.find(
    ({ row }) => row.candidateEdition && row.editionId === race && !matches.has(race),
  )?.row;
  const matchForm = !candidate
    ? ""
    : `<form data-monitoring="match" class="panel">
    <input type="hidden" name="candidate" value="${escape(candidate.editionId)}">
    <label>配對正式屆次<select name="edition" required><option value="">請選擇</option>
     ${content.baseCatalog
       .filter((item) => Number(item.date.slice(0, 4)) === candidate.year)
       .map((item) => `<option value="${escape(item.id)}">${escape(item.name)}</option>`)
       .join("")}
    </select></label><label>操作者<input name="actor" required maxlength="120"></label>
    <label>配對原因<input name="reason" required maxlength="2000"></label>
    <button>配對屆次</button> <span role="status"></span></form>`;
  function renderField({
    row,
    edition,
    decision: d,
    publication: p,
    newEvidence,
    priority,
    showEdition,
  }) {
    const history = store
      .history(row.key)
      .map(
        ({ at, row: old, result }) =>
          `<li>${escape(at ?? result?.merge ?? "")} · ${escape(monitoringLabel(old))} · ${escape(valueText(old.candidate))}${documentVersion(old) ? " · 檔案版本 " + escape(documentVersion(old)) : ""}${result ? " · " + publicationStatus(result) : ""}</li>`,
      )
      .join("");
    const title = [
      showEdition ? (editions.get(edition)?.name ?? row.raceName) : "",
      fieldLabel(row),
      row.groupName || row.groupId,
      row.channelName || row.channelId,
      row.routeVersion,
    ]
      .filter(Boolean)
      .map(escape)
      .join(" · ");
    const heading = todayView
      ? `<a href="${href({ view: "all", edition, filter: "" })}#${row.key}">${title}</a>`
      : title;
    return `<article class="panel" id="${row.key}">
      <h3>${heading}</h3>
      <p>${[monitoringLabel(row), priority?.label, newEvidence, reviewStatus(d, today)].filter(Boolean).map(escape).join(" · ")}</p>
      <dl><dt>上次核實值及日期</dt><dd>${escape(valueText((row.previousVerified ?? row.lastVerified)?.value))} · ${escape((row.previousVerified ?? row.lastVerified)?.at)}</dd>
      <dt>目錄現值</dt><dd>${escape(valueText(row.previous))}</dd><dt>今次候選</dt><dd>${escape(valueText(row.candidate))}</dd><dt>覆查日期（香港）</dt><dd>${escape(d?.reviewAt ?? "未安排")}</dd></dl>
      ${documentVersion(row) ? `<p>${typeof row.priorDigest === "string" ? "同一網址附件版本已更新 · " + escape(row.priorDigest.slice(0, 12)) + " → " : "文件版本 "}${escape(documentVersion(row))}</p>` : ""}
      <ul>${row.sources
        .filter((s) => s.url)
        .map(
          (s) =>
            `<li><a href="${escape(s.url)}" rel="noopener noreferrer" target="_blank">查閱官方來源</a> · ${escape(labels[s.status] ?? s.status)} · ${escape(s.checkedAt)}</li>`,
        )
        .join("")}
      ${row.evidence.map((s) => `<li><a href="${escape(s.url)}" rel="noopener noreferrer" target="_blank">${escape(s.quote)}</a> · ${escape(s.checkedAt)} · ${escape(valueText(s.value))}${s.historicalUrl ? ` · <a href="${escape(s.historicalUrl)}" rel="noopener noreferrer" target="_blank">往屆圖</a>` : ""}</li>`).join("")}</ul>
      ${d ? `<p>${escape(decisions[d.action])} · ${escape(d.actor)} · ${escape(d.at)} · ${escape(d.reason)}</p>` : ""}
      ${p ? `<p>${publicationStatus(p)}${"current" in p ? " · 最新值 " + escape(valueText(p.current)) : ""}</p>` : ""}
      <details><summary>補證或處理欄位</summary><form data-monitoring="decide">
      <input type="hidden" name="key" value="${row.key}">
      <label>處理<select name="action">${Object.entries(decisions)
        .filter(
          ([key]) =>
            key !== "listing" ||
            (row.candidateEdition && row.field === "date" && !matches.has(row.editionId)),
        )
        .map(([key, text]) => `<option value="${key}">${escape(text)}</option>`)
        .join("")}</select></label>
      <label>操作者<input name="actor" maxlength="120" required></label>
      <label>原因<input name="reason" maxlength="2000" required></label>
      <label>候選值（文字或 JSON）<textarea name="value">${escape(valueText(d?.evidence?.value ?? row.candidate ?? row.previous))}</textarea></label>
      <label>官方來源<input type="url" name="url" value="${escape(d?.evidence?.url ?? "")}"></label>
      <label>證據短摘<textarea name="quote" maxlength="4000">${escape(d?.evidence?.quote ?? "")}</textarea></label>
      <label><input type="checkbox" name="publicEvidence">證據可放入公開 PR</label>
      <label>覆查日期<input type="date" name="reviewAt"></label>
      <button>儲存處理</button> <span role="status"></span></form></details>
      ${d?.evidence?.public && ["evidence", "listing"].includes(d.action) ? `<form data-monitoring="submit"><input type="hidden" name="key" value="${row.key}"><button>${p?.number ? "查詢 PR 結果" : p?.state === "pending" ? "重試提交" : "提交至內容 PR"}</button> <span role="status"></span></form>` : ""}
      <details><summary>巡查歷史</summary><ul>${history}</ul></details></article>`;
  }
  function groupSources(items) {
    const buckets = new Map();
    for (const item of items) {
      const { row, publication } = item;
      const canGroup = !["change", "conflict"].includes(row.status) && !hasPublicationIssue(publication);
      const relevant = row.sources.filter(({ url, status }) => url && status === row.status);
      const sources = [...new Set((relevant.length ? relevant : row.sources)
        .filter(({ url }) => url).map(({ url }) => url))].sort();
      const key = todayView && canGroup && sources.length
        ? JSON.stringify([row.status, sources])
        : row.key;
      if (!buckets.has(key)) buckets.set(key, { status: row.status, sources, items: [] });
      buckets.get(key).items.push(item);
    }
    return [...buckets.values()];
  }
  const editionBuckets = [...groups].map(([edition, items]) => ({
    edition,
    items,
    buckets: groupSources(items),
  }));
  const taskCount = editionBuckets.reduce((total, { buckets }) => total + buckets.length, blockedGroups.size);
  const editionSections = editionBuckets
    .map(({ edition, items, buckets }) => {
      const { row } = items[0];
      const official = editions.get(edition);
      const name = official?.name ?? row.raceName;
      return `<section><h2>${escape(name)} · ${row.year} 屆${official ? "" : " · 候選屆次"}（${items.length}）</h2>
      ${race ? "" : `<a href="${href({ edition })}">查看屆次待跟進</a>`}
      ${buckets.map(({ status, sources, items: fields }) => fields.length === 1
        ? renderField(fields[0])
        : `<details class="panel" data-source-group><summary>${escape(labels[status] ?? status)} · ${fields.length} 個欄位</summary>
          <ul>${sources.map((url) => `<li><a href="${escape(url)}" rel="noopener noreferrer" target="_blank">${escape(url)}</a></li>`).join("")}</ul>
          ${fields.map(renderField).join("")}</details>`).join("")}</section>`;
    })
    .join("");
  const blockedCount = [...blockedGroups.values()].reduce(
    (count, { items }) => count + items.length,
    0,
  );
  const sourceSections = blockedCount
    ? `<section id="blocked-sources" aria-labelledby="blocked-sources-title">
    <h2 id="blocked-sources-title">按共同來源分組（${blockedCount} 個受阻欄位）</h2>
    ${[...blockedGroups.values()]
      .map(
        ({ sources, items }) =>
          `<details class="panel" data-blocked-source-group>
        <summary>${escape(sources.join("、") || "未有來源網址")}（${items.length} 欄）</summary>
        ${sources.length ? `<ul>${sources.map((url) => `<li><a href="${escape(url)}" rel="noopener noreferrer" target="_blank">${escape(url)}</a></li>`).join("")}</ul>` : ""}
        ${items.map((item) => renderField({ ...item, showEdition: true })).join("")}
      </details>`,
      )
      .join("")}
    </section>`
    : "";
  const sections = editionSections + sourceSections;
  const overview =
    race && content.catalog.some((item) => item.id === race)
      ? ` · <a href="/race-detail?race=${encodeURIComponent(race)}">返回本屆總覽</a>`
      : "";
  return `<h1>賽事資料 · 待跟進</h1><p><a href="/races">返回賽事資料</a>${race ? ` · <a href="${href({ edition: "" })}">所有屆次</a>` : ""}${overview}</p>
    ${monitoringDashboard(content)}
    <nav class="actions" aria-label="待跟進檢視">
      <a href="${href({ view: "today" })}"${active(todayView)}>今日待辦</a>
      <a href="${href({ view: "all" })}"${active(!todayView && !historyView)}>全部未結</a>
      <a href="${href({ view: "history" })}"${active(historyView)}>巡查歷史</a>
    </nav><nav aria-label="跟進原因">${filters}</nav>
    ${todayView && rows.length ? `<p>${taskCount} 項跟進 · ${rows.length} 個欄位</p>` : ""}
    ${blockedCount ? `<p><a href="#blocked-sources">跳到受阻來源（${blockedCount} 欄）</a></p>` : ""}
    <details><summary>其他巡查操作</summary>
      <div class="actions"><a href="/race-editor">新增私人賽事</a>
        <a href="/materials#registration-review">報名覆核</a>
        <a href="/editorial?step=scan#scan-work-history">舊工作紀錄</a></div>
    </details>
    ${matchForm}
    ${sections || (todayView && !eligible.length ? "<p>今日冇待處理項目</p>" : "<p>暫無符合條件嘅欄位。</p>")}`;
}
