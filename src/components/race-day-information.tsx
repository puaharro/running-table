import { RaceDataText } from "./race-data-text";
import { language, englishTimestamp } from "@/lib/english-races";
import { isHttpsUrl } from "@/lib/catalog";
import { englishRaceTerm } from "@/lib/race-terms.en";
import { Icon } from "./ui";
import { OfficialRaceCourse } from "./official-race-course";
import { RaceWeather } from "./race-weather";
import { raceAnnouncementTitles, verifiedStarts } from "@/lib/race-day";
import { formatTimestamp } from "@/lib/races";
import type { Race } from "@/lib/types";

export function RaceAnnouncement({ race, english = false }: { race: Race; english?: boolean }) {
  const t = language(english);
  const notice = race.announcement;
  const source = race.sources?.find((item) => item.id === notice?.sourceId);
  if (!notice || !source) return null;
  return (
    <aside className="race-announcement" aria-label={t("賽事變更公告", "Race update")}>
      <strong>{englishRaceTerm(raceAnnouncementTitles[notice.kind], english)}</strong>
      <p>
        <RaceDataText value={notice.summary} english={english} />
      </p>
      <div>
        <a href={source.url} target="_blank" rel="noopener noreferrer">
          {t("官方公告 ↗", "Official announcement ↗")}
        </a>
        <time dateTime={source.checkedAt}>
          {t("核對：", "Checked:")}
          {english
            ? englishTimestamp(source.checkedAt)
            : `${formatTimestamp(source.checkedAt)} HKT`}
        </time>
      </div>
    </aside>
  );
}

const startTimeHkt = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Hong_Kong",
});

export function RaceDayInformation({
  race,
  initialNow,
  english = false,
}: {
  race: Race;
  initialNow: string;
  english?: boolean;
}) {
  const t = language(english);
  const starts = verifiedStarts(race);
  const startTimes = race.verification === "verified"
    ? race.groups.flatMap(({ id, name, startTime }) =>
        startTime && Number.isFinite(Date.parse(startTime)) ? [{ id, name, startTime }] : [],
      )
    : [];
  const sources = race.sources?.filter((source) => isHttpsUrl(source.url)) ?? [];
  const maps = sources.filter((source) => source.fields.includes("courseMap"));
  const transport = sources.filter(
    (source) => source.fields.includes("transport") && !source.fields.includes("courseMap"),
  );
  const location = englishRaceTerm(race.country ?? "香港", english);
  return (
    <div className="race-day-grid" id="race-sources">
      {!!startTimes.length && (
        <div className="race-day-item">
          <h3>{t("各組起跑時間", "Category start times")}</h3>
          <ul className="race-day-sources">
            {startTimes.map(({ id, name, startTime }) => (
              <li key={id}>
                {englishRaceTerm(name, english)} ·{" "}
                <time dateTime={startTime}>{startTimeHkt.format(new Date(startTime))}</time>
              </li>
            ))}
          </ul>
          <p>{t("香港時間，部分場次為暫定，請以大會最新安排為準。", "Hong Kong time. Some starts are provisional. Check the organiser’s latest schedule.")}</p>
        </div>
      )}
      <div className="race-day-item">
        <h3>{t("比賽路線圖", "Course map")}</h3>
        {maps.length ? (
          <ul className="race-day-sources" role="list">
            {maps.map((source) => (
              <li key={source.id} id={"source-" + source.id} tabIndex={-1}>
                <a href={source.url} target="_blank" rel="noopener noreferrer">
                  <RaceDataText value={source.title} english={english} /> ↗
                </a>
              </li>
            ))}
          </ul>
        ) : isHttpsUrl(race.sourceUrl) ? (
          <a href={race.sourceUrl} target="_blank" rel="noopener noreferrer">
            {t("到官網查閱路線 ↗", "Check the organiser’s website for the course ↗")}
          </a>
        ) : null}
        <OfficialRaceCourse race={race} english={english} />
      </div>
      {race.status === "scheduled" && (race.country ?? "香港") === "香港" && (
        <RaceWeather
          date={race.date}
          endDate={race.endDate}
          initialNow={initialNow}
          english={english}
        />
      )}
      <div className="race-day-item">
        <h3>{t("交通及集合安排", "Transport and assembly")}</h3>
        {!!starts.length && (
          <ul className="race-start-points">
            {starts.map(({ venue, names }) => (
              <li key={venue}>
                <Icon name="pin" size={20} />
                <div>
                  <strong>{englishRaceTerm(venue, english)}</strong>
                  {!!names.length && (
                    <small>
                      {names
                        .map((name) => englishRaceTerm(name, english))
                        .join(english ? " / " : "／")}
                    </small>
                  )}
                  <div className="race-start-links">
                    <a
                      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${englishRaceTerm(venue, english)} ${location}`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t(
                        `在地圖搜尋${venue}（另開分頁）`,
                        `Find ${englishRaceTerm(venue, true)} on the map (new tab)`,
                      )}
                    >
                      {t("開啟地圖 ↗", "Open map ↗")}
                    </a>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {transport.length ? (
          <ul className="race-day-sources" role="list">
            {transport.map((source) => (
              <li key={source.id} id={"source-" + source.id} tabIndex={-1}>
                <a href={source.url} target="_blank" rel="noopener noreferrer">
                  <RaceDataText value={source.title} english={english} /> ↗
                </a>
              </li>
            ))}
          </ul>
        ) : isHttpsUrl(race.sourceUrl) ? (
          <a href={race.sourceUrl} target="_blank" rel="noopener noreferrer">
            {t("到官網查閱集合及交通 ↗", "Check the organiser’s travel instructions ↗")}
          </a>
        ) : null}
      </div>
    </div>
  );
}
