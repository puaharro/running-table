import { fields } from "../content-management/registration-review.mjs";
import { catalogTarget, observedValue, sameValue } from "./scan.mjs";

const calendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Hong_Kong",
  dateStyle: "short",
});
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Hong_Kong",
  hour: "2-digit",
  minute: "2-digit",
});
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/;
const dayMs = 86_400_000;
export const hongKongDay = (time) => calendar.format(time);

function calendarDay(value) {
  if (typeof value !== "string") return "";
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  if (dateOnly.test(value)) return new Date(time).toISOString().startsWith(value) ? value : "";
  return timestamp.test(value) ? hongKongDay(time) : "";
}

function within(date, today, days) {
  const remaining = Date.parse(date) - Date.parse(today);
  return remaining >= 0 && remaining <= days * dayMs;
}

const reviewStates = new Set(["unverified", "conflict", "change"]);
const publishIssues = new Set([
  "pending",
  "closed",
  "not-adopted",
  "conflict",
  "branch-needs-review",
  "refresh-main",
  "unmatched",
  "manual",
]);
const waiting = new Set(["linked", "existing-review"]);
const arrangements = new Set([
  "course",
  "logistics",
  "distanceKm",
  "limit",
  "startTime",
  "venue",
  "transport",
]);

export const hasPublicationIssue = (publication) => publishIssues.has(publication?.state);

export function isDueToday({ decision, publication, newEvidence }, today) {
  if (waiting.has(publication?.state)) return false;
  if (hasPublicationIssue(publication)) return true;
  const reviewDay = calendarDay(decision?.reviewAt);
  return !reviewDay || reviewDay <= today || Boolean(newEvidence);
}

export function reviewStatus(decision, today) {
  const date = calendarDay(decision?.reviewAt);
  return date === today ? "今日到期" : date && date < today ? "已逾期" : "";
}

export function verifiedDeadlines(records, catalog, matches) {
  const deadlines = new Map();
  for (const row of records) {
    if (
      row.field !== "registrationClosesAt" ||
      !row.channelId ||
      !["change", "same"].includes(row.status) ||
      !calendarDay(row.candidate) ||
      !row.evidence.some(({ value }) => sameValue(value, row.candidate))
    )
      continue;
    const editionId = matches.get(row.editionId) ?? row.editionId;
    const channel = catalogTarget(catalog, { ...row, editionId });
    if (channel && sameValue(row.previous, observedValue(channel, row.field)))
      deadlines.set(JSON.stringify([editionId, row.groupId, row.channelId]), row.candidate);
  }
  return deadlines;
}

function applicableDeadline(row, race, deadlines, today) {
  if (!race || (!row.channelId && !Object.hasOwn(fields, row.field))) return null;
  const options = [];
  for (const group of race.groups) {
    if (row.groupId && group.id !== row.groupId) continue;
    for (const channel of group.channels ?? []) {
      if (row.channelId && channel.id !== row.channelId) continue;
      const verified = deadlines.get(JSON.stringify([race.id, group.id, channel.id]));
      const value =
        verified ??
        (Number.isFinite(Date.parse(channel.registrationVerifiedAt))
          ? observedValue(channel, "registrationClosesAt")
          : null);
      const date = calendarDay(value);
      if (within(date, today, 7)) options.push({ date, value, channel });
    }
  }
  return options.sort(
    (a, b) => a.date.localeCompare(b.date) || Date.parse(a.value) - Date.parse(b.value),
  )[0];
}

export function todayPriority(item, race, deadlines, today) {
  const { row, decision, publication, newEvidence } = item;
  const raceDate = calendarDay(
    race?.groups.find(({ id }) => id === row.groupId)?.date ?? race?.date,
  );
  const reviewDay = calendarDay(decision?.reviewAt);
  const different =
    (row.status === "change" || row.status === "conflict") && row.evidence.length > 0;
  if (
    different &&
    !row.groupId &&
    !row.channelId &&
    (row.field === "schedule" ||
      (row.field === "status" &&
        (["cancelled", "postponed"].includes(row.previous) ||
          row.evidence.some(
            ({ value, quote }) =>
              ["cancelled", "postponed"].includes(value) || /\bEventRescheduled\b/.test(quote),
          ))))
  ) {
    return {
      rank: 1,
      date: calendarDay(row.candidate) || raceDate || reviewDay,
      label: "官方賽期或狀態有變",
    };
  }
  if (reviewStates.has(row.status) || hasPublicationIssue(publication)) {
    const deadline = applicableDeadline(row, race, deadlines, today);
    if (deadline) {
      const { date, value, channel } = deadline;
      const time = dateOnly.test(value) ? "" : " " + clock.format(Date.parse(value));
      return { rank: 2, date, label: channel.name + " · " + date + time + " 截止（香港時間）" };
    }
  }
  if (
    race?.verification === "verified" &&
    within(raceDate, today, 14) &&
    (((row.field.startsWith("course.") || arrangements.has(row.field)) &&
      (different || newEvidence)) ||
      (row.field.startsWith("document.") &&
        (newEvidence || (!decision && row.priorDigest)) &&
        row.status === "unverified" &&
        row.sources.some(({ status }) => status === "read")))
  ) {
    return { rank: 3, date: raceDate, label: "賽前路線或重要安排" };
  }
  const due = reviewDay && reviewDay <= today;
  return { rank: due ? 4 : 5, date: due ? reviewDay : raceDate || reviewDay };
}
