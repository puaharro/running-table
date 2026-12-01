import { parseArgs } from "node:util";
import { raceCatalog } from "../content-management/store.mjs";
import { preview, scanCatalog } from "./scan.mjs";
import { GitHubMonitor, recordPrefix } from "./github.mjs";
import { runMonitoring } from "./runner.mjs";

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
  await runMonitoring({ journal, publication, prefix, id, select });
  console.log("已保存私人巡查記錄。");
}
