import { test } from "node:test";
import assert from "node:assert/strict";
import { ContentStore } from "../scripts/content-management/store.mjs";
import { Workflow, newWorkflowId, TOPICS } from "../scripts/content-management/workflow.mjs";
import { prepareRuntimeRecord } from "../scripts/content-management/runtime.mjs";
import { renderWebsite } from "../scripts/content-management/workflow-view.mjs";
import { validateRuntimeRecord } from "../src/lib/cms-runtime-schema.mjs";
test("generic CMS export requires exact human confirmation, strips private fields and invalidates after source change", () => {
  const c = new ContentStore(":memory:", "demo"),
    w = new Workflow(c);
  try {
    const race = c.catalog[1];
    const year = Number(race.date.slice(0, 4));
    const v = w.save({
      id: newWorkflowId("website"),
      kind: "website",
      expected_revision: 0,
      data: {
        race_id: race.id,
        year,
        title: "虛構通用接入測試",
        draft_id: null,
        sections: TOPICS.map((topic) => ({
          topic,
          body: "未知。",
          limitations: "虛構測試內容，不發布。",
          urls: [],
        })),
      },
    });
    assert.throws(() => prepareRuntimeRecord(c, v.id, 1));
    w.confirm({
      id: v.id,
      expected_revision: 1,
      content_hash: w.hash(v),
      acknowledge: true,
      allow_incomplete: true,
      note: "虛構測試人手確認；不批准發布",
    });
    const groupId = race.groups[0].id;
    assert.throws(() => prepareRuntimeRecord(c, v.id, 1, "wrong-group"));
    const { record, hash } = prepareRuntimeRecord(c, v.id, 1, groupId);
    const preview = renderWebsite(c, "fixture", { id: v.id, groupId });
    assert.match(preview, /<summary>選稿及差異預覽<\/summary>/);
    assert.ok(preview.includes(`${hash} --group ${groupId}`));
    assert.ok(preview.includes(`--year ${year} --group ${groupId} --revision 1`));
    assert.deepEqual(Object.keys(record).sort(), ["group_id", "manifest", "public_copy"]);
    assert.throws(() =>
      validateRuntimeRecord(
        record,
        { hash, format: "five-topic-v1", groupId: "wrong-group" },
        race.id,
        year,
      ),
    );
    assert.equal(
      validateRuntimeRecord(record, { hash, format: "five-topic-v1", groupId }, race.id, year)
        .raceId,
      race.id,
    );
    assert.throws(() => prepareRuntimeRecord(c, v.id, 2));
    w.save({
      id: `coverage:${race.id}:${year}:blog`,
      kind: "coverage",
      expected_revision: 0,
      data: {
        race_id: race.id,
        year,
        platform: "blog",
        state: "searching",
        query: "虛構搜尋",
        checked_at: "",
        links: [],
        notes: "虛構",
      },
    });
    assert.throws(() => prepareRuntimeRecord(c, v.id, 1));
  } finally {
    c.close();
  }
});

test("editorial catalog selections apply only the approved area and reject stale approval", async (t) => {
  const { catalogSelection } = await import("../scripts/content-management/catalog-release.mjs");
  const { EditorialJobs } = await import("../scripts/content-management/editorial-jobs.mjs");
  const { mkdtempSync, readFileSync, writeFileSync, rmSync } = await import("node:fs");
  const { pathToFileURL } = await import("node:url");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "nxtgo-selection-"));
  const file = pathToFileURL(join(dir, "catalog.json"));
  const original = JSON.parse(
    readFileSync(new URL("../src/data/catalog.json", import.meta.url), "utf8"),
  );
  writeFileSync(file, JSON.stringify(original, null, 2) + "\n");
  const content = new ContentStore(":memory:", "manual", structuredClone(original));
  t.after(() => {
    content.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const jobs = new EditorialJobs(content);
  const race = original[1];
  const group = race.groups[0];
  const channel = group.channels[0];
  const common = {
    race: race.id,
    group: "",
    url: race.sourceUrl,
    checked_at: new Date().toISOString(),
  };
  function accept(job, item) {
    const pending = jobs.update({
      id: job.id,
      expected_revision: job.revision,
      state: "review",
      note: "測試核對",
      items: [item],
    });
    const accepted = jobs.decide({
      id: job.id,
      expected_revision: pending.revision,
      index: 0,
      decision: "accepted",
    });
    return { id: job.id, index: 0, revision: accepted.revision };
  }
  const status = accept(jobs.start({ step: "scan" }), {
    ...common,
    group: group.id,
    channel_id: channel.id,
    field: "status",
    before: channel.status,
    after: "not-listed",
  });
  const detail = accept(jobs.start({ step: "details", race_id: race.id }), {
    ...common,
    field: "venue",
    before: race.venue,
    after: "測試場地",
  });
  const read = () => JSON.parse(readFileSync(file, "utf8"));
  const preview = await catalogSelection(content, status, { file });
  assert.deepEqual(read(), original);
  await assert.rejects(
    catalogSelection(content, { ...status, approval: "wrong" }, { file }),
    /預覽版本/,
  );
  await catalogSelection(content, { ...status, approval: preview.hash }, { file });
  const statusRace = read()[1];
  assert.equal(statusRace.venue, race.venue);
  const unlisted = statusRace.groups[0].channels[0];
  assert.equal(unlisted.status, "unknown");
  assert.equal(unlisted.registrationVerifiedAt, channel.registrationVerifiedAt);
  assert.equal(unlisted.soldOutSourceId, undefined);
  const formSource = statusRace.sources.find(
    (source) => source.id === unlisted.publicFormUnavailableSourceId,
  );
  assert.equal(formSource.url, common.url);
  assert.ok(unlisted.sourceIds.includes(formSource.id));
  assert.deepEqual(read()[0], original[0]);
  const detailPreview = await catalogSelection(content, detail, { file });
  await catalogSelection(content, { ...detail, approval: detailPreview.hash }, { file });
  assert.equal(read()[1].venue, "測試場地");
  assert.equal(read()[1].groups[0].channels[0].status, statusRace.groups[0].channels[0].status);
  await assert.rejects(catalogSelection(content, status, { file }), /公開現值/);
  const listing = structuredClone(race);
  listing.id = "fictional-new-race";
  listing.slug = listing.id;
  listing.name = "虛構新增賽事";
  listing.groups.forEach((entry, n) => {
    entry.id = listing.id + "-" + n;
    entry.channels.forEach((item, m) => {
      item.id = entry.id + "-" + m;
    });
  });
  const dateSource = listing.sources.find((entry) => entry.fields.includes("date"));
  const discovery = accept(jobs.start({ step: "scan" }), {
    ...common,
    race: listing.name,
    field: "new_race",
    before: "",
    after: listing.date,
    url: dateSource.url,
  });
  await assert.rejects(catalogSelection(content, discovery, { file }), /完整賽事 JSON/);
  await assert.rejects(
    catalogSelection(
      content,
      { ...discovery, listing: { ...listing, private_notes: "fake" } },
      { file },
    ),
    /公開賽事資料欄位/,
  );
  const newPreview = await catalogSelection(content, { ...discovery, listing }, { file });
  const unchanged = read();
  await catalogSelection(content, { ...discovery, listing, approval: newPreview.hash }, { file });
  assert.deepEqual(read().slice(0, -1), unchanged);
  assert.equal(read().at(-1).id, listing.id);
});

test("a public scored selection is pinned to the approved year and group", async (t) => {
  const { scoredSelection } = await import("../scripts/content-management/scored-release.mjs");
  const { createScoredCopy } = await import("../scripts/content-management/editorial-jobs.mjs");
  const { validateScoredSelection } = await import("../src/lib/cms-runtime-schema.mjs");
  const { mkdtempSync, readFileSync, writeFileSync, rmSync } = await import("node:fs");
  const { pathToFileURL } = await import("node:url");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "nxtgo-scored-"));
  const file = pathToFileURL(join(dir, "selected.json"));
  writeFileSync(file, "[]");
  const content = new ContentStore(":memory:", "manual");
  t.after(() => {
    content.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const w = new Workflow(content);
  const race = content.catalog[0];
  const group = race.groups[0];
  const year = Number(race.date.slice(0, 4)) - 1;
  const items = TOPICS.map((topic) => ({
    topic,
    score: null,
    body: "未知",
    reason: "證據不足",
    limitations: "示範",
    material_ids: [],
  }));
  const analysis = w.save({
    id: newWorkflowId("assessment"),
    kind: "assessment",
    expected_revision: 0,
    data: { race_id: race.id, year, group: group.id, items },
  });
  const initial = createScoredCopy(content, { id: analysis.id, expected_revision: 1 });
  const highlights = {
    strength: { text: "虛構優點", topic: TOPICS[0], material_ids: [] },
    limitation: { text: "虛構限制", topic: TOPICS[2], material_ids: [] },
  };
  const copy = w.save({
    id: initial.id, expected_revision: initial.revision, kind: "website",
    data: { ...initial.data, highlights },
  });
  const input = { id: copy.id, revision: copy.revision };
  assert.throws(() => scoredSelection(content, input, { file }), /人工確認/);
  w.confirm({
    id: copy.id,
    expected_revision: copy.revision,
    content_hash: w.hash(copy),
    acknowledge: true,
    allow_incomplete: true,
    note: "虛構測試確認",
  });
  const preview = scoredSelection(content, input, { file });
  assert.throws(
    () => scoredSelection(content, { ...input, approval: "different" }, { file }),
    /稿件已改/,
  );
  assert.deepEqual(JSON.parse(readFileSync(file)), []);
  scoredSelection(content, { ...input, approval: preview.hash }, { file });
  const [selected] = JSON.parse(readFileSync(file));
  const publicCopy = validateScoredSelection(selected);
  assert.equal(publicCopy.year, year);
  assert.equal(publicCopy.groupId, group.id);
  assert.equal(publicCopy.assessment.items.length, 5);
  assert.deepEqual(publicCopy.highlights, {
    strength: { text: "虛構優點", topic: TOPICS[0] },
    limitation: { text: "虛構限制", topic: TOPICS[2] },
  });
  assert.doesNotMatch(JSON.stringify(selected), /material_ids/);
});
