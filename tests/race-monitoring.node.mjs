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
    data.decide({ key: gap.key, actor: "fixture", reason: "虛構拒絕原因", action: "rejected" });
    data.decide({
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
