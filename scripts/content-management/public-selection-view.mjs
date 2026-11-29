import { escapeHtml as e } from "./handoff.mjs";
import { shell } from "./views.mjs";

const client = String.raw`
const form = document.querySelector('#public-selection');
const status = document.querySelector('#workflow-status');
const result = document.querySelector('#public-preview');
const approve = document.querySelector('#apply-public-selection');
const token = document.querySelector('meta[name="import-token"]').content;
let hash;
form.addEventListener('input', () => { hash = undefined; approve.disabled = true; result.textContent = ''; });
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const applying = event.submitter === approve;
  const fields = new FormData(form);
  const input = { id: fields.get('id'), revision: Number(fields.get('revision')) };
  try {
    if (fields.has('index')) { input.index = Number(fields.get('index')); input.extra = fields.getAll('extra').map(Number); }
    if (fields.get('listing')?.trim()) input.listing = JSON.parse(fields.get('listing'));
    if (applying) input.approval = hash;
    const response = await fetch('/api/content/public-selection/' + form.dataset.kind, {
      method:'POST',headers:{'Content-Type':'application/json','X-Import-Token':token},
      body:JSON.stringify(input)
    });
    const payload = await response.json();
    if (!response.ok) throw Error(payload.error || '接入失敗');
    result.textContent = JSON.stringify(payload.record || {changes:payload.changes,race:payload.race}, null, 2);
    hash = payload.hash;
    approve.disabled = payload.applied;
    status.textContent = payload.applied ? '已更新公開網站來源。請按授權流程驗收及部署。' : '已準備指定版本，請核對完整資料。';
  } catch (error) {
    status.textContent = error.message;
  }
});
`;

export function renderPublicSelection(
  content,
  token,
  { kind, id, revision, index, title, newRace = false, related = [] },
) {
  return shell(
    kind === "score" ? "review" : kind,
    content.mode,
    token,
    `<h1>接入公開網站</h1><p>${e(title)} · 第 ${e(revision)} 版</p>
      <form id="public-selection" data-kind="${e(kind)}" class="panel">
        <input type="hidden" name="id" value="${e(id)}">
        <input type="hidden" name="revision" value="${e(revision)}">
        ${index !== undefined ? `<input type="hidden" name="index" value="${e(index)}">` : ""}
        ${related.length ? `<fieldset><legend>一併接入同場已接納欄位</legend>${related.map((item) => `<label><input type="checkbox" name="extra" value="${item.index}"> ${e([item.group, item.field, item.after].filter(Boolean).join(" · "))}</label>`).join("")}</fieldset>` : ""}
        ${newRace ? '<label>完整公開賽事資料（JSON）<textarea name="listing" rows="12" required></textarea></label>' : ""}
        <button>預覽本次接入</button>
        <button id="apply-public-selection" disabled>確認並更新公開網站來源</button>
      </form><p id="workflow-status" role="status"></p><pre id="public-preview" class="panel"></pre>`,
    client,
  );
}
