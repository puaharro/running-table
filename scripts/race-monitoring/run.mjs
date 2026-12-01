import { parseArgs } from "node:util";
import { raceCatalog } from "../content-management/store.mjs";
import { preview, scanCatalog } from "./scan.mjs";
import { GitHubMonitor, recordPrefix } from "./github.mjs";
import { publicationResult, submitProposal, suggestionId } from "./publish.mjs";

const { values } = parseArgs({
  options: {
    preview: { type: "boolean" },
    race: { type: "string" },
    year: { type: "string" },
    group: { type: "string" },
    source: { type: "string" },
  },
});
const year = values.year ? Number(values.year) : undefined;
if (year !== undefined && (!Number.isInteger(year) || year < 1900 || year > 2200))
  throw new Error("屆次年份無效");
const select = {
  raceId: values.race || undefined,
  year,
  groupId: values.group || undefined,
  source: values.source || undefined,
};
if (values.preview) {
  console.log(JSON.stringify(preview(await scanCatalog(raceCatalog, select)), null, 2));
} else {
  const journal = new GitHubMonitor(
    process.env.RACE_MONITOR_HISTORY_REPO,
    process.env.RACE_MONITOR_HISTORY_TOKEN,
  );
  const publication = new GitHubMonitor(
    process.env.RACE_MONITOR_PUBLIC_REPO,
    process.env.RACE_MONITOR_PUBLIC_TOKEN,
  );
  const id = process.env.GITHUB_RUN_ID;
  const started = process.env.RACE_MONITOR_DATE;
  if (!/^\d+$/.test(id ?? "") || !/^\d{4}-\d{2}$/.test(started ?? ""))
    throw new Error("缺少 Actions 巡查識別碼或月份");
  const prefix = recordPrefix + started + "/" + id;
  const repo = await journal.privateBranch();
  const existing = await journal.api(
    "/contents/" + prefix + ".run.json?ref=" + encodeURIComponent(repo),
    { raw: true, missing: true },
  );
  const run =
    existing ??
    (await journal.putRecord(prefix + ".run.json", {
      kind: "run",
      payload: await scanCatalog(await publication.catalog(await publication.ref("main")), {
        ...select,
        id,
      }),
    }));
  const existingFiles = await journal.records();
  const submitted = new Set(
    existingFiles
      .filter(({ path }) => path.endsWith(".submitted.json"))
      .map(({ path }) => path.split("/").at(-1).split(".").at(-3)),
  );
  for (const row of run.payload.rows.filter((row) => row.status === "change")) {
    const suggestion = suggestionId(row);
    if (submitted.has(suggestion)) continue;
    const result = await submitProposal(publication, row);
    const suffix = ["linked", "already-current"].includes(result.state)
      ? ".submitted.json"
      : ".attempted.json";
    await journal.putRecord(prefix + "." + suggestion + suffix, {
      kind: "publication",
      row,
      result,
    });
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
  console.log("已保存私人巡查記錄。");
}
