import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PublicRegistrationCountdown, RaceDayCountdown } from "@/components/live-registration";
import { races } from "../../tests/fixtures/races";
import { registrationCountdown } from "./races";
import type { Race, RegistrationChannel } from "./types";

const now = "2026-10-24T12:00:00+08:00";
function event(overrides: Partial<RegistrationChannel> = {}): Race {
  return {
    ...races[0],
    status: "scheduled",
    verification: "verified",
    date: "2026-11-15",
    endDate: "2026-11-15",
    sources: [
      {
        id: "test-registration-source",
        title: "Fictional registration source",
        url: "https://example.com/registration",
        fields: ["channels.registration"],
        checkedAt: now,
      },
    ],
    groups: [
      {
        ...races[0].groups[0],
        date: "2026-11-15",
        channels: [
          {
            ...races[0].groups[0].channels[0],
            status: "open",
            registrationStart: "2026-10-01",
            registrationOpensAt: "2026-10-01T10:00:00+08:00",
            registrationVerifiedAt: "2026-10-24T11:00:00+08:00",
            registrationClosesAt: "2026-10-27T12:00:00+08:00",
            deadline: "2026-10-27",
            sourceIds: ["test-registration-source"],
            ...overrides,
          },
        ],
      },
    ],
  };
}
const countdown = (race: Race, time = now) => registrationCountdown(race, race.groups, time);

it("counts calendar days until race day and rolls over at Hong Kong midnight", () => {
  const render = (initialNow: string) =>
    renderToStaticMarkup(
      createElement(RaceDayCountdown, { date: "2026-11-15", initialNow, english: true }),
    );

  expect(render("2026-11-14T15:59:59Z")).toContain("1 day until race day");
  expect(render("2026-11-14T16:00:00Z")).toContain("0 days until race day");
  expect(render("2026-11-15T16:00:00Z")).toBe("");
});

it("counts down only a confirmed public channel and keeps date-only deadlines date-only", () => {
  const race = event({ type: "general" });
  race.groups[0].channels.push(
    ...event({
      type: "charity",
      name: "慈善測試",
      registrationClosesAt: "2026-10-25T12:00:00+08:00",
      deadline: "2026-10-25",
    }).groups[0].channels,
  );
  const render = () =>
    renderToStaticMarkup(createElement(PublicRegistrationCountdown, { race, initialNow: now }));
  expect(render()).toContain("尚餘 3 日截止");
  expect(render()).not.toContain("慈善測試");
  race.groups[0].channels[0].registrationClosesAt = undefined;
  expect(render()).toContain('dateTime="2026-10-27"');
  expect(render()).not.toContain("尚餘");
  race.groups[0].channels[0].status = "closed";
  expect(render()).toContain("已截止");
  expect(render()).not.toContain("尚餘");
});

it("shows the earliest available category without linking to entry channels", () => {
  const race = event({ type: "general", registrationUrl: "https://example.com/late" });
  const earlier = event({
    id: "earlier-public",
    type: "general",
    registrationClosesAt: "2026-10-25T12:00:00+08:00",
    deadline: "2026-10-25",
    registrationUrl: "https://example.com/early",
  }).groups[0];
  race.groups.push({ ...earlier, id: "earlier-category", name: "較早截止組別" });
  const render = () =>
    renderToStaticMarkup(createElement(PublicRegistrationCountdown, { race, initialNow: now }));
  const html = render();
  expect(html).toContain("尚餘 1 日截止");
  expect(html).not.toContain("href=");
});

describe("registration deadline countdown", () => {
  it("counts complete remaining days, not calendar-day boundaries", () => {
    expect(countdown(event())?.label).toBe("尚餘 3 日截止");
    expect(countdown(event(), "2026-10-24T12:00:01+08:00")?.label).toBe("尚餘 2 日截止");
    expect(countdown(event())?.urgent).toBe(false);
  });
  it("switches to hours, minutes and less than a minute", () => {
    expect(countdown(event({ registrationClosesAt: "2026-10-25T11:30:00+08:00" }))?.label).toBe(
      "尚餘 23 小時截止",
    );
    expect(countdown(event({ registrationClosesAt: "2026-10-24T12:59:00+08:00" }))?.label).toBe(
      "尚餘 59 分鐘截止",
    );
    const imminent = countdown(event({ registrationClosesAt: "2026-10-24T12:00:30+08:00" }));
    expect(imminent?.label).toBe("不足 1 分鐘截止");
    expect(imminent?.urgent).toBe(true);
  });
  it("stops at the exact cutoff, including equivalent UTC timestamps", () => {
    expect(countdown(event({ registrationClosesAt: "2026-10-24T12:00:00+08:00" }))).toBeNull();
    expect(countdown(event({ registrationClosesAt: "2026-10-24T04:00:00Z" }))).toBeNull();
    expect(countdown(event({ registrationClosesAt: "2026-10-24T04:30:00Z" }))?.label).toBe(
      "尚餘 30 分鐘截止",
    );
  });
  it("uses the Hong Kong end of day for date-only deadlines", () => {
    const race = event({ registrationClosesAt: undefined, deadline: "2026-10-24" });
    expect(countdown(race)?.label).toBe("尚餘 11 小時截止");
    expect(countdown(race, "2026-10-25T00:00:00+08:00")).toBeNull();
  });
  it("counts down older verified openings and excludes unconfirmed or unavailable entries", () => {
    for (const status of ["full", "closed", "unknown", "waitlist", "upcoming"] as const) {
      expect(countdown(event({ status }))).toBeNull();
    }
    expect(countdown(event({ registrationVerifiedAt: "2026-10-20T11:00:00+08:00" }))).not.toBeNull();
    expect(countdown(event({ registrationVerifiedAt: "2026-10-25T11:00:00+08:00" }))).toBeNull();
    expect(countdown(event({ registrationOpensAt: "2026-10-25T10:00:00+08:00" }))).toBeNull();
  });
  it("ignores unavailable groups and only considers groups matching the filters", () => {
    const race = event();
    const later = {
      ...race.groups[0],
      id: "later",
      name: "較後截止組別",
      channels: [
        {
          ...race.groups[0].channels[0],
          id: "later-channel",
          registrationClosesAt: "2026-10-29T12:00:00+08:00",
        },
      ],
    };
    const full = {
      ...race.groups[0],
      id: "full",
      channels: [
        {
          ...race.groups[0].channels[0],
          id: "full-channel",
          status: "full" as const,
          registrationClosesAt: "2026-10-24T13:00:00+08:00",
        },
      ],
    };
    race.groups.push(later, full);
    expect(countdown(race)?.label).toBe("尚餘 3 日截止");
    expect(registrationCountdown(race, [later], now)?.label).toBe("尚餘 5 日截止");
    expect(registrationCountdown(race, [later], now)?.groupName).toBe("較後截止組別");
  });
  it("does not invent a missing deadline or countdown for cancelled or postponed events", () => {
    expect(countdown(event({ registrationClosesAt: undefined, deadline: undefined }))).toBeNull();
    expect(countdown({ ...event(), status: "cancelled" })).toBeNull();
    expect(countdown({ ...event(), status: "postponed" })).toBeNull();
    expect(countdown(event(), "invalid")).toBeNull();
  });
});
