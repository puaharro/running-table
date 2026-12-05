import {
  clockTime,
  distanceMatches,
  groupRegion,
  hongKongToday,
  selectRaces,
  validDate,
  type Clock,
} from "./races";
import { listDeadline } from "./list-registration";
import { raceHref } from "./site";
import { distanceOptions, regions, type Filters, type Race, type RaceGroup } from "./types";

export type RaceResult = { race: Race; groups: RaceGroup[] };
const racesPerPage = 10;
const newListingDays = 14;

export function isNewRaceListing(race: Race, today: string, days = newListingDays) {
  if (race.status !== "scheduled" || race.endDate < today) return false;
  // The earliest catalogue entry records the addition. Later edits append to this history.
  const addedOn = race.changes?.[0]?.date;
  if (!addedOn || !validDate(addedOn)) return false;
  const age = Date.parse(today) - Date.parse(addedOn);
  return age >= 0 && age < days * 86_400_000;
}

function firstResultDate({ race, groups }: RaceResult) {
  let first = groups[0]?.date ?? race.date;
  for (const group of groups) {
    if (group.date < first) first = group.date;
  }
  return first;
}
export function pastResult(result: RaceResult, now: Clock) {
  const today = hongKongToday(clockTime(now));
  return (
    result.race.status === "completed" ||
    result.groups.every((group) => (group.endDate ?? group.date) < today)
  );
}
export function orderSavedResults(results: RaceResult[], now: Clock) {
  return [...results].sort((a, b) => {
    const pastA = pastResult(a, now),
      pastB = pastResult(b, now);
    return (
      Number(pastA) - Number(pastB) ||
      (pastA
        ? firstResultDate(b).localeCompare(firstResultDate(a))
        : firstResultDate(a).localeCompare(firstResultDate(b)))
    );
  });
}
export function orderByListedDeadline(results: RaceResult[], now: Clock) {
  return results
    .map((result) => {
      const date = listDeadline(result.race, result.groups, now)?.date;
      const deadline = date
        ? Date.parse(date.length === 10 ? `${date}T23:59:59.999+08:00` : date)
        : Infinity;
      return { result, deadline };
    })
    .sort((a, b) => a.deadline - b.deadline || a.result.race.date.localeCompare(b.result.race.date))
    .map(({ result }) => result);
}

export function calendarResults(races: Race[], filters: Filters, now: Clock, savedOnly: boolean) {
  if (filters.sort === "deadline") {
    return orderByListedDeadline(selectRaces(races, { ...filters, sort: "date" }, now), now);
  }
  const results = selectRaces(races, filters, now);
  if (filters.sort !== "date") return results;
  if (savedOnly) return orderSavedResults(results, now);
  return results
    .map((result) => ({ result, date: firstResultDate(result) }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ result }) => result);
}

export function calendarOptionCounts(races: Race[], filters: Filters, now: Clock) {
  const locationResults = selectRaces(
    races,
    { ...filters, countries: [], regions: [], sort: "date" },
    now,
  );
  const distanceResults = selectRaces(races, { ...filters, distances: [], sort: "date" }, now);
  return {
    regions: regions.map(
      (region) =>
        locationResults.filter(({ race, groups }) =>
          groups.some((group) => groupRegion(race, group) === region),
        ).length,
    ),
    distances: distanceOptions.map((distance) => {
      const selection = [distance];
      return distanceResults.filter(({ groups }) =>
        groups.some((group) => distanceMatches(group.distanceKm, selection)),
      ).length;
    }),
  };
}

export function activeCalendarFilterCount(filters: Filters) {
  return (
    Number(Boolean(filters.from || filters.to)) +
    Number(Boolean(filters.month)) +
    Number(Boolean(filters.min || filters.max)) +
    Number(filters.family) +
    Number(filters.youth) +
    Number(filters.themed) +
    filters.countries.length +
    filters.regions.length +
    filters.distances.length +
    filters.sports.length +
    filters.statuses.length +
    filters.channels.length
  );
}

export function calendarFilterRelaxation(races: Race[], filters: Filters, now: Clock) {
  const candidates = [
    ["month", filters.month, { month: "" }],
    ["date", filters.from || filters.to, { from: "", to: "" }],
    [
      "location",
      filters.countries.length || filters.regions.length,
      { countries: [], regions: [] },
    ],
    [
      "distance",
      filters.distances.length || filters.min || filters.max,
      { distances: [], min: "", max: "" },
    ],
    ["themed", filters.themed, { themed: false }],
    ["family", filters.family, { family: false }],
    ["youth", filters.youth, { youth: false }],
    ["status", filters.statuses.length, { statuses: [] }],
    ["channel", filters.channels.length, { channels: [] }],
    ["query", filters.q, { q: "" }],
  ] as const satisfies ReadonlyArray<
    readonly [string, string | number | boolean, Partial<Filters>]
  >;
  const options = candidates.flatMap(([kind, active, patch]) =>
    active ? [{ kind, next: { ...filters, ...patch } }] : [],
  );
  return options.find(({ next }) => selectRaces(races, next, now).length > 0) ?? options[0];
}

export function paginateResults<T>(results: T[], requestedPage: number) {
  const pages = Math.max(1, Math.ceil(results.length / racesPerPage));
  const page = Math.min(
    pages,
    Math.max(1, Number.isSafeInteger(requestedPage) ? requestedPage : 1),
  );
  const start = (page - 1) * racesPerPage;
  return {
    page,
    pages,
    items: results.slice(start, start + racesPerPage),
    from: results.length ? start + 1 : 0,
    to: Math.min(start + racesPerPage, results.length),
  };
}
export function filteredRaceHref(race: Race, groups: RaceGroup[], filters: Filters) {
  const scoped =
    groups.length < race.groups.length ||
    filters.distances.length > 0 ||
    !!(filters.min || filters.max);
  return raceHref(race) + (scoped && groups[0] ? `#group-${groups[0].id}` : "");
}
