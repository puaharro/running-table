export function validTimedLap(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.keys(value).length === 2 &&
    Number.isInteger(value.durationMinutes) &&
    value.durationMinutes > 0 &&
    value.durationMinutes <= 10080 &&
    Number.isFinite(value.lapDistanceKm) &&
    value.lapDistanceKm > 0 &&
    value.lapDistanceKm <= 1000
  );
}

export function timedLapLabel({ durationMinutes, lapDistanceKm }, english = false) {
  const wholeHours = durationMinutes % 60 === 0;
  const duration = wholeHours ? durationMinutes / 60 : durationMinutes;
  if (english)
    return `${duration}-${wholeHours ? "hour" : "minute"} lap race · approx. ${lapDistanceKm} km per lap`;
  return `${duration} ${wholeHours ? "小時" : "分鐘"}計圈・每圈約 ${lapDistanceKm} 公里`;
}
