export function publicHash(value: unknown): string;
export const runnerAccountTopics: readonly string[];
export function validatePublicCopy(value: any): any;
export function runtimeMarkdown(value: any): string;
export function validateRuntimeRecord(
  record: any,
  pin: any,
  raceId: string,
  editionYear: number,
): import("./runner-copy").RunnerCopy;
export function validateScoredSelection(value: unknown): import("./runner-copy").ScoredRunnerCopy;
