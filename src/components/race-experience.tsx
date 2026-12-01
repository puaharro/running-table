import { englishRaceTerm } from "@/lib/race-terms.en";
import { scoredRunnerCopies } from "@/lib/runner-copy";
import { RunnerAccountTopics } from "./runner-account-topics";
import { publishedRaceExperience, publishedReviewsForGroup } from "@/lib/published-race-experience";
import { language } from "@/lib/english-races";
import { localRatingAssessment } from "@/lib/local-rating-preview";
import type { Race } from "@/lib/types";
import { RaceConfirmedExperience } from "./confirmed-race-experience";
import { RaceRatingAssessmentPreview } from "./race-rating-assessment-preview";
import { EditorialReviewCard } from "./group-ratings";
import { RaceRunnerCopy } from "./race-runner-copy";
import { RunnerAccountHelp } from "./runner-account-topics";
import { UnscopedRunnerOpinions } from "./runner-opinions";

export function raceExperience(race: Race, english: boolean) {
  const t = language(english);
  const published = publishedRaceExperience(race);
  const scored = scoredRunnerCopies(race);
  const { runnerCopy, combinedRunnerCopy, confirmed, laterReview } = published;
  const archivedPrevious = scored.some(
    (copy) =>
      (runnerCopy &&
        copy.year === Number(race.date.slice(0, 4)) &&
        copy.groupId === published.runnerCopyGroup?.id) ||
      (confirmed && copy.year === confirmed.year && copy.groupId === confirmed.groupId),
  );
  const chapters: { id: string; label: string }[] = [];
  let overviewLabel: string;
  if (runnerCopy || laterReview) {
    chapters.push({
      id: combinedRunnerCopy || !laterReview ? "runner-copy" : "runner-account-latest",
      label: t("跑手分享", "Runner accounts"),
    });
    overviewLabel = t("跑手分享", "Runner accounts");
  } else {
    const reviewedGroup = confirmed
      ? undefined
      : race.groups.find((group) => {
          const { current, historical } = publishedReviewsForGroup(race, group);
          return current.length || historical.length;
        });
    chapters.push({
      id: confirmed
        ? "race-confirmed-experience"
        : `ratings-${(reviewedGroup ?? race.groups[0]).id}`,
      label: t("參賽體驗", "Race experience"),
    });
    overviewLabel = confirmed
      ? t(`${confirmed.year} 往屆體驗`, `${confirmed.year} race experience`)
      : t("參賽體驗", "Race experience");
  }

  if (scored.length) {
    chapters.unshift({
      id: "scored-runner-accounts",
      label: t("跑手評價及評分", "Runner accounts and scores"),
    });
    overviewLabel = chapters[0].label;
  }
  return {
    ...published,
    scored,
    archivedPrevious,
    chapters,
    overviewHref: `#${chapters[0].id}`,
    overviewLabel,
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
          {race.groups.map((group) => {
            const copies = scored.filter((copy) => copy.groupId === group.id);
            if (!copies.length) return null;
            return (
              <section key={group.id} className="experience-compact">
                <h3>{group.name}</h3>
                {copies.map((copy, i) => (
                  <details
                    key={copy.year}
                    open={i === 0}
                    name={`scored-${group.id}`}
                    id={`scored-${group.id}-${copy.year}`}
                    data-race-id={race.id}
                    data-edition={copy.year}
                    data-group-id={copy.groupId}
                    data-copy-revision={copy.revision}
                    data-copy-hash={copy.selectionHash}
                  >
                    <summary>
                      {copy.year} · {copy.title}
                    </summary>
                    {copy.year < Number(currentYear) && (
                      <p className="review-edition-note">{t("往屆體驗", "Past edition")}</p>
                    )}
                    <div data-scored-account>
                      <RunnerAccountTopics sections={copy.sections} english={english} />
                    </div>
                    <div className="experience-topics" data-score-details>
                      <h4>{t("五項評分", "Five scores")}</h4>
                      {copy.assessment.items.map((item) => (
                        <details key={item.topic} className="experience-topic">
                          <summary>
                            {englishRaceTerm(item.topic, english)} ·{" "}
                            {item.score === null ? t("未評", "Unrated") : `${item.score} / 5`}
                          </summary>
                          <p>{item.reason}</p>
                          <p>{item.limitations}</p>
                          {item.urls.map((url, i) => (
                            <p key={url}>
                              <a href={url} rel="noopener noreferrer" target="_blank">
                                {t("評分來源", "Score source")} {i + 1}
                              </a>
                            </p>
                          ))}
                        </details>
                      ))}
                    </div>
                  </details>
                ))}
              </section>
            );
          })}
        </section>
      )}
      {archivedPrevious ? (
        <details className="race-runner-copy">
          <summary>{t("先前已發布稿件", "Previously published accounts")}</summary>
          {existing}
        </details>
      ) : (
        existing
      )}
    </>
  );
}
