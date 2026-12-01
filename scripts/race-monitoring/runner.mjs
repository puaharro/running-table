import { scanCatalog } from "./scan.mjs";
import { publicationResult, submitEdition, suggestionId } from "./publish.mjs";

export async function runMonitoring({
  journal,
  publication,
  prefix,
  id,
  select = {},
  scan = scanCatalog,
}) {
  const repo = await journal.privateBranch();
  const existing = await journal.api(
    "/contents/" + prefix + ".run.json?ref=" + encodeURIComponent(repo),
    { raw: true, missing: true },
  );
  const existingFiles = await journal.records();
  const recent = existingFiles
    .filter(({ path }) => path.endsWith(".run.json") && path !== prefix + ".run.json")
    .at(-1);
  const previousRuns = existing ? [] : ((await recent?.read())?.payload?.attempts ?? []);
  const run =
    existing ??
    (await journal.putRecord(prefix + ".run.json", {
      kind: "run",
      payload: await scan(await publication.catalog(await publication.ref("main")), {
        ...select,
        id,
        previousRuns,
      }),
    }));
  const submitted = new Set(
    existingFiles
      .filter(({ path }) => path.endsWith(".submitted.json"))
      .map(({ path }) => path.split("/").at(-1).split(".").at(-3)),
  );
  const editions = new Map();
  for (const row of run.payload.rows.filter((row) => row.status === "change")) {
    if (!submitted.has(suggestionId(row)))
      editions.set(row.editionId, [...(editions.get(row.editionId) ?? []), row]);
  }
  for (const rows of editions.values()) {
    const results = await submitEdition(publication, rows);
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
    }
  }
  const reconciled = new Set(
    existingFiles
      .filter(({ path }) => path.endsWith(".resolved.json"))
      .map(({ path }) => path.split("/").at(-1).split(".").at(-3)),
  );
  for (const entry of existingFiles.filter(({ path }) => path.endsWith(".submitted.json"))) {
    const key = entry.path.split("/").at(-1).split(".").at(-3);
    if (reconciled.has(key)) continue;
    const { row, result } = await entry.read();
    if (result.state !== "linked") continue;
    const outcome = await publicationResult(publication, result.number, row);
    if (outcome)
      await journal.putRecord(prefix + "." + key + ".resolved.json", {
        kind: "publication",
        row,
        result: outcome,
      });
  }
  return run;
}
