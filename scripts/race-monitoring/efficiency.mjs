const dayMs = 86400000;
const weekMs = 7 * dayMs;
const recoverable = new Set(["blocked", "missing", "unsupported", "empty"]);

export function shouldCheck(last, { now, scheduled, critical = false, weekly = false }) {
  if (last?.retryAt > now) return false;
  if (!scheduled || !last) return true;
  if (last.status === "login") return false;
  const age = now - Date.parse(last.checkedAt);
  if (recoverable.has(last.status)) {
    const days = Math.min(14, 2 ** Math.min(4, last.failures ?? 1));
    return age >= Math.min(critical ? 3 : 14, days) * dayMs;
  }
  return !weekly || last.status !== "read" || age >= weekMs;
}

export function steadyRegistration(channel, now) {
  const dates = [
    channel.registrationOpensAt, channel.registrationStart, channel.registrationClosesAt,
    channel.deadline, channel.resultAnnouncedAt, channel.paymentClosesAt,
    channel.earlyBirdClosesAt,
  ].map(Date.parse).filter(Number.isFinite);
  if (dates.some((date) => Math.abs(date - now) <= weekMs)) return false;
  if (["closed", "full", "not-listed"].includes(channel.status)) return true;
  return !["open", "waitlist"].includes(channel.status) && dates.some((date) => date > now + weekMs);
}

export function carryRequestState(previousRun, now) {
  return new Map((previousRun?.requestState ?? [])
    .filter((entry) => Date.parse(entry.checkedAt) >= now - 120 * dayMs)
    .map((entry) => [entry.kind + ":" + entry.url, entry]));
}

export function compactRequestState(state) {
  let remaining = 400_000;
  return [...state.values()]
    .sort((a, b) => b.checkedAt.localeCompare(a.checkedAt))
    .slice(0, 1200)
    .map(({ cached, ...entry }) => {
      if (!cached) return entry;
      const size = Buffer.byteLength(JSON.stringify(cached));
      if (size > remaining || size > 75_000) return entry;
      remaining -= size;
      return { ...entry, cached };
    });
}
