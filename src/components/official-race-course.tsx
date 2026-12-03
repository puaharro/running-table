import type { CourseDocument, CourseLocation, CourseStation } from "@/lib/course-details";
import type { Race } from "@/lib/types";
import { language } from "@/lib/english-races";
import { englishRaceTerm } from "@/lib/race-terms.en";
import { RaceDataText } from "./race-data-text";

export function OfficialRaceCourse({ race, english }: { race: Race; english: boolean }) {
  const groups = race.groups.filter((group) => group.course || group.logistics);
  if (!groups.length) return null;
  const t = language(english);
  function document(title: string, file: CourseDocument) {
    return (
      <p>
        <a href={file.url} target="_blank" rel="noopener noreferrer">
          {title}
        </a>
        {file.page ? t(` · 第 ${file.page} 頁`, ` · page ${file.page}`) : ""}
      </p>
    );
  }
  function location(title: string, place: CourseLocation) {
    const name = english ? (place.englishName ?? place.name) : place.name;
    return (
      <div>
        <dt>{title}</dt>
        <dd>
          {place.mapUrl ? (
            <a href={place.mapUrl} target="_blank" rel="noopener noreferrer">
              {name}
            </a>
          ) : (
            name
          )}
          {place.address && <span> · {place.address}</span>}
          {place.coordinates && (
            <span>
              {" "}
              · {place.coordinates.latitude}, {place.coordinates.longitude}
            </span>
          )}
        </dd>
      </div>
    );
  }
  function stations(title: string, rows: CourseStation[]) {
    return (
      <>
        <h4>{title}</h4>
        <ul>
          {rows.map((station, index) => (
            <li key={index}>
              {[
                english ? (station.englishName ?? station.name) : station.name,
                station.kilometre,
                station.location,
                station.pass,
                ...(station.supplies ?? []),
              ]
                .filter(Boolean)
                .join(" · ")}
            </li>
          ))}
        </ul>
      </>
    );
  }
  return (
    <details id="official-course" className="race-official-course">
      <summary>{t("官方路線及沿途設施", "Official course and facilities")}</summary>
      {groups.map((group) => {
        const { course, logistics } = group;
        const arrangements = [
          [t("起跑批次", "Start waves"), logistics?.waves],
          [t("交通", "Transport"), logistics?.transport],
          [t("寄存", "Bag drop"), logistics?.bagDrop],
          [t("領取選手包", "Race pack collection"), logistics?.racePack],
        ].filter(([, value]) => !!value);
        return (
          <section className="experience-compact" key={group.id} id={`course-${group.id}`}>
            <h3>{englishRaceTerm(group.name, english)}</h3>
            {course && (
              <>
                <p>
                  {t("路線版本", "Course version")} · {course.version}
                </p>
                {course.map && document(t("官方路線圖", "Official course map"), course.map)}
                {course.map?.trackUrl && (
                  <p>
                    <a href={course.map.trackUrl} target="_blank" rel="noopener noreferrer">
                      GPX / KML
                    </a>
                  </p>
                )}
                {course.elevation &&
                  document(t("官方高低圖", "Official elevation profile"), course.elevation)}
                {course.elevation?.ascent !== undefined && (
                  <p>
                    {t("累計爬升", "Elevation gain")} · {course.elevation.ascent}{" "}
                    {course.elevation.unit}
                  </p>
                )}
                {course.elevation?.descent !== undefined && (
                  <p>
                    {t("累計下降", "Elevation loss")} · {course.elevation.descent}{" "}
                    {course.elevation.unit}
                  </p>
                )}
                {(course.start || course.finish) && (
                  <dl>
                    {course.start && location(t("起點", "Start"), course.start)}
                    {course.finish && location(t("終點", "Finish"), course.finish)}
                  </dl>
                )}
                {course.aid?.length ? stations(t("補給點", "Aid stations"), course.aid) : null}
                {course.medical?.stations?.length
                  ? stations(t("醫療點", "Medical stations"), course.medical.stations)
                  : course.medical?.serviceAnnounced && (
                      <p>
                        {t(
                          "大會已公布有醫療支援，固定站點位置待核實。",
                          "The organiser has announced medical support. Fixed station locations are unverified.",
                        )}
                      </p>
                    )}
              </>
            )}
            {arrangements.length > 0 && (
              <dl>
                {arrangements.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>
                      <RaceDataText value={value} english={english} />
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
        );
      })}
    </details>
  );
}
