import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateBackup } from "../scripts/content-management/materials.mjs";
import { ContentStore, raceCatalog } from "../scripts/content-management/store.mjs";
import {
  OfficialSourceError,
  readOfficialPage,
} from "../scripts/content-management/registration-sources.mjs";
import { renderRaces } from "../scripts/content-management/views.mjs";
import {
  applyProposal,
  submitProposal,
  publicationResult,
} from "../scripts/race-monitoring/publish.mjs";
import { scanCatalog, fieldKey, preview } from "../scripts/race-monitoring/scan.mjs";
import { MonitoringStore } from "../scripts/race-monitoring/store.mjs";
import { monitoringDetail } from "../scripts/race-monitoring/view.mjs";
import { validCourseDetails } from "../src/lib/course-details.ts";

const at = "2026-12-01T04:00:00.000Z";
const url = "https://www.hkmarathon.com/zh-hant/youth-run";
const id = "schkm-youth-2027";
const catalog = () => structuredClone(raceCatalog.filter((race) => race.id === id));
const evidence = (value, quote = "虛構官方測試") => ({ value, quote, url, checkedAt: at });
function fixture(overrides = {}) {
  const race = catalog()[0];
  const group = race.groups[0];
  const row = {
    editionId: id,
    year: 2027,
    raceName: race.name,
    groupId: group.id,
    groupName: group.name,
    channelId: group.channels[0].id,
    channelName: group.channels[0].name,
    field: "price",
    status: "change",
    previous: 200,
    candidate: 250,
    sources: [{ url, status: "read", checkedAt: at }],
    evidence: [evidence(250)],
    ...overrides,
  };
  return { ...row, key: fieldKey(row) };
}
const run = (rows, id = "1", time = at) => ({
  kind: "run",
  payload: { version: 1, id, at: time, rows, attempts: [] },
});
const path = (id) => "race-monitoring/v1/2026-12/" + id + ".json";

test("official source distinguishes login, 403, 404 and observes bounded Retry-After", async () => {
  const load = (request, wait) => readOfficialPage(new URL(url), { request, wait });
  await assert.rejects(
    () =>
      load(
        async () =>
          new Response(null, {
            status: 302,
            headers: { location: "/accounts/login" },
          }),
      ),
    { kind: "login" },
  );
  for (const [status, kind] of [
    [403, "blocked"],
    [404, "missing"],
  ])
    await assert.rejects(() => load(async () => new Response(null, { status })), { kind });
  const delays = [];
  const page = await load(
    async () =>
      delays.length
        ? new Response("<p>資料</p>", { headers: { "content-type": "text/html" } })
        : new Response(null, { status: 429, headers: { "Retry-After": "2" } }),
    async (ms) => delays.push(ms),
  );
  assert.deepEqual(delays, [2000]);
  assert.match(page.digest, /^[a-f0-9]{64}$/);
});

test("preview compares official values without state writes and retains an older course map as history", async () => {
  const official = new Response(
    `<h1>躍動少年跑</h1><p>比賽日期2027年1月16日</p>
    <p>起／終點九龍啟德青年運動場</p><p>報名費 250 港元正</p>
    <a href="https://resources.hkmarathon.com/SCHKM2026_Youth_Run_Map.jpg">賽道路線圖</a>`,
    { headers: { "content-type": "text/html" } },
  );
  const data = catalog();
  delete data[0].groups[0].course;
  const before = JSON.stringify(data);
  const options = {
    raceId: id,
    source: url,
    clock: () => Date.parse(at),
    load: (source) => readOfficialPage(source, { request: async () => official.clone() }),
  };
  const first = preview(await scanCatalog(data, options));
  const second = preview(await scanCatalog(data, options));
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(data), before);
  assert.ok(first.changes.some((row) => row.field === "price" && row.candidate === 250));
  assert.ok(
    first.followUps.some((row) => row.field === "course.map" && row.status === "past-edition"),
  );
  assert.ok(
    first.followUps.some((row) => row.field === "course.elevation" && row.status === "not-found"),
  );
  assert.ok(first.changes.some((row) => row.field === "course.start"));
  assert.ok(first.changes.some((row) => row.field === "course.finish"));
  const failure = await scanCatalog(data, {
    ...options,
    load: async () => {
      throw new OfficialSourceError("blocked", "403");
    },
  });
  assert.equal(preview(failure).changes.length, 0);
  assert.equal(preview(await scanCatalog(data, options)).changes.length, first.changes.length);
});

test("private sync preserves field history, candidate matching, manual decisions and backup recovery", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "nxtgo-monitor-"));
  const content = new ContentStore(join(tmp, "private.sqlite"), "manual", catalog());
  const data = new MonitoringStore(content);
  const scope = {
    editionId: "candidate-youth-2027",
    candidateEdition: true,
    channelId: null,
    channelName: "",
    routeVersion: "v1",
  };
  const gap = fixture({
    ...scope,
    field: "course.elevation",
    status: "not-found",
    previous: null,
    candidate: null,
    evidence: [],
  });
  const login = fixture({
    ...scope,
    field: "course.map",
    status: "login",
    previous: null,
    candidate: null,
    sources: [{ url, status: "login", checkedAt: at }],
    evidence: [],
  });
  const medical = fixture({
    ...scope,
    field: "course.medical",
    status: "conflict",
    previous: null,
    candidate: null,
    evidence: [evidence("站點甲"), evidence("站點乙")],
  });
  const files = [{ path: path("1.run"), read: async () => run([gap, login, medical]) }];
  const journal = { records: async () => files };
  let restored;
  try {
    assert.match(renderRaces(content, "fixture"), /尚未同步/);
    assert.equal((await data.sync(journal)).imported, 1);
    assert.equal((await data.sync(journal)).imported, 0);
    assert.match(renderRaces(content, "fixture"), /待跟進（3）/);
    assert.match(monitoringDetail(content, new URLSearchParams("reason=login")), /需登入/);
    assert.match(
      monitoringDetail(content, new URLSearchParams("reason=conflict")),
      /站點甲.*站點乙/s,
    );
    await data.decide({
      key: gap.key,
      actor: "fixture",
      reason: "虛構拒絕原因",
      action: "rejected",
    });
    await data.decide({
      key: medical.key,
      actor: "fixture",
      reason: "虛構補證",
      action: "evidence",
      value: { serviceAnnounced: true },
      url,
      quote: "有醫療支援",
      publicEvidence: true,
    });
    data.match({ candidate: gap.editionId, edition: id, actor: "fixture", reason: "同屆" });
    const backup = await privateBackup({ content, root: tmp });
    const manifest = JSON.parse(readFileSync(join(backup.directory, "manifest.json"), "utf8"));
    assert.match(manifest.files[0].sha256, /^[a-f0-9]{64}$/);
    restored = new ContentStore(join(backup.directory, "content.sqlite"), "manual", catalog());
    const restoredData = new MonitoringStore(restored);
    assert.equal(restored.db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(restoredData.decision(gap.key), data.decision(gap.key));
    assert.deepEqual(restoredData.decision(medical.key), data.decision(medical.key));
    assert.equal(restoredData.matches().get(gap.editionId), id);
    files.push(
      { path: path("2.run"), read: async () => run([gap], "2", "2026-12-03T00:00:00Z") },
      { path: path("3.run"), read: async () => run([login], "3", "2026-12-04T00:00:00Z") },
    );
    assert.equal((await restoredData.sync(journal)).imported, 2);
    assert.equal((await restoredData.sync(journal)).imported, 0);
    assert.equal(restoredData.records().length, 3);
    assert.equal(restoredData.history(gap.key).length, 2);
  } finally {
    restored?.close();
    content.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("submitted proposals recover response loss, require recheck on a third value and record merge outcomes", async () => {
  const row = fixture();
  const before = catalog();
  const refs = new Map([["main", "main1"]]);
  const branches = new Map();
  const pulls = [];
  let postLoss = true;
  let main = before;
  let merged;
  const api = {
    repo: "fixture/running-table",
    async ref(branch) {
      return refs.get(branch) ?? null;
    },
    async catalog(ref) {
      return structuredClone(ref === "merge1" ? merged : main);
    },
    async writeCatalog(branch, head, result, message) {
      assert.equal(head, "main1");
      refs.set(branch, "ours1");
      branches.set("ours1", { commit: { message }, parents: [{ sha: "main1" }] });
      merged = structuredClone(result);
    },
    async api(path, options) {
      if (path.startsWith("/pulls?")) return pulls;
      if (path === "/git/refs") {
        refs.set(options.body.ref.slice(11), options.body.sha);
        return {};
      }
      if (path === "/pulls") {
        pulls.push({ number: 1, state: "open", body: options.body.body });
        if (postLoss) {
          postLoss = false;
          throw Error("response lost");
        }
        return pulls[0];
      }
      if (path === "/pulls/1") return pulls[0];
      if (path === "/commits/merge1") return { sha: "merge1", parents: [{ sha: "main1" }] };
      return branches.get(path.split("/").at(-1));
    },
  };
  const changed = catalog();
  changed[0].groups[0].channels[0].price = 225;
  main = changed;
  assert.equal((await submitProposal(api, row)).state, "conflict");
  main = before;
  await assert.rejects(() => submitProposal(api, row), /response lost/);
  assert.deepEqual(await submitProposal(api, row), { state: "linked", number: 1 });
  assert.equal(pulls.length, 1);
  assert.equal(await publicationResult(api, 1, row), null);
  Object.assign(pulls[0], { state: "closed", merged: true, merge_commit_sha: "merge1" });
  assert.equal((await publicationResult(api, 1, row)).state, "merged");
  merged[0].groups[0].channels[0].price = 240;
  assert.equal((await publicationResult(api, 1, row)).state, "not-adopted");
  pulls[0].merged = false;
  assert.equal((await publicationResult(api, 1, row)).state, "closed");
});

test("course records preserve same-place endpoints, repeated passes, PDF metadata and medical uncertainty", async () => {
  const data = catalog();
  const group = data[0].groups[0];
  const station = { name: "共用站", kilometre: "約 5 公里", location: "公園", pass: "第 1 圈" };
  const course = {
    version: "v1",
    map: { url, page: 4, digest: "a".repeat(64) },
    start: { name: "公園" },
    finish: { name: "公園" },
    aid: [station, { ...station, pass: "第 2 圈" }],
    medical: { serviceAnnounced: true },
  };
  assert.equal(validCourseDetails(course), true);
  assert.equal(validCourseDetails({ ...course, map: { url: "javascript:alert(0)" } }), false);
  const row = fixture({
    channelId: null,
    channelName: "",
    routeVersion: "v1",
    field: "course.map",
    previous: null,
    candidate: course.map,
    evidence: [evidence(course.map)],
  });
  assert.equal(await applyProposal(data, row), "applied");
  assert.deepEqual(group.course.map, course.map);
  const replacement = { ...course.map, digest: "b".repeat(64) };
  assert.equal(
    await applyProposal(data, {
      ...row,
      previous: course.map,
      candidate: replacement,
      evidence: [evidence(replacement)],
    }),
    "applied",
  );
  assert.equal(group.course.map.digest, replacement.digest);
  assert.equal(group.course.map.url, course.map.url);
});

test("offline sync queues day 2 and day 7 separately and deduplicates repeat runs", async () => {
  const { EditorialJobs } = await import("../scripts/content-management/editorial-jobs.mjs");
  const content = new ContentStore(":memory:", "demo", catalog());
  try {
    const monitor = new MonitoringStore(content);
    monitor.ingest(path("round1"), run([], "round1", "2027-01-18T00:17:00Z"));
    assert.deepEqual(
      new EditorialJobs(content).list().map(({ round }) => round),
      [2],
    );
    monitor.ingest(path("round2"), run([], "round2", "2027-01-25T00:17:00Z"));
    monitor.ingest(path("round3"), run([], "round3", "2027-01-26T00:17:00Z"));
    assert.deepEqual(
      new EditorialJobs(content)
        .list()
        .map(({ round }) => round)
        .sort(),
      [2, 7],
    );
  } finally {
    content.close();
  }
});

test("official structured data discovers new editions and scopes a sellout to the named channel", async () => {
  const data = catalog();
  const race = data[0];
  const group = race.groups[0];
  const [channel] = group.channels;
  group.channels.push({ ...channel, id: "second-general", name: "其他渠道" });
  const event = {
    "@type": "SportsEvent",
    name: race.name,
    alternateName: race.englishName,
    startDate: race.date,
    location: { address: { addressCountry: "HK" } },
    offers: {
      "@type": "Offer",
      name: group.name + channel.name,
      url: channel.registrationUrl,
      availability: "https://schema.org/SoldOut",
    },
  };
  const newcomer = {
    "@type": "SportsEvent",
    name: "Fixture Hong Kong Road Race 2027",
    alternateName: "虛構香港路跑2027",
    startDate: "2027-02-01",
    location: { name: "Hong Kong" },
  };
  const source = race.sourceUrl;
  const fixed = (events) => async () => ({ text: "虛構賽事", anchors: [], events });
  const run = await scanCatalog(data, {
    raceId: race.id,
    source,
    clock: () => Date.parse(at),
    load: fixed([event, newcomer]),
  });
  const sellout = run.rows.filter((row) => row.field === "status" && row.candidate === "full");
  assert.deepEqual(
    sellout.map((row) => row.channelId),
    [channel.id],
  );
  const candidate = run.rows.find((row) => row.candidate === newcomer.startDate);
  assert.equal(candidate.candidateEdition, true);
  const swapped = { ...newcomer, name: newcomer.alternateName, alternateName: newcomer.name };
  const repeat = await scanCatalog(data, {
    raceId: race.id,
    source,
    clock: () => Date.parse(at),
    load: fixed([{ ...event, offers: { ...event.offers, name: "一般渠道" } }, swapped]),
  });
  assert.ok(!repeat.rows.some((row) => row.candidate === "full"));
  assert.equal(repeat.rows.find((row) => row.candidate === newcomer.startDate).key, candidate.key);
});

test("grouped edition submissions append independent fields and keep reviewer edits", async () => {
  const { submitEdition, suggestionId } = await import("../scripts/race-monitoring/publish.mjs");
  const base = catalog();
  delete base[0].groups[0].course;
  const heads = new Map([["main", "root"]]);
  const snapshots = new Map([["root", base]]);
  const commits = new Map([["root", { message: "" }]]);
  const pulls = [];
  let failResponse = true;
  const api = {
    repo: "fixture/repo",
    async ref(branch) {
      return heads.get(branch) ?? null;
    },
    async catalog(rev) {
      return structuredClone(snapshots.get(rev));
    },
    async commitCatalog(branch, head, rows, message) {
      assert.equal(heads.get(branch), head);
      const sha = "commit-" + snapshots.size;
      heads.set(branch, sha);
      snapshots.set(sha, structuredClone(rows));
      commits.set(sha, { message });
    },
    async api(path, request) {
      if (path.startsWith("/pulls?")) return pulls.slice();
      if (path.startsWith("/git/commits/")) return commits.get(path.split("/").at(-1));
      if (path === "/git/refs") {
        heads.set(request.body.ref.slice("refs/heads/".length), request.body.sha);
        return {};
      }
      if (path === "/pulls") {
        pulls.push({
          number: 1,
          state: "open",
          body: request.body.body,
          head: { ref: request.body.head },
        });
        if (failResponse) {
          failResponse = false;
          throw Error("response dropped");
        }
        return pulls[0];
      }
      if (path === "/pulls/1") {
        if (request?.method === "PATCH") pulls[0].body = request.body.body;
        return pulls[0];
      }
      throw Error(path);
    },
  };
  const price = fixture();
  const start = fixture({
    field: "course.start",
    channelId: null,
    channelName: "",
    routeVersion: "v1",
    previous: null,
    candidate: { name: "測試起點" },
    evidence: [evidence({ name: "測試起點" })],
  });
  await assert.rejects(submitEdition(api, [price, start]), /response dropped/);
  const replay = await submitEdition(api, [price, start]);
  assert.equal(pulls.length, 1);
  assert.equal(replay.get(suggestionId(price)).number, 1);
  assert.equal(replay.get(suggestionId(start)).number, 1);
  const branch = pulls[0].head.ref;
  const edited = await api.catalog(await api.ref(branch));
  edited[0].groups[0].channels[0].price = 275;
  await api.commitCatalog(branch, await api.ref(branch), edited, "editor update");
  const finish = fixture({
    ...start,
    field: "course.finish",
    candidate: { name: "測試終點" },
    evidence: [evidence({ name: "測試終點" })],
  });
  const update = await submitEdition(api, [finish]);
  assert.equal(update.get(suggestionId(finish)).number, 1);
  assert.equal(pulls.length, 1);
  const current = await api.catalog(await api.ref(branch));
  assert.equal(current[0].groups[0].channels[0].price, 275);
  assert.deepEqual(current[0].groups[0].course.finish, { name: "測試終點" });
  const { runMonitoring } = await import("../scripts/race-monitoring/runner.mjs");
  const persisted = new Map();
  const journal = {
    async privateBranch() {
      return "main";
    },
    async api(resource) {
      return persisted.get(resource.slice("/contents/".length).split("?")[0]) ?? null;
    },
    async records() {
      return [...persisted].map(([path, event]) => ({ path, read: async () => event }));
    },
    async putRecord(path, event) {
      if (!persisted.has(path)) persisted.set(path, event);
      return persisted.get(path);
    },
  };
  const item = fixture({
    field: "course.medical",
    channelId: null,
    channelName: "",
    routeVersion: "v1",
    previous: null,
    candidate: { serviceAnnounced: true },
    evidence: [evidence({ serviceAnnounced: true })],
  });
  let scans = 0;
  const options = {
    journal,
    publication: api,
    id: "10",
    prefix: "race-monitoring/v1/2026-12/10",
    scan: async () => {
      scans++;
      return run([item], "10").payload;
    },
  };
  await runMonitoring(options);
  await runMonitoring(options);
  assert.equal(scans, 1);
  assert.equal(persisted.size, 2);
  assert.equal(pulls.length, 1);
  const content = new ContentStore(":memory:", "demo", base);
  try {
    assert.equal((await new MonitoringStore(content).sync(journal)).imported, 2);
    assert.equal((await new MonitoringStore(content).sync(journal)).imported, 0);
    assert.equal(new MonitoringStore(content).publication(item).number, 1);
  } finally {
    content.close();
  }
});

test("federation calendar supports split date and name cells without borrowing a year", async () => {
  const { discoverEvents } = await import("../scripts/race-monitoring/discovery.mjs");
  const page = {
    url: "https://www.hkaaa.com/en/template.php?menu_refid=72&refid=98",
    checkedAt: at,
    text: "Event Calendar",
    status: "read",
    tableRows: [
      ["21 Feb (Sun)", "Fixture China Coast Marathon 2027", "Fixture"],
      ["7 Mar (Sun)", "A Road Race with unknown edition", "Fixture"],
      ["21 Feb (Sun)", "Hong Kong Trail Marathon 2027", "Fixture"],
    ],
  };
  const rows = discoverEvents([], page, "2026-12-01");
  assert.deepEqual(
    rows.map(({ candidate }) => candidate),
    ["2027-02-21"],
  );
});

test("candidate must have a full valid public listing supported by its own official date", async () => {
  const race = catalog()[0];
  const content = new ContentStore(":memory:", "manual", []);
  try {
    const monitor = new MonitoringStore(content);
    const row = fixture({
      editionId: "candidate-fixture-2027",
      raceName: race.name,
      candidateEdition: true,
      field: "date",
      groupId: null,
      groupName: "",
      channelId: null,
      channelName: "",
      status: "unverified",
      previous: null,
      candidate: race.date,
      evidence: [evidence(race.date)],
    });
    monitor.ingest(path("fixture-listing"), run([row], "fixture-listing"));
    const listing = {
      ...race,
      name: "虛構刊登測試",
      englishName: "Fixture race",
      sources: [
        { id: "fixture-date", title: "虛構官方日期", url, checkedAt: at, fields: ["date"] },
        ...race.sources,
      ],
    };
    const decision = {
      key: row.key,
      action: "listing",
      actor: "fixture",
      reason: "已補齊",
      url,
      quote: "虛構日期及組別已核對",
      publicEvidence: true,
    };
    await assert.rejects(
      monitor.decide({ ...decision, value: { ...listing, date: "2027-02-02" } }),
      /日期證據/,
    );
    await assert.rejects(
      monitor.decide({ ...decision, value: { ...listing, groups: [] } }),
      /groups required/,
    );
    const saved = await monitor.decide({ ...decision, value: listing });
    const proposal = { ...row, field: "new_race", candidate: listing, evidence: [saved.evidence] };
    const publicCatalog = [];
    assert.equal(await applyProposal(publicCatalog, proposal), "applied");
    assert.equal(publicCatalog[0].id, listing.id);
    assert.equal(content.baseCatalog.length, 0);
  } finally {
    content.close();
  }
});

test("official course properties preserve PDF page, same URL replacements, separate categories and unknown stations", async () => {
  const race = catalog()[0];
  const [half] = race.groups;
  half.name = "Half marathon";
  const ten = { ...half, id: "fixture-10k", name: "10K" };
  race.groups.push(ten);
  const property = (name, value, extra) => ({ "@type": "PropertyValue", name, value, ...extra });
  const start = property("Start", { name: "公園" });
  const finish = property("Finish", { name: "公園" });
  const halfAsset = "https://www.hkmarathon.com/fixture-half.pdf#page=4";
  const tenAsset = "https://www.hkmarathon.com/fixture-10k.pdf#page=2";
  const oldAsset = "https://www.hkmarathon.com/fixture-2026.pdf";
  const event = {
    name: race.name,
    startDate: race.date,
    location: { name: "Hong Kong" },
    subEvent: [
      {
        name: half.name,
        additionalProperty: [
          property("Course map", { url: halfAsset }),
          start,
          finish,
          property("Aid station", { name: "共站", kilometre: "約 5 公里", pass: "首圈" }),
          property("Aid station", { name: "共站", kilometre: "約 5 公里", pass: "次圈" }),
          property("Medical station", { name: "共站", kilometre: "約 5 公里" }),
          property("Elevation profile", "待公布"),
        ],
      },
      {
        name: ten.name,
        additionalProperty: [
          property("Course map", { url: tenAsset }),
          property("Elevation profile", { url: oldAsset, edition: 2026 }),
          property("Medical support", true),
        ],
      },
    ],
  };
  let digest = "a".repeat(64);
  const page = {
    status: "read",
    url: race.sourceUrl,
    checkedAt: at,
    events: [event],
    text: "Fixture",
  };
  const { courseRows } = await import("../scripts/race-monitoring/course-source.mjs");
  const forGroup = async (group) =>
    new Map(
      (await courseRows(race, group, page, async () => digest)).map((row) => [row.field, row]),
    );
  const h = await forGroup(half);
  const t = await forGroup(ten);
  assert.equal(h.get("course.map").candidate.page, 4);
  assert.equal(t.get("course.map").candidate.page, 2);
  assert.deepEqual(h.get("course.start").candidate, h.get("course.finish").candidate);
  assert.deepEqual(
    h.get("course.aid").candidate.map(({ pass }) => pass),
    ["首圈", "次圈"],
  );
  assert.equal(h.get("course.medical").candidate.stations[0].name, "共站");
  assert.deepEqual(t.get("course.medical").candidate, { serviceAnnounced: true });
  assert.equal(h.get("course.elevation").status, "announced-later");
  assert.equal(t.get("course.elevation").evidence[0].historicalUrl, oldAsset);
  half.course = { version: "fixture", map: h.get("course.map").candidate };
  digest = "b".repeat(64);
  const replacement = (await forGroup(half)).get("course.map");
  assert.equal(replacement.status, "change");
  assert.equal(replacement.candidate.url, replacement.previous.url);
  assert.notEqual(replacement.candidate.digest, replacement.previous.digest);
});

test("verified deployment receipts are separate from catalog and merge history", () => {
  const content = new ContentStore(":memory:", "manual", catalog());
  try {
    const monitor = new MonitoringStore(content);
    const input = {
      commit: "d".repeat(40),
      url: "https://example.com/",
      actor: "fixture",
      reason: "isolated fixture receipt",
      deployedAt: "2025-11-01T08:17:00+08:00",
    };
    assert.deepEqual(monitor.deployments(), []);
    const receipt = monitor.recordDeployment(input);
    assert.deepEqual(monitor.recordDeployment(input), receipt);
    assert.throws(
      () => monitor.recordDeployment({ ...input, reason: "different evidence" }),
      /已有/,
    );
    assert.equal(monitor.deployments().length, 1);
    assert.deepEqual(monitor.records(), []);
    assert.deepEqual(content.baseCatalog, catalog());
  } finally {
    content.close();
  }
});

test("the selected official edition page can reschedule all same-day groups and publish a scoped cancellation", async () => {
  const [race] = catalog();
  const day = "2027-01-17";
  const page = {
    text: "Fixture",
    events: [
      {
        name: race.name,
        location: { name: "Hong Kong" },
        startDate: day,
        previousStartDate: race.date,
        eventStatus: "https://schema.org/EventRescheduled",
      },
    ],
  };
  const result = await scanCatalog([race], {
    raceId: race.id,
    source: race.sourceUrl,
    clock: () => Date.parse(at),
    load: async () => page,
  });
  const schedule = result.rows.find((row) => row.field === "schedule" && row.status === "change");
  assert.ok(schedule);
  assert.equal(await applyProposal([race], schedule), "applied");
  assert.equal(race.date, day);
  assert.ok(race.groups.every((group) => group.date === day));
  const cancellation = fixture({
    groupId: null,
    channelId: null,
    field: "status",
    previous: "scheduled",
    candidate: "cancelled",
    evidence: [evidence("cancelled", "虛構取消")],
  });
  assert.equal(await applyProposal([race], cancellation), "applied");
  assert.equal(race.announcement.kind, "cancelled");
  assert.equal(race.announcement.summary, "虛構取消");
});
