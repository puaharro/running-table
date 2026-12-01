import { fields } from "../content-management/registration-review.mjs";
import { MonitoringStore, observationBasis } from "./store.mjs";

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

const publicationLabels = {
  pending: "待提交",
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
  const costs = efficiency ? store.sourceCosts(latest.id)
    .sort((a, b) => b.bytes - a.bytes || b.requests - a.requests).slice(0, 10) : [];
  return `<section id="race-monitoring" class="panel"><h2>賽事巡查</h2>
    <p>最近成功同步 ${escape(store.lastSync() ?? "尚未同步")}</p>
    <p>最近完成定時巡查 ${escape(scheduled?.at ?? "尚無紀錄")}</p>
    ${
      latest
        ? `<p>最近完成${latest.scheduled ? "定時" : "手動"}巡查 ${escape(latest.at)} · 私人紀錄已保存</p>
    <p>已讀來源 ${latest.read} · 未能讀取 ${latest.unavailable} · 資料差異 ${latest.changes} · 待跟進欄位 ${latest.followUps} · 已連結 PR ${latest.linked} · 提交衝突 ${latest.conflicts} · 其他待人工提交 ${latest.manual}</p>`
        : ""
    }
    ${efficiency ? `<p>耗時 ${escape(efficiency.durationMs)} ms · 官方請求 ${escape(efficiency.requests ?? 0)} · 下載 ${escape(efficiency.bytes ?? 0)} bytes · 重用 ${escape(efficiency.reused ?? 0)} · 延後 ${escape(efficiency.deferred ?? 0)} · GitHub API ${escape(efficiency.githubRequests)}</p>` : ""}
    ${costs.length ? `<details><summary>下載量最高嘅來源</summary><ul>${costs.map((cost) =>
      `<li>${escape(cost.url)} · ${escape(cost.requests)} 次請求 · ${escape(cost.bytes)} bytes · 最近發現 ${escape(cost.lastChangeAt ?? "未記錄")}</li>`).join("")}</ul></details>` : ""}
    <form data-monitoring="sync"><button>同步賽事紀錄</button> <span role="status"></span></form>
    <p><a href="/race-monitoring">查看待跟進及巡查歷史</a></p>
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

function isOpen(store, row) {
  if (row.status === "same") return false;
  const d = store.decision(row.key);
  const submitted = d?.evidence
    ? { ...row, candidate: d.evidence.value, ...(d.action === "listing" ? { previous: null } : {}) }
    : row;
  if (["merged", "already-current"].includes(store.publication(submitted)?.state)) return false;
  return !(
    d?.basis === observationBasis(row) &&
    ["rejected", "not-applicable", "unchanged"].includes(d.action)
  );
}

export function monitoringSummary(content) {
  const store = new MonitoringStore(content);
  const matches = store.matches();
  const result = new Map();
  for (const row of store.records().filter((row) => isOpen(store, row))) {
    const race = matches.get(row.editionId) ?? row.editionId;
    result.set(race, [...(result.get(race) ?? []), row]);
  }
  return result;
}

export function monitoringDetail(content, search) {
  const store = new MonitoringStore(content);
  const matches = store.matches();
  const race = search.get("race");
  const reason = search.get("reason");
  const all = store
    .records()
    .filter((row) => !race || (matches.get(row.editionId) ?? row.editionId) === race);
  const rows = all.filter(
    (row) =>
      monitoringMatchesReason(row, reason) && (search.get("history") === "1" || isOpen(store, row)),
  );
  const query = new URLSearchParams(search);
  const filters = [["", "全部原因"], ...Object.entries(labels)]
    .map(([key, label]) => {
      if (key) query.set("reason", key);
      else query.delete("reason");
      return `<a href="/race-monitoring?${escape(query)}">${escape(label)}</a>`;
    })
    .join(" · ");
  const candidate = all.find(
    (row) => row.candidateEdition && row.editionId === race && !matches.has(race),
  );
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
  const sections = rows
    .map((row) => {
      const d = store.decision(row.key);
      const p = store.publication(
        d?.evidence
          ? {
              ...row,
              candidate: d.evidence.value,
              ...(d.action === "listing" ? { previous: null } : {}),
            }
          : row,
      );
      const history = store
        .history(row.key)
        .map(
          ({ at, row: old, result }) =>
            `<li>${escape(at ?? result?.merge ?? "")} · ${escape(labels[old.status] ?? old.status)} · ${escape(valueText(old.candidate))}${old.field.startsWith("document.") && old.evidence[0]?.digest ? " · 檔案版本 " + escape(old.evidence[0].digest.slice(0, 12)) : ""}${result ? " · " + escape(publicationLabels[result.state] ?? result.state) : ""}</li>`,
        )
        .join("");
      return `<article class="panel" id="${row.key}">
      <h2>${[row.raceName, row.year, row.groupName, row.channelName, fields[row.field] ?? row.field].filter(Boolean).map(escape).join(" · ")}</h2>
      <p>${escape(labels[row.status])} · ${escape(row.routeVersion ?? "")}</p>
      <dl><dt>上次核實值及日期</dt><dd>${escape(valueText((row.previousVerified ?? row.lastVerified)?.value))} · ${escape((row.previousVerified ?? row.lastVerified)?.at)}</dd>
      <dt>目錄現值</dt><dd>${escape(valueText(row.previous))}</dd><dt>今次候選</dt><dd>${escape(valueText(row.candidate))}</dd></dl>
      ${row.field.startsWith("document.") && row.evidence[0]?.digest ? `<p>${typeof row.priorDigest === "string" ? "同一網址附件版本已更新 · " + escape(row.priorDigest.slice(0, 12)) + " → " : "文件版本 "}${escape(row.evidence[0].digest.slice(0, 12))}</p>` : ""}
      <ul>${row.sources
        .filter((s) => s.url)
        .map(
          (s) =>
            `<li><a href="${escape(s.url)}" rel="noopener noreferrer" target="_blank">查閱官方來源</a> · ${escape(labels[s.status] ?? s.status)} · ${escape(s.checkedAt)}</li>`,
        )
        .join("")}
      ${row.evidence.map((s) => `<li><a href="${escape(s.url)}" rel="noopener noreferrer" target="_blank">${escape(s.quote)}</a> · ${escape(s.checkedAt)} · ${escape(valueText(s.value))}${s.historicalUrl ? ` · <a href="${escape(s.historicalUrl)}" rel="noopener noreferrer" target="_blank">往屆圖</a>` : ""}</li>`).join("")}</ul>
      ${d ? `<p>${escape(decisions[d.action])} · ${escape(d.actor)} · ${escape(d.at)} · ${escape(d.reason)}${d.reviewAt ? " · 覆查 " + escape(d.reviewAt) : ""}${d.basis !== observationBasis(row) ? " · 依據已更新" : ""}</p>` : ""}
      ${p ? `<p>${escape(publicationLabels[p.state] ?? p.state)}${p.number ? ` · <a href="https://github.com/puaharro/running-table/pull/${p.number}" rel="noopener noreferrer" target="_blank">PR #${p.number}</a>` : ""}${"current" in p ? " · 最新值 " + escape(valueText(p.current)) : ""}</p>` : ""}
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
    })
    .join("");
  const overview = race && content.catalog.some((item) => item.id === race)
    ? ` · <a href="/race-detail?race=${encodeURIComponent(race)}">返回本屆總覽</a>`
    : "";
  return `<h1>賽事資料 · 待跟進</h1><p><a href="/races">返回賽事資料</a>${overview}</p>
    ${monitoringDashboard(content)}<nav aria-label="跟進原因">${filters}</nav>
    <p><a href="/race-monitoring?history=1${race ? "&amp;race=" + encodeURIComponent(race) : ""}">顯示包括已核實欄位嘅歷史</a></p>
    ${matchForm}
    ${sections || "<p>暫無符合條件嘅欄位。</p>"}`;
}
