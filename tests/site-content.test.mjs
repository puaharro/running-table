import { describe, it, expect } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RaceConfirmedExperience } from "../src/components/confirmed-race-experience.tsx";
import { RaceRunnerCopy } from "../src/components/race-runner-copy.tsx";
import { RunnerAccountTopics } from "../src/components/runner-account-topics.tsx";
import { checkContent, contentTargets } from "../scripts/site-qa/content.mjs";
import { runtimeTargets } from "../scripts/site-qa/runtime-targets.mjs";
import { options } from "../scripts/check-site-content.mjs";

const targets = contentTargets();
const render = (record) =>
  renderToStaticMarkup(
    createElement(RaceConfirmedExperience, {
      experience: record,
      currentYear: record.raceId.match(/\d{4}$/)[0],
    }),
  );

it("renders verified topic scores as accessible stars and keeps missing scores unrated", () => {
  const sections = ["賽道", "補給"].map((topic) => ({
    topic,
    body: "測試正文。",
    limitations: "測試範圍。",
    urls: [],
  }));
  const assessment = {
    group: "測試組別",
    revision: 1,
    items: sections.map(({ topic }, index) => ({
      topic,
      score: index === 0 ? 4 : null,
      reason: "測試理由。",
      limitations: "測試範圍。",
      urls: [],
    })),
  };
  for (const [english, label, unrated] of [
    [false, "4 星，滿分 5 星", "未評"],
    [true, "4 out of 5 stars", "Unrated"],
  ]) {
    const html = renderToStaticMarkup(
      createElement(RunnerAccountTopics, { sections, assessment, english }),
    );
    const [scored, unscored] = html.match(/<summary>.*?<\/summary>/g);
    expect(scored).toContain(`role="img" aria-label="${label}">★★★★☆</span>`);
    expect(scored).not.toContain("4 / 5");
    expect(unscored).toContain(unrated);
    expect(unscored).not.toMatch(/[★☆]/);
  }
});

describe("confirmed content regression check", () => {
  for (const { record } of targets) {
    it(`accepts current rendered ${record.raceId}`, () => {
      expect(checkContent(render(record), record).topics).toBe(5);
    });
  }
  const record = targets[0].record;
  it("rejects changed body, unknowns, limitations and complete comments", () => {
    for (const text of [
      record.sections[0].body,
      record.sections[2].body,
      record.sections[0].limitations,
      record.assessments.course.comment,
    ]) {
      expect(() =>
        checkContent(render(record).replaceAll(text.split("。")[0], "遺漏內容"), record),
      ).toThrow();
    }
  });
  it("rejects a legacy score grid in the published experience", () => {
    const original = render(record);
    const html = original.replace(
      "</h2>",
      '</h2><dl class="rating-grid experience-scores"><dt>賽道體驗</dt><dd>3 / 5</dd></dl>',
    );
    expect(html).not.toBe(original);
    expect(() => checkContent(html, record)).toThrow();
  });
  it("rejects unapproved baseline changes rather than accepting matching changed HTML", () => {
    const changed = structuredClone(record);
    changed.assessments.course.score = 5;
    expect(() => checkContent(render(changed), changed)).toThrow(/renewed confirmation/);
  });
  it("rejects moving a source into another topic", () => {
    const html = render(record);
    const [first, second] = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(() =>
      checkContent(
        html.replace(first, "SWAP").replace(second, first).replace("SWAP", second),
        record,
      ),
    ).toThrow(/sources/);
  });
  it("rejects editorial score labels and private preview markup", () => {
    const r = targets[1].record;
    const original = render(r);
    const html = original.replace("</h2>", "</h2><p>編輯總評分：0 / 5</p>");
    expect(html).not.toBe(original);
    expect(() => checkContent(html, r)).toThrow(/編輯總評分/);
    expect(() =>
      checkContent(render(r) + '<aside id="rating-assessment-preview">private</aside>', r),
    ).toThrow(/private/);
  });
  it("rejects login HTML and missing sections", () => {
    expect(() => checkContent("<h1>Sign in</h1>", record)).toThrow();
    expect(() =>
      checkContent(render(record).replace('id="race-confirmed-experience"', 'id="wrong"'), record),
    ).toThrow();
  });
  it("keeps HTTP checks explicit and rejects embedded credentials or conflicting modes", () => {
    expect(options(["--base-url", "http://127.0.0.1:3000"])).toEqual({
      base: "http://127.0.0.1:3000",
    });
    for (const args of [
      ["--base-url", "https://user:secret@example.test"],
      ["--base-url", "https://example.test/?token=x"],
      ["--directory", "out", "--base-url", "https://example.test"],
      ["--unknown"],
    ])
      expect(() => options(args)).toThrow();
  });
});

// Exercise the user-facing process contract, not just the validator function.
it("CLI returns nonzero for missing full text without printing the paragraph", () => {
  const dir = mkdtempSync(join(tmpdir(), "nxtgo-content-qa-"));
  try {
    const target = runtimeTargets().find(({ raceId }) => raceId === "rmac-gold-coast-15k-2026");
    const { raceId, year, groupId, copy, urlPath } = target;
    const page = (english) =>
      renderToStaticMarkup(createElement(RaceRunnerCopy, { copy, year: String(year), groupId, english }));
    for (const prefix of ["", "en"]) {
      const destination = join(dir, prefix, urlPath.slice(1), "index.html");
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, page(Boolean(prefix)));
    }
    const cli = fileURLToPath(new URL("../scripts/check-site-content.mjs", import.meta.url));
    const invoke = () =>
      spawnSync(process.execPath, [cli, "--directory", dir, "--race", raceId, "--year", String(year),
        "--group", groupId, "--revision", String(copy.revision)], { encoding: "utf8" });
    expect(invoke().status).toBe(0);
    writeFileSync(
      join(dir, urlPath.slice(1), "index.html"),
      page(false).replaceAll(
        copy.sections[0].body.split("。")[0],
        "PRIVATE_TEST_SENTINEL",
      ),
    );
    const failed = invoke();
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("FAIL");
    expect(failed.stderr).not.toContain("PRIVATE_TEST_SENTINEL");
    expect(failed.stderr).not.toContain(copy.sections[0].body);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("rejects missing historical warning even when the title still includes 2025", () => {
  const r = targets[0].record;
  const html = render(r).replace(/<p class="review-edition-note">[\s\S]*?<\/p>/, "");
  expect(() => checkContent(html, r)).toThrow(/edition note/);
});
