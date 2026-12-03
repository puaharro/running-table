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
import { monitoringDetail, monitoringSummary } from "../scripts/race-monitoring/view.mjs";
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
  const scanned = await scanCatalog(data, options);
  assert.equal(
    scanned.rows.some(({ field }) => field === "registrationOpensAt" || field === "course.assembly"),
    false,
  );
  const first = preview(scanned);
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
  const sweep = await scanCatalog(data, {
    ...options,
    source: undefined,
    load: (target) => target.href === url ? options.load(target) : Promise.resolve({ text: "" }),
    loadAsset: async () => assert.fail("An explicitly older Youth Run map must not be downloaded"),
  });
  assert.ok(sweep.rows.some((row) => row.field === "course.map" && row.status === "past-edition"));
  assert.ok(!sweep.attempts.some((attempt) => attempt.url.includes("SCHKM2026_Youth_Run_Map")));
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
  assert.equal(persisted.size, 3);
  assert.equal(pulls.length, 1);
  const quiet = await runMonitoring({
    ...options,
    id: "11",
    prefix: "race-monitoring/v1/2026-12/11",
    scheduled: true,
    scan: async () => ({
      ...run([], "11", "2026-12-02T00:17:00.000Z").payload,
      attempts: [
        { url, status: "read" },
        { url: url + "/unavailable", status: "blocked" },
      ],
    }),
  });
  assert.equal(pulls.length, 1);
  assert.deepEqual(
    [quiet.scheduled, quiet.read, quiet.unavailable, quiet.changes, quiet.linked, quiet.conflicts],
    [true, 1, 1, 0, 0, 0],
  );
  const content = new ContentStore(":memory:", "demo", base);
  try {
    const local = new MonitoringStore(content);
    assert.ok((await local.sync(journal)).imported >= 5);
    assert.equal((await local.sync(journal)).imported, 0);
    assert.equal(local.publication(item).number, 1);
    assert.deepEqual(local.latestRun({ scheduled: true }), quiet);
    assert.match(renderRaces(content), /最近完成定時巡查.*2026-12-02/);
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

test("group and route fields compare both the edition and linked official notice", async () => {
  const data = catalog();
  const race = data[0];
  const group = race.groups[0];
  const notice = new URL("/race-updates", url).href;
  const property = (name, value, unitCode) => ({ "@type": "PropertyValue", name, value, unitCode });
  const properties = (start, distance) => [
    {
      name: race.name,
      startDate: race.date,
      location: { name: "Hong Kong" },
      subEvent: {
        name: group.name,
        startDate: group.date,
        additionalProperty: [
          property("Start", { name: start }),
          property("Distance", distance, "km"),
        ],
      },
    },
  ];
  let mainEvents = [];
  const load = async (source) => ({
    text: "測試官方通告",
    anchors: source.href === url ? [{ url: notice, title: "重要通知" }] : [],
    events:
      source.href === notice
        ? properties("測試海旁起點", 3)
        : source.href === url
          ? mainEvents
          : [],
  });
  const runScan = () => scanCatalog(data, { raceId: id, clock: () => Date.parse(at), load });
  const fields = (run) =>
    run.rows.filter((row) => ["distanceKm", "course.start"].includes(row.field));
  const secondaryOnly = fields(await runScan());
  assert.equal(secondaryOnly.length, 2);
  assert.ok(
    secondaryOnly.every((row) => row.status === "change" && row.evidence[0].url === notice),
  );
  mainEvents = properties("測試運動場起點", 4);
  const conflict = await runScan();
  for (const row of fields(conflict)) {
    assert.equal(row.status, "conflict");
    assert.equal(row.candidate, null);
    assert.deepEqual(
      row.evidence.map(({ url }) => url),
      [url, notice],
    );
  }
  const content = new ContentStore(":memory:", "demo", data);
  try {
    new MonitoringStore(content).ingest(path("linked-conflict"), {
      kind: "run",
      payload: conflict,
    });
    const detail = monitoringDetail(content, new URLSearchParams("reason=conflict"));
    assert.match(detail, /測試海旁起點/);
    assert.match(detail, /測試運動場起點/);
  } finally {
    content.close();
  }
});

test("a PDF at the same URL is rechecked independently before the 14-day window", async () => {
  const data = catalog();
  const pdf = "https://resources.hkmarathon.com/test-guide.pdf";
  let bytes = "first version";
  let reads = 0;
  let clock = Date.parse(at);
  const options = {
    clock: () => clock,
    load: async (source) => ({
      text: "測試官方公告",
      digest: "unchanged HTML",
      anchors: source.href === url ? [{ url: pdf, title: "賽事手冊" }] : [],
    }),
    loadAsset: async (asset) => {
      assert.equal(asset, pdf);
      reads++;
      return bytes;
    },
  };
  const first = await scanCatalog(data, options);
  assert.equal(reads, 1);
  bytes = "replacement version";
  clock += 86400000;
  const nextDay = await scanCatalog(data, { ...options, previousRun: first });
  assert.equal(reads, 1);
  assert.equal(nextDay.documentChecks.find((check) => check.url === pdf).digest, "first version");
  clock += 6 * 86400000;
  const nextWeek = await scanCatalog(data, { ...options, previousRun: nextDay });
  assert.equal(reads, 2);
  const updated = nextWeek.rows.find((row) => row.field.startsWith("document."));
  assert.equal(updated.evidence[0].digest, "replacement version");
  assert.equal(updated.priorDigest, "first version");
  assert.equal(updated.key, first.rows.find((row) => row.field.startsWith("document.")).key);
  const content = new ContentStore(":memory:", "demo", data);
  try {
    const monitor = new MonitoringStore(content);
    monitor.ingest(path("old-document"), { kind: "run", payload: first });
    monitor.ingest(path("new-document"), { kind: "run", payload: nextWeek });
    assert.match(monitoringDetail(content, new URLSearchParams()), /同一網址附件版本已更新/);
  } finally {
    content.close();
  }
  clock = Date.parse("2027-01-03T04:00:00Z");
  const nearRace = await scanCatalog(data, { ...options, previousRun: nextWeek });
  clock += 86400000;
  const unavailableHome = await scanCatalog(data, {
    ...options,
    previousRun: nearRace,
    load: async () => {
      throw new OfficialSourceError("blocked", "403");
    },
  });
  assert.equal(reads, 4);
  assert.equal(
    unavailableHome.rows.find((row) => row.key === updated.key).evidence[0].digest,
    bytes,
  );
});

test("Sportsoho Hong Kong road cards merge exact dated aliases across sources and retain older candidate IDs", async () => {
  const sportsoho = "https://www.sportsoho.com/events";
  const federation = "https://www.hkaaa.com/en/template.php?menu_refid=72&refid=98";
  const card = (name, date) =>
    `<a href="/events/01a21c03-d0bc-7052-be33-f4fac0b65a02"><div>跑步</div><h3>${name}</h3><span>${date} 上午8:15</span><span>香港科學園</span></a>`;
  const html =
    card("測試平路慈善馬拉松 2027", "2027/1/31") +
    card("測試越野馬拉松 2027", "2027/1/31") +
    card("測試平路慈善馬拉松 2027", "2027/2/31");
  const first = await scanCatalog([], {
    source: federation,
    clock: () => Date.parse(at),
    load: async () => ({
      text: "官方賽事日曆",
      tableRows: [["31 Jan 2027 (Sun)", "測試平路慈善馬拉松 2027"]],
    }),
  });
  const [old] = first.rows;
  assert.ok(old.candidateEdition);
  const options = {
    clock: () => Date.parse(at),
    load: async (source) => {
      if (source.href === federation)
        return {
          text: "官方賽事日曆",
          tableRows: [["31 Jan 2027 (Sun)", "測試平路慈善馬拉松 2027"]],
        };
      if (source.href === sportsoho)
        return readOfficialPage(source, {
          request: async () => new Response(html, { headers: { "content-type": "text/html" } }),
        });
      return { text: "其他測試來源" };
    },
  };
  const merged = await scanCatalog([], { ...options, previousRun: first });
  assert.equal(merged.rows.length, 1);
  assert.equal(merged.rows[0].key, old.key);
  assert.equal(merged.rows[0].status, "unverified");
  assert.deepEqual(
    merged.rows[0].sources.map(({ url }) => url),
    [federation, sportsoho],
  );
  const missingFederation = await scanCatalog([], {
    ...options,
    source: sportsoho,
    previousRun: merged,
  });
  assert.equal(missingFederation.rows[0].key, old.key);
});

test("scheduled sources defer persistent errors and quiet channels while keeping official discovery", async () => {
  const { shouldCheck, steadyRegistration } = await import("../scripts/race-monitoring/efficiency.mjs");
  const day = 86400000;
  const start = Date.parse(at);
  const state = { checkedAt: at, status: "blocked", failures: 2 };
  assert.equal(shouldCheck(state, { now: start + day, scheduled: true }), false);
  assert.equal(shouldCheck(state, { now: start + 3 * day, scheduled: true, critical: true }), true);
  assert.equal(shouldCheck({ ...state, status: "login" }, { now: start + 14 * day, scheduled: true }), false);
  assert.equal(shouldCheck({ ...state, status: "login" }, { now: start, scheduled: false }), true);
  assert.equal(shouldCheck({ ...state, retryAt: start + day }, { now: start, scheduled: false }), false);
  assert.equal(steadyRegistration({ status: "closed", deadline: new Date(start + day).toISOString() }, start), false);

  const data = catalog();
  const [race] = data;
  race.id = "fixture-efficiency-2027";
  const quiet = "https://www.run2gather.com/fixture-closed";
  race.groups[0].channels = [{ id: "quiet", name: "Closed", type: "public", status: "closed", registrationUrl: quiet }];
  const requested = [];
  const options = {
    scheduled: true, clock: () => start,
    load: async (source, metric) => {
      metric.onRequest();
      requested.push(source.href);
      return { text: "測試公告" };
    },
  };
  const initial = await scanCatalog(data, options);
  assert.ok(requested.includes(quiet));
  requested.length = 0;
  const next = await scanCatalog(data, { ...options, previousRun: initial, clock: () => start + day });
  assert.ok(!requested.includes(quiet));
  assert.ok(requested.includes(race.sourceUrl));
  assert.ok(requested.includes("https://www.sportsoho.com/events"));
  assert.ok(next.efficiency.deferred >= 1);
  assert.equal(next.efficiency.requests, requested.length);
  assert.ok(!next.attempts.some((attempt) => attempt.url === quiet));
  requested.length = 0;
  await scanCatalog(data, { ...options, scheduled: false, dueOnly: true, previousRun: initial });
  assert.ok(!requested.includes(race.sourceUrl));
  assert.ok(!requested.includes(quiet));
  requested.length = 0;
  await scanCatalog(data, { ...options, scheduled: false, previousRun: initial });
  assert.ok(requested.includes(race.sourceUrl));
  assert.ok(requested.includes(quiet));
  const nearRace = Date.parse(race.date) - 7 * day;
  requested.length = 0;
  await scanCatalog(data, { ...options, previousRun: initial, clock: () => nearRace });
  assert.ok(requested.includes(quiet));
});

test("validated HTML and unchanged attachment responses reuse the right representation", async () => {
  const { readOfficialCourseAsset } = await import("../scripts/content-management/registration-sources.mjs");
  const page = await readOfficialPage(new URL(url), {
    request: async () => new Response("<p>測試公告</p>", { headers: { "content-type": "text/html", etag: '"html-1"' } }),
  });
  const house = await readOfficialPage(new URL(url), {
    cached: page,
    request: async (_source, options) => {
      assert.equal(options.headers["If-None-Match"], '"html-1"');
      return new Response(null, { status: 304 });
    },
  });
  assert.equal(house.reused, "not-modified");
  assert.equal(house.text, page.text);
  const repeated = await readOfficialPage(new URL(url), {
    cached: page,
    request: async () => new Response("<p>測試公告</p>", { headers: { "content-type": "text/html" } }),
  });
  assert.equal(repeated.reused, "same-content");

  const pdf = "https://resources.hkmarathon.com/efficiency-test.pdf";
  let totalBytes = 0;
  const first = await readOfficialCourseAsset(pdf, async () =>
    new Response("test file one", { headers: { "content-type": "application/pdf", etag: '"pdf-1"' } }),
    { withMetadata: true, onBytes: (amount) => { totalBytes += amount; } },
  );
  assert.ok(totalBytes > 0);
  const actual = await readOfficialCourseAsset(pdf, async (_source, options) => {
    assert.equal(options.headers["If-None-Match"], '"pdf-1"');
    return new Response("test file two", { headers: { "content-type": "application/pdf", etag: '"pdf-2"' } });
  }, { withMetadata: true, cached: first });
  assert.notEqual(actual.digest, first.digest);
  const reused = await readOfficialCourseAsset(pdf, async () => new Response(null, { status: 304 }),
    { cached: actual, withMetadata: true, onBytes: () => assert.fail("304 has no body to download") });
  assert.equal(reused.digest, actual.digest);
  assert.equal(reused.reused, "not-modified");
});

test("private sync resumes and sees an insertion into an older month without re-reading unchanged months", async () => {
  const { GitHubMonitor } = await import("../scripts/race-monitoring/github.mjs");
  const repo = "fixture/private";
  const oldMonth = "2026-11";
  const newMonth = "2026-12";
  const sha = (letter) => letter.repeat(40);
  const requests = [];
  let oldSha = sha("a");
  let interrupt = true;
  const connection = new GitHubMonitor(repo, "test", async (value) => {
    const pathname = new URL(value).pathname.replace("/repos/" + repo, "");
    requests.push(pathname);
    if (!pathname) return Response.json({ private: true, default_branch: "main" });
    if (pathname === "/git/ref/heads/main") return Response.json({ object: { sha: sha("e") } });
    if (pathname === "/contents/race-monitoring/v1")
      return Response.json([
        { type: "dir", name: oldMonth, sha: oldSha },
        { type: "dir", name: newMonth, sha: sha("b") },
      ]);
    if (pathname.startsWith("/git/trees/"))
      return Response.json({ tree: [{ type: "blob", path: "first.run.json" },
        ...(pathname.endsWith(sha("c")) ? [{ type: "blob", path: "late.run.json" }] : [])] });
    if (pathname.endsWith("late.run.json") && interrupt) return new Response(null, { status: 500 });
    return Response.json(run([], "42"));
  });
  const content = new ContentStore(":memory:", "demo", catalog());
  try {
    const monitor = new MonitoringStore(content);
    assert.equal((await monitor.sync(connection)).imported, 2);
    requests.length = 0;
    assert.equal((await monitor.sync(connection)).imported, 0);
    assert.ok(!requests.some((p) => p.startsWith("/git/trees/")));
    oldSha = sha("c");
    await assert.rejects(monitor.sync(connection), /HTTP 500/);
    interrupt = false;
    requests.length = 0;
    assert.equal((await monitor.sync(connection)).imported, 1);
    assert.ok(requests.includes("/git/trees/" + sha("c")));
    assert.ok(!requests.includes("/git/trees/" + sha("b")));
    assert.ok(!requests.some((p) => p.endsWith("first.run.json")));
  } finally {
    content.close();
  }
});

test("today groups by edition and sorts official changes, scoped deadlines, race week and due reviews", async (t) => {
  const races = catalog();
  const race = races[0];
  race.date = race.endDate = race.groups[0].date = "2027-01-16";
  const half = race.groups[0];
  half.name = "半馬";
  const channel = half.channels[0];
  delete channel.registrationClosesAt;
  channel.deadline = "2027-01-04";
  channel.registrationVerifiedAt = at;
  half.channels.push({
    ...channel,
    id: "until-full",
    name: "額滿即止渠道",
    deadline: undefined,
    registrationDeadlineCondition: "until-full",
  });
  const ten = { ...half, id: "10k", name: "10K", channels: [] };
  race.groups.push(ten);
  const other = { ...race, id: "other-race", name: "另一場", groups: [] };
  const content = new ContentStore(":memory:", "manual", [...races, other]);
  t.after(() => content.close());
  const store = new MonitoringStore(content);
  const page = (query = "", clock = "2027-01-02T15:59:00Z") =>
    monitoringDetail(content, new URLSearchParams(query), Date.parse(clock));
  const order = (html) =>
    [...html.matchAll(/<article class="panel" id="([^"]+)"/g)].map((m) => m[1]);
  const schedule = fixture({
    groupId: null,
    channelId: null,
    groupName: "",
    channelName: "",
    field: "schedule",
    previous: race.date,
    candidate: "2027-01-17",
    evidence: [evidence("2027-01-17")],
  });
  const registration = fixture({
    groupName: half.name,
    field: "registrationClosesAt",
    status: "conflict",
    previous: channel.deadline,
    candidate: null,
    evidence: [evidence("2027-01-04"), evidence("2027-01-09")],
  });
  const untilFull = fixture({
    groupName: half.name,
    channelId: "until-full",
    channelName: "額滿即止渠道",
    field: "registrationClosesAt",
    previous: "額滿即止",
    status: "unverified",
    candidate: null,
    evidence: [],
  });
  const route = fixture({
    groupId: ten.id,
    groupName: ten.name,
    channelId: null,
    channelName: "",
    routeVersion: "v2",
    field: "course.aid",
    candidate: "補給站",
    evidence: [evidence("補給站")],
  });
  const elevation = fixture({
    groupId: ten.id,
    groupName: ten.name,
    channelId: null,
    channelName: "",
    routeVersion: "v1",
    field: "course.elevation",
    status: "not-found",
    previous: null,
    candidate: null,
    evidence: [],
  });
  const blocked = fixture({
    editionId: other.id,
    raceName: other.name,
    groupId: null,
    channelId: null,
    groupName: "",
    channelName: "",
    field: "status",
    previous: "scheduled",
    status: "blocked",
    candidate: null,
    evidence: [],
    sources: [{ url, checkedAt: at, status: "blocked" }],
  });
  assert.match(page(), /尚未同步.*今日冇待處理項目/s);
  assert.match(page(), /view=all.*全部未結.*history=1.*巡查歷史/s);
  store.ingest(
    path("today-1"),
    run([blocked, untilFull, elevation, route, registration, schedule]),
  );
  await store.decide({
    key: elevation.key,
    action: "recheck",
    reviewAt: "2027-01-10",
    actor: "fixture",
    reason: "下星期覆查",
  });
  assert.deepEqual(order(page()), [
    schedule.key,
    registration.key,
    route.key,
    untilFull.key,
    blocked.key,
  ]);
  assert.match(page(), /2027-01-04 截止（香港時間）/);
  assert.match(page("", "2026-12-28T04:00:00Z"), /2027-01-04 截止（香港時間）/);
  assert.doesNotMatch(page("", "2026-12-27T04:00:00Z"), /2027-01-04 截止（香港時間）/);
  assert.doesNotMatch(page(), /2027-01-04 \d\d:/);
  assert.match(page(), /賽前路線或重要安排/);
  assert.match(page(), /額滿即止/);
  assert.match(page(), /2027 屆（4）/);
  assert.match(page(), /自動查閱受阻 ·|自動查閱受阻<\/p>/);
  assert.match(page("view=all"), new RegExp(elevation.key));
  assert.deepEqual(order(page("reason=conflict")), [registration.key]);
  assert.match(page("reason=conflict"), new RegExp("race=" + id + "&amp;reason=conflict"));
  assert.deepEqual(order(page("race=" + id + "&reason=conflict")), [registration.key]);
  assert.match(
    renderRaces(content, "fixture"),
    new RegExp("view=all&amp;race=" + id + "#" + elevation.key),
  );
  assert.doesNotMatch(page("", "2027-01-09T15:59:00Z"), new RegExp(elevation.key));
  assert.match(page("", "2027-01-09T16:00:00Z"), /高低圖.*今日到期/s);
  assert.match(page("", "2027-01-10T16:00:00Z"), /高低圖.*已逾期/s);
});

test("today uses saved official evidence across PDF replacements, repeat sync and legacy SQLite decisions", async (t) => {
  const content = new ContentStore(":memory:", "manual", catalog());
  t.after(() => content.close());
  const store = new MonitoringStore(content);
  const pdf = "https://www.hkmarathon.com/guide.pdf";
  const original = fixture({
    groupId: null,
    groupName: "",
    channelId: null,
    channelName: "",
    field: "document.guide",
    status: "unverified",
    candidate: pdf,
    previous: null,
    evidence: [{ ...evidence(pdf), url: pdf, digest: "a".repeat(64) }],
  });
  const disputed = fixture({
    field: "status",
    status: "conflict",
    previous: "open",
    candidate: null,
    evidence: [evidence("full"), { ...evidence("waitlist"), digest: "html-1" }],
  });
  store.ingest(path("legacy-1"), run([original, disputed]));
  for (const row of [original, disputed]) {
    await store.decide({
      key: row.key,
      action: "recheck",
      reviewAt: "2026-12-12",
      actor: "fixture",
      reason: "等下次覆查",
    });
  }
  // Simulate the saved JSON from the pre-queue SQLite schema.
  content.db
    .prepare(
      "UPDATE monitoring_decisions SET payload=json_remove(payload, '$.reviewEvidence') WHERE key=?",
    )
    .run(original.key);
  const page = (query = "") =>
    monitoringDetail(content, new URLSearchParams(query), Date.parse("2026-12-04T04:00:00Z"));
  const changed = (proof, checkedAt) => ({
    ...proof,
    checkedAt,
  });
  const again = "2026-12-03T12:00:00Z";
  const blocked = {
    ...original,
    status: "blocked",
    evidence: [],
    sources: [{ url: pdf, status: "blocked", checkedAt: again }],
  };
  const reordered = {
    ...disputed,
    evidence: disputed.evidence
      .toReversed()
      .map((proof) => ({ ...proof, digest: "html-2", checkedAt: again })),
    sources: [...disputed.sources, { url: pdf, status: "blocked", checkedAt: again }],
  };
  store.ingest(path("legacy-2"), run([blocked, reordered], "2", again));
  assert.match(page(), /今日冇待處理項目/);
  assert.match(page("view=all&reason=blocked"), /自動查閱受阻.*2026-12-12/s);
  const version = {
    ...original,
    evidence: [{ ...changed(original.evidence[0], again), digest: "b".repeat(64) }],
  };
  const newConflict = { ...disputed, evidence: [...reordered.evidence, evidence("closed")] };
  store.ingest(path("legacy-3"), run([version, newConflict], "3", "2026-12-03T13:00:00Z"));
  assert.match(
    page(),
    /官方 PDF 有新版本.*(?:aaaaaaaaaaaa.*bbbbbbbbbbbb|bbbbbbbbbbbb.*aaaaaaaaaaaa)/s,
  );
  assert.match(page(), /新證據與現值有衝突/);
  assert.match(page(), /等下次覆查/);
  const repeated = "2026-12-03T14:00:00Z";
  store.ingest(
    path("legacy-repeat"),
    run([{ ...version, evidence: [changed(version.evidence[0], repeated)] }], "repeat", repeated),
  );
  assert.match(page(), /官方 PDF 有新版本/);
  await store.decide({
    key: original.key,
    action: "recheck",
    reviewAt: "2026-12-12",
    actor: "fixture",
    reason: "已看新版",
  });
  const reread = "2026-12-04T00:00:00Z";
  store.ingest(
    path("legacy-4"),
    run([{ ...version, evidence: [changed(version.evidence[0], reread)] }], "4", reread),
  );
  assert.doesNotMatch(page(), new RegExp(original.key));
  assert.equal(store.history(original.key).length, 5);
});

test("today preserves a matched field ID and distinguishes closure, review, and submission conflicts", async (t) => {
  const content = new ContentStore(":memory:", "manual", catalog());
  t.after(() => content.close());
  const store = new MonitoringStore(content);
  const candidate = fixture({
    editionId: "candidate-test-2027",
    candidateEdition: true,
    field: "course.start",
    channelId: null,
    channelName: "",
    candidate: "新起點",
    evidence: [evidence("新起點")],
  });
  const closed = fixture({ field: "price" });
  const linked = fixture({
    field: "status",
    previous: "open",
    candidate: "full",
    evidence: [evidence("full")],
  });
  const conflict = fixture({
    field: "registrationClosesAt",
    previous: null,
    candidate: "2026-12-04",
  });
  const merged = fixture({
    field: "priceNote",
    previous: null,
    candidate: "測試",
    evidence: [evidence("測試")],
  });
  const retired = [
    fixture({ field: "registrationOpensAt" }),
    fixture({ field: "course.assembly", channelId: null, channelName: "" }),
  ];
  const entry = {
    path: path("states"),
    read: async () => run([candidate, closed, linked, conflict, merged, ...retired]),
  };
  const journal = { records: async () => [entry] };
  await store.sync(journal);
  for (const row of [candidate, closed]) {
    await store.decide({
      key: row.key,
      actor: "fixture",
      reason: "原有判斷",
      ...(row === closed
        ? { action: "not-applicable" }
        : { action: "recheck", reviewAt: "2026-12-02" }),
    });
  }
  store.match({ candidate: candidate.editionId, edition: id, actor: "fixture", reason: "同場" });
  assert.equal((await store.sync(journal)).imported, 0);
  store.saveResult(linked, { state: "linked", number: 101 });
  store.ingest(path("states-resolved"), {
    kind: "publication",
    row: merged,
    result: { state: "merged", number: 102 },
  });
  store.saveResult(conflict, { state: "conflict", current: "2026-12-05" });
  const page = (query = "") =>
    monitoringDetail(content, new URLSearchParams(query), Date.parse("2026-12-02T04:00:00Z"));
  assert.equal(page().match(new RegExp('id="' + candidate.key + '"', "g")).length, 1);
  assert.match(page("race=" + candidate.editionId), /原有判斷.*巡查歷史/s);
  assert.match(page("reason=submission"), /現值已變，請重新核對/);
  assert.doesNotMatch(page(), new RegExp([closed.key, linked.key, merged.key].join("|")));
  assert.match(page("view=all"), /PR #101/);
  assert.match(page("history=1"), /PR #102/);
  assert.match(page("history=1"), new RegExp(closed.key));
  for (const { key } of retired) {
    const anchor = new RegExp('id="' + key + '"');
    assert.doesNotMatch(page(), anchor);
    assert.doesNotMatch(page("view=all"), anchor);
    assert.match(page("history=1"), anchor);
    assert.equal(
      [...monitoringSummary(content).values()].flat().some((row) => row.key === key),
      false,
    );
  }
  const verified = { ...merged, status: "same", previous: merged.candidate };
  store.ingest(path("states-verified"), run([verified], "verified", "2026-12-02T00:00:00Z"));
  assert.equal(store.publication(verified), null);
  assert.match(page("history=1"), /已合併 · <a href="https:\/\/github\.com\/puaharro\/running-table\/pull\/102"/);
  store.ingest(
    path("states-new"),
    run([{ ...closed, candidate: 300, evidence: [evidence(300)] }], "2", "2026-12-02T01:00:00Z"),
  );
  assert.match(page(), new RegExp(closed.key));
});

test("Today groups blocked fields by the same sources without duplicating their evidence or anchors", (t) => {
  const content = new ContentStore(":memory:", "manual", catalog());
  t.after(() => content.close());
  const data = new MonitoringStore(content);
  const sourceA = { status: "blocked", url: "https://example.test/a", checkedAt: at };
  const sourceB = { status: "blocked", url: "https://example.test/b", checkedAt: at };
  const oldEvidence = evidence(250, "尚可查閱嘅證據");
  const common = { status: "blocked", evidence: [oldEvidence] };
  const a = fixture({ ...common, field: "price", sources: [sourceA, sourceB] });
  const b = fixture({
    ...common,
    editionId: "another-edition",
    raceName: "另一屆賽事",
    field: "status",
    sources: [sourceB, sourceA],
  });
  const c = fixture({ ...common, field: "eligibility", sources: [sourceA] });
  data.ingest(path("blocked-source-groups"), run([a, b, c]));
  const page = (query = "") => monitoringDetail(content, new URLSearchParams(query), Date.parse(at));
  const today = page("reason=blocked");
  const groups = today.split("data-blocked-source-group>").slice(1);
  assert.equal(groups.length, 2);
  assert.match(today, /3 個受阻欄位/);
  const shared = groups.find((section) => section.includes('id="' + a.key + '"'));
  assert.ok(shared.includes('id="' + b.key + '"'));
  assert.doesNotMatch(shared, new RegExp(c.key));
  assert.match(shared, /另一屆賽事/);
  assert.match(shared, /尚可查閱嘅證據/);
  for (const row of [a, b, c]) {
    assert.equal(today.split('id="' + row.key + '"').length, 2);
    assert.ok(today.includes("view=all&amp;race=" + row.editionId + "#" + row.key));
    const scoped = page("view=all&race=" + row.editionId);
    assert.ok(scoped.includes('id="' + row.key + '"'));
    assert.doesNotMatch(scoped, /data-blocked-source-group/);
  }
});


test("Today groups routine fields sharing a source while retaining each field anchor", (t) => {
  const content = new ContentStore(":memory:", "manual", catalog());
  t.after(() => content.close());
  const store = new MonitoringStore(content);
  const candidates = [
    fixture({ status: "unverified", field: "price" }),
    fixture({ status: "unverified", field: "registrationClosesAt" }),
    fixture({ status: "change", field: "priceNote", candidate: "測試備註" }),
  ];
  store.ingest(path("today-shared-source"), run(candidates));
  const today = monitoringDetail(content, new URLSearchParams(), Date.parse(at));
  assert.match(today, /2 項跟進 · 3 個欄位/);
  assert.equal(today.match(/data-source-group/g).length, 1);
  for (const row of candidates)
    assert.equal(today.split('id="' + row.key + '"').length, 2);
  assert.doesNotMatch(
    monitoringDetail(content, new URLSearchParams("view=all"), Date.parse(at)),
    /data-source-group/,
  );
});

test("D+7 resumes earlier source progress and only completes on checks from its Hong Kong due day", async (t) => {
  const { EditorialJobs } = await import("../scripts/content-management/editorial-jobs.mjs");
  const { Workflow } = await import("../scripts/content-management/workflow.mjs");
  const { renderProgress } = await import("../scripts/content-management/workflow-view.mjs");
  const data = catalog();
  const [race] = data;
  race.date = race.groups[0].date = "2026-11-01";
  const content = new ContentStore(":memory:", "manual", data);
  t.after(() => content.close());
  const jobs = new EditorialJobs(content);
  const workflow = new Workflow(content);
  const scope = { race_id: race.id, year: 2026, group: race.groups[0].id, date: "2026-11-01" };
  const d2 = jobs.scheduleResearch({ ...scope, round: 2 });
  const d7 = jobs.scheduleResearch({ ...scope, round: 7 });
  function checkedAt(time, round) {
    for (const row of workflow.coverage(race.id, 2026, round))
      workflow.save({
        id: row.id, kind: "coverage", expected_revision: row.revision,
        data: {
          ...row.data, checked_at: time, state: "no_results",
          query: "本屆賽事", notes: "沒有新增相關結果",
        },
      });
  }
  checkedAt("2026-11-07T15:59:00Z");
  assert.ok(jobs.context(d2.id).coverage.every(({ roundComplete }) => roundComplete));
  assert.ok(jobs.context(d7.id).coverage.every(({ roundComplete }) => !roundComplete));
  const page = renderProgress(content, "token", race.id, 2026, { jobId: d7.id });
  assert.match(page, /本輪已完成 0 \/ 7/);
  assert.match(page, /本輪待查.*首輪記錄/s);
  const finish = { id: d7.id, expected_revision: d7.revision, state: "complete", note: "覆核完畢", items: [] };
  assert.throws(() => jobs.update(finish), /本輪仍有來源未完成/);
  checkedAt("2026-11-07T16:00:00Z");
  assert.throws(() => jobs.update(finish), /本輪仍有來源未完成/);
  checkedAt("2026-11-07T15:59:00Z", 7);
  assert.throws(() => jobs.update(finish), /本輪仍有來源未完成/);
  checkedAt("2026-11-08T01:00:00Z", 7);
  const finished = jobs.update(finish);
  assert.equal(finished.state, "complete");
  assert.ok(jobs.context(d2.id).coverage.every(
    ({ data }) => data.checked_at === "2026-11-07T16:00:00Z",
  ));

  race.groups[0].date = "2026-11-08";
  assert.equal(jobs.context(d7.id).active, false);
  assert.match(
    renderProgress(content, "token", race.id, 2026, { jobId: d7.id }),
    /此待辦已移出有效隊列/,
  );
  const reopened = jobs.scheduleResearch({ ...scope, date: "2026-11-08", round: 7 });
  assert.equal(reopened.id, d7.id);
  assert.equal(reopened.state, "running");
  assert.equal(reopened.note, finished.note);
  assert.deepEqual(jobs.history(d7.id)[1], finished);
  assert.ok(jobs.context(d7.id).coverage.every(({ roundComplete }) => !roundComplete));
});

test("due reviews use Hong Kong race-end days and recheck saved batches after catalog sync", async () => {
  const { dueResearch } = await import("../scripts/race-monitoring/research-jobs.mjs");
  const { recordResearchDue } = await import("../scripts/race-monitoring/research-due.mjs");
  const { EditorialJobs } = await import("../scripts/content-management/editorial-jobs.mjs");
  const [race] = catalog();
  const [group] = race.groups;
  race.groups = [group];
  group.date = "2027-01-16";
  group.endDate = "2027-01-17";
  const before = "2027-01-18T15:59:59Z";
  const first = "2027-01-18T16:00:00Z";
  const both = "2027-01-24T02:00:00Z";
  assert.deepEqual(dueResearch([race], before), []);
  assert.deepEqual(dueResearch([race], first).map(({ round }) => round), [2]);
  assert.deepEqual(dueResearch([race], both).map(({ round }) => round), [2, 7]);
  assert.deepEqual(dueResearch([{ ...race, status: "postponed" }], both), []);
  assert.deepEqual(dueResearch([{ ...race, country: "台灣" }], both), []);
  assert.deepEqual(await recordResearchDue({ catalog: [race], at: both }), {
    due: 2, existing: 0, saved: 0,
  });

  const records = new Map();
  const journal = {
    putRecord: async (path, event) => {
      if (!records.has(path)) records.set(path, event);
      return records.get(path);
    },
    records: async () => [...records].map(([path, event]) => ({
      path, read: async () => event,
    })),
  };
  assert.equal((await recordResearchDue({ catalog: [race], at: both, journal })).saved, 2);
  assert.equal((await recordResearchDue({ catalog: [race], at: both, journal })).existing, 2);
  assert.equal((await recordResearchDue({
    catalog: [race], at: "2027-01-25T02:00:00Z", journal,
  })).existing, 2);
  const local = new ContentStore(":memory:", "demo", []);
  try {
    const store = new MonitoringStore(local);
    const jobs = new EditorialJobs(local);
    assert.equal((await store.sync(journal)).imported, 1);
    assert.equal(jobs.list().length, 0);
    local.baseCatalog = [{ ...race, groups: [{ ...group, endDate: "2027-01-27" }] }];
    assert.equal((await store.sync(journal)).imported, 0);
    assert.equal(jobs.list().length, 0);
    local.baseCatalog = [race];
    store.ingest("race-monitoring/v1/2027-01/official.run.json", run([], "official", first));
    const [original] = jobs.list();
    assert.equal(original.round, 2);
    await store.sync(journal);
    assert.deepEqual(jobs.list().map((job) => job.round).sort(), [2, 7]);
    await store.sync(journal);
    assert.deepEqual(jobs.get(original.id), original);
  } finally {
    local.close();
  }
});

test("research due queue uses stable group IDs even when groups share a label or are renamed", async () => {
  const { EditorialJobs } = await import("../scripts/content-management/editorial-jobs.mjs");
  const [race] = catalog();
  const group = race.groups[0];
  const second = { ...group, id: "same-label-other-group" };
  race.groups = [group, second];
  const content = new ContentStore(":memory:", "demo", [race]);
  try {
    const monitor = new MonitoringStore(content);
    const jobs = new EditorialJobs(content);
    monitor.ingest(path("same-label"), run([], "same-label", "2027-01-18T02:00:00Z"));
    assert.deepEqual(jobs.list().map((job) => job.group_id).sort(), [group.id, second.id].sort());
    const original = jobs.list().find((job) => job.group_id === group.id);
    const updated = jobs.update({
      id: original.id, expected_revision: original.revision,
      state: "running", note: "已查閱首個來源", items: [],
    });
    group.name += "（新組名）";
    monitor.ingest(path("renamed"), run([], "renamed", "2027-01-19T02:00:00Z"));
    const renamed = jobs.get(original.id);
    assert.equal(renamed.group, group.name);
    assert.equal(renamed.group_id, group.id);
    assert.equal(renamed.state, updated.state);
    assert.equal(renamed.note, updated.note);
    assert.equal(jobs.list().length, 2);
    assert.deepEqual(jobs.history(original.id).slice(1), [updated, original]);
  } finally {
    content.close();
  }
});

test("research due queue hides a rescheduled job and resumes its saved progress when due again", async () => {
  const { EditorialJobs } = await import("../scripts/content-management/editorial-jobs.mjs");
  const { renderEditorial } = await import("../scripts/content-management/editorial-view.mjs");
  const { recordResearchDue } = await import("../scripts/race-monitoring/research-due.mjs");
  const [race] = catalog();
  race.groups = [race.groups[0]];
  const [group] = race.groups;
  group.endDate = "2027-01-17";
  const content = new ContentStore(":memory:", "demo", [race]);
  try {
    const monitor = new MonitoringStore(content);
    const jobs = new EditorialJobs(content);
    const records = new Map();
    const journal = {
      putRecord: async (recordPath, event) => {
        if (!records.has(recordPath)) records.set(recordPath, event);
        return records.get(recordPath);
      },
      records: async () => [...records].map(([recordPath, event]) => ({
        path: recordPath, read: async () => event,
      })),
    };
    await recordResearchDue({ catalog: [race], at: "2027-01-19T02:00:00Z", journal });
    await monitor.sync(journal);
    const [original] = jobs.list();
    const progress = jobs.update({
      id: original.id, expected_revision: original.revision,
      state: "awaiting_login", note: "保留登入後續查位置", items: [],
    });

    group.endDate = "2027-01-25";
    assert.deepEqual(jobs.list(), []);
    assert.deepEqual(jobs.list({ includeInactive: true }), [progress]);
    assert.equal(jobs.context(original.id).active, false);
    assert.throws(() => jobs.update({
      id: original.id, expected_revision: progress.revision,
      state: "running", note: "過期待辦", items: [],
    }), /工作版本已更新/);
    const selected = renderEditorial(
      content, "fixture", new URLSearchParams({ step: "research", job: original.id }),
    );
    const queue = renderEditorial(content, "fixture", new URLSearchParams({ step: "research" }));
    assert.match(queue, /已移出有效隊列嘅賽後待辦/);
    assert.ok(queue.includes(original.id));
    assert.match(selected, /保留登入後續查位置/);
    assert.ok(!renderEditorial(content, "fixture", new URLSearchParams()).includes(original.id));
    await monitor.sync(journal);
    assert.deepEqual(jobs.list(), []);

    await recordResearchDue({ catalog: [race], at: "2027-01-27T02:00:00Z", journal });
    await monitor.sync(journal);
    const [resumed] = jobs.list();
    assert.equal(resumed.id, original.id);
    assert.equal(resumed.race_end_date, group.endDate);
    assert.equal(resumed.state, progress.state);
    assert.equal(resumed.note, progress.note);
    assert.deepEqual(jobs.history(original.id), [resumed, progress, original]);
    await monitor.sync(journal);
    assert.deepEqual(jobs.list(), [resumed]);
  } finally {
    content.close();
  }
});

test("research due queue links unambiguous legacy group labels without replacing existing history", async () => {
  const { createHash } = await import("node:crypto");
  const { EditorialJobs } = await import("../scripts/content-management/editorial-jobs.mjs");
  const [race] = catalog();
  race.groups = [race.groups[0]];
  const [group] = race.groups;
  const content = new ContentStore(":memory:", "demo", [race]);
  try {
    const monitor = new MonitoringStore(content);
    const jobs = new EditorialJobs(content);
    // Seed a version in the pre-migration format from an already imported official run.
    const oldRun = run([], "legacy-date", "2027-01-18T02:00:00Z");
    content.db.prepare("INSERT INTO monitoring_events VALUES (?, ?)").run(
      path("legacy-date"), JSON.stringify(oldRun),
    );
    const scope = { step: "research", race_id: race.id, year: 2027, group: group.name, round: 2 };
    const former = {
      ...scope,
      id: createHash("sha256").update(JSON.stringify(scope)).digest("hex"),
      revision: 1, state: "running", items: [], note: "原本查閱進度", updated_at: oldRun.payload.at,
    };
    jobs.write(former, 0);
    assert.deepEqual(jobs.list(), []);
    await monitor.sync({ records: async () => [] });
    const [linked] = jobs.list();
    assert.equal(linked.id, former.id);
    assert.equal(linked.group_id, group.id);
    assert.equal(linked.note, former.note);
    assert.deepEqual(jobs.history(former.id), [linked, former]);
    group.name += "（更名）";
    monitor.ingest(path("legacy-rename"), run([], "legacy-rename", "2027-01-19T02:00:00Z"));
    assert.equal(jobs.list().length, 1);
    assert.equal(jobs.get(former.id).group, group.name);
  } finally {
    content.close();
  }
});
