import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { RunnerAccountsCatalog } from "@/components/ratings-catalog";
import { publicRaces } from "@/data/races";
import { scoredRunnerCopies } from "./runner-copy";
import { raceHref } from "./site";

const selected = (id: string) => publicRaces.find((race) => race.id === id)!;

it("shows one card per race with the latest link visible and past links collapsed", () => {
  const hzmb = selected("hzmb-half-marathon-2026");
  const schkm = selected("standard-chartered-hk-marathon-2027");
  const rmac = selected("rmac-gold-coast-15k-2026");
  const html = renderToStaticMarkup(
    createElement(RunnerAccountsCatalog, { races: [hzmb, schkm, rmac] }),
  );
  const [published, empty] = html.split('<details class="ratings-coverage"');
  const cards = published.split('<li class="ratings-account-card">').slice(1);
  expect(cards).toHaveLength(3);
  const [latestSchkmCopy] = scoredRunnerCopies(schkm);
  const latestSchkmAnchor = latestSchkmCopy
    ? `scored-${latestSchkmCopy.groupId}-${latestSchkmCopy.year}`
    : "review-schkm-marathon-2026-participant-notes";
  for (const [race, latest] of [
    [hzmb, "runner-copy"],
    [schkm, latestSchkmAnchor],
  ] as const) {
    const pastHref = raceHref(race) + "#race-confirmed-experience";
    const latestHref = raceHref(race) + "#" + latest;
    const card = cards.find((item) => item.includes(latestHref))!;
    const [visible, history] = card.split('<details class="ratings-account-history">');
    expect(visible.split(latestHref)).toHaveLength(2);
    expect(visible).not.toContain(pastHref);
    expect(history).toContain("往屆分享");
    expect(history.split(pastHref)).toHaveLength(2);
  }
  expect(published).toContain("index-hzmb-half-2025-participant-notes");
  expect(published).toContain("index-schkm-marathon-2026-participant-notes");
  const rmacCard = cards.find((item) => item.includes(raceHref(rmac) + "#runner-copy"));
  expect(rmacCard).toBeDefined();
  expect(rmacCard).not.toContain("ratings-account-history");
  expect(published).not.toContain("十公里");
  expect(empty).toContain('id="edition-coverage"');
  expect(empty).toContain(raceHref(hzmb) + "#ratings-hzmb-2026-10k");
});

it("links to the localized race page from the English directory", () => {
  const race = selected("hzmb-half-marathon-2026");
  const html = renderToStaticMarkup(
    createElement(RunnerAccountsCatalog, { races: [race], english: true }),
  );
  expect(html).toContain("/en" + raceHref(race) + "#runner-copy");
  expect(html).toContain("/en" + raceHref(race) + "#race-confirmed-experience");
});
