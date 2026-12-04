import { monitoringLabel, monitoringSummary } from "../race-monitoring/view.mjs";
import { observedValue } from "../race-monitoring/scan.mjs";
import { escapeHtml as e } from "./handoff.mjs";
import { fields } from "./registration-review.mjs";
import { timedLapLabel } from "../../src/lib/timed-lap.mjs";
import { safeLink, shell } from "./views.mjs";

const localTime = new Intl.DateTimeFormat("sv-SE", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Hong_Kong",
});
const labels = {
  scheduled: "如期舉行",
  postponed: "延期",
  cancelled: "取消",
  completed: "已完成",
  open: "接受報名",
  upcoming: "尚未開放",
  full: "額滿",
  closed: "已截止",
  waitlist: "候補",
  unknown: "未核實",
};
const monitoredFields = {
  ...fields,
  status: "名額狀態",
  registrationClosesAt: "報名截止",
  schedule: "賽期",
  date: "賽事日期",
  "course.map": "路線圖",
  "course.elevation": "高低圖",
  "course.start": "起點",
  "course.finish": "終點",
  "course.assembly": "集合區",
  "course.aid": "補給",
  "course.medical": "醫療",
};

function displayTime(value, empty = "未列明") {
  if (!value) return empty;
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value)) return value;
  const time = Date.parse(value);
  return Number.isFinite(time) ? localTime.format(time) : empty;
}

function externalLink(value, label) {
  const url = safeLink(value);
  return url
    ? `<a href="${e(url)}" target="_blank" rel="noopener noreferrer">${e(label)} ↗</a>`
    : "";
}

function followUp(row, monitoringHref) {
  const field =
    row.field === "status" && !row.channelId && !row.groupId
      ? "賽事狀態"
      : (monitoredFields[row.field] ??
        (row.field.startsWith("document.") ? "官方附件" : row.field));
  const scope = [row.groupName || row.groupId, row.channelName || row.channelId].filter(Boolean);
  const href = monitoringHref + "#" + encodeURIComponent(row.key);
  return `<li><a href="${e(href)}">${e([...scope, field].join(" · "))}</a>
    <span class="status pending">${e(monitoringLabel(row))}</span></li>`;
}

function registrationChannel(channel, followUps, monitoringHref) {
  const name = channel.name || "未命名渠道";
  const fee =
    typeof channel.price === "number" ? `${channel.currency ?? "HKD"} ${channel.price}` : "未列明";
  return `<div class="race-detail-channel">
    <div class="race-detail-channel-heading"><h4>${e(name)}</h4><span class="status">紀錄狀態 · ${e(labels[channel.status] ?? "未核實")}</span></div>
    <dl class="race-detail-terms">
      <div><dt>報名截止</dt><dd>${e(displayTime(observedValue(channel, "registrationClosesAt")))}</dd></div>
      <div><dt>報名費</dt><dd>${e(fee)}</dd></div>
      <div><dt>上次核對</dt><dd>${e(displayTime(channel.registrationVerifiedAt, "未記錄"))}</dd></div>
    </dl>
    ${channel.eligibility ? `<p><strong>參賽資格</strong> ${e(channel.eligibility)}</p>` : ""}
    ${channel.registrationNote ? `<p class="meta">${e(channel.registrationNote)}</p>` : ""}
    ${externalLink(channel.registrationUrl, "查看渠道入口")}
    ${followUps.length ? `<ul class="race-detail-items">${followUps.map((row) => followUp(row, monitoringHref)).join("")}</ul>` : ""}
  </div>`;
}

export function renderRaceDetail(content, token, race) {
  const params = new URLSearchParams({ race: race.id });
  const year = race.year ?? Number(race.date.slice(0, 4));
  const monitoringHref = "/race-monitoring?view=all&" + params;
  const workspace = "/race-workspace?" + new URLSearchParams({ race: race.id, year });
  const pending = monitoringSummary(content).get(race.id) ?? [];
  const pendingByGroup = Map.groupBy(pending, (row) => row.groupId);
  const editionStatus = race.private
    ? race.content_status === "confirmed"
      ? "私人賽事 · 已確認"
      : "私人賽事 · 待確認"
    : labels[race.status];
  const dates =
    race.date && race.endDate && race.endDate !== race.date
      ? race.date + " 至 " + race.endDate
      : race.date || "日期未定";
  const groups = race.groups.map((group, index) => ({
    group,
    anchor: "registration-group-" + (index + 1),
    rows: Map.groupBy(pendingByGroup.get(group.id) ?? [], (row) => row.channelId),
  }));
  const groupLinks = groups
    .map(
      ({ group, anchor }) =>
        `<li><a href="#${anchor}">${e(group.name)}</a>
      <span class="meta">${group.timedLap ? e(timedLapLabel(group.timedLap)) + " · " : group.distanceKm != null ? e(group.distanceKm) + " 公里 · " : ""}${group.channels?.length ?? 0} 個報名渠道</span></li>`,
    )
    .join("");
  const registration = groups
    .map(
      ({ group, anchor, rows }) =>
        `<section class="panel race-detail-group" id="${anchor}">
      <h3>${e(group.name)}</h3>
      ${group.timedLap ? `<dl><div><dt>賽制</dt><dd>${e(timedLapLabel(group.timedLap))}</dd></div><div><dt>全程距離（公里）</dt><dd></dd></div></dl>` : ""}
      ${group.startTime ? `<p class="meta">起跑時間 · ${e(displayTime(group.startTime))}</p>` : ""}
      ${
        group.channels?.length
          ? `<div class="grid race-detail-channels">${group.channels
              .map((channel) =>
                registrationChannel(channel, rows.get(channel.id) ?? [], monitoringHref),
              )
              .join("")}</div>`
          : "<p>呢個組別未有報名渠道資料。</p>"
      }
    </section>`,
    )
    .join("");
  const body = `<div class="race-detail">
    <p class="meta race-detail-crumb"><a href="/races">賽事資料</a> / 賽事詳細</p>
    <header class="race-detail-header">
      <div><h1>${e(race.name)}</h1>
        <p class="actions">${[dates, race.venue, editionStatus]
          .filter(Boolean)
          .map((value) => `<span>${e(value)}</span>`)
          .join("")}</p>
        <p class="meta">最近核對 ${e(displayTime(race.verifiedAt, "未記錄"))}${race.verifiedAt ? "（香港時間）" : ""}</p>
      </div>
      <div class="actions">${externalLink(race.sourceUrl, "官方資料")}${
        race.private
          ? `<a href="/race-editor?id=${encodeURIComponent(race.id)}">編輯私人賽事</a>`
          : `<a class="button" href="/editorial?step=details&amp;race=${encodeURIComponent(race.id)}">開啟本屆更新工作</a>`
      }</div>
    </header>
    <nav class="actions race-detail-nav" aria-label="賽事詳細分區">
      <a href="#race-overview">總覽</a><a href="#race-registration">報名</a><a href="#race-follow-ups">待覆核${pending.length ? "（" + pending.length + "）" : ""}</a>
      <a href="${e(workspace)}">研究與網站稿</a>
    </nav>
    <div class="race-detail-overview">
      <section class="panel" id="race-follow-ups" aria-labelledby="race-follow-up-title">
        <h2 id="race-follow-up-title">本屆待覆核${pending.length ? "（" + pending.length + "）" : ""}</h2>
        ${pending.length ? `<ul class="race-detail-items">${pending.map((row) => followUp(row, monitoringHref)).join("")}</ul>` : "<p>暫無已同步嘅待覆核欄位。</p>"}
        <a href="${e(monitoringHref)}">查看本屆巡查及歷史</a>
      </section>
      <section class="panel" id="race-overview" aria-labelledby="race-overview-title">
        <h2 id="race-overview-title">本屆組別</h2>
        ${race.summary ? `<p>${e(race.summary)}</p>` : ""}
        ${groups.length ? `<ul class="race-detail-items">${groupLinks}</ul>` : "<p>未有組別資料。</p>"}
      </section>
    </div>
    <section id="race-registration" aria-labelledby="race-registration-title">
      <h2 id="race-registration-title">報名資料</h2>
      <p class="meta">按組別及渠道顯示 · 時間以香港時間顯示</p>
      ${registration || "<p>未有報名資料。</p>"}
      ${race.enquiryLinks?.length ? `<section class="panel" aria-label="其他報名及查詢">
        <h3>其他報名及查詢</h3>
        <ul class="race-detail-items">${race.enquiryLinks
          .map(({ title, url, description }) => `<li>${externalLink(url, title)}
            <span class="meta">${e(description)}</span></li>`)
          .join("")}</ul>
      </section>` : ""}
    </section>
  </div>`;
  return shell("races", content.mode, token, body, "", detailStyles);
}

const detailStyles = `
.race-detail h1, .race-detail h2, .race-detail h3, .race-detail h4 { line-height: 1.35; overflow-wrap: anywhere }
.race-detail h2, .race-detail h3, .race-detail h4, .race-detail p { margin: 0 }
.race-detail .race-detail-crumb { margin-bottom: 14px }
.race-detail-header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 10px 18px; align-items: flex-start }
.race-detail-header p + p { margin-top: 5px }
.race-detail-nav { margin: 18px 0 4px; padding-bottom: 10px; border-bottom: 1px solid #d9e2db }
.race-detail-nav a { display: inline-flex; align-items: center; min-height: 44px; padding: 0 9px; font-weight: 600; text-underline-offset: 4px }
.race-detail-overview { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, .64fr); gap: 16px; align-items: start; margin: 16px 0 24px }
.race-detail-overview > .panel { margin: 0; min-width: 0 }
.race-detail-overview h2 + p { margin-top: 8px }
.race-detail-overview h2 + p + a { display: inline-block; margin-top: 9px }
.race-detail #race-overview { grid-column: 1; grid-row: 1 }
.race-detail #race-follow-ups { grid-column: 2; grid-row: 1 }
.race-detail [id] { scroll-margin-top: 18px }
.race-detail .panel:target { outline: 2px solid #166746; outline-offset: 2px }
.race-detail-items { list-style: none; margin: 8px 0; padding: 0 }
.race-detail-items li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 3px 12px; padding: 9px 0; border-bottom: 1px solid #e2e8e2 }
.race-detail-items li:last-child { border-bottom: 0 }
.race-detail-items a { overflow-wrap: anywhere; min-width: 0 }
.race-detail-channels { margin-top: 12px }
.race-detail-channel { border: 1px solid #d9e2db; border-radius: 8px; padding: 14px; min-width: 0 }
.race-detail-channel-heading { display: flex; align-items: baseline; flex-wrap: wrap; gap: 5px 10px }
.race-detail-channel h4 { font-size: 16px }
.race-detail-terms { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px 12px; margin: 10px 0 }
.race-detail-terms dt { color: #53655c; font-size: 14px }
.race-detail-terms dd { margin: 0; overflow-wrap: anywhere }
.race-detail-channel p { margin: 6px 0 }
@media(max-width: 650px) {
  .race-detail-overview { display: flex; flex-direction: column }
  .race-detail-overview > .panel { width: 100% }
}
`;
