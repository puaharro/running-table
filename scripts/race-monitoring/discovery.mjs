import config from "./sources.json" with { type: "json" };
import { publicHash } from "../../src/lib/cms-runtime-schema.mjs";

const road =
  /(?:road race|road run|marathon|half marathon|\b(?:5|10)\s*k(?:m)?\b|路跑|馬拉松|半馬|長跑|公里跑)/i;
const other = /(?:virtual|trail|cycling|triathlon|越野|虛擬|線上|山徑|山野|四徑|單車|三項鐵人)/i;
const yearToken = /(?<!\d)(20\d{2})(?!\d)/g;
export const normalizedRaceName = (name) =>
  String(name ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(yearToken, "")
    .replace(/[\p{P}\p{Z}\p{S}\s]/gu, "");
const host = (url) => (URL.canParse(url ?? "") ? new URL(url).hostname.replace(/^www\./, "") : "");
const validDate = (date) =>
  /^20\d\d-\d\d-\d\d$/.test(date) &&
  Number.isFinite(Date.parse(date)) &&
  new Date(date).toISOString().slice(0, 10) === date;

function eventNames(node) {
  return [node.name, ...[node.alternateName].flat()].filter(
    (value) => typeof value === "string" && value.trim() && value.length <= 240,
  );
}

function locationIsHongKong(node) {
  return [node.location].flat().some((place) => {
    const address = place?.address;
    return [
      place?.name,
      typeof address === "string" ? address : address?.addressLocality,
      address?.addressRegion,
      address?.addressCountry?.name ?? address?.addressCountry,
    ].some((value) => typeof value === "string" && /^(?:HK|HKG)$|香港|Hong Kong/i.test(value));
  });
}

function federationEvents(page) {
  if (host(page.url) !== "hkaaa.com" || host(page.finalUrl ?? page.url) !== "hkaaa.com") return [];
  const monthList = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  return (page.tableRows ?? []).flatMap(([cell, nameCell]) => {
    const match =
      /^(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?: (20\d{2}))?\s+\([^)]{1,15}\)(?:\s+(.+))?$/.exec(
        cell ?? "",
      );
    if (!match) return [];
    const [, day, month, printedYear, description] = match;
    const name = (description ?? nameCell ?? "")
      .replace(/\s*\[Link for Event Info[^\]]*\].*$/i, "")
      .trim();
    const year = printedYear ?? name.match(/\b(20\d{2})\b/)?.[1];
    if (
      !year ||
      /\b20\d{2}\s*[/-]\s*(?:20)?\d{2}\b/.test(name) ||
      /walk(?:ing)?|overseas|亞洲|世界|國際|步行|競走/i.test(name)
    )
      return [];
    const date = [
      year,
      String(monthList.indexOf(month) + 1).padStart(2, "0"),
      day.padStart(2, "0"),
    ].join("-");
    return [{ name, startDate: date, location: { name: "Hong Kong" } }];
  });
}

function sportsohoEvents(page) {
  const listing = "https://www.sportsoho.com/events";
  if (page.url !== listing || (page.finalUrl ?? page.url) !== listing) return [];
  return (page.anchors ?? []).flatMap(({ title, cardName }) => {
    const date = /\b(20\d{2})\/(\d{1,2})\/(\d{1,2})\s+(?:上午|下午)/.exec(title);
    if (
      !cardName ||
      !date ||
      !/香港|Hong Kong|科學園|西沙\s*GO PARK|啟德|烏溪沙|粉錦|中環|將軍澳|屯門|元朗|沙田|大埔/i.test(
        title.slice(date.index + date[0].length),
      )
    )
      return [];
    const [, year, month, day] = date;
    return [
      {
        name: cardName,
        startDate: [year, month.padStart(2, "0"), day.padStart(2, "0")].join("-"),
        location: { name: "Hong Kong" },
      },
    ];
  });
}

export function discoverEvents(catalog, page, today) {
  if (!page.text) return [];
  const url = page.finalUrl ?? page.url;
  return [...(page.events ?? []), ...federationEvents(page), ...sportsohoEvents(page)].flatMap(
    (node) => {
      const names = eventNames(node);
      const date = typeof node.startDate === "string" ? node.startDate.slice(0, 10) : "";
      if (
        !names.length ||
        !names.some(
          (name) =>
            road.test(name) ||
            (page.url === "https://www.sportsoho.com/events" && /慈善跑|飛步跑/.test(name)),
        ) ||
        names.some((name) => other.test(name)) ||
        !locationIsHongKong(node) ||
        !validDate(date) ||
        date < today
      )
        return [];
      const aliases = names.map(normalizedRaceName);
      const matching = catalog.filter((race) =>
        [
          race.name,
          race.englishName,
          ...(config.aliases[race.id.replace(/-20\d{2}$/, "")] ?? []),
        ].some((name) => !!name && aliases.includes(normalizedRaceName(name))),
      );
      const year = Number(date.slice(0, 4));
      if (
        matching.some(
          (race) =>
            (race.date === date || race.date.startsWith(String(year))) &&
            (host(race.sourceUrl) === host(url) || race.date === date),
        )
      )
        return [];
      const series = [...new Set(matching.map((race) => race.id.replace(/-20\d{2}$/, "")))];
      const identity =
        series.length === 1
          ? series[0]
          : publicHash([host(url), [...aliases].sort()[0]]).slice(0, 24);
      return [
        {
          editionId: "candidate-" + identity + "-" + year,
          seriesId: identity,
          candidateEdition: true,
          year,
          raceName: names[0],
          aliases,
          groupId: null,
          groupName: "",
          channelId: null,
          channelName: "",
          field: "date",
          previous: null,
          candidate: date,
          status: "unverified",
          evidence: [
            {
              url,
              quote: (names[0] + " · " + date).slice(0, 250),
              value: date,
              checkedAt: page.checkedAt,
              digest: page.digest,
            },
          ],
          sources: [{ url: page.url, status: "read", checkedAt: page.checkedAt }],
        },
      ];
    },
  );
}

function candidateEntry(row) {
  return {
    editionId: row.editionId,
    seriesId: row.seriesId,
    date: row.candidate,
    aliases: row.aliases ?? [normalizedRaceName(row.raceName)],
  };
}

export function mergeDiscoveredEditions(candidates, previousRun, today) {
  const earlier =
    previousRun?.discoveryIndex ??
    (previousRun?.rows ?? []).filter((row) => row.candidateEdition).map(candidateEntry);
  const index = new Map(
    earlier.filter(({ date }) => date >= today).map((row) => [row.editionId, row]),
  );
  const rows = new Map();
  for (const row of candidates) {
    const entry = candidateEntry(row);
    const matches = [...index.values()].filter(
      (other) =>
        other.date === entry.date &&
        entry.aliases.some((name) => name.length >= 4 && other.aliases.includes(name)),
    );
    const identity = index.get(entry.editionId) ?? (matches.length === 1 ? matches[0] : entry);
    const merged = rows.get(identity.editionId);
    const aliases = [...new Set([...identity.aliases, ...entry.aliases])].slice(0, 16);
    index.set(identity.editionId, { ...identity, date: merged?.candidate ?? entry.date, aliases });
    if (!merged) {
      rows.set(identity.editionId, {
        ...row,
        editionId: identity.editionId,
        seriesId: identity.seriesId,
        aliases,
      });
      continue;
    }
    merged.aliases = aliases;
    merged.evidence = [
      ...new Map(
        [...merged.evidence, ...row.evidence].map((proof) => [
          JSON.stringify([proof.url, proof.value]),
          proof,
        ]),
      ).values(),
    ].slice(0, 20);
    merged.sources = [
      ...new Map(
        [...merged.sources, ...row.sources].map((source) => [source.url, source]),
      ).values(),
    ].slice(0, 20);
    if (merged.candidate !== row.candidate) merged.status = "conflict";
  }
  return { rows: [...rows.values()], index: [...index.values()] };
}

const notice =
  /(?:重要通知|最新消息|賽事通知|賽事手冊|跑手(?:指南|手冊)|賽道(?:圖|修訂)|important notice|latest news|runner.?s? guide|course maps?|race manual)/i;
export function documentLinks(page) {
  const official = host(page.finalUrl ?? page.url);
  return [
    ...new Map(
      (page.anchors ?? [])
        .filter(
          ({ url, title }) =>
            notice.test(title) &&
            (host(url) === official ||
              (official === "hkmarathon.com" && host(url) === "resources.hkmarathon.com")),
        )
        .map((anchor) => [anchor.url, anchor]),
    ).values(),
  ].slice(0, 10);
}

export function directoryLinks(page) {
  const official = host(page.finalUrl ?? page.url);
  return [
    ...new Set(
      (page.anchors ?? [])
        .filter(
          ({ url, title }) =>
            host(url) === official &&
            ((road.test(title) && !other.test(title)) ||
              /^(?:參加活動|活動|賽事日曆|Events|Race Information|Youth Run|5km Harbourfront Run)$/i.test(
                title,
              )),
        )
        .map(({ url }) => url),
    ),
  ].slice(0, 16);
}

export function editionEvent(race, page) {
  if (
    page.status !== "read" ||
    host(page.url) !== host(race.sourceUrl) ||
    host(page.finalUrl ?? page.url) !== host(race.sourceUrl)
  )
    return null;
  const aliases = [race.name, race.englishName].map(normalizedRaceName).filter(Boolean);
  const year = race.date.slice(0, 4);
  const candidates = (page.events ?? []).filter(
    (node) =>
      locationIsHongKong(node) &&
      eventNames(node).some((name) => aliases.includes(normalizedRaceName(name))) &&
      typeof node.startDate === "string" &&
      validDate(node.startDate.slice(0, 10)) &&
      node.startDate.startsWith(year),
  );
  return candidates.length === 1 ? candidates[0] : null;
}

const statusOf = {
  EventCancelled: "cancelled",
  EventPostponed: "postponed",
  EventScheduled: "scheduled",
  EventRescheduled: "scheduled",
};
const itemName = (value) => (typeof value === "string" ? value.split("/").at(-1) : "");
export function raceObservations(race, page) {
  const event = editionEvent(race, page);
  if (!event) return {};
  const fields = {};
  const eventState = itemName(event.eventStatus);
  const state = Object.hasOwn(statusOf, eventState) ? statusOf[eventState] : null;
  const start = event.startDate.slice(0, 10);
  if (
    state &&
    (start === race.date ||
      (itemName(event.eventStatus) === "EventRescheduled" &&
        event.previousStartDate?.slice?.(0, 10) === race.date))
  )
    fields.status = {
      value: state,
      quote: event.name + " · " + itemName(event.eventStatus) + " · " + start,
    };
  if (
    itemName(event.eventStatus) === "EventRescheduled" &&
    event.previousStartDate?.slice?.(0, 10) === race.date &&
    race.date === race.endDate &&
    race.groups.every(
      (group) => group.date === race.date && (!group.endDate || group.endDate === race.date),
    )
  ) {
    fields.schedule = { value: start, quote: event.name + " · " + race.date + " → " + start };
  }
  return fields;
}

export function offerObservations(race, group, channel, page) {
  const event = editionEvent(race, page);
  if (!event || event.startDate.slice(0, 10) !== race.date || !channel.registrationUrl) return {};
  const label = normalizedRaceName(group.name + channel.name);
  const reverse = normalizedRaceName(channel.name + group.name);
  const matches = [event.offers]
    .flat()
    .filter(
      (offer) =>
        offer?.url === channel.registrationUrl &&
        [label, reverse].includes(normalizedRaceName(offer.name)),
    );
  if (matches.length !== 1) return {};
  const offer = matches[0];
  const fields = {};
  const availability = itemName(offer.availability);
  const status = availability === "SoldOut" ? "full" : availability === "InStock" ? "open" : null;
  if (status)
    fields.status = {
      value: status,
      quote: event.name + " · " + offer.name + " · " + itemName(offer.availability),
    };
  for (const [field, raw] of [
    ["registrationOpensAt", offer.validFrom],
    ["registrationClosesAt", offer.validThrough],
  ]) {
    if (
      typeof raw === "string" &&
      validDate(raw.slice(0, 10)) &&
      (raw.length === 10 || /^20\d{2}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d)$/.test(raw)) &&
      Number.isFinite(Date.parse(raw))
    )
      fields[field] = { value: raw, quote: event.name + " · " + offer.name + " · " + raw };
  }
  const price =
    typeof offer.price === "number"
      ? offer.price
      : typeof offer.price === "string" && /^\d+(?:\.\d{1,2})?$/.test(offer.price)
        ? Number(offer.price)
        : null;
  if (
    price !== null &&
    Number.isFinite(price) &&
    price >= 0 &&
    offer.priceCurrency === channel.currency
  )
    fields.price = {
      value: price,
      quote: event.name + " · " + offer.name + " · " + offer.priceCurrency + " " + price,
    };
  const waitlist = publicEventProperties(offer, "Waitlist");
  const reopen = publicEventProperties(offer, "Registration reopened");
  const extra = publicEventProperties(offer, "Extra places");
  const early = publicEventProperties(offer, "Early bird fee");
  const channelQuote = event.name + " · " + offer.name;
  if (!status && waitlist.length === 1 && waitlist[0].value === true)
    fields.status = { value: "waitlist", quote: channelQuote + " · Waitlist" };
  if (
    reopen.length === 1 &&
    reopen[0].value === true &&
    (!fields.status || fields.status.value === "open")
  )
    fields.status = { value: "open", quote: channelQuote + " · Registration reopened" };
  const count = extra[0]?.value;
  if (extra.length === 1 && Number.isSafeInteger(count) && count > 0)
    fields.registrationNote = {
      value: "加額 " + count + " 個名額",
      quote: channelQuote + " · Extra places · " + count,
    };
  if (
    early.length === 1 &&
    Number.isFinite(early[0].value) &&
    early[0].value >= 0 &&
    early[0].unitCode === channel.currency
  )
    fields.priceNote = {
      value: "早鳥價 " + channel.currency + " " + early[0].value,
      quote: channelQuote + " · Early bird fee · " + channel.currency + " " + early[0].value,
    };
  const eligibility = publicEventProperties(offer, "Entry eligibility");
  if (
    eligibility.length === 1 &&
    typeof eligibility[0].value === "string" &&
    eligibility[0].value.trim() &&
    eligibility[0].value.length <= 400
  )
    fields.eligibility = {
      value: eligibility[0].value,
      quote: channelQuote + " · " + eligibility[0].value,
    };
  return fields;
}

export function groupEvent(race, group, page) {
  const event = editionEvent(race, page);
  if (!event || event.startDate.slice(0, 10) !== race.date) return null;
  const subEvents = [event.subEvent]
    .flat()
    .filter(
      (entry) =>
        typeof entry?.name === "string" &&
        normalizedRaceName(entry.name) === normalizedRaceName(group.name) &&
        (!entry.startDate ||
          (typeof entry.startDate === "string" && entry.startDate.startsWith(group.date))),
    );
  return subEvents.length === 1 ? subEvents[0] : null;
}

export function publicEventProperties(node, name) {
  return [node?.additionalProperty]
    .flat()
    .filter((entry) => entry?.["@type"] === "PropertyValue" && entry.name === name);
}

export function groupObservations(race, group, page) {
  const event = groupEvent(race, group, page);
  if (!event) return {};
  const fields = {};
  const distance = publicEventProperties(event, "Distance");
  if (
    distance.length === 1 &&
    distance[0].unitCode === "km" &&
    Number.isFinite(distance[0].value) &&
    distance[0].value > 0 &&
    distance[0].value <= 1000
  )
    fields.distanceKm = {
      value: distance[0].value,
      quote: event.name + " · " + distance[0].value + " km",
    };
  for (const [property, field] of [
    ["Time limit", "limit"],
    ["Start time", "startTime"],
  ]) {
    const entries = publicEventProperties(event, property);
    const value = entries[0]?.value;
    if (
      entries.length === 1 &&
      typeof value === "string" &&
      value.trim() &&
      value.length <= 200 &&
      (field !== "startTime" || /^20\d{2}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d)$/.test(value))
    )
      fields[field] = { value, quote: event.name + " · " + property + " · " + value };
  }
  const logistics = {};
  for (const [property, key] of [
    ["Start waves", "waves"],
    ["Transport", "transport"],
    ["Bag drop", "bagDrop"],
    ["Race pack collection", "racePack"],
  ]) {
    const entries = publicEventProperties(event, property);
    const value = entries[0]?.value;
    if (entries.length === 1 && typeof value === "string" && value.trim() && value.length <= 400)
      logistics[key] = value;
  }
  if (Object.keys(logistics).length)
    fields.logistics = {
      value: { ...group.logistics, ...logistics },
      quote: event.name + " · " + Object.values(logistics).join(" · "),
    };
  return fields;
}
