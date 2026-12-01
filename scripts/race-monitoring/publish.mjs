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
  "eligibility",
  "resultAnnouncedAt",
  "paymentClosesAt",
]);
const detailFields = new Set([
  "price",
  "eligibility",
  "resultAnnouncedAt",
  "paymentClosesAt",
  "course",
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
  const target = catalogTarget(catalog, row);
  if (!target) return "unmatched";
  const before = observedValue(target, row.field);
  if (sameValue(before, row.candidate)) return "already-current";
  if (!sameValue(before, row.previous)) return "conflict";
  if (
    (row.channelId && !channelFields.has(row.field)) ||
    (!row.channelId &&
      !(
        row.groupId && /^course\.(map|elevation|start|finish|assembly|aid|medical)$/.test(row.field)
      ))
  )
    return "manual";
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

export async function publicationResult(api, number, row) {
  const pr = await api.api("/pulls/" + number);
  if (pr.state !== "closed") return null;
  if (!pr.merged) return { state: "closed", number };
  const merge = await api.api("/commits/" + pr.merge_commit_sha);
  const [before, after] = await Promise.all([
    api.catalog(merge.parents[0].sha),
    api.catalog(merge.sha),
  ]);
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
