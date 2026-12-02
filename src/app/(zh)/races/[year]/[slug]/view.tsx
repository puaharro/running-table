import { RaceDataText } from "@/components/race-data-text";
import { language, localPath } from "@/lib/english-races";
import "./race-detail.css";
import { raceExperience, RaceExperienceSections } from "@/components/race-experience";
import { GroupRatings } from "@/components/group-ratings";
import { RaceRecommendation } from "@/components/race-recommendation";
import { RaceSaveActions } from "@/components/race-save";
import { notFound } from "next/navigation";
import Link from "next/link";
import { publicRaces as races } from "@/data/races";
import { Icon } from "@/components/ui";
import { ReturnLink } from "@/components/return-link";
import { RaceAnnouncement, RaceDayInformation } from "@/components/race-day-information";
import {
  PublicRegistrationCountdown,
  RaceDayCountdown,
  RaceOverview,
} from "@/components/live-registration";
import { pageMetadata, raceHref } from "@/lib/site";
import { releaseSettings } from "@/lib/release";
import { raceStructuredData, safeJsonLd } from "@/lib/structured-data";
import { isHttpsUrl } from "@/lib/catalog";

export function generateStaticParams() {
  return races.map((r) => ({ year: r.date.slice(0, 4), slug: r.slug }));
}
type Props = { params: Promise<{ year: string; slug: string }> };
async function getRace(params: Props["params"]) {
  const { year, slug } = await params;
  return races.find((r) => r.slug === slug && r.date.startsWith(year));
}
export async function generateMetadata({ params }: Props) {
  const race = await getRace(params);
  return race ? pageMetadata(race.name, race.summary, raceHref(race)) : {};
}

export default async function RacePage({ params, english = false }: Props & { english?: boolean }) {
  const t = language(english);
  const race = await getRace(params);
  if (!race) notFound();
  const experience = raceExperience(race);
  const { confirmed } = experience;
  const now = new Date().toISOString();
  const entryAnchors = race.groups.flatMap((group) => [
    "group-" + group.id,
    "entry-options-" + group.id,
    ...group.channels.map((channel) => "channel-" + channel.id),
    ...(group.charityEntry ? ["channel-" + group.id + "-charity"] : []),
  ]);
  const schema = releaseSettings.indexable
    ? raceStructuredData(race, releaseSettings.origin, english)
    : null;
  return (
    <main id="main" className="detail-main race-detail-page">
      <div className="shell">
        {schema && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: safeJsonLd(schema) }}
          />
        )}
        <ReturnLink english={english} compactOnMobile />
        <RaceAnnouncement english={english} race={race} />
        <div className="race-summary-grid">
          <section className="race-page-card" id="race-about" tabIndex={-1} aria-labelledby="race-title">
            <div className="race-summary-heading">
              <div className="detail-heading">
                <h1 id="race-title">{english ? race.englishName : race.name}</h1>
                <p className="english-title" lang={english ? "zh-HK" : "en"}>
                  {english ? race.name : race.englishName}
                </p>
              </div>
              {race.status === "scheduled" && (
                <RaceDayCountdown date={race.date} english={english} initialNow={now} />
              )}
            </div>
            <RaceOverview english={english} race={race} />
            <RaceSaveActions english={english} race={race} initialNow={now} />
          </section>
          <PublicRegistrationCountdown english={english} race={race} initialNow={now}>
            {[...new Set(entryAnchors)].map((id) => (
              <span className="race-legacy-anchor" key={id} id={id} aria-hidden="true" />
            ))}
            {isHttpsUrl(race.sourceUrl) && (
              <a
                className="button button-coral race-primary-cta"
                href={race.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("前往官方賽事網站", "Visit the official race website")} <Icon name="arrow" />
              </a>
            )}
          </PublicRegistrationCountdown>
          {!!race.enquiryLinks?.length && (
            <section className="race-page-section race-page-card" aria-labelledby="race-entry-resources">
              <h2 id="race-entry-resources">{t("其他報名及查詢", "Additional entry and enquiries")}</h2>
              <ul className="race-day-sources">
                {race.enquiryLinks.filter(({ url }) => isHttpsUrl(url)).map((entry) => (
                  <li key={entry.id}>
                    <a href={entry.url} target="_blank" rel="noopener noreferrer">
                      <RaceDataText value={entry.title} english={english} />
                    </a>
                    <p><RaceDataText value={entry.description} english={english} /></p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <section
          className="race-page-section race-page-card"
          id="race-transport"
          aria-labelledby="race-day-heading"
          tabIndex={-1}
        >
          <h2 id="race-day-heading">{t("賽日安排", "Race day")}</h2>
          <RaceDayInformation english={english} race={race} initialNow={now} />
        </section>
        <section
          className="race-page-section race-page-card"
          id="race-runner-accounts"
          aria-label={t("跑手分享", "Runner accounts")}
          tabIndex={-1}
        >
          {!experience.scored.length && !experience.runnerCopy && !confirmed && (
            <h2>{t("跑手分享", "Runner accounts")}</h2>
          )}
          <RaceExperienceSections race={race} english={english} experience={experience} />
          {race.groups.map((group) => {
            const isConfirmedGroup = confirmed?.groupId === group.id;
            return (
              <GroupRatings
                key={group.id}
                english={english}
                race={race}
                group={group}
                relocatedReviewId={isConfirmedGroup ? experience.laterReview?.id : undefined}
                excludedEditionYear={isConfirmedGroup ? confirmed.year : undefined}
                hideEmpty
              />
            );
          })}
          {!experience.hasAccounts && (
            <p className="race-page-empty">
              {t("暫未有已發布跑手分享。", "No runner accounts have been published yet.")}
            </p>
          )}
          <RaceRecommendation race={race} groups={race.groups} english={english} />
        </section>
        <div className="race-page-correction" id="race-changes">
          <Link
            className="text-link"
            href={localPath(
              "/about/?race=" + encodeURIComponent(race.id) + "#corrections",
              english,
            )}
          >
            {t("回報資料有誤 ↗", "Report a correction ↗")}
          </Link>
        </div>
      </div>
    </main>
  );
}
