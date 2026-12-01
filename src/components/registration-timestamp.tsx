import type { ReactNode } from "react";
import type { RegistrationChannel } from "@/lib/types";
import { englishDate, englishTimestamp } from "@/lib/english-races";
import { englishRaceTerm } from "@/lib/race-terms.en";
import { displayDate, formatTimestamp } from "@/lib/races";

export function RegistrationDeadline({
  channel,
  english = false,
  fallback,
}: {
  channel: RegistrationChannel;
  english?: boolean;
  fallback: ReactNode;
}) {
  const deadline = channel.registrationClosesAt ?? channel.deadline;
  if (deadline) return <RegistrationTimestamp value={deadline} english={english} />;
  if (channel.registrationDeadlineCondition === "until-full") {
    if (channel.registrationMethod === "先到先得，額滿即止")
      return englishRaceTerm(channel.registrationMethod, english);
    return english ? "Until full" : "額滿即止";
  }
  return fallback;
}

export function RegistrationTimestamp({
  value,
  english = false,
}: {
  value: string;
  english?: boolean;
}) {
  return (
    <time dateTime={value}>
      {english
        ? value.includes("T")
          ? englishTimestamp(value)
          : englishDate(value)
        : value.includes("T")
          ? `${formatTimestamp(value)} HKT`
          : displayDate(value, { year: "numeric" })}
    </time>
  );
}
