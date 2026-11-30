export function registrationVerificationIsCurrent(channel, now) {
  const checkedAt = Date.parse(channel.registrationVerifiedAt);
  return Number.isFinite(checkedAt) && checkedAt <= now;
}

export function registrationFormOmissionSource(race, channel, now) {
  const id = channel.publicFormUnavailableSourceId;
  if (
    race.verification !== "verified" ||
    channel.status !== "unknown" ||
    !id ||
    !channel.sourceIds?.includes(id)
  )
    return undefined;
  return race.sources?.find(
    (source) =>
      source.id === id &&
      source.fields?.includes("channels.registration") &&
      Date.parse(source.checkedAt) <= now,
  );
}

export function registrationClosingTime(channel) {
  return channel.registrationClosesAt
    ? Date.parse(channel.registrationClosesAt)
    : channel.deadline
      ? Date.parse(`${channel.deadline}T23:59:59.999+08:00`)
      : Infinity;
}

export function confirmedOpenEntryTypes(race, now) {
  const types = new Set();
  if (race.status !== "scheduled" || race.verification !== "verified") return types;
  const today = new Date(now + 8 * 3600000).toISOString().slice(0, 10);
  for (const group of race.groups) {
    if ((group.endDate ?? group.date) < today) continue;
    for (const channel of group.channels) {
      if (
        channel.status === "open" &&
        registrationVerificationIsCurrent(channel, now) &&
        (channel.registrationOpensAt
          ? Date.parse(channel.registrationOpensAt) <= now
          : !channel.registrationStart || channel.registrationStart <= today) &&
        now < registrationClosingTime(channel)
      )
        types.add(channel.type);
    }
  }
  return types;
}
