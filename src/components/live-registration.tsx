"use client";

import { englishDate, language } from "@/lib/english-races";
import { englishRaceTerm } from "@/lib/race-terms.en";
import { useEffect, useState, type ReactNode } from "react";
import { useClock } from "@/lib/use-clock";
import {
  displayDate,
  groupDistanceLabel,
  hongKongToday,
  registrationCountdown,
  validDate,
} from "@/lib/races";
import { groupLocations } from "@/lib/group-locations";
import { calendarRegistrationLabels, listedRegistrationStatus } from "@/lib/list-registration";
import { verifiedRegistrationDeadline } from "@/lib/registration-deadline";
import type { Race } from "@/lib/types";
import { StatusBadge } from "./status-badge";
import { Icon } from "./ui";
import { CharityEntry } from "./charity-entry";
import { RegistrationChannelCard } from "./registration-channel-card";
import { RegistrationDeadline } from "./registration-timestamp";
import { RaceDataText } from "./race-data-text";

export function PublicRegistrationCountdown({
  race,
  initialNow,
  english = false,
  children,
}: {
  race: Race;
  initialNow: string;
  english?: boolean;
  children?: ReactNode;
}) {
  const t = language(english);
  const now = useClock(initialNow);
  const [selectedGroup, setSelectedGroup] = useState("");
  useEffect(() => {
    function selectLinkedGroup() {
      const hash = window.location.hash;
      const linkedGroup = race.groups.find(
        ({ id, channels, charityEntry }) =>
          hash === `#group-${id}` ||
          hash === `#entry-options-${id}` ||
          (charityEntry && hash === `#channel-${id}-charity`) ||
          channels.some((channel) => hash === `#channel-${channel.id}`),
      );
      if (!linkedGroup) return;
      setSelectedGroup(linkedGroup.id);
      document.getElementById("registration-groups")?.focus({ preventScroll: true });
    }
    selectLinkedGroup();
    window.addEventListener("hashchange", selectLinkedGroup);
    return () => window.removeEventListener("hashchange", selectLinkedGroup);
  }, [race.groups]);
  const groups = race.groups.map((group) => ({
    ...group,
    channels: group.channels.filter((channel) => channel.type === "general"),
  }));
  const groupsWithVerifiedDeadlines = groups.map((group) => ({
    ...group,
    channels: group.channels.filter((channel) =>
      verifiedRegistrationDeadline(race, group, channel, now),
    ),
  }));
  const firstDeadline = registrationCountdown(race, groupsWithVerifiedDeadlines, now);
  const group =
    groups.find(({ id }) => id === selectedGroup) ??
    groups.find(({ channels }) => channels.some(({ id }) => id === firstDeadline?.channelId)) ??
    groups.find((item) =>
      item.channels.some(
        (channel) => listedRegistrationStatus(race, item, channel, now) === "open",
      ),
    ) ??
    groups.find(({ channels }) => channels.length) ??
    groups[0];
  const countdown = registrationCountdown(
    race,
    groupsWithVerifiedDeadlines.filter(({ id }) => id === group?.id),
    now,
  );

  return (
    <section
      className="public-registration-card"
      id="registration-groups"
      aria-labelledby="public-registration-heading"
      tabIndex={-1}
    >
      <h2 id="public-registration-heading">
        <Icon name="clock" size={18} /> {t("一般公眾報名", "General public entry")}
      </h2>
      {groups.length > 1 ? (
        <label className="public-registration-group">
          {t("組別", "Category")}
          <select
            value={group?.id ?? ""}
            onChange={(event) => setSelectedGroup(event.target.value)}
          >
            {groups.map(({ id, name }) => (
              <option key={id} value={id}>
                {englishRaceTerm(name, english)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        group && <p className="public-registration-group">{englishRaceTerm(group.name, english)}</p>
      )}
      {group?.timedLap && <p>{groupDistanceLabel(group, english)}</p>}
      {group?.channels.length ? (
        <ul
          key={group.id}
          className="public-registration-options"
          data-group-feedback={selectedGroup === group.id || undefined}
          role="list"
        >
          {group.channels.map((channel) => {
            const status = listedRegistrationStatus(race, group, channel, now);
            const deadline = verifiedRegistrationDeadline(race, group, channel, now);
            const showDeadline =
              deadline ||
              !(channel.registrationClosesAt ?? channel.deadline) ||
              status === "full" ||
              status === "closed";
            const timed =
              status === "open" && deadline?.timed && countdown?.channelId === channel.id;
            const unverified = (
              <StatusBadge status="unknown">{t("待核實", "Unverified")}</StatusBadge>
            );
            return (
              <li key={channel.id}>
                <div className="public-registration-option-heading">
                  <strong>{englishRaceTerm(channel.name, english)}</strong>
                  <StatusBadge status={status} english={english}>
                    {english ? undefined : calendarRegistrationLabels[status]}
                  </StatusBadge>
                </div>
                {timed && (
                  <p className="public-registration-remaining" data-urgent={countdown.urgent}>
                    {englishRaceTerm(countdown.label, english)}
                  </p>
                )}
                <dl className="public-registration-deadline">
                  <dt>{t("報名截止", "Entry deadline")}</dt>
                  <dd data-entry-status={status}>
                    {showDeadline ? (
                      <RegistrationDeadline
                        channel={channel}
                        english={english}
                        fallback={unverified}
                      />
                    ) : (
                      unverified
                    )}
                  </dd>
                </dl>
                {channel.price === null && channel.priceNote && (
                  <p className="group-note">
                    <RaceDataText value={channel.priceNote} english={english} />
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p key={group?.id} data-group-feedback={(group && selectedGroup === group.id) || undefined}>
          {t("此組未有一般公眾報名資料", "No general public entry information for this category")}
        </p>
      )}
      {children}
    </section>
  );
}

export function RegistrationGroups({
  race,
  initialNow,
  english = false,
  groupExperience,
}: {
  race: Race;
  initialNow: string;
  english?: boolean;
  groupExperience?: Record<string, ReactNode>;
}) {
  const t = language(english);
  const now = useClock(initialNow);
  const [selectedGroup, setSelectedGroup] = useState("");
  useEffect(() => {
    const sync = () => {
      const hash = window.location.hash.slice(1);
      const group = race.groups.find(
        ({ id }) => hash === `group-${id}` || hash === `entry-options-${id}`,
      );
      setSelectedGroup(group ? `group-${group.id}` : "");
    };
    sync();
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [race.groups]);
  useEffect(() => {
    if (!selectedGroup || window.location.hash !== `#${selectedGroup}`) return;
    const frame = window.requestAnimationFrame(() => {
      const group = document.getElementById(selectedGroup);
      group?.scrollIntoView({ block: "start", behavior: "instant" });
      group?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selectedGroup]);
  return (
    <div className="group-grid">
      {race.groups.map((group) => (
        <section
          key={group.id}
          className={`group-card${selectedGroup === `group-${group.id}` ? " is-selected" : ""}`}
          id={`group-${group.id}`}
          tabIndex={-1}
        >
          <div className="group-card-top">
            <strong>{groupDistanceLabel(group, english)}</strong>
          </div>
          <h3>
            {englishRaceTerm(group.name, english)}
            {selectedGroup === `group-${group.id}` && (
              <span className="selected-group-label">
                {" "}
                {t("· 所選組別", "· Selected category")}
              </span>
            )}
          </h3>
          {(group.channels.length > 0 || group.charityEntry) && (
            <a className="text-link group-entry-link" href={`#entry-options-${group.id}`}>
              {t("跳到報名渠道", "Jump to entry options")} <span aria-hidden="true">↓</span>
            </a>
          )}
          <dl className="group-facts">
            <div>
              <dt>{t("比賽日期", "Race date")}</dt>
              <dd>
                {english ? englishDate(group.date) : displayDate(group.date, { year: "numeric" })}
              </dd>
            </div>
            <div>
              <dt>{t("組別起點", "Category start")}</dt>
              <dd>
                {englishRaceTerm(groupLocations(race, [group])[0].venue, english) ??
                  t(
                    "起點待核實，請查看官方組別資料。",
                    "Start location unverified. See the organiser’s category information.",
                  )}
              </dd>
            </div>
            <div>
              <dt>{t("參賽資格／賽事時限", "Eligibility / course time limit")}</dt>
              <dd>
                {(group.limit && englishRaceTerm(group.limit, english)) ??
                  t(
                    "待核實，請查看官方組別資料。",
                    "Unverified. See the organiser’s category information.",
                  )}
              </dd>
            </div>
          </dl>
          {groupExperience?.[group.id]}
          <h4 className="channels-heading" id={`entry-options-${group.id}`} tabIndex={-1}>
            {t("報名渠道 ·", "Entry options ·")}{" "}
            {group.channels.length + Number(!!group.charityEntry)}
          </h4>
          <ul className="registration-channel-list" role="list">
            {group.channels.map((channel) => (
              <li id={`channel-${channel.id}`} key={channel.id}>
                <RegistrationChannelCard
                  english={english}
                  race={race}
                  group={group}
                  channel={channel}
                  now={now}
                />
              </li>
            ))}
            {group.charityEntry && (
              <li id={"channel-" + group.id + "-charity"}>
                <CharityEntry english={english} group={group} />
              </li>
            )}
          </ul>
          <a className="group-back-link" href="#registration-groups">
            {t("返回組別選單 ↑", "Back to categories ↑")}
          </a>
        </section>
      ))}
    </div>
  );
}

export function RaceDayCountdown({
  date,
  initialNow,
  english = false,
}: {
  date: string;
  initialNow: string;
  english?: boolean;
}) {
  const now = useClock(initialNow);
  if (!validDate(date)) return null;

  const today = hongKongToday(new Date(now));
  // Compare calendar dates as UTC midnights so partial days do not affect the count.
  const days = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  if (days < 0) return null;

  const label = english
    ? `${days} ${days === 1 ? "day" : "days"} until race day`
    : `距離比賽日還有 ${days} 日`;
  return (
    <div className="race-day-countdown" role="timer" aria-label={label}>
      <span aria-hidden="true">{english ? "Countdown" : "倒數"}</span>
      <strong aria-hidden="true">{days}</strong>
      <span aria-hidden="true" lang="en">
        DAYS
      </span>
    </div>
  );
}

export function RaceOverview({
  race,
  english = false,
  recommendation,
}: {
  race: Race;
  english?: boolean;
  recommendation?: ReactNode;
}) {
  const t = language(english);
  return (
    <section className="race-overview" aria-label={t("賽事概況", "Race overview")}>
      <dl>
        <div className="race-overview-feature">
          <dt>{t("比賽日期", "Race date")}</dt>
          <dd>
            <time dateTime={race.date}>
              {english ? englishDate(race.date) : displayDate(race.date, { year: "numeric" })}
            </time>
            {race.date !== race.endDate && (
              <>
                {t(" 至 ", " – ")}
                <time dateTime={race.endDate}>
                  {english ? englishDate(race.endDate) : displayDate(race.endDate)}
                </time>
              </>
            )}
          </dd>
        </div>
        <div className="race-overview-feature">
          <dt>
            {race.groups.every((group) => group.timedLap)
              ? t("賽制", "Format")
              : race.groups.some((group) => group.timedLap)
                ? t("距離／賽制", "Distance / format")
                : t("距離", "Distances")}
          </dt>
          <dd>
            {[
              ...new Set(
                race.groups.map((group) => groupDistanceLabel(group, english)),
              ),
            ].join(" / ")}
          </dd>
        </div>
        <div>
          <dt>{t("地區／起點", "Region / start location")}</dt>
          <dd>{englishRaceTerm(race.venue, english)}</dd>
        </div>
      </dl>
      {recommendation}
    </section>
  );
}
