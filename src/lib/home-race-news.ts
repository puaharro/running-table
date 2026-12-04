import { englishDate, englishTimestamp, language, localPath } from "./english-races";
import { listDeadline } from "./list-registration";
import { isNewRaceListing } from "./list-view";
import { displayDate, hongKongToday } from "./races";
import { raceHref } from "./site";
import type { Race, RegistrationChannel } from "./types";

const dayMs = 86_400_000;
const deadlineWindow = 14;
const newRaceWindow = 7;

type NewsItem = {
  id: string;
  kind: "deadline" | "new-race";
  href: string;
  category: string;
  headline: string;
  summary: string;
  date?: { value: string; label: string };
  order: number;
};

function eligibleNewsRace(race: Race) {
  return (
    race.verification === "verified" &&
    race.publication === "published" &&
    race.status === "scheduled"
  );
}

function hasPossibleDeadline(channel: RegistrationChannel) {
  return channel.status === "open" && !!(channel.deadline || channel.registrationClosesAt);
}

export function homeNewsCandidates(races: readonly Race[], now: string): Race[] {
  const today = hongKongToday(new Date(now));
  return races.filter(eligibleNewsRace).flatMap((race) => {
    const groups = race.groups.flatMap((group) => {
      const channels = group.channels.filter(hasPossibleDeadline);
      return channels.length ? [{ ...group, channels }] : [];
    });
    const sourceIds = new Set(
      groups.flatMap(({ channels }) => channels.flatMap((channel) => channel.sourceIds)),
    );
    const sources = race.sources?.filter(
      (source) => sourceIds.has(source.id) && source.fields.includes("channels.registration"),
    );
    const addedOn = race.changes?.[0]?.date;
    // Keep future-dated listings so the static homepage can show them on the right day.
    const listingDay = addedOn && addedOn > today ? addedOn : today;
    const canAppearAsNew = isNewRaceListing(race, listingDay, newRaceWindow);
    return groups.length || canAppearAsNew
      ? [{ ...race, groups, sources, changes: race.changes?.slice(0, 1) }]
      : [];
  });
}

export function homeRaceNews(races: Race[], now: string, english = false) {
  const current = Date.parse(now);
  const today = hongKongToday(new Date(now));
  const t = language(english);
  const deadlines: NewsItem[] = [];
  const newRaces: NewsItem[] = [];

  for (const race of races) {
    if (!eligibleNewsRace(race) || race.endDate < today) continue;

    const name = english ? race.englishName : race.name;
    const href = localPath(raceHref(race), english);
    const groups = race.groups.map((group) => ({
      ...group,
      // A verified date may remain usable after the last check of live availability.
      channels: group.channels.filter(
        (channel) =>
          hasPossibleDeadline(channel) &&
          (!channel.registrationStart || channel.registrationStart <= today) &&
          (!channel.registrationOpensAt || Date.parse(channel.registrationOpensAt) <= current),
      ),
    }));
    const deadline = listDeadline(race, groups, now, english);
    if (deadline) {
      const timed = deadline.date.includes("T");
      const day = timed ? hongKongToday(new Date(deadline.date)) : deadline.date;
      const days = (Date.parse(day) - Date.parse(today)) / dayMs;
      if (days <= deadlineWindow) {
        const remaining =
          days === 0
            ? t("報名今日截止", "entries close today")
            : t(
                `距報名截止尚餘 ${days} 日`,
                `entries close in ${days} ${days === 1 ? "day" : "days"}`,
              );
        const dateLabel = english
          ? timed
            ? `${englishTimestamp(deadline.date)} deadline`
            : `${englishDate(day)} deadline`
          : deadline.label;
        deadlines.push({
          id: `${race.id}-deadline`,
          kind: "deadline",
          href: `${href}#registration-groups`,
          category: t("報名截止", "Entry deadline"),
          headline: t(`${name}：${remaining}`, `${name}: ${remaining}`),
          summary: deadline.scope,
          date: { value: deadline.date, label: dateLabel },
          order: Date.parse(timed ? deadline.date : `${day}T23:59:59.999+08:00`),
        });
      }
    }

    const addedOn = race.changes?.[0]?.date;
    if (addedOn && isNewRaceListing(race, today, newRaceWindow)) {
      const raceDate = english ? englishDate(race.date) : displayDate(race.date, { year: "numeric" });
      newRaces.push({
        id: `${race.id}-new-race`,
        kind: "new-race",
        href,
        category: t("新增賽事", "New race"),
        headline: name,
        summary: t(`比賽日期 ${raceDate}`, `Race date · ${raceDate}`),
        order: Date.parse(addedOn),
      });
    }
  }

  return [
    ...deadlines.sort((a, b) => a.order - b.order).slice(0, newRaces.length ? 3 : 4),
    // The catalog appends new races, so later entries win ties on the same day.
    ...newRaces.reverse().sort((a, b) => b.order - a.order),
  ].slice(0, 4);
}
