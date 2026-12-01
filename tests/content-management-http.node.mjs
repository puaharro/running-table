import { test } from "node:test";
import assert from "node:assert/strict";
import { ContentStore, raceCatalog } from "../scripts/content-management/store.mjs";
import { ManualStore } from "../scripts/threads/manual-store.mjs";
import { ReviewStore } from "../scripts/threads/review-store.mjs";
import { startManualServer } from "../scripts/threads/manual-server.mjs";
import { fieldKey } from "../scripts/race-monitoring/scan.mjs";
import { MonitoringStore } from "../scripts/race-monitoring/store.mjs";

test("race detail and Today link straight to the same scoped pending field", async (t) => {
  const race = structuredClone(raceCatalog.find(({ id }) => id === "schkm-youth-2027"));
  const firstChannel = {
    id: "fixture-general",
    name: "公開報名",
    status: "open",
    deadline: "2026-12-09",
  };
  const secondChannel = {
    id: "fixture-partner",
    name: "慈善名額",
    status: "unknown",
    registrationDeadlineCondition: "until-full",
    registrationUrl: "javascript:unsafeFixture()",
  };
  const otherGroup = {
    ...race.groups[0],
    id: "fixture-10k",
    name: "10K",
    channels: [{ ...firstChannel, registrationClosesAt: "2026-12-09T18:30:00Z" }],
  };
  race.groups[0].channels = [firstChannel, secondChannel];
  race.groups.push(otherGroup);
  const content = new ContentStore(":memory:", "demo", [race]);
  const store = new ManualStore(":memory:", "demo", { multiSource: true });
  const reviews = new ReviewStore(":memory:");
  const { server, url } = await startManualServer({ store, reviews, content });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    content.close();
    reviews.close();
    store.close();
  });

  const at = "2026-12-02T00:00:00.000Z";
  const official = "https://example.test/fixture";
  const row = {
    editionId: race.id,
    raceName: race.name,
    year: 2027,
    groupId: race.groups[0].id,
    groupName: race.groups[0].name,
    channelId: firstChannel.id,
    channelName: firstChannel.name,
    field: "registrationClosesAt",
    status: "conflict",
    previous: "2026-12-09",
    candidate: null,
    sources: [{ url: official, status: "read", checkedAt: at }],
    evidence: [{ url: official, quote: "虛構官方公告", value: "2026-12-11", checkedAt: at }],
  };
  const key = fieldKey(row);
  const monitor = new MonitoringStore(content);
  const detailPath = "/race-detail?race=" + race.id;
  async function page(path) {
    const response = await fetch(url + path);
    assert.equal(response.status, 200);
    return response.text();
  }
  assert.ok((await page("/races")).includes('href="' + detailPath + '">查看賽事詳細'));
  assert.match(await page(detailPath), /暫無已同步嘅待覆核欄位/);
  monitor.ingest("race-monitoring/v1/2026-12/race-detail-fixture.json", {
    kind: "run",
    payload: { version: 1, id: "fixture", at, rows: [{ ...row, key }], attempts: [] },
  });
  const detail = await page(detailPath);
  assert.match(detail, /本屆待覆核（1）/);
  assert.match(detail, /<dt>報名截止<\/dt><dd>2026-12-09<\/dd>/);
  assert.match(detail, /慈善名額[\s\S]+?<dd>額滿即止<\/dd>/);
  assert.match(detail, /<dt>報名截止<\/dt><dd>2026-12-10 02:30<\/dd>/);
  assert.doesNotMatch(detail, /javascript:unsafeFixture/);

  const registration = detail.split('id="race-registration"')[1].split('id="registration-group-2"');
  assert.ok(registration[0].includes("#" + key));
  assert.ok(!registration[1].includes("#" + key));
  const link = detail.match(/href="([^"]+#([a-f0-9]{64}))"/);
  assert.equal(link[2], key);
  const today = await page("/race-monitoring?reason=conflict");
  assert.match(today, /aria-current="page">今日待辦/);
  const todayLink = today.match(/<h3><a href="([^"]+#([a-f0-9]{64}))">/);
  assert.equal(todayLink?.[2], key);
  assert.equal(todayLink[1], link[1]);
  const target = await page(todayLink[1].replaceAll("&amp;", "&"));
  assert.ok(target.includes('id="' + key + '"'));
  assert.match(target, /目錄現值[\s\S]+虛構官方公告[\s\S]+補證或處理欄位/);
  assert.ok(target.includes('href="' + detailPath + '">返回本屆總覽'));

  await monitor.decide({
    key,
    action: "recheck",
    actor: "fixture",
    reason: "覆查保留喺全部未結",
    reviewAt: "2200-12-09",
  });
  assert.ok(!(await page("/race-monitoring")).includes("#" + key));
  assert.ok((await page(detailPath)).includes('href="' + link[1] + '"'));
  assert.ok((await page(link[1].replaceAll("&amp;", "&"))).includes('id="' + key + '"'));
});

test("three content areas preserve private drafts, pending versions and existing research", async (t) => {
  const store = new ManualStore(":memory:", "demo", { multiSource: true }),
    reviews = new ReviewStore(":memory:"),
    content = new ContentStore(":memory:", "demo");
  const { server, url } = await startManualServer({ store, reviews, content });
  t.after(async () => {
    await new Promise((r) => server.close(r));
    content.close();
    reviews.close();
    store.close();
  });
  const home = await (await fetch(url)).text();
  const menu = home.match(/<nav aria-label="內容管理">(.+?)<\/nav>/)[1];
  assert.match(menu, /<a href="\/race-monitoring">賽事待跟進<\/a>/);
  assert.match(menu, /<a href="\/races">賽事詳細資料<\/a>/);
  assert.doesNotMatch(menu, /\/editorial\?step=scan/);
  assert.match(home, /<a class="button" href="\/race-monitoring">賽事待跟進<\/a>/);
  const queue = await (await fetch(url + "/race-monitoring")).text();
  assert.match(queue, /<a href="\/race-monitoring" aria-current="page">賽事待跟進<\/a>/);
  assert.match(queue, /aria-current="page">今日待辦/);
  const secondary = queue.match(/<details><summary>其他巡查操作<\/summary>([\s\S]+?)<\/details>/)[1];
  assert.match(secondary, /href="\/race-editor">新增私人賽事/);
  assert.match(secondary, /href="\/materials#registration-review">報名覆核/);
  assert.match(secondary, /href="\/editorial\?step=scan#scan-work-history">舊工作紀錄/);
  assert.match(await (await fetch(url + "/race-editor")).text(), /<h1>新增賽事<\/h1>/);
  assert.match(await (await fetch(url + "/materials")).text(), /id="registration-review"/);
  const history = await (await fetch(url + "/editorial?step=scan")).text();
  assert.match(history, /<h1>新賽事及狀態巡查<\/h1>/);
  assert.match(history, /id="scan-work-history">工作紀錄/);
  const races = await (await fetch(url + "/races")).text();
  assert.match(races, /<a href="\/races" aria-current="page">賽事詳細資料<\/a>/);
  const edition = raceCatalog[1];
  const detailPath = "/race-detail?race=" + edition.id;
  assert.ok(races.includes('href="' + detailPath + '"'));
  const overview = await (await fetch(url + detailPath)).text();
  const workPath = "/editorial?step=details&race=" + edition.id;
  assert.ok(overview.includes('href="' + workPath.replace("&", "&amp;") + '">開啟本屆更新工作'));
  const workForm = await (await fetch(url + workPath)).text();
  assert.match(workForm, /<h1>賽事資料更新工作<\/h1>/);
  assert.ok(workForm.includes('<option value="' + edition.id + '" selected'));
  assert.match(workForm, /暫時未有工作/);
  assert.equal((await fetch(url + "/editorial?step=details&race=missing-edition")).status, 400);
  assert.ok(!home.includes('id="import-form"'));
  const token = home.match(/name="import-token" content="([^"]+)"/)[1];
  for (const path of ["/races", "/research", "/drafts", "/compare", "/verification"]) {
    const r = await fetch(url + path);
    assert.equal(r.status, 200);
    assert.ok((await r.text()).includes('aria-label="內容管理"'));
  }
  const research = await (await fetch(url + "/research")).text();
  assert.ok(research.includes('id="import-form"'));
  assert.ok(research.includes("Marathon’s World"));
  const post = (path, body, headers = {}) =>
    fetch(url + path, {
      method: "POST",
      headers: {
        Origin: url,
        "X-Import-Token": token,
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    });
  const update = await post("/api/content/editorial/start", { step: "details", race_id: edition.id });
  assert.equal(update.status, 200);
  assert.equal((await update.json()).race_id, edition.id);
  for (const step of ["details", "research", "assessment", "review"]) {
    const response = await fetch(url + "/editorial?step=" + step);
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes('aria-current="page"'));
  }
  const jobScope = { step: "research", race_id: raceCatalog[0].id, year: 2025, group: "半馬" };
  assert.equal(
    (await post("/api/content/editorial/start", jobScope, { "X-Import-Token": "wrong" })).status,
    403,
  );
  const opened = await post("/api/content/editorial/start", jobScope);
  assert.equal(opened.status, 200);
  const job = await opened.json();
  const retry = await (await post("/api/content/editorial/start", jobScope)).json();
  assert.equal(retry.id, job.id);
  assert.equal(retry.revision, job.revision);
  const jobPage = await (await fetch(url + "/editorial?step=research&job=" + job.id)).text();
  assert.match(jobPage, /2025 · 半馬/);
  assert.match(jobPage, /開啟五項分析/);
  const input = {
    id: null,
    expected_revision: 0,
    kind: "review",
    race_id: raceCatalog[0].id,
    year: 2025,
    group: "半馬",
    title: "虛構測試草稿",
    body: "虛構內容，不可發布。",
    sources: "虛構訪談",
    scope: "虛構前段觀察",
  };
  assert.equal(
    (await post("/api/content/drafts/save", input, { Origin: "https://foreign.example" })).status,
    403,
  );
  assert.equal(
    (await post("/api/content/drafts/save", input, { "X-Import-Token": "wrong" })).status,
    403,
  );
  const draft = await (await post("/api/content/drafts/save", input)).json();
  assert.equal(draft.status, "draft");
  const page = await (await fetch(url + "/drafts?id=" + draft.id)).text();
  assert.ok(page.includes(input.body));
  const pending = await (
    await post("/api/content/drafts/pending", { id: draft.id, expected_revision: 1 })
  ).json();
  assert.equal(pending.status, "pending");
  assert.equal(
    (await post("/api/content/drafts/save", { ...input, id: draft.id, expected_revision: 1 }))
      .status,
    409,
  );
  const revised = await (
    await post("/api/content/drafts/save", {
      ...input,
      id: draft.id,
      expected_revision: 2,
      body: "虛構修訂，需重新確認。",
    })
  ).json();
  assert.equal(revised.status, "draft");
  const exported = await (await fetch(url + `/api/content/drafts/${draft.id}/export`)).json();
  assert.equal(exported.versions.length, 3);
  assert.equal(exported.published, false);
  assert.equal(exported.confirmation_required, true);
  const proposal = await (
    await fetch(url + `/drafts?kind=race-data&race=${raceCatalog[0].id}`)
  ).text();
  assert.ok(proposal.includes('value="race-data" selected'));
  assert.equal((await post("/api/content/publish", { id: draft.id })).status, 404);
  assert.equal(
    (await fetch(url + "/.editorial-private/content-management/demo.sqlite")).status,
    404,
  );
  assert.equal((await fetch(url + "/drafts?id=missing")).status, 404);
  assert.equal((await fetch(url + "/drafts?race=missing")).status, 400);
});

test("material routes require CSRF, retain scope in draft exports and do not expose backups", async (t) => {
  const { rmSync } = await import("node:fs");
  const store = new ManualStore(":memory:", "demo", { multiSource: true }),
    reviews = new ReviewStore(":memory:"),
    content = new ContentStore(":memory:", "demo");
  const { server, url } = await startManualServer({ store, reviews, content });
  t.after(async () => {
    await new Promise((r) => server.close(r));
    content.close();
    reviews.close();
    store.close();
  });
  const html = await (await fetch(url + "/materials")).text();
  const token = html.match(/name="import-token" content="([^"]+)"/)[1];
  const post = (path, body, extra = {}) =>
    fetch(url + path, {
      method: "POST",
      headers: {
        Origin: url,
        "Content-Type": "application/json",
        "X-Import-Token": token,
        ...extra,
      },
      body: JSON.stringify(body),
    });
  const row = {
    race_id: raceCatalog[0].id,
    year: 2025,
    group: "半馬",
    platform: "blog",
    url: "https://example.com/source",
    text: "<script>虛構測試</script>",
    posted_at: null,
    scope: "只限虛構測試",
    topic: "course",
  };
  assert.equal(
    (await post("/api/content/materials/import", [row], { "X-Import-Token": "bad" })).status,
    403,
  );
  assert.equal(
    (await post("/api/content/materials/import", [row, { ...row, year: 0 }])).status,
    400,
  );
  assert.deepEqual(await (await post("/api/content/materials/import", [row, row])).json(), {
    added: 1,
    duplicates: 1,
  });
  const list = await (await fetch(url + "/api/content/materials")).json();
  const draft = await (await post("/api/content/materials/draft", { ids: [list[0].id] })).json();
  const exported = await (await fetch(url + `/api/content/drafts/${draft.id}/export`)).json();
  assert.equal(exported.materials[0].text, row.text);
  assert.equal(exported.confirmation_required, true);
  assert.equal(exported.published, false);
  assert.ok((await (await fetch(url + "/materials")).text()).includes("&lt;script&gt;"));
  const legacy = store.import({
    preset: "hzmb-half",
    target_year: 2025,
    kind: "post",
    text: "虛構舊研究",
    source_url: "https://example.com/legacy",
    username: "fixture",
    note: "虛構測試",
    link_scope: "item",
    root_url: "",
    parent_relation: "unknown",
    parent_url: "",
    source_platform: "blog",
    posted_date: "",
    race_group: "半馬",
    runner_segment: "unknown",
    experience: "unknown",
    event_page_year: 2025,
  });
  const linked = await post("/api/content/materials/legacy", {
    batch_id: legacy.batch_id,
    race_id: raceCatalog[0].id,
    year: 2025,
  });
  assert.equal(linked.status, 200);
  assert.equal((await linked.json()).added, 1);
  const linkedRows = await (await fetch(url + "/api/content/materials")).json();
  assert.ok(linkedRows.some((r) => r.text === "虛構舊研究" && r.scope.includes("仍待覆核")));
  const b = await (await post("/api/content/backup", {})).json();
  try {
    assert.equal(b.files.length, 3);
    assert.equal(
      (
        await fetch(
          url + "/.editorial-private/backups/" + b.directory.split("/").pop() + "/content.sqlite",
        )
      ).status,
      404,
    );
  } finally {
    rmSync(b.directory, { recursive: true });
  }
  assert.equal((await post("/api/content/publish", {})).status, 404);
});
