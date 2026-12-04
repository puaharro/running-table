import { readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import { publicHash } from "../../src/lib/cms-runtime-schema.mjs";
import { ReviewError } from "../threads/review-store.mjs";
import { EditorialJobs } from "./editorial-jobs.mjs";

const categories = {
  scan: {
    race: ["date", "endDate", "status", "announcement"],
    group: ["date", "endDate"],
    channel: [
      "status",
      "registrationUrl",
      "registrationStart",
      "registrationOpensAt",
      "deadline",
      "registrationClosesAt",
      "registrationDeadlineCondition",
    ],
  },
  details: {
    race: [
      "name",
      "englishName",
      "venue",
      "district",
      "region",
      "organizer",
      "summary",
      "highlights",
      "transport",
      "charityEntry",
      "enquiryLinks",
    ],
    group: [
      "name",
      "distanceKm",
      "venue",
      "region",
      "startTime",
      "limit",
      "charityEntry",
      "course",
      "logistics",
    ],
    channel: [
      "price",
      "currency",
      "priceType",
      "priceUnit",
      "priceNote",
      "eligibility",
      "registrationMethod",
      "registrationNote",
      "paymentClosesAt",
      "resultAnnouncedAt",
    ],
  },
};
const catalogFile = new URL("../../src/data/catalog.json", import.meta.url);
const fail = (message, code = 400) => {
  throw new ReviewError(code, message);
};
const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Hong_Kong",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

let validator;
export async function validateCatalog(catalog) {
  if (!validator) {
    const hook = registerHooks({
      resolve(specifier, context, next) {
        if (
          specifier.startsWith("./") &&
          !/\.[a-z]+$/i.test(specifier) &&
          context.parentURL?.startsWith(new URL("../../src/lib/", import.meta.url).href)
        )
          return next(specifier + ".ts", context);
        return next(specifier, context);
      },
    });
    validator = import("../../src/lib/catalog.ts").finally(() => hook.deregister());
  }
  try {
    (await validator).assertCatalog(catalog);
  } catch (error) {
    fail(error.message);
  }
}

function sameValue(actual, proposed) {
  if (typeof actual === "string") return actual === proposed;
  try {
    return publicHash(actual ?? null) === publicHash(JSON.parse(proposed || "null"));
  } catch {
    return false;
  }
}

function newValue(target, field, after) {
  if (after === "") return undefined;
  if (
    typeof target[field] === "number" ||
    ["distanceKm", "price"].includes(field) ||
    ["announcement", "highlights", "charityEntry", "enquiryLinks", "course", "logistics"].includes(
      field,
    )
  ) {
    try {
      return JSON.parse(after);
    } catch {
      fail("請用有效 JSON 表示欄位值。");
    }
  }
  return after;
}

function changeTarget(catalog, step, item) {
  const race = catalog.find((row) => row.id === item.race_id || row.name === item.race);
  if (!race || race.publication !== "published") fail("找不到已發布賽事。");
  const group = item.group
    ? race.groups.find((row) => row.id === item.group_id || row.name === item.group)
    : null;
  if (item.group && !group) fail("找不到已核實組別。");
  const available = categories[step];
  let target = group ?? race;
  let scope = group ? "group" : "race";
  if (
    group &&
    available.channel.includes(item.field) &&
    (!available.group.includes(item.field) || item.channel_id)
  ) {
    target =
      group.channels.find((row) => row.id === item.channel_id) ??
      (!item.channel_id && group.channels.length === 1 ? group.channels[0] : null);
    if (!target) fail("此組別有多個渠道，請在覆核紀錄指定渠道 ID。");
    scope = "channel";
  }
  if (!available[scope].includes(item.field)) fail("此欄位唔屬於目前發布入口。");
  if (
    step === "scan" &&
    scope === "race" &&
    item.field === "date" &&
    race.date.slice(0, 4) !== item.after.slice(0, 4)
  )
    fail("跨年改期涉及公開網址，須另行處理連結。", 409);
  return { race, group, target, scope };
}

const listingKeys = new Set(
  "id slug name englishName date endDate region country district venue sport tags status organizer summary highlights transport groups sourceUrl updatedAt verification publication verifiedAt sources changes charityEntry enquiryLinks announcement".split(
    " ",
  ),
);
const groupKeys = new Set(
  "id name distanceKm timedLap date endDate limit startTime region venue sourceIds channels charityEntry ratingEvidence course logistics".split(
    " ",
  ),
);
const channelKeys = new Set(
  "id type name registrationMethod eligibility price currency priceType priceUnit priceNote status registrationStart deadline registrationDeadlineCondition registrationUrl registrationOpensAt registrationClosesAt registrationVerifiedAt publicFormUnavailableSourceId soldOutSourceId resultAnnouncedAt paymentClosesAt registrationNote sourceIds".split(
    " ",
  ),
);

function publicObject(object, keys) {
  if (
    !object ||
    typeof object !== "object" ||
    Array.isArray(object) ||
    Object.keys(object).some((key) => !keys.has(key))
  )
    fail("只可接入公開賽事資料欄位。");
}

function checkListing(listing) {
  publicObject(listing, listingKeys);
  if (!Array.isArray(listing.groups) || !Array.isArray(listing.sources))
    fail("請提供分組及官方來源。");
  for (const group of listing.groups) {
    publicObject(group, groupKeys);
    if (group.timedLap !== undefined)
      publicObject(group.timedLap, new Set(["durationMinutes", "lapDistanceKm"]));
    if (!Array.isArray(group.channels)) fail("請提供分組報名渠道。");
    group.channels.forEach((channel) => publicObject(channel, channelKeys));
    if (group.charityEntry) publicObject(group.charityEntry, new Set(["officialUrl"]));
    if (group.ratingEvidence)
      publicObject(
        group.ratingEvidence,
        new Set(["sourceIds", "cutoffMinutes", "entry", "transport", "note"]),
      );
  }
  listing.sources.forEach((source) =>
    publicObject(source, new Set(["id", "title", "url", "checkedAt", "fields", "note"])),
  );
  listing.changes.forEach((change) => publicObject(change, new Set(["date", "note"])));
  for (const link of listing.enquiryLinks ?? [])
    publicObject(link, new Set(["id", "title", "url", "description", "sourceIds"]));
  if (listing.charityEntry)
    publicObject(listing.charityEntry, new Set(["available", "officialUrl"]));
  if (listing.announcement)
    publicObject(listing.announcement, new Set(["kind", "summary", "sourceId"]));
}

export function applyFinding(catalog, job, item, listing) {
  if (item.field === "new_race") {
    if (
      job.step !== "scan" ||
      !listing ||
      listing.name !== item.race ||
      listing.publication !== "published" ||
      listing.verification !== "verified" ||
      !listing.sources?.some((s) => s.url === item.url && s.fields?.includes("date")) ||
      !Array.isArray(listing.changes) ||
      !listing.changes.length
    )
      fail("請提交與已接納發現相符、含官方日期來源及首次收錄記錄嘅完整賽事 JSON。");
    if (
      catalog.some(
        (race) =>
          race.id === listing.id || (race.name === listing.name && race.date === listing.date),
      )
    )
      fail("該賽事已收錄，請重新核對。", 409);
    checkListing(listing);
    catalog.push(listing);
    return listing;
  }
  if (listing !== null) fail("現有賽事只接入已接納欄位。");
  const { race, target, scope } = changeTarget(catalog, job.step, item);
  const channelStatusChange = scope === "channel" && item.field === "status";
  const current =
    channelStatusChange && target.publicFormUnavailableSourceId ? "not-listed" : target[item.field];
  if (!sameValue(current, item.before)) fail("公開現值已改，請重新覆核。", 409);
  const value = newValue(target, item.field, item.after);
  const formOmission = channelStatusChange && value === "not-listed";
  if (value === undefined) delete target[item.field];
  else target[item.field] = formOmission ? "unknown" : value;
  const source = {
    id: race.id + "-cms-" + publicHash([job.id, item]).slice(0, 16),
    title: "官方資料覆核",
    url: item.url,
    checkedAt: item.checked_at,
    fields: [
      scope === "channel"
        ? item.field === "price"
          ? "groups.price"
          : "channels.registration"
        : scope === "group"
          ? "groups." + item.field
          : item.field,
    ],
  };
  if (item.field === "announcement" && value) {
    publicObject(value, new Set(["kind", "summary", "sourceId"]));
    value.sourceId = source.id;
  }
  if (item.field === "charityEntry" && value)
    publicObject(value, new Set(scope === "race" ? ["available", "officialUrl"] : ["officialUrl"]));
  if (item.field === "enquiryLinks" && Array.isArray(value))
    value.forEach((entry) =>
      publicObject(entry, new Set(["id", "title", "url", "description", "sourceIds"])),
    );
  race.sources.push(source);
  if (scope !== "race") target.sourceIds = [...target.sourceIds, source.id];
  if (channelStatusChange) {
    if (formOmission) {
      target.publicFormUnavailableSourceId = source.id;
    } else {
      delete target.publicFormUnavailableSourceId;
      target.registrationVerifiedAt = item.checked_at;
    }
    if (value === "full") target.soldOutSourceId = source.id;
    else delete target.soldOutSourceId;
  }
  race.updatedAt = today();
  const recent = race.changes?.at(-1);
  if (recent?.date !== race.updatedAt || recent.note !== "接入已覆核官方資料。")
    race.changes = [
      ...(race.changes ?? []),
      { date: race.updatedAt, note: "接入已覆核官方資料。" },
    ];
  return race;
}

export async function catalogSelection(content, input, { file = catalogFile } = {}) {
  if (content.mode !== "manual") fail("示範工作只供測試。", 403);
  if (!input || !Number.isSafeInteger(input.index) || !Number.isSafeInteger(input.revision))
    fail("請指定待接入項目及版本。");
  const jobs = new EditorialJobs(content);
  const job = jobs.get(input.id);
  const item = job.items[input.index];
  const extra = input.extra ?? [];
  if (
    !Array.isArray(extra) ||
    extra.length > 99 ||
    extra.some((index) => !Number.isSafeInteger(index))
  )
    fail("請選擇相關已接納欄位。");
  const indices = [input.index, ...extra];
  const items = indices.map((index) => job.items[index]);
  if (
    job.revision !== input.revision ||
    new Set(indices).size !== indices.length ||
    items.some((entry) => !entry || entry.decision !== "accepted")
  )
    fail("只可接入目前已接納嘅指定項目。", 409);
  if (
    extra.length &&
    (item.field === "new_race" ||
      items.some(
        (entry) =>
          entry.field === "new_race" ||
          (entry.race_id ?? entry.race) !== (item.race_id ?? item.race),
      ))
  )
    fail("同一版本只可整合相同賽事嘅相關已接納欄位。");
  const original = readFileSync(file, "utf8");
  const catalog = JSON.parse(original);
  const race = applyFinding(catalog, job, item, input.listing ?? null);
  for (const entry of items.slice(1)) applyFinding(catalog, job, entry, null);
  await validateCatalog(catalog);
  const hash = publicHash({
    job: job.id,
    revision: job.revision,
    indices,
    items,
    catalog: publicHash(JSON.parse(original)),
    race,
  });
  if (input.approval !== undefined) {
    if (
      input.approval !== hash ||
      readFileSync(file, "utf8") !== original ||
      jobs.get(job.id).revision !== job.revision
    )
      fail("預覽版本或公開目錄已改，請再次核對。", 409);
    // Replace just the affected record, preserving formatting in other races.
    const body = original.trimEnd();
    const former = JSON.parse(original).some((row) => row.id === race.id);
    const replacement = JSON.stringify(race, null, 2)
      .split("\n")
      .map((line) => "  " + line)
      .join("\n");
    const records = body.slice(2, -2).split(/,\n(?=  \{\n    "id")/);
    const index = records.findIndex((line) => JSON.parse(line).id === race.id);
    if (former && index < 0) fail("無法識別目錄記錄格式。");
    if (former) records[index] = replacement;
    else records.push(replacement);
    const next = "[\n" + records.join(",\n") + "\n]\n";
    if (publicHash(JSON.parse(next)) !== publicHash(catalog)) fail("目錄對照失敗。", 409);
    const temporary = new URL(file.href + "." + randomUUID() + ".tmp");
    try {
      writeFileSync(temporary, next, { flag: "wx" });
      renameSync(temporary, file);
    } finally {
      try {
        unlinkSync(temporary);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    // The running local CMS uses its previously loaded catalog snapshot.
    const current = content.baseCatalog.findIndex((row) => row.id === race.id);
    if (current >= 0) content.baseCatalog[current] = race;
    else content.baseCatalog.push(race);
  }
  return {
    hash,
    race,
    changes: items.map(({ group, field, before, after, url }) => ({
      group,
      field,
      before,
      after,
      url,
    })),
    applied: input.approval !== undefined,
  };
}
