import { EditorialJobs, completedSource, researchCoverage } from "./editorial-jobs.mjs";
import { ReviewError } from "../threads/review-store.mjs";
import { selectedScoredCopies } from "./scored-release.mjs";
import { readFileSync } from "node:fs";
import { assessmentMaterials, publicAssessment, topicKeys } from "./editorial-data.mjs";
import { shell } from "./views.mjs";
import { Workflow, TOPICS, COVERAGE, newWorkflowId } from "./workflow.mjs";
import { SOURCES } from "../research/sources.mjs";
import { workspacePanel, websiteChanges } from "./workspace-view.mjs";
import { escapeHtml as sanitizeHtmlText, titleWarning } from "./handoff.mjs";
import { compareRuntimeCopy, prepareRuntimeRecord } from "./runtime.mjs";
import { runtimeTargets } from "../site-qa/runtime-targets.mjs";
const e = sanitizeHtmlText;
const baseScript = `const token=document.querySelector('meta[name=import-token]').content,status=document.querySelector('#workflow-status');
const editor=document.querySelector('#race-form,#website-form');let dirty=false;if(editor){editor.addEventListener('input',()=>{dirty=true;for(const b of document.querySelectorAll('#confirm-form button,#export-confirmed,#export-handoff'))b.disabled=true;status.textContent='有未保存修改，先保存新版本再確認或匯出。';});window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});}
async function post(path,input){const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-Import-Token':token},body:JSON.stringify(input)});const b=await r.json();if(!r.ok)throw Error(b.error||'操作失敗');return b;}
async function submit(button,task){button.disabled=true;try{await task();}catch(e){status.textContent=e.message;button.disabled=false;}}
function data(form){return Object.fromEntries(new FormData(form));}
`;
const confirmScript = `const confirm=document.querySelector('#confirm-form');if(confirm)confirm.addEventListener('submit',e=>{e.preventDefault();submit(confirm.querySelector('button'),async()=>{const f=data(confirm);await post('/api/content/workflow/confirm',{id:f.id,expected_revision:Number(f.revision),content_hash:f.hash,acknowledge:f.acknowledge==='on',allow_incomplete:f.allow_incomplete==='on',note:f.note});location.reload();});});
const exportButton=document.querySelector('#export-confirmed');if(exportButton)exportButton.addEventListener('click',()=>submit(exportButton,async()=>{const b=await post('/api/content/workflow/export',{id:exportButton.dataset.id,expected_revision:Number(exportButton.dataset.revision)});const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(b,null,2)],{type:'application/json'}));a.download='confirmed-'+b.id+'-v'+b.revision+'.json';a.click();URL.revokeObjectURL(a.href);status.textContent='已匯出指定版本；尚未批准發布，未部署。';exportButton.disabled=false;}));`;
const hidden = (r) =>
  `<input type="hidden" name="id" value="${e(r.id)}"><input type="hidden" name="revision" value="${r.revision}">`;
function history(w, r) {
  return r.revision
    ? `<details class="panel"><summary>版本及操作紀錄</summary>${w
        .history(r.id)
        .map(
          (v) =>
            `<details><summary>第 ${v.revision} 版 · ${e(v.updated_at)}</summary><pre>${e(JSON.stringify(v.data, null, 2))}</pre></details>`,
        )
        .join(
          "",
        )}<details><summary>確認／匯出紀錄</summary><pre>${e(JSON.stringify(w.events(r.id), null, 2))}</pre></details></details>`
    : "";
}
function confirmation(w, r) {
  if (!r.revision) return "";
  try {
    w.assertBasis(r);
  } catch (error) {
    return `<section class="panel banner" role="status"><h2>依據變更提醒</h2><p>${e(error.message)}</p><p>此版本的確認及匯出已停止；先檢查來源，再保存新版本。</p></section>`;
  }
  if (r.kind === "website" && titleWarning(r.data.title))
    return `<section class="panel"><h2>公開標題檢查</h2><p class="banner">${e(titleWarning(r.data.title))}</p><p>既有版本與確認紀錄保留；新版本需重新確認，唔會自動套用舊批准。</p></section>`;
  return `<section class="panel"><h2>完整版本確認及匯出</h2><p>第 ${r.revision} 版 · ${r.status === "confirmed" ? "文字已確認" : "待人工確認"}。修改後須重新確認。確認文字不等於批准發布。</p>${r.status === "confirmed" ? `<button id="export-confirmed" data-id="${e(r.id)}" data-revision="${r.revision}">匯出已確認版本</button>${r.kind === "website" ? `<p><a href="/handoff-preview?id=${e(r.id)}&revision=${r.revision}" target="_blank" rel="noopener noreferrer">預覽已確認交接版本 ↗</a></p><button id="export-handoff" data-id="${e(r.id)}" data-revision="${r.revision}">下載網站交接包（正文＋來源＋版本清單）</button>` : ""}` : `<form id="confirm-form">${hidden(r)}<input type="hidden" name="hash" value="${w.hash(r)}"><label><input type="checkbox" name="acknowledge" required>我已閱讀本頁完整第 ${r.revision} 版，確認此版本文字、來源${r.data.assessment_id ? "及五項評分" : ""}，並已覆核公開文字嘅去名要求</label>${r.kind === "website" ? '<label><input type="checkbox" name="allow_incomplete">如有來源未完成，我明確知悉並保留全部未知及限制；不宣稱已查齊</label>' : ""}<label>確認備註<textarea name="note" maxlength="2000" required></textarea></label><button>${r.data.assessment_id ? "確認指定版本文字及評分" : "確認指定版本文字"}</button></form>`}<p class="meta">匯出係私人待發布交接檔，唔會修改網站目錄、評分或觸發部署。發布仍須另行批准。</p></section>`;
}
export function renderRaceEditor(content, token, id, discovery) {
  const w = new Workflow(content),
    r = id
      ? w.get(id)
      : {
          id: newWorkflowId("race"),
          kind: "race",
          revision: 0,
          status: "draft",
          data: {
            name: discovery?.race ?? "",
            year: Number(
              new Intl.DateTimeFormat("en", { timeZone: "Asia/Hong_Kong", year: "numeric" }).format(
                new Date(),
              ),
            ),
            date: "",
            groups: "",
            official_url: discovery?.url ?? "",
            notes: discovery?.after ?? "",
          },
        };
  if (r.kind !== "race") throw Error("不是賽事草稿");
  const d = r.data;
  return shell(
    "races",
    content.mode,
    token,
    `<h1>${r.revision ? "編輯私人賽事" : "新增賽事"}</h1><p>先保存私人賽事即可研究，未核實日期留空，不會自動公開。</p><form id="race-form" class="panel">${hidden(r)}<label>賽事名稱<input name="name" required maxlength="160" value="${e(d.name)}"></label><div class="grid"><label>賽事年份<input name="year" type="number" min="1900" max="2200" required value="${d.year}"></label><label>比賽日期（未知留空）<input name="date" type="date" value="${e(d.date)}"></label></div><label>距離／組別（每行一組；未知留空）<textarea name="groups" maxlength="500">${e(d.groups)}</textarea></label><fieldset><legend>計圈賽制（適用於以上各組；一般賽事留空）</legend><div class="grid"><label>比賽時限（分鐘）<input name="durationMinutes" type="number" min="1" max="10080" value="${e(d.timedLap?.durationMinutes ?? "")}"></label><label>每圈約（公里）<input name="lapDistanceKm" type="number" min="0.001" max="1000" step="any" value="${e(d.timedLap?.lapDistanceKm ?? "")}"></label></div></fieldset><label>官方資料連結（未知留空）<input name="official_url" type="url" value="${e(d.official_url)}"></label><label>已知資料、來源及未知事項<textarea name="notes" maxlength="2000">${e(d.notes)}</textarea></label><button>保存私人賽事</button></form>${r.revision ? `<div class="actions"><a href="/research-progress?race=${e(r.id)}&year=${d.year}">開始逐來源研究 →</a><a href="/materials?race=${e(r.id)}">研究材料</a><a href="/website-copy?race=${e(r.id)}&year=${d.year}">建立網站稿</a></div>` : ""}${confirmation(w, r)}<p id="workflow-status" role="status"></p>${history(w, r)}`,
    baseScript +
      `const form=document.querySelector('#race-form');form.addEventListener('submit',e=>{e.preventDefault();submit(form.querySelector('button'),async()=>{const f=data(form);const r=await post('/api/content/workflow/save',{id:f.id,expected_revision:Number(f.revision),kind:'race',data:{name:f.name,year:Number(f.year),date:f.date,groups:f.groups,official_url:f.official_url,notes:f.notes,...(f.durationMinutes||f.lapDistanceKm?{timedLap:{durationMinutes:Number(f.durationMinutes),lapDistanceKm:Number(f.lapDistanceKm)}}:{})}});dirty=false;location.href='/race-editor?id='+encodeURIComponent(r.id);});});` +
      confirmScript,
  );
}
function searchUrl(platform, query) {
  const q =
    platform === "youtube"
      ? query + " 賽後 Vlog"
      : (SOURCES[platform].domains[0] ? "site:" + SOURCES[platform].domains[0] + " " : "") +
        query +
        " 賽後 心得";
  return (
    (platform === "youtube"
      ? "https://www.youtube.com/results?search_query="
      : "https://www.google.com/search?q=") + encodeURIComponent(q)
  );
}
export function renderProgress(content, token, raceId, year, { jobId, round: requestedRound } = {}) {
  const w = new Workflow(content);
  const race = w.race(raceId);
  const jobs = jobId ? new EditorialJobs(content) : null;
  const job = jobs?.get(jobId);
  if (job && (job.step !== "research" || !job.round || job.race_id !== raceId || job.year !== year))
    throw new ReviewError(400, "研究輪次與賽事屆次不符。");
  if (job && !jobs.isActive(job))
    return shell("research", content.mode, token,
      `<h1>逐來源研究進度</h1><p>此待辦已移出有效隊列。</p><p><a href="/editorial?step=research&amp;job=${encodeURIComponent(job.id)}">查看原有進度及紀錄</a></p>`);
  const round = job?.round ?? requestedRound;
  const rows = job
    ? researchCoverage(w, job).sort((a, b) => Number(a.roundComplete) - Number(b.roundComplete))
    : w.coverage(raceId, year, round);
  const first = round === 7 ? w.coverage(raceId, year) : [];
  const queryRace = race.name.replace(/\b(?:19|20)\d{2}\b/g, "").trim();
  const roundLink = `/research-progress?race=${encodeURIComponent(raceId)}&amp;year=${year}`;
  const pilots = [
    ["Fitz", "site:fitz.hk 跑手 訪問"],
    ["Sportsoho", "site:sportsoho.com 跑手 訪問"],
    ["PTT Road_Running", "site:ptt.cc/bbs/Road_Running 旅跑 完賽心得"],
    ...(round === 7 ? [["Dcard 跑步板", "site:dcard.tw 跑步 寄物 交通接駁"]] : []),
  ].map(([label, query]) => `<li><a href="https://www.google.com/search?q=${encodeURIComponent(`${queryRace} ${year} ${query}`)}" target="_blank" rel="noopener noreferrer">${label} ↗</a></li>`).join("");
  const complete = rows.filter((row) => job ? row.roundComplete : completedSource(row)).length;
  return shell(
    "research",
    content.mode,
    token,
    `<h1>逐來源研究進度</h1><p>${e(race.name)} · ${year} 年 · ${round === 7 ? "D+7 補查" : "首輪查閱"}${job ? " · " + e(job.group) : ""}</p><p><a href="${roundLink}${round === 7 ? "" : "&amp;round=7"}">${round === 7 ? "返回首輪查閱" : "開啟 D+7 補查"}</a></p><p class="banner">${job ? "本輪" : ""}已完成 ${complete} / ${rows.length} 類。${complete === rows.length ? "搜尋覆蓋已記錄；不代表材料已核實。" : "尚有未完成來源，不可聲稱已查齊。"}</p><p>搜尋摘要只作線索。需要登入請通知營運者在原站完成登入，唔索取密碼、Cookie 或 token；等待時可查其他來源。</p><nav class="panel" aria-label="七類來源狀態"><ul>${rows.map((row) => `<li><a href="#source-${row.data.platform}">${e(SOURCES[row.data.platform].label)}</a>：${e(COVERAGE[row.data.state])}</li>`).join("")}</ul></nav><details class="panel"><summary>試行來源搜尋</summary><ul>${pilots}</ul><p>試行來源另記查閱成本、有用跑手數同補到嘅主題。已核對原文可存入材料庫；先標明係跑手自述、訪問定大會資料。</p></details><div class="actions"><a href="/materials?race=${e(raceId)}">保存研究材料 →</a><a href="/website-copy?race=${e(raceId)}&year=${year}">網站稿及預覽 →</a></div>${rows
      .map((r) => {
        const d = r.data,
          query = d.query || `${queryRace} ${year}`;
        const homepage = SOURCES[d.platform].domains[0];
        const initial = first.find((row) => row.data.platform === d.platform);
        const continuing = job && !r.checkedThisRound;
        const previous = (continuing && r.revision ? r : initial)?.data;
        const checkpoint = previous?.checked_at
          ? `<p>${continuing && r.revision ? "上次進度" : "首輪記錄"}：${e(COVERAGE[previous.state])} · ${e(previous.checked_at)}${previous.links.length ? ` · <a href="${e(previous.links.at(-1))}" target="_blank" rel="noopener noreferrer">開上次已讀原文 ↗</a>` : ""}。由上次查閱時間補查新帖，保存今次實際查閱時間同結果。</p>`
          : round === 7 ? "<p>此來源未有首輪查閱時間。先完成同屆共用首查，再記錄補查。</p>" : "";
        return `<section class="panel" id="source-${d.platform}"><h2>${e(SOURCES[d.platform].label)} <span class="status">${continuing ? "本輪待查" : e(COVERAGE[d.state])}</span></h2>${checkpoint}<div class="actions"><a href="${e(searchUrl(d.platform, query))}" target="_blank" rel="noopener noreferrer">開來源搜尋 ↗</a>${homepage ? `<a href="https://${e(homepage)}/" target="_blank" rel="noopener noreferrer">開來源網站／登入 ↗</a>` : ""}</div>${d.state === "awaiting_login" ? '<p class="banner">需要你協助登入。請在原站完成登入後，按「我已登入，繼續查此來源」；呢個按鈕只改為搜尋中，唔代表已讀原文。</p>' : ""}<form class="coverage-form">${hidden(r)}<input type="hidden" name="platform" value="${d.platform}"><label>實際搜尋字詞<input name="query" maxlength="500" value="${e(query)}" required><span class="meta">修改字詞後先保存，再開上方搜尋連結。</span></label><label>進度<select name="state">${Object.entries(
          COVERAGE,
        )
          .map(([k, v]) => `<option value="${k}"${(continuing && r.revision && !["awaiting_login", "inaccessible"].includes(d.state) ? "searching" : d.state) === k ? " selected" : ""}>${v}</option>`)
          .join(
            "",
          )}</select></label><label>實際檢查時間（含時區，未知留空）<input name="checked_at" placeholder="例如：2026-11-12T14:30:00+08:00" value="${continuing ? "" : e(d.checked_at)}"></label><label>已讀原文連結（每行一條）<textarea name="links" rows="3">${e(d.links.join("\n"))}</textarea></label><label>結果／存取限制／登入需要<textarea name="notes" maxlength="4000" rows="3">${e(d.notes)}</textarea></label><div class="actions"><button>保存來源進度</button><button type="button" data-login="awaiting_login">請協助登入</button>${d.state === "awaiting_login" ? '<button type="button" data-login="searching">我已登入，繼續查此來源</button>' : ""}</div></form>${r.revision ? `<details><summary>此來源過往紀錄</summary><pre>${e(JSON.stringify(w.history(r.id), null, 2))}</pre></details>` : ""}</section>`;
      })
      .join("")}<p id="workflow-status" role="status"></p>`,
    baseScript +
      `const raceId=${JSON.stringify(raceId).replaceAll("<", "\\u003c")},year=${year};async function saveCoverage(form,state){const f=data(form);await post('/api/content/workflow/save',{id:f.id,expected_revision:Number(f.revision),kind:'coverage',data:{race_id:raceId,year,${round === 7 ? "round:7," : ""}platform:f.platform,state:state||f.state,query:f.query,checked_at:f.checked_at,links:f.links.split(/\\n/).map(v=>v.trim()).filter(Boolean),notes:f.notes}});location.reload();}for(const form of document.querySelectorAll('.coverage-form')){form.addEventListener('submit',e=>{e.preventDefault();submit(form.querySelector('button'),()=>saveCoverage(form));});for(const b of form.querySelectorAll('[data-login]'))b.addEventListener('click',()=>{if(b.dataset.login==='awaiting_login'&&!form.elements.notes.value.trim())form.elements.notes.value='需要營運者協助登入來源網站，登入後續查。';submit(b,()=>saveCoverage(form,b.dataset.login));});}`,
  );
}
const highlightLabels = { strength: "最大優點", limitation: "主要不足" };

function highlightFields(content, data) {
  const evidence = assessmentMaterials(content, data).filter((item) => item.review.decision === "keep");
  return Object.entries(highlightLabels).map(([key, label]) => {
    const item = data.highlights?.[key];
    return `<fieldset><legend>${label}</legend>
      <label>重點文字<textarea name="${key}-text" maxlength="500" rows="2">${e(item?.text)}</textarea></label>
      <label>支持主題<select name="${key}-topic"><option value="">請選擇</option>${TOPICS.map((topic) => `<option${topic === item?.topic ? " selected" : ""}>${e(topic)}</option>`).join("")}</select></label>
      <label>採用材料<select name="${key}-materials" multiple>${evidence.map((row) => `<option value="${e(row.id)}" data-topic="${e(TOPICS[topicKeys.indexOf(row.topic)])}"${item?.material_ids.includes(row.id) ? " selected" : ""}>${e(row.text.slice(0, 100))}</option>`).join("")}</select></label></fieldset>`;
  }).join("");
}

function previewRating(score) {
  if (score == null) return '<strong>未評</strong>';
  const label = `${score} 星，滿分 5 星`;
  const stars = "★".repeat(score) + "☆".repeat(5 - score);
  return `<strong role="img" aria-label="${e(label)}">${stars}</strong>`;
}

function neutralPreview(d, assessment) {
  const urls = [...new Set(d.sections.flatMap((s) => s.urls))];
  return `<article class="panel"><h2>${e(d.title)}</h2><p class="meta">跑手分享 · ${assessment ? e(assessment.group) : "無評分"}。個人自述不代表所有參賽者，未經逐項獨立核實。</p>${Object.entries(d.highlights ?? {}).map(([key, item]) => `<p><strong>${highlightLabels[key]}</strong> ${e(item.text)} · ${e(item.topic)}</p>`).join("")}${d.sections.map((s, i) => `<section><h3>${e(s.topic)}</h3>${assessment ? `<p>${previewRating(assessment.items[i].score)} · ${e(assessment.items[i].reason)}</p><p>${e(assessment.items[i].limitations)}</p><p>${assessment.items[i].urls.map((u) => `<a href="${e(u)}" rel="noopener noreferrer">評分來源</a>`).join(" · ")}</p>` : ""}<p style="white-space:pre-wrap">${e(s.body)}</p><p style="white-space:pre-wrap"><strong>觀察限制：</strong>${e(s.limitations)}</p><p>${s.urls.map((u) => `<a href="${e(u)}" target="_blank" rel="noopener noreferrer">來源${urls.indexOf(u) + 1} ↗</a>`).join(" · ") || "來源：未知／未有足夠材料"}</p></section>`).join("")}</article>`;
}
function publicationPreview(content, row, groupId) {
  if (row.status !== "confirmed") return "";
  const { race_id: raceId, year } = row.data;
  const race = content.catalog.find((entry) => entry.id === raceId && !entry.private);
  if (!race || Number(race.date.slice(0, 4)) !== year || !race.groups.length) return "";
  const selected = groupId ?? (race.groups.length === 1 ? race.groups[0].id : "");
  const form = `<form method="get" action="/website-copy"><input type="hidden" name="id" value="${e(row.id)}"><label>公開組別<select name="group" required><option value="">選擇組別</option>${race.groups.map((group) => `<option value="${e(group.id)}"${group.id === selected ? " selected" : ""}>${e(group.name)}</option>`).join("")}</select></label><button>比較公開版本</button></form>`;
  const result = (body) =>
    `<details class="panel"${selected ? " open" : ""}><summary>選稿及差異預覽</summary>${form}${body}</details>`;
  if (!selected) return result("");
  try {
    const { record, hash } = prepareRuntimeRecord(content, row.id, row.revision, selected);
    const current = runtimeTargets().find((target) => target.raceId === raceId);
    const changes = compareRuntimeCopy(record.public_copy, current?.copy);
    const labels = { body: "正文", limitations: "觀察限制", urls: "來源" };
    const lines = (value) => (Array.isArray(value) ? value.join("\n") : value) || "—";
    const comparison = changes
      .map(
        ({ topic, changes: fields }) =>
          `<details><summary>${e(topic)} · ${fields.map(({ key }) => labels[key]).join("、")}</summary>${fields.map(({ key, before, after }) => `<h3>${labels[key]}</h3><div class="grid"><div>現行<pre>${e(lines(before))}</pre></div><div>候選<pre>${e(lines(after))}</pre></div></div>`).join("")}</details>`,
      )
      .join("");
    return result(`<p>${current ? `現行第 ${current.copy.revision} 版 · ${e(race.groups.find(({ id }) => id === current.groupId)?.name ?? current.groupId)}` : "首次選稿"} → 候選第 ${row.revision} 版</p>${comparison || "<p>五個主題的內容相同。</p>"}<details><summary>選稿及驗收指令</summary><pre>npm run content:runtime -- select ${e(row.id)} ${row.revision} ${hash} --group ${e(record.group_id)}
npm run check:content -- --race ${e(raceId)} --year ${year} --group ${e(record.group_id)} --revision ${row.revision}</pre><p>營運者確認完整稿件、組別及雜湊後執行選稿。</p></details>`);
  } catch (error) {
    return result(`<p class="banner">${e(error.message)}</p>`);
  }
}
function scoredComparison(content, row, assessment) {
  const { race_id, year, group } = row.data;
  const race = content.catalog.find((item) => item.id === race_id);
  const groupRecord = race?.groups.find((item) => item.id === group || item.name === group);
  const legacy = ["hzmb-half-2025.json", "hk-marathon-2025.json"]
    .map((file) =>
      JSON.parse(
        readFileSync(new URL("../../content/race-experiences/" + file, import.meta.url), "utf8"),
      ),
    )
    .find(
      (item) =>
        item.raceId === race_id &&
        item.year === year &&
        groupRecord &&
        (item.groupId === groupRecord.id || item.group === groupRecord.name),
    );
  const selectedScore = selectedScoredCopies().find(
    (item) => item.raceId === race_id && item.year === year && item.groupId === groupRecord?.id,
  );
  const current =
    selectedScore ??
    runtimeTargets().find(
      (item) => item.raceId === race_id && item.year === year && item.groupId === groupRecord?.id,
    )?.copy ??
    legacy;
  const legacyKeys = ["course", "aid", "", "", "organization"];
  const currentAssessment = selectedScore?.assessment ??
          (legacy?.assessments
            ? {
                group,
                items: TOPICS.map((topic, i) => {
                  const value = legacy.assessments[legacyKeys[i]];
                  return {
                    score: value?.score,
                    reason: value?.comment,
                    limitations: value?.basis,
                    urls: [],
                  };
                }),
              }
            : null);
  const before = current ? neutralPreview(current, currentAssessment)
    : "<p>未有同屆同組的已接入稿件。</p>";
  const fields = (section, item) => ({
    正文: section?.body,
    分數: item ? item.score ?? "未評" : undefined,
    理由: item?.reason,
    觀察限制: [section?.limitations, item?.limitations].filter(Boolean).join("\n"),
    來源: [...new Set([...(section?.urls ?? []), ...(item?.urls ?? [])])].join("\n"),
  });
  const diff = (label, old, next) => old === next ? "" :
    `<h4>${e(label)}</h4><div class="grid"><div>現行<pre>${e(old ?? "—")}</pre></div><div>候選<pre>${e(next ?? "—")}</pre></div></div>`;
  const highlights = Object.entries(highlightLabels).map(([key, label]) => {
    const show = (item) => item && `${item.text} · ${item.topic}`;
    return diff(label, show(current?.highlights?.[key]), show(row.data.highlights?.[key]));
  }).join("");
  const changes = row.data.sections.map((section, index) => {
    const old = fields(current?.sections?.[index], currentAssessment?.items[index]);
    const next = fields(section, assessment.items[index]);
    const content = Object.keys(next).map((key) => diff(key, old[key], next[key])).join("");
    return content ? `<details><summary>${e(section.topic)}</summary>${content}</details>` : "";
  }).join("");
  return `<section class="panel"><h2>現行版與候選版</h2>${highlights}${changes}<div class="grid"><details><summary>現行版</summary>${before}</details><details id="website-saved-preview" open><summary>完整候選版</summary>${neutralPreview(row.data, assessment)}</details></div></section>`;
}
export function renderWebsite(
  content,
  token,
  { id, raceId, year, draftId, workspace = false, groupId },
) {
  const w = new Workflow(content);
  let r;
  if (id) {
    r = w.get(id);
    if (r.kind !== "website") throw Error("不是網站稿");
  } else {
    const race = w.race(raceId);
    r = {
      id: newWorkflowId("website"),
      kind: "website",
      revision: 0,
      status: "draft",
      data: {
        race_id: raceId,
        year,
        title: `${race.name}｜跑手分享五項重點`,
        draft_id: draftId || null,
        sections: TOPICS.map((topic) => ({
          topic,
          body: "未知。現有材料不足。",
          limitations: "未有足夠親身資料，不能評價整體表現。",
          urls: [],
        })),
      },
    };
  }
  const d = r.data;
  const analysis = d.assessment_id
    ? w.history(d.assessment_id).find((v) => v.revision === d.assessment_revision)
    : null;
  const assessment = analysis ? publicAssessment(analysis) : null;
  const draft = d.draft_id ? content.get(d.draft_id) : null;
  const coverage = w.coverage(d.race_id, d.year);
  let basisMessage = "";
  if (r.revision) {
    try {
      w.assertBasis(r);
    } catch (error) {
      basisMessage = `<p class="banner">${e(error.message)}</p>`;
    }
  }
  const panel = workspace ? workspacePanel(content, d.race_id, d.year) : { body: "", script: "" };
  const publicSelection =
    assessment && r.status === "confirmed"
      ? `<p><a class="button" href="/public-selection?kind=score&amp;id=${e(r.id)}">接入公開網站</a></p>`
      : "";
  return shell(
    "website",
    content.mode,
    token,
    `${panel.body}${publicSelection}${basisMessage}<h${workspace ? "2" : "1"}>網站稿版本及預覽</h${workspace ? "2" : "1"}><p>工作狀態：${r.status === "confirmed" ? "文字已確認" : "草稿／待覆核"}；公開標題請勿填入工作狀態。</p><p>五個主題固定保留。正文請用中性稱呼，不顯示人名、帳號名及機構／傳媒名；來源自動用編號顯示，原連結仍可識別作者。呢個介面唔會自動匿名化你輸入嘅正文。</p><p>${e(w.race(d.race_id).name)} · ${d.year} 年 · ${r.revision ? `第 ${r.revision} 版` : "未保存"}</p><p class="banner">研究覆蓋：${coverage.filter((c) => ["reviewed", "no_results"].includes(c.data.state)).length}/7 類完成。<a href="/research-progress?race=${e(d.race_id)}&year=${d.year}">查看未完成來源／登入需要</a></p>${draft ? `<details class="panel"><summary>參考草稿：${e(draft.title)} · 第 ${draft.revision} 版</summary><pre>${e(draft.body)}</pre><p>${e(draft.sources)}</p><p>${e(draft.scope)}</p></details>` : ""}${websiteChanges(w, r)}${
      assessment
        ? scoredComparison(content, r, assessment)
        : `${publicationPreview(content, r, groupId)}<details class="panel" id="website-saved-preview"><summary>預覽完整稿件</summary>${neutralPreview(d)}</details>`
    }
    <form id="website-form" class="panel">
      ${hidden(r)}
      <label>公開標題（不填候選／待覆核等內部狀態）<input name="title" maxlength="160" required value="${sanitizeHtmlText(d.title)}"></label>
      ${assessment ? highlightFields(content, d) : ""}
      ${d.sections.map(({ topic, body, limitations, urls }, i) => {
        const safeBody = sanitizeHtmlText(body);
        return `<fieldset>
          <legend>${sanitizeHtmlText(topic)}</legend>
          <label>正文（不足請標明未知）<textarea name="body${i}" maxlength="4000" rows="4" required>${safeBody}</textarea></label>
          <label>觀察限制<textarea name="limitations${i}" maxlength="2000" rows="2" required>${sanitizeHtmlText(limitations)}</textarea></label>
          <label>原文來源連結（每行一條）<textarea name="urls${i}" rows="2">${sanitizeHtmlText(urls.join("\n"))}</textarea></label>
        </fieldset>`;
      }).join("")}
      <button>保存新版本並預覽</button>
      <p class="meta">下方確認及匯出針對已保存版本。有未保存修改時會鎖定確認及匯出。</p>
    </form>${confirmation(w, r)}<p id="workflow-status" role="status"></p>${history(w, r)}`,
    baseScript +
      `const form=document.querySelector('#website-form');const basis=${JSON.stringify({ race_id: d.race_id, year: d.year, draft_id: d.draft_id, ...(d.assessment_id ? { assessment_id: d.assessment_id, assessment_revision: d.assessment_revision, group: d.group } : {}) }).replaceAll("<", "\\u003c")},topics=${JSON.stringify(TOPICS)};const keys=['strength','limitation'];for(const key of keys){const topic=form.elements[key+'-topic'],select=form.elements[key+'-materials'];if(!topic)continue;const filter=()=>{for(const option of select.options){option.disabled=option.dataset.topic!==topic.value;option.hidden=option.disabled;if(option.disabled)option.selected=false;}};topic.addEventListener('change',filter);filter();}form.addEventListener('submit',e=>{e.preventDefault();submit(form.querySelector('button'),async()=>{const f=data(form),fields=new FormData(form);const highlights=keys.some(key=>f[key+'-text']||f[key+'-topic'])?Object.fromEntries(keys.map(key=>[key,{text:f[key+'-text'],topic:f[key+'-topic'],material_ids:fields.getAll(key+'-materials')}])):null;const r=await post('/api/content/workflow/save',{id:f.id,expected_revision:Number(f.revision),kind:'website',data:{...basis,...(highlights?{highlights}:{}),title:f.title,sections:topics.map((topic,i)=>({topic,body:f['body'+i],limitations:f['limitations'+i],urls:f['urls'+i].split(/\\n/).map(v=>v.trim()).filter(Boolean)}))}});dirty=false;location.href='/website-copy?id='+encodeURIComponent(r.id);});});` +
      confirmScript +
      panel.script +
      handoffScript,
  ).replace("form-action 'none'", "form-action 'self'");
}
export function renderWebsiteIndex(content, token) {
  const w = new Workflow(content);
  return shell(
    "website",
    content.mode,
    token,
    `<h1>網站稿</h1><p>完整版本確認、預覽及匯出。發布須另行批准。</p><p><a href="/races">選擇賽事建立網站稿 →</a></p>${
      w
        .list("website")
        .map(
          (r) =>
            `<article class="panel"><h2><a href="/website-copy?id=${e(r.id)}">${e(r.data.title)}</a></h2><p>第 ${r.revision} 版 · ${(() => {
              try {
                w.assertBasis(r);
                return r.status === "confirmed" ? "文字已確認；上線狀態見版本摘要" : "待人工確認";
              } catch {
                return "依據已變，需重審";
              }
            })()} · ${e(r.updated_at)}</p><p><a href="/site-release?id=${e(r.id)}">版本及上線摘要／接入預覽／驗收紀錄</a></p></article>`,
        )
        .join("") || "<p>尚未有網站稿。</p>"
    }`,
  );
}

const handoffScript = `const handoff=document.querySelector('#export-handoff');if(handoff)handoff.addEventListener('click',()=>submit(handoff,async()=>{const b=await post('/api/content/workflow/handoff',{id:handoff.dataset.id,expected_revision:Number(handoff.dataset.revision)});const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(b,null,2)],{type:'application/json'}));a.download='website-handoff-'+b.manifest.source_website_id+'-v'+b.manifest.source_revision+'.json';a.click();URL.revokeObjectURL(a.href);status.textContent='已下載網站交接包，未寫入網站、未批准發布或部署。';handoff.disabled=false;}));`;
