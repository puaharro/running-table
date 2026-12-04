import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  selectedExperiences,
  assertConfirmedExperience,
} from "../../src/lib/confirmed-race-experience-schema.mjs";

const decode = (s) =>
  s.replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi, (entity) => {
    const named = { "&amp;": "&", "&quot;": '"', "&apos;": "'", "&lt;": "<", "&gt;": ">" };
    if (named[entity]) return named[entity];
    return String.fromCodePoint(
      entity.toLowerCase().startsWith("&#x")
        ? parseInt(entity.slice(3), 16)
        : parseInt(entity.slice(2), 10),
    );
  });
const plain = (html) => decode(html.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, "")).trim();

// Read the controlled exported markup, including nested rating sections.
// This is deliberately not a general-purpose HTML parser or a visibility check.
function elements(html, tag, matches = () => true) {
  const token = new RegExp(`<\\/?${tag}\\b[^>]*>`, "gi");
  const found = [];
  let start,
    depth = 0,
    match;
  while ((match = token.exec(html))) {
    if (match[0].startsWith("</")) {
      if (depth && --depth === 0) found.push(html.slice(start, token.lastIndex));
    } else if (depth) depth++;
    else if (matches(match[0])) {
      start = match.index;
      depth = 1;
    }
  }
  return found;
}
const hasClass = (name) => (tag) => new RegExp(`\\bclass="[^"]*\\b${name}\\b[^"]*"`).test(tag);
const only = (values, label) => {
  assert.equal(values.length, 1, `${label}: expected one element`);
  return values[0];
};

export function checkRunnerTopics(root, sections, englishTopicLabels, scored = false) {
  const english = !!englishTopicLabels;
  const topics = elements(root, "details", hasClass("experience-topic")).filter(
    (topic) => !hasClass("experience-written-review")(topic.slice(0, topic.indexOf(">"))),
  );
  assert.equal(topics.length, sections.length, "missing topic");
  sections.forEach((part, i) => {
    assert.doesNotMatch(topics[i].slice(0, topics[i].indexOf(">")), /\sopen[\s=]|\sopen$/);
    const summary = only(elements(topics[i], "summary"), "topic summary");
    assert.equal(
      plain(only(elements(summary, "strong"), "topic label")),
      englishTopicLabels?.[i] ?? part.topic,
      "topic order changed",
    );
    assert.ok(
      scored ? !hasClass("experience-topic-excerpt")(summary) :
        elements(summary, "span", hasClass("experience-topic-excerpt")).length,
      "unexpected topic excerpt",
    );
    const content = only(
      elements(topics[i], "div", (tag) =>
        hasClass("experience-topic-content")(tag) && !tag.includes("data-score-details")),
      "topic content",
    );
    const paragraphs = elements(content, "p").map(plain);
    assert.equal(paragraphs[0], part.body, "topic body changed");
    const limitLabel = english ? "Observation limits: " : "觀察限制：";
    assert.equal(paragraphs[1], limitLabel + part.limitations, "limitations changed");
    const links = [...content.matchAll(/\bhref="([^"]+)"/g)].map((m) => decode(m[1]));
    assert.deepEqual(links, part.urls, "sources changed or moved between topics");
    assert.ok(paragraphs[2]?.startsWith(english ? "Sources:" : "來源："), "missing source label");
    if (!part.urls.length)
      assert.ok(
        paragraphs[2]?.includes(
          english ? "Sources: Unknown." : (part.missingSources ?? "來源：未知"),
        ),
        "missing unknown source label",
      );
    if (part.sourceLabels) {
      assert.deepEqual(
        elements(content, "a").map(plain),
        part.sourceLabels.map(
          (label) => (english ? label.replace(/^來源/, "Source ") : label) + " ↗",
        ),
        "source labels changed",
      );
    }
  });
}

export const englishRunnerTopics = [
  "Course",
  "Aid stations",
  "Bag drop",
  "Transport",
  "Event organisation",
];

export function checkRuntimeRunnerCopy(html, copy, englishTopicLabels, target) {
  const root = only(
    elements(html, "section", (tag) => /\bid="runner-copy"/.test(tag)),
    "runner account",
  );
  if (target) {
    const opening = root.slice(0, root.indexOf(">"));
    for (const [attribute, expected] of Object.entries({
      "race-id": target.raceId,
      edition: target.year,
      "group-id": target.groupId,
      "copy-revision": copy.revision,
      "copy-hash": copy.sha256,
    })) {
      assert.equal(
        new RegExp(` data-${attribute}="([^"]+)"`).exec(opening)?.[1],
        String(expected),
        `Incorrect runner account ${attribute}`,
      );
    }
  }
  assert.equal(
    plain(only(elements(root, "h2"), "runner account heading")),
    englishTopicLabels ? "Runner accounts" : "跑手分享",
  );
  checkRunnerTopics(root, copy.sections, englishTopicLabels);
}

export function contentTargets() {
  return Object.entries(selectedExperiences).map(([raceId, pin]) => {
    const record = JSON.parse(
      readFileSync(new URL(`../../content/race-experiences/${pin.file}`, import.meta.url), "utf8"),
    );
    assertConfirmedExperience(record, raceId);
    const year = raceId.match(/-(\d{4})$/)?.[1];
    assert.ok(year, `No route year for ${raceId}`);
    return {
      raceId,
      record,
      path: `races/${year}/${raceId}/index.html`,
      urlPath: `/races/${year}/${raceId}/`,
    };
  });
}

export function checkBridgeAccountLayout(html, record, english = false) {
  const panel = only(
    elements(html, "section", (tag) => tag.includes(' id="scored-runner-accounts"')),
    "bridge runner accounts and scores",
  );
  assert.equal(
    plain(only(elements(panel, "h2", (tag) => tag.includes(' id="scored-accounts-title"')), "title")),
    english ? "Runner accounts and scores" : "跑手評價及評分",
  );
  const group = only(elements(panel, "section", hasClass("scored-account-editions")), "half marathon");
  const nav = only(elements(group, "nav"), "edition navigation");
  assert.deepEqual(
    elements(nav, "a").map((link) => [plain(link), /href="#([^"]+)"/.exec(link)?.[1]]),
    [["2026", "runner-copy"], [String(record.year), "race-confirmed-experience"]],
  );
  const editions = elements(group, "details", (tag) => tag.includes("data-account-edition"));
  assert.equal(editions.length, 2);
  const openTag = (edition) => edition.slice(0, edition.indexOf(">"));
  for (const edition of editions)
    assert.ok(openTag(edition).includes(` name="scored-${record.groupId}"`));
  assert.match(openTag(editions[0]), /\sopen(?:[\s=]|$)/);
  assert.doesNotMatch(openTag(editions[1]), /\sopen(?:[\s=]|$)/);
  assert.ok(editions[0].includes(' id="runner-copy"'));
  const past = only(
    elements(editions[1], "section", (tag) => tag.includes(' id="race-confirmed-experience"')),
    "2025 bridge account",
  );
  checkRunnerTopics(past, record.sections, english ? englishRunnerTopics : undefined, true);
  const scores = [record.assessments.course.score, record.assessments.aid.score,
    null, null, record.assessments.organization.score];
  const topics = elements(past, "details", hasClass("experience-topic")).filter(
    (topic) => !hasClass("experience-written-review")(openTag(topic)),
  );
  topics.forEach((topic, i) => {
    const summary = only(elements(topic, "summary"), "topic summary");
    const score = scores[i];
    if (score === null) {
      assert.equal(elements(summary, "span", hasClass("experience-topic-stars")).length, 0);
      assert.ok(plain(summary).includes(english ? "Unrated" : "未評"));
    } else {
      const stars = only(elements(summary, "span", hasClass("experience-topic-stars")), "stars");
      assert.ok(stars.includes(english ? `${score} out of 5 stars` : `${score} 星，滿分 5 星`));
    }
  });
}

export function checkContent(html, record, { scoredTopics = false } = {}) {
  assertConfirmedExperience(record, record.raceId);
  const root = only(
    elements(html, "section", (tag) => /\bid="race-confirmed-experience"/.test(tag)),
    "confirmed experience",
  );
  assert.equal(
    plain(only(elements(root, "h2"), "title")),
    "跑手分享",
    "runner account heading changed",
  );
  const currentYear = record.raceId.match(/-(\d{4})$/)?.[1];
  assert.equal(
    plain(only(elements(root, "p", hasClass("review-edition-note")), "edition note")),
    `${record.year} 年 · ${record.group} · 往屆體驗，不代表 ${currentYear} 年安排或表現。`,
    "historical edition/group label changed",
  );
  const details = only(
    elements(root, "details", hasClass("experience-written-review")),
    "rating details",
  );
  assert.equal(elements(root, "dl", hasClass("experience-scores")).length, 0);
  assert.doesNotMatch(plain(root), /編輯總評分|編輯評分/);
  const ratings = elements(details, "section");
  assert.equal(ratings.length, 3, "missing complete rating");
  Object.values(record.assessments).forEach((a, i) => {
    assert.deepEqual(
      elements(ratings[i], "p").map(plain),
      [
        a.comment,
        ...(a.positives.length ? [`優點：${a.positives.join("；")}`] : []),
        ...(a.concerns.length ? [`關注：${a.concerns.join("；")}`] : []),
        `適用範圍：${a.suitedFor}`,
        `依據及限制：${a.basis}`,
      ],
      "complete rating wording changed",
    );
  });
  assert.ok(plain(details).includes(record.ruleVersion), "missing rating rule version");
  checkRunnerTopics(root, record.sections, undefined, scoredTopics);
  assert.ok(
    !/本機預覽|候選・待覆核|未部署|待人工確認/.test(plain(root)),
    "workflow label in public content",
  );
  assert.ok(
    !/Rickie|Lawrence|Running Soba|karo on|mcfai|運動筆記|田總/.test(plain(root)),
    "non-neutral display name",
  );
  assert.ok(
    !/\.editorial-private|id="rating-assessment-preview"/.test(html),
    "private material in page",
  );
  return {
    raceId: record.raceId,
    year: record.year,
    copyRevision: record.copyRevision,
    ratingRevision: record.ratingRevision,
    topics: 5,
  };
}

export function checkScoredRunnerCopy(html, ratings, { copy, anchor, urlPath }, english) {
  const hasId = (tag) => tag.includes(` id="${anchor}"`);
  const root = only(elements(html, "details", hasId), "five-score edition and group");
  const opening = root.slice(0, root.indexOf(">"));
  for (const [attribute, value] of Object.entries({
    "race-id": copy.raceId,
    edition: copy.year,
    "group-id": copy.groupId,
    "copy-revision": copy.revision,
    "copy-hash": copy.selectionHash,
  }))
    assert.ok(opening.includes(` data-${attribute}="${value}"`), "Wrong score " + attribute);
  const account = only(
    elements(root, "div", (tag) => tag.includes("data-scored-account")),
    "account",
  );
  checkRunnerTopics(account, copy.sections, english ? englishRunnerTopics : undefined, true);
  if (copy.highlights) {
    for (const highlight of Object.values(copy.highlights)) {
      const index = copy.sections.findIndex(({ topic }) => topic === highlight.topic);
      const link = only(elements(root, "a", (tag) =>
        tag.includes(` href="#${anchor}-topic-${index}"`))
        .filter((entry) => plain(entry) === highlight.text), "linked review highlight");
      assert.equal(plain(link), highlight.text);
    }
  }
  const topics = elements(account, "details", hasClass("experience-topic"));
  assert.equal(topics.length, 5, "missing scores");
  copy.assessment.items.forEach((item, i) => {
    const summary = only(elements(topics[i], "summary"), "score summary");
    const topic = english ? englishRunnerTopics[i] : item.topic;
    const stars = elements(summary, "span", hasClass("experience-topic-stars"));
    if (item.score === null) {
      assert.equal(stars.length, 0);
      assert.equal(plain(summary), topic + (english ? "Unrated" : "未評"));
    } else {
      const rating = only(stars, "star rating");
      const label = english ? `${item.score} out of 5 stars` : `${item.score} 星，滿分 5 星`;
      assert.ok(rating.includes(' role="img"') && rating.includes(` aria-label="${label}"`));
      const score = "★".repeat(item.score) + "☆".repeat(5 - item.score);
      assert.equal(plain(rating), score);
      assert.equal(plain(summary), topic + score);
    }
    const scoring = only(elements(topics[i], "div", (tag) => tag.includes("data-score-details")), "scoring");
    const paragraphs = elements(scoring, "p").map(plain);
    assert.deepEqual(paragraphs.slice(0, 2), [
      (english ? "Scoring rationale: " : "評分理由：") + item.reason,
      (english ? "Scoring limits: " : "評分觀察限制：") + item.limitations,
    ]);
    assert.deepEqual(
      [...scoring.matchAll(/href="([^"]+)"/g)].map((match) => decode(match[1])),
      item.urls,
    );
  });
  const href = (english ? "/en" : "") + urlPath + "#" + anchor;
  only(
    elements(ratings, "a", (tag) => tag.includes(` href="${href}"`)),
    "ratings index link",
  );
}
