import type { TimedLap } from "./types";

export function validTimedLap(value: unknown): value is TimedLap;
export function timedLapLabel(value: TimedLap, english?: boolean): string;
