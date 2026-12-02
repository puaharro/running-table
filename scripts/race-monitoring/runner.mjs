import { postRaceRounds } from "./research-jobs.mjs";
import { scanCatalog } from "./scan.mjs";
import { editionPulls, publicationResult, submitEdition, suggestionId } from "./publish.mjs";

export async function runMonitoring({
  journal,
  publication,
  prefix,
  id,
  select = {},
  scan = scanCatalog,
  scheduled = false,
  dueOnly = false,
}) {
  const startedAt = Date.now();
  const requestStart = (journal.requests ?? 0) + (publication.requests ?? 0);
  const reads = new Map();
  const read = (key, request) => {
    if (!reads.has(key)) reads.set(key, request());
    return reads.get(key);
  };
  const repo = await journal.privateBranch();
  const existing = await journal.api(
    "/contents/" + prefix + ".run.json?ref=" + encodeURIComponent(repo),
    { raw: true, missing: true },
  );
  const existingFiles = await journal.records();
  const recent = existingFiles
    .filter(({ path }) => path.endsWith(".run.json") && path !== prefix + ".run.json")
    .at(-1);
  const previousRun = existing ? undefined : (await recent?.read())?.payload;
  let run = existing;
  if (!run) {
    const catalog = await publication.catalog(await publication.ref("main"));
    const payload = await scan(catalog, { ...select, id, previousRun, scheduled, dueOnly });
    const researchDue = postRaceRounds(catalog, payload.at).filter(({ due }) => due).length;
    run = await journal.putRecord(prefix + ".run.json", {
      kind: "run",
      payload: { ...payload, researchDue },
    });
  }
  const submissions = existingFiles.filter(({ path }) => path.endsWith(".submitted.json"));
  const submitted = new Set(
    submissions.map(({ path }) => path.split("/").at(-1).split(".").at(-3)),
  );
  const publications = [];
  for (const entry of submissions.filter(({ path }) => path.startsWith(prefix + ".")))
    publications.push((await entry.read()).result);
  const editions = new Map();
  for (const row of run.payload.rows.filter((row) => row.status === "change")) {
    if (!submitted.has(suggestionId(row)))
      editions.set(row.editionId, [...(editions.get(row.editionId) ?? []), row]);
  }
  for (const rows of editions.values()) {
    const results = await submitEdition(publication, rows, () =>
      read("edition-pulls", () => editionPulls(publication)),
    );
    for (const row of rows) {
      const suggestion = suggestionId(row);
      const result = results.get(suggestion);
      const suffix = ["linked", "already-current"].includes(result.state)
        ? ".submitted.json"
        : ".attempted.json";
      await journal.putRecord(prefix + "." + suggestion + suffix, {
        kind: "publication",
        row,
        result,
      });
      publications.push(result);
    }
  }
  const reconciled = new Set(
    existingFiles
      .filter(({ path }) => path.endsWith(".resolved.json"))
      .map(({ path }) => path.split("/").at(-1).split(".").at(-3)),
  );
  for (const entry of submissions) {
    const key = entry.path.split("/").at(-1).split(".").at(-3);
    if (reconciled.has(key)) continue;
    const { row, result } = await entry.read();
    if (result.state !== "linked") continue;
    const outcome = await publicationResult(publication, result.number, row, read);
    if (outcome)
      await journal.putRecord(prefix + "." + key + ".resolved.json", {
        kind: "publication",
        row,
        result: outcome,
      });
  }
  const summary = {
    id: run.payload.id,
    at: run.payload.at,
    scheduled,
    ...(Number.isSafeInteger(run.payload.researchDue) && { researchDue: run.payload.researchDue }),
    efficiency: {
      ...run.payload.efficiency,
      durationMs: Date.now() - startedAt,
      githubRequests: (journal.requests ?? 0) + (publication.requests ?? 0) - requestStart,
    },
    read: run.payload.attempts.filter((source) => source.status === "read").length,
    unavailable: run.payload.attempts.filter((source) => source.status !== "read").length,
    changes: run.payload.rows.filter((row) => row.status === "change").length,
    followUps: run.payload.rows.filter((row) => !["same", "change"].includes(row.status)).length,
    linked: new Set(publications.filter((p) => p.state === "linked").map((p) => p.number)).size,
    conflicts: publications.filter((p) => p.state === "conflict").length,
    manual: publications.filter((p) => !["linked", "already-current", "conflict"].includes(p.state))
      .length,
  };
  return (await journal.putRecord(prefix + ".summary.json", { kind: "summary", summary })).summary;
}
