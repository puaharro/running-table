import type { ChannelType, Race, RegistrationChannel, Source } from "./types";

export function registrationFormOmissionSource(
  race: Race,
  channel: RegistrationChannel,
  now: number,
): Source | undefined;

export function registrationVerificationIsCurrent(
  channel: RegistrationChannel,
  now: number,
): boolean;
export function registrationClosingTime(channel: RegistrationChannel): number;
export function confirmedOpenEntryTypes(race: Race, now: number): Set<ChannelType>;
