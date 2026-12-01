import { scoredRunnerCopies } from "@/lib/runner-copy";
import { language, localPath } from "@/lib/english-races";
import { englishRaceTerm } from "@/lib/race-terms.en";
import { publishedRaceExperience, publishedReviewsForGroup } from "@/lib/published-race-experience";
import { raceHref } from "@/lib/site";
import type { Race } from "@/lib/types";
import { HomePhoto, runnerAccountPhotos } from "./home-photo";
import { Icon } from "./ui";

interface Edition {
  year: number;
  anchor: string;
  reviewIds: string[];
  scored?: boolean;
}

function runnerAccountRows(races: Race[]) {
  return races.flatMap((race) => {
    const { runnerCopy, runnerCopyGroup, confirmed } = publishedRaceExperience(race);
    const scored = scoredRunnerCopies(race);
    const raceYear = Number(race.date.slice(0, 4));
    const groups = race.groups.map((group) => {
      const editions = new Map<number, Edition>();
      const { current, historical } = publishedReviewsForGroup(race, group);
      for (const review of [...current, ...historical]) {
        const edition = editions.get(review.editionYear) ?? {
          year: review.editionYear,
          anchor: "review-" + review.id,
          reviewIds: [],
        };
        edition.reviewIds.push(review.id);
        editions.set(review.editionYear, edition);
      }
      if (confirmed?.groupId === group.id) {
        editions.set(confirmed.year, {
          year: confirmed.year,
          anchor: "race-confirmed-experience",
          reviewIds: editions.get(confirmed.year)?.reviewIds ?? [],
        });
      }
      if (runnerCopy && runnerCopyGroup?.id === group.id) {
        editions.set(raceYear, {
          year: raceYear,
          anchor: "runner-copy",
          reviewIds: editions.get(raceYear)?.reviewIds ?? [],
        });
      }
      const scoredEditions = scored
        .filter((copy) => copy.groupId === group.id)
        .map((copy) => ({
          year: copy.year,
          anchor: `scored-${group.id}-${copy.year}`,
          reviewIds: [],
          scored: true,
        }));
      return {
        race,
        group,
        editions: [...scoredEditions, ...editions.values()].sort((a, b) => b.year - a.year),
      };
    });
    if (!runnerCopy || runnerCopyGroup) return groups;
    return [
      ...groups,
      {
        race,
        group: null,
        editions: [{ year: raceYear, anchor: "runner-copy", reviewIds: [], scored: false }],
      },
    ];
  });
}

export function RunnerAccountsCatalog({
  races,
  english = false,
}: {
  races: Race[];
  english?: boolean;
}) {
  const t = language(english);
  const rows = runnerAccountRows(races);
  const published = rows
    .filter((row) => row.editions.length)
    .sort(
      (a, b) => b.editions[0].year - a.editions[0].year || b.race.date.localeCompare(a.race.date),
    );
  const cards = new Map<Race, typeof published>();
  for (const row of published) {
    const card = cards.get(row.race);
    if (card) card.push(row);
    else cards.set(row.race, [row]);
  }
  const empty = rows.filter((row) => !row.editions.length);
  return (
    <>
      {cards.size ? (
        <ul className="ratings-account-list" role="list">
          {[...cards].map(([race, groups], index) => {
            const name = (english ? race.englishName : race.name).replace(
              / \d{4}(?: — 主賽事)?$/,
              "",
            );
            const editions = groups
              .flatMap(({ group, editions }) =>
                editions.map((edition) => ({
                  ...edition,
                  groupId: group?.id ?? "",
                  category: group
                    ? englishRaceTerm(group.name, english)
                    : t("賽事整體", "Race-wide"),
                })),
              )
              .sort((a, b) => b.year - a.year);
            const latestYear = editions[0].year;
            const past = editions.filter(({ year }) => year < latestYear);
            const photo = runnerAccountPhotos[race.id];
            const renderEdition = ({
              year,
              anchor,
              category,
              groupId,
              scored,
            }: (typeof editions)[number]) => {
              const label = scored
                ? t(`閱讀 ${year} 分享及評分`, `Read ${year} account and scores`)
                : year === latestYear
                  ? t("閱讀分享", "Read account")
                  : t(`閱讀 ${year} 分享`, `Read ${year} account`);
              return (
                <li key={groupId + "/" + anchor}>
                  <span className="ratings-account-category">{category}</span>
                  <a
                    href={localPath(raceHref(race) + "#" + anchor, english)}
                    aria-label={[label, name, category, year === latestYear ? year : null]
                      .filter(Boolean)
                      .join(" · ")}
                  >
                    {label} <Icon name="arrow" size={16} />
                  </a>
                </li>
              );
            };
            return (
              <li className="ratings-account-card" key={race.id}>
                {editions.flatMap(({ reviewIds }) =>
                  reviewIds.map((id) => <span key={id} id={"index-" + id} />),
                )}
                <div className="ratings-account-cover" aria-hidden={photo ? undefined : true}>
                  {photo && (
                    <HomePhoto
                      file={photo.file}
                      alt={english ? photo.englishAlt : photo.alt}
                      width={960}
                      height={photo.height}
                      fetchPriority={index === 0 ? "high" : "low"}
                      decoding={index === 0 ? "sync" : undefined}
                      mobileAvif={photo.ratingsMobileAvif}
                      intermediateWidth={photo.intermediateWidth}
                      sizes="(max-width: 639px) calc(100vw - 32px), (max-width: 1023px) 50vw, 36vw"
                    />
                  )}
                </div>
                <div className="ratings-account-content">
                  <div className="ratings-account-title">
                    <h3>{name}</h3>
                    <span className="ratings-account-year" aria-hidden="true">
                      {latestYear}
                    </span>
                  </div>
                  <ul className="ratings-account-latest" role="list">
                    {editions.filter(({ year }) => year === latestYear).map(renderEdition)}
                  </ul>
                  {!!past.length && (
                    <details className="ratings-account-history">
                      <summary>
                        {t("往屆分享", "Past editions")}
                        <span className="sr-only"> · {name}</span>
                      </summary>
                      <ul role="list">{past.map(renderEdition)}</ul>
                    </details>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p>{t("尚未有已發布分享。", "No runner accounts have been published yet.")}</p>
      )}
      {!!empty.length && (
        <details className="ratings-coverage" id="edition-coverage">
          <summary>{t("暫無分享嘅組別", "Categories without runner accounts")}</summary>
          <ul className="ratings-empty-groups">
            {empty.map(
              ({ race, group }) =>
                group && (
                  <li key={race.id + "/" + group.id}>
                    <a href={localPath(raceHref(race) + "#ratings-" + group.id, english)}>
                      {english ? race.englishName : race.name} ·{" "}
                      {englishRaceTerm(group.name, english)}
                    </a>
                  </li>
                ),
            )}
          </ul>
        </details>
      )}
    </>
  );
}
