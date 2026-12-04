import {
  englishChannels,
  englishDate,
  englishDistanceTag,
  englishStatus,
  language,
} from "@/lib/english-races";
import { englishRaceTerm } from "@/lib/race-terms.en";
import { calendarRegistrationLabels } from "@/lib/list-registration";
import { displayDate } from "@/lib/races";
import { channelTypeLabels, type Filters, type RegistrationStatus } from "@/lib/types";
import { Icon } from "./ui";

export function CalendarActiveFilters({
  english,
  filters,
  onRemove,
  onClear,
}: {
  english: boolean;
  filters: Filters;
  onRemove: (patch: Partial<Filters>) => void;
  onClear: () => void;
}) {
  const t = language(english);
  const chips: { key: string; label: string; patch: Partial<Filters> }[] = [];
  const add = (key: string, label: string, patch: Partial<Filters>) =>
    chips.push({ key, label, patch });
  const date = (value: string) =>
    english ? englishDate(value) : displayDate(value, { year: "numeric" });
  if (filters.q.trim()) {
    add("query", t(`搜尋：${filters.q}`, `Search: ${filters.q}`), { q: "" });
  }
  if (filters.from || filters.to) {
    const { from, to } = filters;
    const label =
      from && to
        ? `${date(from)} – ${date(to)}`
        : from
          ? t(`${date(from)}起`, `From ${date(from)}`)
          : t(`至 ${date(to)}`, `Until ${date(to)}`);
    add("dates", label, { from: "", to: "" });
  }
  if (filters.month) {
    const label = english
      ? new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(
          new Date(Date.UTC(2026, Number(filters.month) - 1, 1)),
        )
      : `${filters.month} 月`;
    add("month", label, { month: "" });
  }
  for (const key of [
    "countries",
    "regions",
    "distances",
    "sports",
    "statuses",
    "channels",
  ] as const) {
    for (const value of filters[key]) {
      let label = englishRaceTerm(value, english);
      if (key === "countries" && value === "香港") label = t("香港", "Hong Kong");
      if (key === "regions" && value === "港島") label = t("香港島", "Hong Kong Island");
      if (key === "distances" && english) label = englishDistanceTag(value);
      if (key === "statuses")
        label = (english ? englishStatus : calendarRegistrationLabels)[value as RegistrationStatus];
      if (key === "channels")
        label = (english ? englishChannels : channelTypeLabels)[
          value as keyof typeof channelTypeLabels
        ];
      add(`${key}:${value}`, label, {
        [key]: (filters[key] as readonly string[]).filter((item) => item !== value),
      });
    }
  }
  if (filters.min || filters.max) {
    const { min, max } = filters;
    add(
      "distance-range",
      min && min === max
        ? `${min} km`
        : min && max
          ? `${min}–${max} km`
          : min
            ? `≥ ${min} km`
            : `≤ ${max} km`,
      {
        min: "",
        max: "",
      },
    );
  }
  if (filters.themed) add("themed", t("主題跑", "Themed races"), { themed: false });
  if (filters.family) add("family", t("親子組", "Family categories"), { family: false });
  if (filters.youth) add("youth", t("青少年組", "Youth categories"), { youth: false });
  if (!chips.length) return null;
  return (
    <ul className="calendar-active-filters" aria-label={t("已選篩選條件", "Active filters")}>
      <li className="calendar-active-label" aria-hidden="true">
        {t("已選條件", "Active filters")}
      </li>
      {chips.map(({ key, label, patch }) => (
        <li key={key}>
          <button
            type="button"
            aria-label={t(`移除篩選：${label}`, `Remove filter: ${label}`)}
            onClick={() => onRemove(patch)}
          >
            <span>{label}</span>
            <Icon name="close" size={14} />
          </button>
        </li>
      ))}
      <li>
        <button className="calendar-clear-filters" type="button" onClick={onClear}>
          {t("清除全部", "Clear all")}
        </button>
      </li>
    </ul>
  );
}
