import { escapeHtml } from "../content-management/handoff.mjs";
import { applyFinding, validateCatalog } from "../content-management/catalog-release.mjs";
import { publicHash } from "../../src/lib/cms-runtime-schema.mjs";
import { catalogTarget, observedValue, sameValue } from "./scan.mjs";

const channelFields = new Set([
  "registrationUrl",
  "status",
  "registrationOpensAt",
  "registrationClosesAt",
  "registrationDeadlineCondition",
  "price",
  "priceNote",
  "registrationNote",
  "eligibility",
  "resultAnnouncedAt",
  "paymentClosesAt",
]);
const detailFields = new Set([
  "price",
  "priceNote",
  "registrationNote",
  "eligibility",
  "resultAnnouncedAt",
  "paymentClosesAt",
  "course",
  "logistics",
  "distanceKm",
  "limit",
  "startTime",
  "venue",
  "transport",
]);
const branchFor = (row) =>
  "race-monitoring/" + row.key.slice(0, 32) + "-" + suggestionId(row).slice(0, 24);
export const suggestionId = (row) => publicHash([row.key, row.previous, row.candidate]);

export function proposalValue(row) {
  const quote = row.evidence?.[0];
  if (!quote?.quote?.trim() || quote.public === false || !sameValue(quote.value, row.candidate))
    throw new Error("公開建議需要相符嘅官方證據");
  const url = new URL(quote.url);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    /(?:^|\/)(?:login|signin)(?:\/|$)/i.test(url.pathname)
  )
    throw new Error("公開建議需要公開官方 HTTPS 網址");
  return quote;
}

export async function applyProposal(catalog, row) {
  const evidence = proposalValue(row);
  if (row.field === "new_race") {
    if (
      !row.candidateEdition ||
      row.previous !== null ||
      !row.candidate ||
      Number(String(row.candidate.date).slice(0, 4)) !== row.year
    )
      return "manual";
    const existing = catalogTarget(catalog, row);
    if (existing) return sameValue(existing, row.candidate) ? "already-current" : "conflict";
    applyFinding(
      catalog,
      { id: suggestionId(row), step: "scan" },
      {
        race: row.candidate.name,
        field: "new_race",
        url: evidence.url,
      },
      row.candidate,
    );
    await validateCatalog(catalog);
    return "applied";
  }
  const target = catalogTarget(catalog, row);
  if (!target) return "unmatched";
  const before = observedValue(target, row.field);
  if (sameValue(before, row.candidate)) return "already-current";
  if (!sameValue(before, row.previous)) return "conflict";
  if (row.field === "schedule") {
    if (
      !/^20\d{2}-\d{2}-\d{2}$/.test(row.candidate) ||
      target.date !== target.endDate ||
      target.groups.some(
        (group) => group.date !== target.date || (group.endDate && group.endDate !== target.date),
      )
    )
      return "manual";
    const applyDate = (field, group) =>
      applyFinding(
        catalog,
        { id: suggestionId(row), step: "scan" },
        {
          race_id: row.editionId,
          group: group?.id,
          group_id: group?.id,
          field,
          before: row.previous,
          after: row.candidate,
          url: evidence.url,
          checked_at: evidence.checkedAt,
        },
        null,
      );
    applyDate("date");
    applyDate("endDate");
    for (const group of target.groups) {
      applyDate("date", group);
      if (group.endDate) applyDate("endDate", group);
    }
    await validateCatalog(catalog);
    return "applied";
  }
  if (
    (row.channelId && !channelFields.has(row.field)) ||
    (!row.channelId &&
      !(row.groupId
        ? /^(?:course\.(map|elevation|start|finish|assembly|aid|medical)|date|endDate|distanceKm|limit|startTime|venue|logistics)$/.test(
            row.field,
          )
        : ["status", "date", "endDate", "announcement", "venue", "transport"].includes(row.field)))
  )
    return "manual";
  if (["registrationOpensAt", "registrationClosesAt"].includes(row.field)) {
    const legacy = row.field === "registrationClosesAt" ? "deadline" : "registrationStart";
    const dateOnly = /^20\d{2}-\d{2}-\d{2}$/.test(row.candidate);
    if (
      dateOnly &&
      typeof before === "string" &&
      before.includes("T") &&
      new Date(Date.parse(before) + 8 * 3600000).toISOString().slice(0, 10) === row.candidate
    )
      return "already-current";
    const writeDate = (field, value) =>
      applyFinding(
        catalog,
        { id: suggestionId(row), step: "scan" },
        {
          race_id: row.editionId,
          group: row.groupId,
          group_id: row.groupId,
          channel_id: row.channelId,
          field,
          before: target[field] ?? "null",
          after: value,
          url: evidence.url,
          checked_at: evidence.checkedAt,
        },
        null,
      );
    if (dateOnly) {
      if (target[row.field]) writeDate(row.field, "");
      writeDate(legacy, row.candidate);
      await validateCatalog(catalog);
      return "applied";
    }
    if (
      typeof row.candidate === "string" &&
      /^20\d{2}-\d{2}-\d{2}T/.test(row.candidate) &&
      target[legacy]
    ) {
      const time = Date.parse(row.candidate);
      if (!Number.isFinite(time)) return "manual";
      const day = new Date(time + 8 * 3600000).toISOString().slice(0, 10);
      if (target[legacy] !== day) writeDate(legacy, day);
    }
  }
  const untilFull = row.field === "registrationClosesAt" && row.candidate === "額滿即止";
  if (untilFull && before !== null) return "manual";
  const courseChange = row.field.startsWith("course.");
  const field = courseChange ? "course" : untilFull ? "registrationDeadlineCondition" : row.field;
  const current =
    field === "status" && target.publicFormUnavailableSourceId ? "not-listed" : target[field];
  const next = courseChange
    ? { ...target.course, version: row.routeVersion, [row.field.slice(7)]: row.candidate }
    : untilFull
      ? "until-full"
      : row.candidate;
  const serialize = (value) => (typeof value === "string" ? value : JSON.stringify(value));
  if (
    !row.groupId &&
    row.field === "date" &&
    catalog.find((race) => race.id === row.editionId)?.date !== row.candidate &&
    !/^20\d{2}-\d{2}-\d{2}$/.test(row.candidate)
  )
    return "manual";
  applyFinding(
    catalog,
    { id: suggestionId(row), step: detailFields.has(field) ? "details" : "scan" },
    {
      race_id: row.editionId,
      group: row.groupId,
      group_id: row.groupId,
      channel_id: row.channelId ?? undefined,
      field,
      before: serialize(current ?? null),
      after: serialize(next),
      url: evidence.url,
      checked_at: evidence.checkedAt,
    },
    null,
  );
  if (!row.groupId && row.field === "status") {
    const status = next;
    const oldNotice = target.announcement;
    if (
      ["cancelled", "postponed"].includes(status) ||
      (oldNotice && ["cancelled", "postponed"].includes(oldNotice.kind) && status === "scheduled")
    ) {
      const announcement =
        status === "scheduled"
          ? ""
          : JSON.stringify({
              kind: status,
              summary: evidence.quote,
              sourceId: "",
            });
      applyFinding(
        catalog,
        { id: suggestionId(row), step: "scan" },
        {
          race_id: row.editionId,
          field: "announcement",
          before: serialize(oldNotice ?? null),
          after: announcement,
          url: evidence.url,
          checked_at: evidence.checkedAt,
        },
        null,
      );
    }
  }
  await validateCatalog(catalog);
  return "applied";
}

const publicText = (value) =>
  escapeHtml(
    String(value ?? "")
      .replace(/[\r\n]+/g, " ")
      .slice(0, 420),
  )
    .replace(/[\\[\]()*_!`|~]/g, (character) => "\\" + character)
    .replace(/@/g, "&#64;");

export async function submitProposal(api, row) {
  const evidence = proposalValue(row);
  const branch = branchFor(row);
  const owner = api.repo.split("/")[0];
  const id = suggestionId(row);
  const matching = () =>
    api.api(
      "/pulls?state=all&per_page=100&head=" +
        encodeURIComponent(owner + ":" + branch) +
        "&base=main",
    );
  const pulls = await matching();
  const exact = pulls.find((pr) => pr.body?.includes("<!-- race-monitoring:" + id + " -->"));
  if (exact)
    return {
      state: "linked",
      number: exact.number,
      ...(exact.base?.sha ? { main: exact.base.sha } : {}),
    };
  let open;
  for (let page = 1; !open; page++) {
    const recent = await api.api("/pulls?state=open&base=main&per_page=100&page=" + page);
    open = recent.find((pr) =>
      pr.head?.ref?.startsWith("race-monitoring/" + row.key.slice(0, 32) + "-"),
    );
    if (recent.length < 100) break;
  }
  if (open) return { state: "existing-review", number: open.number };
  const main = await api.ref("main");
  const catalog = await api.catalog(main);
  const latest = catalogTarget(catalog, row);
  const current = latest ? observedValue(latest, row.field) : null;
  let state;
  try {
    state = await applyProposal(catalog, row);
  } catch (error) {
    if (error.status === 400 || error.statusCode === 400) return { state: "manual", main, current };
    throw error;
  }
  if (state !== "applied") return { state, main, current };
  const existing = await api.ref(branch, true);
  let head = existing;
  if (!head) {
    await api.api("/git/refs", {
      method: "POST",
      body: { ref: "refs/heads/" + branch, sha: main },
    });
    head = main;
  }
  if (head !== main) {
    const commit = await api.api("/commits/" + head);
    if (commit.commit.message !== "Race monitoring " + id || commit.parents?.[0]?.sha !== main)
      return { state: "branch-needs-review" };
  }
  if ((await api.ref("main")) !== main) return { state: "refresh-main" };
  if (head === main) await api.writeCatalog(branch, head, catalog, "Race monitoring " + id);
  const previous = await matching();
  const found = previous.find(
    (pr) => pr.state === "open" || pr.body?.includes("<!-- race-monitoring:" + id + " -->"),
  );
  if (found) return { state: "linked", number: found.number };
  const body = [
    "<!-- race-monitoring:" + id + " -->",
    [row.raceName, row.year, row.groupName, row.channelName, row.field].map(publicText).join(" · "),
    "",
    "- 原值 " + publicText(JSON.stringify(row.previous)),
    "- 建議值 " + publicText(JSON.stringify(row.candidate)),
    "- 官方資料 " + publicText(evidence.quote),
    "- 查閱時間 " + publicText(evidence.checkedAt),
    "- 出處 " + publicText(evidence.url),
    "",
    "巡查覆核建議，請核對適用範圍及官方資料。",
  ].join("\n");
  const pr = await api.api("/pulls", {
    method: "POST",
    body: {
      title: "官方資料覆核 · " + publicText(row.raceName) + " · " + row.field,
      head: branch,
      base: "main",
      body,
    },
  });
  return { state: "linked", number: pr.number, main };
}

export async function publicationResult(api, number, row, read = (_key, request) => request()) {
  const pr = await read("pull:" + number, () => api.api("/pulls/" + number));
  if (pr.state !== "closed") return null;
  if (!pr.merged) return { state: "closed", number };
  const merge = await read("commit:" + pr.merge_commit_sha, () => api.api("/commits/" + pr.merge_commit_sha));
  const catalog = (sha) => read("catalog:" + sha, () => api.catalog(sha));
  const [before, after] = await Promise.all([catalog(merge.parents[0].sha), catalog(merge.sha)]);
  const old = catalogTarget(before, row);
  const next = catalogTarget(after, row);
  const prior = old ? observedValue(old, row.field) : null;
  const current = next ? observedValue(next, row.field) : null;
  return {
    state:
      !sameValue(prior, current) && sameValue(current, row.candidate) ? "merged" : "not-adopted",
    number,
    merge: merge.sha,
    prior,
    current,
  };
}

// Keep an edition's independent field changes in one review. A branch value that
// differs from both main and the submitted value belongs to the reviewer.
export async function editionPulls(api) {
  const pulls = [];
  for (let page = 1; ; page++) {
    const batch = await api.api("/pulls?state=all&base=main&per_page=100&page=" + page);
    pulls.push(...batch.filter((pr) => pr.head?.ref?.startsWith("race-monitoring/")));
    if (batch.length < 100) return pulls;
  }
}

export async function submitEdition(api, rows, listPulls = () => editionPulls(api)) {
  const edition = rows[0]?.editionId;
  if (!edition || rows.some((row) => row.editionId !== edition))
    throw new Error("內容 PR 只可包含同一屆次");
  const prefix = "race-monitoring/edition-" + publicHash(edition).slice(0, 24) + "-";
  const results = new Map();
  const marker = (id) => "<!-- race-monitoring:" + id + " -->";
  const fieldMarker = (row) => "<!-- race-field:" + row.key + " -->";
  const pulls = (await listPulls()).filter((pr) =>
    pr.head?.ref?.startsWith(prefix) || rows.some((row) => pr.head?.ref === branchFor(row)),
  );
  const open = pulls.find((pr) => pr.state === "open" && pr.head?.ref?.startsWith(prefix));
  const main = await api.ref("main");
  const mainCatalog = await api.catalog(main);
  const set = rows.filter((row) => {
    const id = suggestionId(row);
    const prior = pulls.find((pr) => pr.body?.includes(marker(id)));
    if (prior) results.set(id, { state: "linked", number: prior.number, main });
    return !prior;
  });
  if (!set.length) return results;
  const branch = open?.head.ref ?? prefix + publicHash(set.map(suggestionId).sort()).slice(0, 24);
  const existing = await api.ref(branch, true);
  const head = existing ?? main;
  let draft = structuredClone(head === main ? mainCatalog : await api.catalog(head));
  const applied = [];
  const recovered = [];
  const receipt = head !== main ? await api.api("/git/commits/" + head) : null;
  for (const row of set) {
    const id = suggestionId(row);
    const live = catalogTarget(mainCatalog, row);
    const current = live ? observedValue(live, row.field) : null;
    const branchTarget = catalogTarget(draft, row);
    const branchValue = branchTarget ? observedValue(branchTarget, row.field) : null;
    const recoveredWrite = receipt?.message.split("\n").includes("Race-proposal: " + id);
    if (
      recoveredWrite &&
      sameValue(branchValue, row.candidate) &&
      !sameValue(current, row.candidate) &&
      sameValue(current, row.previous)
    ) {
      recovered.push(row);
      continue;
    }
    if (sameValue(current, row.candidate) && live) {
      results.set(id, { state: "already-current", main, current });
      continue;
    }
    if (
      open?.body?.includes(fieldMarker(row)) ||
      !sameValue(current, row.previous) ||
      !sameValue(branchValue, current)
    ) {
      results.set(id, { state: "conflict", main, current, branchValue });
      continue;
    }
    const next = structuredClone(draft);
    let state;
    try {
      state = await applyProposal(next, row);
    } catch (error) {
      if (error.status !== 400 && error.status !== 409) throw error;
      state = "manual";
    }
    if (state === "applied") {
      draft = next;
      applied.push(row);
    } else results.set(id, { state, main, current });
  }
  if (!applied.length && !recovered.length) return results;
  if (!existing)
    await api.api("/git/refs", {
      method: "POST",
      body: { ref: "refs/heads/" + branch, sha: main },
    });
  if ((await api.ref("main")) !== main || (await api.ref(branch)) !== head)
    throw new Error("main 或內容 PR 已更新，請重試");
  if (applied.length) {
    const message = [
      "Race monitoring edition update",
      "",
      ...[...recovered, ...applied].map((row) => "Race-proposal: " + suggestionId(row)),
    ].join("\n");
    await api.commitCatalog(branch, head, draft, message);
  }
  const report = [...recovered, ...applied]
    .flatMap((row) => {
      const proof = proposalValue(row);
      return [
        marker(suggestionId(row)),
        fieldMarker(row),
        "### " +
          [row.year, row.groupName, row.channelName, row.field]
            .filter(Boolean)
            .map(publicText)
            .join(" · "),
        "- 原值 " + publicText(JSON.stringify(row.previous)),
        "- 建議值 " + publicText(JSON.stringify(row.candidate)),
        "- 官方資料 " + publicText(proof.quote),
        "- 查閱時間 " + publicText(proof.checkedAt),
        "- 出處 " + publicText(proof.url),
        "",
      ];
    })
    .join("\n");
  let pr;
  if (open) {
    const latest = await api.api("/pulls/" + open.number);
    if (latest.state !== "open") throw new Error("內容 PR 已關閉，請重試");
    pr = await api.api("/pulls/" + open.number, {
      method: "PATCH",
      body: { body: [latest.body, report].filter(Boolean).join("\n\n") },
    });
  } else {
    pr = await api.api("/pulls", {
      method: "POST",
      body: {
        title: "官方資料覆核 · " + publicText(rows[0].raceName),
        head: branch,
        base: "main",
        body: report,
      },
    });
  }
  for (const row of [...recovered, ...applied])
    results.set(suggestionId(row), { state: "linked", number: pr.number, main });
  return results;
}
