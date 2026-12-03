import { ScoredAccountLinks } from "./scored-account-links";
import { RunnerAccountEdition } from "./runner-account-topics";
import { englishRaceTerm } from "@/lib/race-terms.en";
import { scoredRunnerCopies } from "@/lib/runner-copy";
import { RunnerAccountTopics } from "./runner-account-topics";
import { publishedRaceExperience, publishedReviewsForGroup } from "@/lib/published-race-experience";
import { runnerOpinionsForGroup, unscopedRunnerOpinionsForRace } from "@/data/runner-opinions";
import { language } from "@/lib/english-races";
import { localRatingAssessment } from "@/lib/local-rating-preview";
import type { Race } from "@/lib/types";
import { RaceConfirmedExperience } from "./confirmed-race-experience";
import { RaceRatingAssessmentPreview } from "./race-rating-assessment-preview";
import { EditorialReviewCard, GroupRatings } from "./group-ratings";
import { RaceRunnerCopy } from "./race-runner-copy";
import { RunnerAccountHelp } from "./runner-account-topics";
import { UnscopedRunnerOpinions } from "./runner-opinions";

export function raceExperience(race: Race) {
  const published = publishedRaceExperience(race);
  const scored = scoredRunnerCopies(race);
  const { runnerCopy, confirmed } = published;
  const hasAccounts = Boolean(
    scored.length ||
    runnerCopy ||
    confirmed ||
    unscopedRunnerOpinionsForRace(race).length ||
    race.groups.some((group) => {
      const { current, historical } = publishedReviewsForGroup(race, group);
      return current.length || historical.length || runnerOpinionsForGroup(race, group).length;
    }),
  );
  const archivedPrevious = scored.some(
    (copy) =>
      (runnerCopy &&
        copy.year === Number(race.date.slice(0, 4)) &&
        copy.groupId === published.runnerCopyGroup?.id) ||
      (confirmed && copy.year === confirmed.year && copy.groupId === confirmed.groupId),
  );
  return {
    ...published,
    scored,
    hasAccounts,
    archivedPrevious,
    ratingAssessment: localRatingAssessment(race.id),
  };
}

export function RaceExperienceSections({
  race,
  english,
  experience,
}: {
  race: Race;
  english: boolean;
  experience: ReturnType<typeof raceExperience>;
}) {
  const {
    runnerCopy,
    runnerCopyGroup,
    combinedRunnerCopy,
    confirmed,
    ratingAssessment,
    reviewAnchor,
    laterReview,
    scored,
    archivedPrevious,
  } = experience;
  const currentYear = race.date.slice(0, 4);
  const t = language(english);
  const latestId = combinedRunnerCopy ? "runner-copy" : "runner-account-latest";
  const archiveGroupRatings = race.id === "standard-chartered-hk-marathon-2027" && scored.length > 0;
  const groupRatings = race.groups.map((group) => {
    const groupExperience = confirmed?.groupId === group.id ? confirmed : null;
    return (
      <GroupRatings
        key={group.id}
        english={english}
        race={race}
        group={group}
        relocatedReviewId={groupExperience ? laterReview?.id : undefined}
        excludedEditionYear={groupExperience?.year}
        hideEmpty
      />
    );
  });
  const existing = (
    <>
      {ratingAssessment && <RaceRatingAssessmentPreview draft={ratingAssessment} />}
      {runnerCopy && !combinedRunnerCopy && (
        <RaceRunnerCopy
          english={english}
          copy={runnerCopy}
          year={currentYear}
          group={runnerCopyGroup?.name}
          groupId={runnerCopyGroup?.id}
        />
      )}
      {confirmed && (combinedRunnerCopy || laterReview) ? (
        <section
          className="race-runner-copy runner-account-editions"
          aria-labelledby="runner-account-editions-title"
        >
          <header className="runner-account-editions-header">
            <h2 id="runner-account-editions-title">{t("跑手分享", "Runner accounts")}</h2>
            <nav aria-label={t("選擇跑手分享年份", "Choose race edition")}>
              <a className="runner-account-current-link" href={"#" + latestId}>
                {laterReview?.editionYear ?? currentYear}
              </a>
              <a className="runner-account-past-link" href="#race-confirmed-experience">
                {confirmed.year}
              </a>
            </nav>
          </header>
          <RunnerAccountHelp english={english} />
          <div className="runner-account-current">
            {combinedRunnerCopy ? (
              <RaceRunnerCopy
                english={english}
                copy={combinedRunnerCopy}
                year={currentYear}
                group={runnerCopyGroup?.name}
                groupId={runnerCopyGroup?.id}
                embedded
              />
            ) : laterReview ? (
              <div id={latestId} tabIndex={-1}>
                {laterReview.editionYear < Number(currentYear) && (
                  <p className="review-edition-note">
                    {t(
                      "往屆體驗，不代表 " + currentYear + " 年安排或表現。",
                      "Past edition. The " +
                        currentYear +
                        " arrangements and experience may differ.",
                    )}
                  </p>
                )}
                <EditorialReviewCard english={english} review={laterReview} />
              </div>
            ) : null}
          </div>
          <div className="runner-account-past">
            <RaceConfirmedExperience
              english={english}
              experience={confirmed}
              currentYear={currentYear}
              reviewAnchor={reviewAnchor}
              embedded
            />
          </div>
        </section>
      ) : (
        <>
          {confirmed ? (
            <RaceConfirmedExperience
              english={english}
              experience={confirmed}
              currentYear={currentYear}
              reviewAnchor={reviewAnchor}
            />
          ) : (
            <UnscopedRunnerOpinions english={english} race={race} />
          )}
        </>
      )}
    </>
  );
  return (
    <>
      {scored.length > 0 && (
        <section
          id="scored-runner-accounts"
          className="race-runner-copy"
          aria-labelledby="scored-accounts-title"
        >
          <h2 id="scored-accounts-title">{t("跑手評價及評分", "Runner accounts and scores")}</h2>
          <RunnerAccountHelp english={english} />
          <ScoredAccountLinks />
          {race.groups.map((group) => {
            const copies = scored.filter((copy) => copy.groupId === group.id);
            if (!copies.length) return null;
            return (
              <section key={group.id} className="experience-compact scored-account-editions">
                <header className="runner-account-editions-header">
                  <h3>{englishRaceTerm(group.name, english)}</h3>
                  {(archiveGroupRatings || copies.length > 1) && (
                    <nav
                      aria-label={t(
                        `${group.name}跑手分享年份`,
                        `${englishRaceTerm(group.name, true)} runner account editions`,
                      )}
                    >
                      {copies.map(({ year }) => (
                        <a key={year} href={`#scored-${group.id}-${year}`}>
                          {year}
                        </a>
                      ))}
                    </nav>
                  )}
                </header>
                {copies.map((copy, i) => {
                  const anchor = `scored-${group.id}-${copy.year}`;
                  return (
                    <details
                      key={copy.year}
                      open={i === 0}
                      name={`scored-${group.id}`}
                      id={anchor}
                      data-race-id={race.id}
                      data-edition={copy.year}
                      data-group-id={copy.groupId}
                      data-copy-revision={copy.revision}
                      data-copy-hash={copy.selectionHash}
                    >
                      <summary>
                        {copy.title}
                      </summary>
                      <RunnerAccountEdition
                        year={copy.year}
                        group={group.name}
                        currentYear={Number(currentYear)}
                        english={english}
                      />
                      {copy.highlights && (
                        <dl className="scored-account-highlights">
                          {(
                            [
                              ["strength", t("最大優點", "Biggest strength")],
                              ["limitation", t("主要不足", "Main limitation")],
                            ] as const
                          ).map(([key, label]) => {
                            const highlight = copy.highlights![key];
                            const index = copy.sections.findIndex(
                              ({ topic }) => topic === highlight.topic,
                            );
                            return (
                              <div key={key}>
                                <dt>{label}</dt>
                                <dd lang={english ? "zh-HK" : undefined}>
                                  <a href={`#${anchor}-topic-${index}`}>{highlight.text}</a>
                                </dd>
                              </div>
                            );
                          })}
                        </dl>
                      )}
                      <div data-scored-account>
                        <RunnerAccountTopics
                          sections={copy.sections}
                          assessment={copy.assessment}
                          english={english}
                          anchor={anchor}
                        />
                      </div>
                    </details>
                  );
                })}
              </section>
            );
          })}
        </section>
      )}
      {archivedPrevious || archiveGroupRatings ? (
        <details className="race-runner-copy" data-archived-accounts>
          <summary>{t("先前已發布稿件", "Previously published accounts")}</summary>
          {existing}
          {archiveGroupRatings && groupRatings}
        </details>
      ) : (
        existing
      )}
      {!archiveGroupRatings && groupRatings}
    </>
  );
}
