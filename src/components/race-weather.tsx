"use client";

import { useEffect, useState } from "react";
import { englishDate, englishTimestamp, language } from "@/lib/english-races";
import { validTimestamp } from "@/lib/catalog";
import { displayDate, hongKongToday, validDate } from "@/lib/races";
import { useClock } from "@/lib/use-clock";

type Forecast = {
  updated: string;
  days: { date: string; weather: string; low: number; high: number }[];
};

function readForecast(payload: unknown): Forecast | null {
  if (!payload || typeof payload !== "object") return null;
  const { updateTime, weatherForecast } = payload as Record<string, unknown>;
  if (typeof updateTime !== "string" || !updateTime.trim() || updateTime.length > 80) return null;
  if (!Array.isArray(weatherForecast) || weatherForecast.length > 9) return null;
  const days = weatherForecast.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const { forecastDate, forecastWeather, forecastMintemp, forecastMaxtemp } = row;
    if (typeof forecastDate !== "string" || !/^\d{8}$/.test(forecastDate)) return [];
    const date = forecastDate.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    if (
      !validDate(date) ||
      typeof forecastWeather !== "string" ||
      !forecastWeather.trim() ||
      forecastWeather.length > 400
    )
      return [];
    const low = forecastMintemp?.value;
    const high = forecastMaxtemp?.value;
    if (
      forecastMintemp?.unit !== "C" ||
      forecastMaxtemp?.unit !== "C" ||
      typeof low !== "number" ||
      typeof high !== "number" ||
      !Number.isFinite(low) ||
      !Number.isFinite(high) ||
      low < -15 ||
      high > 55 ||
      low > high
    )
      return [];
    return [{ date, weather: forecastWeather, low, high }];
  });
  return { updated: updateTime, days };
}

export function RaceWeather({
  date,
  endDate,
  initialNow,
  english,
}: {
  date: string;
  endDate: string;
  initialNow: string;
  english: boolean;
}) {
  const t = language(english);
  const now = useClock(initialNow);
  const today = hongKongToday(new Date(now));
  const inRange = today <= endDate && Date.parse(date) - Date.parse(today) <= 9 * 86_400_000;
  const [result, setResult] = useState<{ day: string; data: Forecast | null }>();

  useEffect(() => {
    if (!inRange) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    let active = true;
    async function load() {
      let data: Forecast | null = null;
      try {
        const response = await fetch(
          "https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=fnd&lang=" +
            t("tc", "en"),
          { signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer" },
        );
        if (response.ok) data = readForecast(await response.json());
      } catch {
        // The source link remains available when the API is unreachable.
      } finally {
        window.clearTimeout(timeout);
        if (active) setResult({ day: today, data });
      }
    }
    void load();
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [english, inRange, today]);

  if (today > endDate) return null;
  const data = result?.day === today ? result.data : undefined;
  const days = data?.days.filter((entry) => entry.date >= date && entry.date <= endDate) ?? [];
  const updated = data?.updated;
  return (
    <div className="race-day-item">
      <h3>{t("預計賽日天氣", "Race day forecast")}</h3>
      <div aria-live="polite">
        {days.length ? (
          <>
            <ul className="race-day-weather">
              {days.map(({ date: day, weather, low, high }) => (
                <li key={day}>
                  <time dateTime={day}>{english ? englishDate(day) : displayDate(day)}</time>
                  <strong>
                    {low}–{high} °C
                  </strong>
                  <p>{weather}</p>
                </li>
              ))}
            </ul>
            <small>
              {t("香港地區預報 · 更新", "Hong Kong forecast · Updated")}{" "}
              {english && validTimestamp(updated) ? englishTimestamp(updated) : updated}
            </small>
          </>
        ) : (
          <p>
            {!inRange || data
              ? t(
                  "天文台預報暫未涵蓋賽日。",
                  "The Observatory forecast does not cover the race date yet.",
                )
              : data === null
                ? t("暫未能讀取預報。", "The forecast is temporarily unavailable.")
                : t("正在讀取天文台預報…", "Loading the Observatory forecast…")}
          </p>
        )}
      </div>
      <a
        href={t(
          "https://www.hko.gov.hk/tc/wxinfo/currwx/fnd.htm",
          "https://www.hko.gov.hk/en/wxinfo/currwx/fnd.htm",
        )}
        target="_blank"
        rel="noopener noreferrer"
      >
        {t("香港天文台預報 ↗", "Hong Kong Observatory forecast ↗")}
      </a>
    </div>
  );
}
