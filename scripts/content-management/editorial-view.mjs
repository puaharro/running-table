import {
  editorialNavigation,
  editorialSteps,
  assessmentMaterials,
  scopedMaterials,
  topicKeys,
} from "./editorial-data.mjs";
import { EditorialJobs, jobStates, researchCoverage } from "./editorial-jobs.mjs";
import { Workflow, TOPICS, newWorkflowId } from "./workflow.mjs";
import { escapeHtml as e } from "./handoff.mjs";
import { shell } from "./views.mjs";
import { ReviewError } from "../threads/review-store.mjs";

const link = (path, params) => path + "?" + new URLSearchParams(params);
const client = String.raw`
const token = document.querySelector('meta[name=import-token]').content;
for (const form of document.querySelectorAll('form[data-command]')) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const fields = new FormData(form);
    const input = Object.fromEntries(fields);
    const button = event.submitter;
    if (button) button.disabled = true;
    try {
      if ('year' in input) input.year = Number(input.year);
      if ('expected_revision' in input) input.expected_revision = Number(input.expected_revision);
      if ('index' in input) input.index = Number(input.index);
      if (button?.name) input[button.name] = button.value;
      const command = form.dataset.command;
      let endpoint = '/api/content/editorial/' + command;
      let payload = input;
      if (command === 'prepare-materials') {
        endpoint = '/api/content/research/prepare-materials';
        payload = {material_ids:fields.getAll('material_ids')};
      }
      if (command === 'assessment') {
        endpoint = '/api/content/workflow/save';
        payload = {id:input.id,expected_revision:input.expected_revision,kind:'assessment',
          data:{race_id:input.race_id,year:input.year,group:input.group,
            items:[...form.querySelectorAll('fieldset')].map((item, i) => ({
              topic:item.dataset.topic,
              score:input['score'+i] ? Number(input['score'+i]) : null,
              body:input['body'+i],reason:input['reason'+i],limitations:input['limitations'+i],
              material_ids:fields.getAll('material'+i),
            }))}};
      }
      const response = await fetch(endpoint, {method:'POST',
        headers:{'Content-Type':'application/json','X-Import-Token':token},body:JSON.stringify(payload)});
      const result = await response.json();
      if (!response.ok) throw Error(result.error || '未能保存');
      if (command === 'copy') location.href = '/website-copy?id=' + encodeURIComponent(result.id);
      else if (command === 'prepare-materials') location.href = result.links[0].review_url;
      else if (command === 'start') location.href = '/editorial?step=' + result.step + '&job=' + result.id;
      else location.reload();
    } catch (error) {
      document.querySelector('#workflow-status').textContent = error.message;
      if (button) button.disabled = false;
    }
  });
}
const raceSelector = document.querySelector('#editorial-race');
raceSelector?.addEventListener('change', () => {
  const option = raceSelector.selectedOptions[0];
  const year = document.querySelector('#editorial-year');
  const groups = document.querySelector('#editorial-groups');
  if (year && option.dataset.year) year.value = option.dataset.year;
  if (groups) {
    groups.replaceChildren(...JSON.parse(option.dataset.groups || '[]')
      .map(name => Object.assign(document.createElement('option'), {value:name})));
    document.querySelector('#editorial-group').value = '';
  }
});
`;
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${e(value)}">`;
const submit = (command, fields, label) =>
  `<form data-command="${command}">${fields}<button>${label}</button></form>`;

function startForm(content, step, raceId) {
  const races = content.catalog.filter((race) => step !== "details" || !race.private);
  const scoped = step === "details" && raceId !== null;
  const first = scoped ? races.find((race) => race.id === raceId) : races[0];
  if (scoped && !first) throw new ReviewError(400, "請選擇已收錄賽事。");
  const groupOptions = (race) =>
    (race?.groups ?? []).map(({ name }) => `<option value="${e(name)}"></option>`).join("");
  return submit(
    "start",
    hidden("step", step) +
      (step === "scan"
        ? ""
        : `<label>賽事<select name="race_id" id="editorial-race" required>${races
            .map(
              (race) =>
                `<option value="${e(race.id)}"${scoped && race === first ? " selected" : ""} data-year="${race.year ?? Number(race.date.slice(0, 4))}" data-groups="${e(JSON.stringify(race.groups.map(({ name }) => name)))}">${e(race.name)}</option>`,
            )
            .join("")}</select></label>` +
          (step === "details"
            ? ""
            : `<label>屆次年份<input name="year" id="editorial-year" type="number" value="${first?.year ?? first?.date.slice(0, 4) ?? ""}" min="1900" max="2200" required></label>
    <label>組別<input name="group" id="editorial-group" list="editorial-groups" maxlength="120" required></label>
    <datalist id="editorial-groups">${groupOptions(first)}</datalist>`)),
    step === "details" ? "開啟更新工作" : "開啟工作",
  );
}

function assessmentForm(content, job) {
  const w = new Workflow(content);
  const { race_id, year, group } = job;
  const prior = w
    .list("assessment")
    .find(({ data }) => data.race_id === race_id && data.year === year && data.group === group);
  const rows = assessmentMaterials(content, job);
  const unlinked = rows.filter((row) => !row.review.dataset_id);
  const reviewForm = unlinked.length
    ? submit(
        "prepare-materials",
        unlinked
          .slice(0, 100)
          .map((row) => hidden("material_ids", row.id))
          .join(""),
        "開啟未連結材料嘅逐條覆核",
      )
    : "";
  const changed = prior ? w.changedAssessmentTopics(prior) : [];
  const form = `${reviewForm}<p>1 分代表有明顯問題，3 分代表一般，5 分代表突出。證據不足選「未評」。請喺評語記低支持同相反嘅觀察。</p>
  <form data-command="assessment">${hidden("id", prior?.id ?? newWorkflowId("assessment"))}
  ${hidden("expected_revision", prior?.revision ?? 0)}${hidden("race_id", race_id)}
  ${hidden("year", year)}${hidden("group", group)}
  ${TOPICS.map((topic, i) => {
    const item = prior?.data.items[i];
    return `<fieldset data-topic="${e(topic)}"><legend>${e(topic)}${changed.includes(topic) ? " · 需重審" : ""}</legend>
      <label>分數<select name="score${i}"><option value="">未評</option>${[1, 2, 3, 4, 5]
        .map((n) => `<option${item?.score === n ? " selected" : ""}>${n}</option>`)
        .join("")}</select></label>
      ${[
        ["body", "跑手分享正文"],
        ["reason", "評語及評分理由"],
        ["limitations", "觀察限制"],
      ]
        .map(
          ([key, label]) =>
            `<label>${label}<textarea name="${key}${i}" rows="3" maxlength="2000" required>${e(item?.[key] ?? "")}</textarea></label>`,
        )
        .join("")}
      ${
        rows
          .filter((row) => row.topic === topicKeys[i])
          .map(
            (row) =>
              `<label><input type="checkbox" name="material${i}" value="${e(row.id)}"${row.review.decision !== "keep" ? " disabled" : item?.material_ids.includes(row.id) ? " checked" : ""}> <a href="${e(row.url)}" target="_blank" rel="noopener noreferrer">${e([...row.text].slice(0, 160).join(""))}</a> · ${e(row.scope)} · ${{ keep: "保留", exclude: "已排除", pending: "待覆核" }[row.review.decision]}${row.review.dataset_id ? ` · <a href="/review/${e(row.review.dataset_id)}">查看逐條決定</a>` : ""}</label>`,
          )
          .join("") || "<p>未有同組同主題材料。</p>"
      }</fieldset>`;
  }).join("")}<button>保存五項分析</button></form>`;
  if (!prior) return form;

  return (
    form +
    (!changed.length
      ? submit(
          "copy",
          hidden("id", prior.id) + hidden("expected_revision", prior.revision),
          "建立網頁更新稿",
        )
      : `<p class="banner">材料已更新。請重審 ${e(changed.join("、"))}，再保存分析及建立網頁稿。</p>`)
  );
}

function researchState(job, coverage) {
  if (job.state === "complete") return "complete";
  if (coverage.some(({ data }) => data.state === "awaiting_login")) return "awaiting_login";
  if (
    coverage.length &&
    coverage.every(({ roundComplete }) => roundComplete)
  )
    return "complete";
  if (job.round && !coverage.some(({ checkedThisRound }) => checkedThisRound))
    return job.state;
  if (
    coverage.some(({ data }) => data.state !== "not_started") &&
    ["queued", "awaiting_login"].includes(job.state)
  )
    return "running";
  return job.state;
}

function jobPanel(content, job, service) {
  const race = content.catalog.find(({ id }) => id === job.race_id);
  const active = service.isActive(job);
  const scope = { race: job.race_id, year: job.year, group: job.group };
  const progress =
    job.step === "research" && race ? researchCoverage(new Workflow(content), job) : [];
  const state = researchState(job, progress);
  const versions = job.round ? service.history(job.id) : [];
  const next =
    !active
      ? ""
      : job.step === "research"
        ? `<a href="${e(link("/research-progress", { ...scope, ...(job.round && { job: job.id }) }))}">逐來源進度及登入</a> ·
    <a href="${e(link("/materials", scope))}">查看及匯入本屆材料</a>
    ${submit("start", hidden("step", "assessment") + hidden("race_id", job.race_id) + hidden("year", job.year) + hidden("group", job.group), "開啟五項分析")}`
      : job.step === "assessment"
        ? assessmentForm(content, job)
        : "";
  return `<section class="panel"><h2>${e([race?.name || editorialSteps[job.step], job.year, job.group, job.round ? `賽後第 ${job.round} 日` : null].filter(Boolean).join(" · "))}</h2>
    <p>${e(jobStates[state])} · <time datetime="${e(job.updated_at)}">${e(job.updated_at)}</time></p>
    ${active ? "" : '<p class="banner">已移出有效隊列，保留原有進度及紀錄。符合目前賽程嘅到期批次入庫後，可繼續同一工作。</p>'}
    ${job.race_end_date ? `<p>待辦依據嘅組別完結日 ${e(job.race_end_date)}</p>` : ""}
    ${job.note ? `<p>${e(job.note)}</p>` : ""}
    ${progress.length ? `<p>已完成 ${progress.filter(({ roundComplete }) => roundComplete).length}／${progress.length} 類來源</p>` : ""}
    ${job.items
      .map(
        (
          item,
          index,
        ) => `<article><h3>${e([item.race, item.group, item.field].filter(Boolean).join(" · "))}</h3>
      <div class="grid"><p>現值 <strong>${e(item.before || "—")}</strong></p><p>建議 <strong>${e(item.after || "—")}</strong></p></div>
      <p>${e(item.checked_at)} · <a href="${e(item.url)}" target="_blank" rel="noopener noreferrer">官方來源</a>
      · ${item.before === item.after ? "已核實相同" : item.decision === "accepted" ? "已接納，供內容更新" : item.decision === "rejected" ? "已退回" : "待確認"}</p>
      ${item.decision === "accepted" ? `<p><a href="${e(link("/public-selection", { id: job.id, index }))}">接入公開網站</a></p>` : ""}
      ${
        job.state === "review" && item.before !== item.after && !item.decision
          ? `<form data-command="decide">
      ${hidden("id", job.id)}${hidden("expected_revision", job.revision)}${hidden("index", index)}
      <button name="decision" value="accepted">接納</button> <button name="decision" value="rejected">退回</button></form>`
          : ""
      }</article>`,
      )
      .join("")}
    ${next}${versions.length ? `<details><summary>待辦版本及進度紀錄</summary><ul>${versions.map((entry) =>
      `<li>第 ${entry.revision} 版 · ${e(entry.race_end_date ?? "原有紀錄")} · ${e(jobStates[entry.state])}${entry.note ? `<p>${e(entry.note)}</p>` : ""}</li>`).join("")}</ul></details>` : ""}<details><summary>研究助手工作識別</summary><code>${e(job.id)}</code></details></section>`;
}

export function renderEditorial(content, token, params) {
  const step = params.get("step");
  const service = new EditorialJobs(content);
  const history = service.list({ includeInactive: true });
  const all = history.filter((job) => service.isActive(job));
  const archived = step === "research" ? history.filter((job) => !service.isActive(job)) : [];
  const selected = params.get("job") ? service.get(params.get("job")) : null;
  const workflow = new Workflow(content);
  const copies = workflow.list("website");
  const work = all.filter((job) => job.step === step);
  const displayState = (job) =>
    job.step === "research"
      ? researchState(job, researchCoverage(workflow, job))
      : job.state;
  const jobLink = (job) =>
    `<li><a href="${e(link("/editorial", { step: job.step, job: job.id }))}">${e(
      [
        content.catalog.find(({ id }) => id === job.race_id)?.name ?? editorialSteps[job.step],
        job.year,
        job.group,
        job.round ? `賽後第 ${job.round} 日` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    )}</a> · ${e(service.isActive(job) ? jobStates[displayState(job)] : "已移出有效隊列")}</li>`;
  const actions = editorialNavigation
    .map(({ href, label }) => `<a class="button" href="${e(href)}">${e(label)}</a>`)
    .join(" ");
  const reviews = (rows) =>
    rows
      .map(
        (row) =>
          `<li><a href="/website-copy?id=${e(row.id)}">${e(row.data.title)}</a> · ${row.data.year} ${e(row.data.group ?? "")} · 第 ${row.revision} 版</li>`,
      )
      .join("");
  const confirmed = copies.filter((copy) => copy.status === "confirmed" && copy.data.assessment_id);
  const waiting = copies.filter((copy) => {
    if (copy.status === "draft") return true;
    try {
      workflow.assertBasis(copy);
      return false;
    } catch {
      return true;
    }
  });
  const needsAction = all.filter((job) => {
    const state = displayState(job);
    return ["review", "awaiting_login"].includes(state) || (job.round && state !== "complete");
  });
  const tools = {
    scan: '<p><a href="/race-monitoring">賽事待跟進</a> · <a href="/race-editor">新增私人賽事</a> · <a href="/materials#registration-review">報名覆核</a></p>',
    details:
      '<p><a href="/races">賽事資料</a> · <a href="/drafts?kind=race-data">詳細資料更新草稿</a></p>',
    research: '<p><a href="/materials">私人材料庫</a></p>',
    assessment: "",
    review:
      '<p><a href="/proposals">研究建議覆核</a> · <a href="/website-copies">全部網站稿及交接紀錄</a></p>',
  };
  return shell(
    step ?? "editorial",
    content.mode,
    token,
    Object.hasOwn(editorialSteps, step)
      ? `<h1>${step === "details" ? "賽事資料更新工作" : e(editorialSteps[step])}</h1>${tools[step]}
       ${
         step === "review"
           ? `<h2>待人工審核</h2><ul>${reviews(waiting) || "<li>暫時未有待審稿件。</li>"}</ul>
       <h2>已確認網頁稿</h2><ul>${confirmed.map((row) => `<li><a href="/website-copy?id=${e(row.id)}">${e(row.data.title)}</a> · ${row.data.year} ${e(row.data.group)} · <a href="${e(link("/public-selection", { kind: "score", id: row.id }))}">接入公開網站</a></li>`).join("") || "<li>暫時未有已確認五項評分稿。</li>"}</ul>`
           : selected?.step === step
             ? jobPanel(content, selected, service)
             : `<section class="panel">${startForm(content, step, params.get("race"))}</section>
       <h2${step === "scan" ? ' id="scan-work-history"' : ""}>工作紀錄</h2><ul>${work.map(jobLink).join("") || "<li>暫時未有工作。</li>"}</ul>${archived.length ? `<details><summary>已移出有效隊列嘅賽後待辦</summary><ul>${archived.map(jobLink).join("")}</ul></details>` : ""}<p><a href="/agent-tools">研究助手連線及操作</a></p>`
       }`
      : `<h1>內容管理</h1><section class="actions">${actions}</section><section class="panel"><h2>需要我處理</h2><ul>${needsAction.map(jobLink).join("")}${reviews(waiting) || ""}</ul>${!waiting.length && !needsAction.length ? "<p>暫時未有待辦。</p>" : ""}</section><p><a href="/drafts">評論草稿</a> · <a href="/agent-tools">研究助手</a></p>`,
    client,
  );
}
