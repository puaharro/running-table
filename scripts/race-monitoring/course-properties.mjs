import { groupEvent, publicEventProperties } from "./discovery.mjs";

const names = {
  map: "Course map",
  elevation: "Elevation profile",
  start: "Start",
  finish: "Finish",
  assembly: "Assembly area",
  aid: "Aid station",
  medical: "Medical station",
};
const sameHost = (a, b) =>
  a.hostname === b.hostname ||
  (a.hostname === "resources.hkmarathon.com" && b.hostname === "www.hkmarathon.com");
const text = (value) =>
  typeof value === "string" && value.trim() && value.length <= 400 ? value.trim() : undefined;

function link(value, page) {
  if (!text(value) || !URL.canParse(value, page)) return null;
  const url = new URL(value, page);
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    !sameHost(url, new URL(page))
  )
    return null;
  return url;
}

function point(value, page) {
  const name = text(typeof value === "string" ? value : value?.name);
  if (!name) return null;
  const address = text(value?.address?.streetAddress ?? value?.address);
  const map = link(value?.hasMap, page);
  const latitude = value?.geo?.latitude;
  const longitude = value?.geo?.longitude;
  return {
    name,
    ...(address ? { address } : {}),
    ...(map ? { mapUrl: map.href } : {}),
    ...(Number.isFinite(latitude) &&
    Math.abs(latitude) <= 90 &&
    Number.isFinite(longitude) &&
    Math.abs(longitude) <= 180
      ? { coordinates: { latitude, longitude } }
      : {}),
  };
}

function stations(entries) {
  return entries.map(({ value }) => {
    const name = text(value?.name);
    if (!name) return null;
    const kilometre = text(value.kilometre);
    const location = text(value.location);
    const pass = text(value.pass);
    const supplies = Array.isArray(value.supplies)
      ? value.supplies.slice(0, 25).map(text).filter(Boolean)
      : [];
    return {
      name,
      ...(kilometre ? { kilometre } : {}),
      ...(location ? { location } : {}),
      ...(pass ? { pass } : {}),
      ...(supplies.length ? { supplies } : {}),
    };
  });
}

export async function scopedCourse(race, group, page, field, loadAsset) {
  const event = groupEvent(race, group, page);
  if (!event || !names[field]) return null;
  const source = page.finalUrl ?? page.url;
  const entries = publicEventProperties(event, names[field]).slice(0, 200);
  const quote = event.name + " · " + names[field];
  if (
    !entries.length &&
    field === "medical" &&
    publicEventProperties(event, "Medical support").some((item) => item.value === true)
  )
    return { quote: event.name + " · Medical support", value: { serviceAnnounced: true } };
  if (!entries.length) return null;
  if (field === "aid" || field === "medical") {
    const rows = stations(entries);
    if (rows.some((row) => !row || (!row.location && !row.kilometre)))
      return { quote, status: "unverified" };
    const value =
      field === "aid"
        ? rows
        : { serviceAnnounced: true, stations: rows.map(({ supplies, ...row }) => row) };
    return { quote, value };
  }
  if (entries.length > 1) return { quote, status: "conflict" };
  const [entry] = entries;
  if (["start", "finish", "assembly"].includes(field)) {
    const value = point(entry.value, source);
    return value ? { quote: quote + " · " + value.name, value } : { quote, status: "unverified" };
  }
  if (typeof entry.value === "string" && /^(?:to be published|待公布)$/i.test(entry.value))
    return { quote: quote + " · " + entry.value, status: "announced-later" };
  const asset = link(entry.value?.url ?? entry.value, source);
  if (!asset) return { quote, status: "unverified" };
  const edition = Number(entry.value?.edition ?? race.date.slice(0, 4));
  if (edition < Number(race.date.slice(0, 4)))
    return { quote, status: "past-edition", extra: { historicalUrl: asset.href } };
  if (edition !== Number(race.date.slice(0, 4)))
    return { quote, status: "unverified", extra: { unverifiedAssetUrl: asset.href } };
  try {
    const digest = await loadAsset(asset.href);
    const pdfPage = /^#page=(\d{1,4})$/.exec(asset.hash);
    const value = { url: asset.href, digest, ...(pdfPage ? { page: Number(pdfPage[1]) } : {}) };
    if (field === "map") {
      const track = link(entry.value?.trackUrl, source);
      if (track && /\.(?:gpx|kml)$/i.test(track.pathname)) value.trackUrl = track.href;
    } else if (
      ["m", "ft"].includes(entry.unitCode) &&
      entry.value &&
      typeof entry.value === "object"
    ) {
      for (const key of ["ascent", "descent"])
        if (Number.isFinite(entry.value[key]) && entry.value[key] >= 0)
          Object.assign(value, { [key]: entry.value[key], unit: entry.unitCode });
    }
    return { quote: quote + " · " + asset.pathname.split("/").at(-1), value };
  } catch {
    return { quote, status: "unverified", extra: { unverifiedAssetUrl: asset.href } };
  }
}
