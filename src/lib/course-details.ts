export interface CourseDocument {
  url: string;
  page?: number;
  publishedOn?: string;
  digest?: string;
  legend?: string;
}
export interface CourseLocation {
  name: string;
  englishName?: string;
  address?: string;
  mapUrl?: string;
  coordinates?: { latitude: number; longitude: number };
}
export interface CourseStation {
  name: string;
  englishName?: string;
  kilometre?: string;
  location?: string;
  pass?: string;
  supplies?: string[];
}
export interface CourseDetails {
  version: string;
  map?: CourseDocument & { trackUrl?: string };
  elevation?: CourseDocument & { ascent?: number; descent?: number; unit?: "m" | "ft" };
  start?: CourseLocation;
  finish?: CourseLocation;
  assembly?: CourseLocation;
  aid?: CourseStation[];
  medical?: { serviceAnnounced: boolean; stations?: CourseStation[] };
}

const object = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).every((key) => keys.includes(key));
const text = (value: unknown): value is string =>
  typeof value === "string" && !!value.trim() && value.length <= 400;
const optionalText = (value: unknown) => value === undefined || text(value);
const url = (value: unknown) => {
  if (!text(value) || !URL.canParse(value)) return false;
  const link = new URL(value);
  return link.protocol === "https:" && !link.username && !link.password && !link.port;
};
const optionalUrl = (value: unknown) => value === undefined || url(value);
const number = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

function document(value: unknown, extra: string[]) {
  return (
    object(value, ["url", "page", "publishedOn", "digest", "legend", ...extra]) &&
    url(value.url) &&
    (value.page === undefined || (number(value.page, 1, 10000) && Number.isInteger(value.page))) &&
    (value.publishedOn === undefined ||
      (typeof value.publishedOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.publishedOn))) &&
    (value.digest === undefined ||
      (typeof value.digest === "string" && /^[0-9a-f]{64}$/.test(value.digest))) &&
    optionalText(value.legend)
  );
}
function location(value: unknown) {
  if (!object(value, ["name", "englishName", "address", "mapUrl", "coordinates"])) return false;
  const point = value.coordinates;
  return (
    text(value.name) &&
    optionalText(value.englishName) &&
    optionalText(value.address) &&
    optionalUrl(value.mapUrl) &&
    (point === undefined ||
      (object(point, ["latitude", "longitude"]) &&
        number(point.latitude, -90, 90) &&
        number(point.longitude, -180, 180)))
  );
}
function stations(value: unknown, aid: boolean) {
  return (
    Array.isArray(value) &&
    value.length <= 200 &&
    value.every(
      (station) =>
        object(station, [
          "name",
          "englishName",
          "kilometre",
          "location",
          "pass",
          ...(aid ? ["supplies"] : []),
        ]) &&
        text(station.name) &&
        optionalText(station.englishName) &&
        optionalText(station.kilometre) &&
        optionalText(station.location) &&
        optionalText(station.pass) &&
        (station.supplies === undefined ||
          (Array.isArray(station.supplies) &&
            station.supplies.length <= 25 &&
            station.supplies.every(text))),
    )
  );
}
export function validCourseDetails(value: unknown): value is CourseDetails {
  if (
    !object(value, [
      "version",
      "map",
      "elevation",
      "start",
      "finish",
      "assembly",
      "aid",
      "medical",
    ]) ||
    !text(value.version)
  )
    return false;
  const { map, elevation, start, finish, assembly, aid, medical } = value;
  if (
    map !== undefined &&
    (!document(map, ["trackUrl"]) || !optionalUrl((map as Record<string, unknown>).trackUrl))
  )
    return false;
  if (elevation !== undefined) {
    if (
      !object(elevation, [
        "url",
        "page",
        "publishedOn",
        "digest",
        "legend",
        "ascent",
        "descent",
        "unit",
      ]) ||
      !document(elevation, ["ascent", "descent", "unit"])
    )
      return false;
    if (
      (elevation.ascent !== undefined || elevation.descent !== undefined) &&
      !["m", "ft"].includes(String(elevation.unit))
    )
      return false;
    if (
      [elevation.ascent, elevation.descent].some(
        (item) => item !== undefined && !number(item, 0, 100000),
      )
    )
      return false;
  }
  return (
    [start, finish, assembly].every((item) => item === undefined || location(item)) &&
    (aid === undefined || stations(aid, true)) &&
    (medical === undefined ||
      (object(medical, ["serviceAnnounced", "stations"]) &&
        medical.serviceAnnounced === true &&
        (medical.stations === undefined || stations(medical.stations, false))))
  );
}
