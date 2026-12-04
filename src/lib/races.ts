import {
  channelTypeLabels,
  countries,
  distanceOptions,
  registrationLabels,
  regions,
  type Filters,
  type Race,
  type RaceGroup,
  type RegistrationChannel,
  type ChannelType,
  type RegistrationStatus,
} from "./types";
import { normalizeRaceSearch, raceSearchText } from "./race-search";
import { englishDistance } from "./english-races";
import { timedLapLabel } from "./timed-lap.mjs";
import { registrationSoldOutSource } from "./registration-sold-out.mjs";
import {
  registrationClosingTime as closingTime,
  registrationVerificationIsCurrent,
} from "./registration-availability.mjs";

export const defaultFilters: Filters = {
  q: "",
  family: false,
  youth: false,
  themed: false,
  month: "",
  from: "",
  to: "",
  distances: [],
  min: "",
  max: "",
  countries: [],
  regions: [],
  sports: [],
  statuses: [],
  channels: [],
  view: "upcoming",
  sort: "date",
};
const hongKongDayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Hong_Kong",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export function hongKongToday(now = new Date()) {
  return hongKongDayFormatter.format(now);
}
export function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
export function displayDate(date: string, options?: Intl.DateTimeFormatOptions) {
  // Render date-only values with fixed Hong Kong labels. Runtime ICU versions
  // disagree on weekday names and punctuation, which can break hydration.
  const fields = { month: "long", day: "numeric", ...options };
  const [year, month, day] = date.split("-").map(Number);
  const padded = (value: number, style: string) =>
    style === "2-digit" ? String(value).padStart(2, "0") : String(value);
  let label = "";
  if (fields.year) label += `${fields.year === "2-digit" ? String(year).slice(-2) : year}年`;
  if (fields.month) label += `${padded(month, fields.month)}月`;
  if (fields.day) label += `${padded(day, fields.day)}日`;
  if (fields.weekday) {
    const weekday = "日一二三四五六"[new Date(`${date}T12:00:00Z`).getUTCDay()];
    label += `${fields.weekday === "long" ? "星期" : fields.weekday === "narrow" ? "" : "週"}${weekday}`;
  }
  return label;
}
export function distanceLabel(km: number) {
  return Math.abs(km - 21.0975) < 0.1 ? "半馬" : Math.abs(km - 42.195) < 0.1 ? "全馬" : `${km}K`;
}
export function groupDistanceLabel(group: RaceGroup, english = false) {
  if (group.timedLap) return timedLapLabel(group.timedLap, english);
  return group.distanceKm === null ? "" : (english ? englishDistance : distanceLabel)(group.distanceKm);
}

export function compareGroupDistances(a: RaceGroup, b: RaceGroup, ascending: boolean) {
  return (
    Number(a.distanceKm === null) - Number(b.distanceKm === null) ||
    ((a.distanceKm ?? 0) - (b.distanceKm ?? 0)) * (ascending ? 1 : -1)
  );
}
export type Clock = string | Date;
export function clockTime(now: Clock) {
  return now instanceof Date ? now : new Date(now.length === 10 ? `${now}T00:00:00+08:00` : now);
}
export function formatTimestamp(value: string) {
  const parts = new Intl.DateTimeFormat("zh-HK", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)!.value;
  // ICU versions use different literal spaces; keep SSR and browser text identical.
  return `${part("day")}/${part("month")}/${part("year")} ${part("hour")}:${part("minute")}`;
}
export function registrationIsStale(race: Race, group: RegistrationChannel, now: Clock) {
  if (race.verification === "demo") return false;
  const timestamp = clockTime(now).getTime();
  if (!registrationVerificationIsCurrent(group, timestamp)) return true;
  return (
    group.status !== "open" && timestamp - Date.parse(group.registrationVerifiedAt!) > 72 * 3600000
  );
}
export function channelStatus(
  race: Race,
  raceGroup: RaceGroup,
  group: RegistrationChannel,
  now: Clock,
): RegistrationStatus {
  const current = clockTime(now),
    today = hongKongToday(current);
  if (
    race.status === "cancelled" ||
    race.status === "completed" ||
    (raceGroup.endDate ?? raceGroup.date) < today
  )
    return "closed";
  if (race.status === "postponed") return "unknown";
  if (current.getTime() >= closingTime(group)) return "closed";
  if (group.status === "unknown") return "unknown";
  if (group.registrationOpensAt && current.getTime() < Date.parse(group.registrationOpensAt))
    return "upcoming";
  if (group.status === "full" && race.verification !== "demo")
    return registrationSoldOutSource(race, group, current.getTime()) ? "full" : "unknown";
  if (registrationIsStale(race, group, current)) return "unknown";
  if (group.registrationStart && group.registrationStart > today) return "upcoming";
  if (
    group.status === "upcoming" &&
    (group.registrationOpensAt
      ? current.getTime() >= Date.parse(group.registrationOpensAt)
      : group.registrationStart && group.registrationStart <= today)
  )
    return "unknown";
  return group.status;
}
function aggregateStatus(statuses: RegistrationStatus[]): RegistrationStatus {
  return (
    (["open", "unknown", "waitlist", "upcoming", "full", "closed"] as const).find((status) =>
      statuses.includes(status),
    ) ?? "unknown"
  );
}
export function groupStatus(race: Race, group: RaceGroup, now: Clock): RegistrationStatus {
  return aggregateStatus(group.channels.map((channel) => channelStatus(race, group, channel, now)));
}
export function registrationCountdown(race: Race, groups: RaceGroup[], now: Clock) {
  const current = clockTime(now).getTime();
  if (!Number.isFinite(current)) return null;
  const entry = groups
    .flatMap((group) => group.channels.map((channel) => ({ group, channel })))
    .filter(({ group, channel }) => channelStatus(race, group, channel, now) === "open")
    .filter(({ channel }) => Number.isFinite(closingTime(channel)))
    .sort((a, b) => closingTime(a.channel) - closingTime(b.channel))[0];
  if (!entry) return null;
  const { group, channel } = entry;
  const remaining = closingTime(channel) - current;
  if (remaining <= 0) return null;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const label =
    remaining >= day
      ? `尚餘 ${Math.floor(remaining / day)} 日截止`
      : remaining >= hour
        ? `尚餘 ${Math.floor(remaining / hour)} 小時截止`
        : remaining >= minute
          ? `尚餘 ${Math.floor(remaining / minute)} 分鐘截止`
          : "不足 1 分鐘截止";
  return {
    label,
    urgent: remaining < day,
    deadline: channel.registrationClosesAt ?? channel.deadline!,
    channelId: channel.id,
    channelName: channel.name,
    groupName: group.name,
  };
}
export function statusSummary(
  race: Race,
  groups: RaceGroup[],
  now: Clock,
): { key: RegistrationStatus; label: string } {
  const today = hongKongToday(clockTime(now));
  if (race.status === "cancelled") return { key: "closed", label: "賽事取消" };
  if (race.status === "postponed") return { key: "unknown", label: "賽事延期" };
  if (race.status === "completed" || race.endDate < today)
    return { key: "closed", label: "已完成" };
  const entries = groups.flatMap((group) => group.channels.map((channel) => ({ group, channel })));
  const statuses = [
    ...new Set(entries.map(({ group, channel }) => channelStatus(race, group, channel, now))),
  ];
  if (statuses.includes("open"))
    return { key: "open", label: statuses.length > 1 ? "部分渠道接受申請" : "所列渠道接受申請" };
  const key = aggregateStatus(statuses);
  const ballot =
    entries.length > 0 && entries.every(({ channel }) => channel.registrationMethod === "公眾抽籤");
  return {
    key,
    label:
      ballot && key === "closed"
        ? "公眾抽籤已截止"
        : key === "closed"
          ? "所列渠道已截止"
          : registrationLabels[key],
  };
}
export function distanceMatches(km: number | null, selection: string[]) {
  if (!selection.length) return true;
  if (km === null) return false;
  const label = distanceLabel(km);
  return (
    selection.includes(label) ||
    (selection.includes("其他") && !["5K", "10K", "半馬", "全馬"].includes(label))
  );
}
export function groupRegion(race: Race, group: RaceGroup) {
  return group.region === undefined ? race.region : group.region;
}
export function filterError(f: Filters) {
  if ((f.from && !validDate(f.from)) || (f.to && !validDate(f.to))) return "請輸入有效的日期。";
  for (const value of [f.min, f.max])
    if (value && (!Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 1000))
      return "距離請輸入 0 至 1000 公里。";
  if (f.from && f.to && f.from > f.to) return "開始日期不得晚於結束日期。";
  if (f.min && f.max && Number(f.min) > Number(f.max)) return "最短距離不得大於最長距離。";
  return "";
}
export function individualCharityEntryClosed(race: Race, now: Clock) {
  const closesAt = race.charityEntry?.individualClosesAt;
  return !!closesAt && clockTime(now).getTime() >= Date.parse(closesAt);
}

export function selectRaces(races: Race[], f: Filters, now: Clock) {
  const today = hongKongToday(clockTime(now));
  if (filterError(f)) return [];
  const q = normalizeRaceSearch(f.q);
  const result = races.flatMap((race) => {
    if (f.view === "upcoming" && race.endDate < today) return [];
    if (f.view === "past" && race.endDate >= today) return [];
    if (f.themed && !race.tags.includes("主題跑")) return [];
    if (f.countries.length && !f.countries.includes(race.country ?? "香港")) return [];
    if (f.sports.length && !f.sports.includes(race.sport)) return [];
    const raceMatchesQuery = !q || normalizeRaceSearch(raceSearchText(race)).includes(q);
    const charityFilter = f.channels.includes("charity") && race.charityEntry?.available === true;
    const closedCharityEntry =
      f.statuses.includes("closed") && individualCharityEntryClosed(race, now);
    const groups = race.groups.flatMap((g) => {
      if (f.family || f.youth) {
        const family =
          /親子|家庭/.test(g.name) ||
          g.channels.some(({ eligibility }) => /家庭抽籤/.test(eligibility));
        const youth = /青少年|少年|兒童|幼兒/.test(g.name);
        if (!(f.family && family) && !(f.youth && youth)) return [];
      }
      if (!raceMatchesQuery && !normalizeRaceSearch(g.venue ?? "").includes(q)) return [];
      const region = groupRegion(race, g);
      if (f.regions.length && (!region || !f.regions.includes(region))) return [];
      if (f.month && Number(g.date.slice(5, 7)) !== Number(f.month)) return [];
      if (f.from && (g.endDate ?? g.date) < f.from) return [];
      if (f.to && g.date > f.to) return [];
      if (!distanceMatches(g.distanceKm, f.distances)) return [];
      if (f.min && (g.distanceKm === null || g.distanceKm < Number(f.min))) return [];
      if (f.max && (g.distanceKm === null || g.distanceKm > Number(f.max))) return [];
      const channels = g.channels.filter(
        (channel) =>
          (!f.channels.length || charityFilter || f.channels.includes(channel.type)) &&
          (!f.statuses.length || f.statuses.includes(channelStatus(race, g, channel, now))),
      );
      return channels.length ||
        (!g.channels.length &&
          (!f.statuses.length || (g.charityEntry && closedCharityEntry)) &&
          (!f.channels.length || charityFilter))
        ? [{ ...g, channels }]
        : [];
    });
    return groups.length ? [{ race, groups }] : [];
  });
  if (f.sort === "distance" || f.sort === "distance-desc") {
    const longestFirst = f.sort === "distance-desc";
    const distance = longestFirst ? Math.max : Math.min;
    const sortDistance = ({ groups }: (typeof result)[number]) => {
      const values = groups.flatMap((group) => (group.distanceKm === null ? [] : [group.distanceKm]));
      return values.length ? distance(...values) : null;
    };
    const direction = longestFirst ? -1 : 1;
    return result.sort((a, b) => {
      const left = sortDistance(a);
      const right = sortDistance(b);
      return (
        Number(left === null) - Number(right === null) ||
        direction * ((left ?? 0) - (right ?? 0)) ||
        a.race.date.localeCompare(b.race.date)
      );
    });
  }
  const nearestDeadline = ({ race, groups }: (typeof result)[number]) =>
    Math.min(
      ...groups.flatMap((group) =>
        group.channels
          .filter((channel) => channelStatus(race, group, channel, now) === "open")
          .map(closingTime),
      ),
    );
  return result.sort((a, b) =>
    f.sort === "deadline"
      ? nearestDeadline(a) - nearestDeadline(b) || a.race.date.localeCompare(b.race.date)
      : f.sort === "recent"
        ? b.race.updatedAt.localeCompare(a.race.updatedAt) || a.race.date.localeCompare(b.race.date)
        : a.race.date.localeCompare(b.race.date),
  );
}
export function parseFilters(params: URLSearchParams): Filters {
  const list = (key: string, allowed: readonly string[]) => [
    ...new Set(params.getAll(key).filter((x) => allowed.includes(x))),
  ];
  const number = (key: string) => {
    const v = params.get(key) ?? "";
    return /^\d+(\.\d+)?$/.test(v) && Number(v) <= 1000 ? v : "";
  };
  return {
    ...defaultFilters,
    q: (params.get("q") ?? "").slice(0, 200),
    family: params.get("family") === "1",
    youth: params.get("youth") === "1",
    themed: params.get("themed") === "1",
    month: /^(?:[1-9]|1[0-2])$/.test(params.get("month") ?? "") ? params.get("month")! : "",
    from: validDate(params.get("from") ?? "") ? params.get("from")! : "",
    to: validDate(params.get("to") ?? "") ? params.get("to")! : "",
    distances: list("distance", distanceOptions),
    min: number("min"),
    max: number("max"),
    countries: list("country", countries),
    regions: list("region", regions),
    sports: list("sport", ["路跑"]),
    statuses: list("status", Object.keys(registrationLabels)) as RegistrationStatus[],
    channels: list("channel", Object.keys(channelTypeLabels)) as ChannelType[],
    view: ["upcoming", "all", "past"].includes(params.get("view") ?? "")
      ? (params.get("view") as Filters["view"])
      : "upcoming",
    sort: ["date", "deadline", "recent", "distance", "distance-desc"].includes(
      params.get("sort") ?? "",
    )
      ? (params.get("sort") as Filters["sort"])
      : "date",
  };
}
export function serializeFilters(f: Filters) {
  const p = new URLSearchParams();
  if (f.family) p.set("family", "1");
  if (f.youth) p.set("youth", "1");
  if (f.themed) p.set("themed", "1");
  for (const key of ["q", "month", "from", "to", "min", "max"] as const)
    if (f[key]) p.set(key, f[key]);
  for (const [field, key] of [
    ["distances", "distance"],
    ["countries", "country"],
    ["regions", "region"],
    ["sports", "sport"],
    ["statuses", "status"],
    ["channels", "channel"],
  ] as const)
    for (const value of f[field]) p.append(key, value);
  if (f.view !== "upcoming") p.set("view", f.view);
  if (f.sort !== "date") p.set("sort", f.sort);
  return p.toString();
}

export function nextScheduledRace(races: Race[], now: Clock) {
  const today = hongKongToday(clockTime(now));
  return races
    .filter((race) => race.status === "scheduled" && race.endDate >= today)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
}
