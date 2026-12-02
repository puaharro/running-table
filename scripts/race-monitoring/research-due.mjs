import { pathToFileURL } from "node:url";
import { appendFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { raceCatalog } from "../content-management/store.mjs";
import { GitHubMonitor, recordPrefix } from "./github.mjs";
import { dueResearch, hongKongDate } from "./research-jobs.mjs";

export async function recordResearchDue({ catalog, at, journal }) {
  const date = hongKongDate(at);
  const items = dueResearch(catalog, at);
  const event = { kind: "research_due", version: 1, at, items };
  if (!journal || !items.length) return { due: items.length, existing: 0, saved: 0 };
  const path = recordPrefix + date.slice(0, 7) + "/research-due-" + date + ".json";
  const latest = (await journal.records())
    .filter(
      (file) => /\/research-due-\d{4}-\d{2}-\d{2}\.json$/.test(file.path) && file.path <= path,
    )
    .at(-1);
  if (latest) {
    const previous = await latest.read();
    if (latest.path === path || JSON.stringify(previous.items) === JSON.stringify(items))
      return { due: items.length, existing: previous.items.length, saved: 0 };
  }
  const recorded = await journal.putRecord(path, event);
  return {
    due: items.length,
    existing: recorded === event ? 0 : recorded.items.length,
    saved: recorded === event ? items.length : 0,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: { preview: { type: "boolean" }, at: { type: "string" } },
  });
  const at = values.at ?? new Date().toISOString();
  const env = process.env;
  if (
    !values.preview &&
    (env.GITHUB_REF !== "refs/heads/main" || env.RACE_RESEARCH_WRITES_ENABLED !== "true")
  )
    throw new Error("正式研究交接只限 main，並須開啟寫入變數");
  const journal = values.preview
    ? undefined
    : new GitHubMonitor(env.RACE_MONITOR_HISTORY_REPO, env.RACE_MONITOR_HISTORY_TOKEN);
  const result = await recordResearchDue({ catalog: raceCatalog, at, journal });
  const report = [
    values.preview ? "## 賽後研究到期檢查（唯讀預覽）" : "## 賽後研究到期檢查",
    "",
    `香港日期 ${hongKongDate(at)}`,
    "",
    `到期組別及輪次 ${result.due} · 已有批次項目 ${result.existing} · 新交接項目 ${result.saved}`,
    ...(values.preview ? ["", "預覽使用目前目錄，未查閱或寫入私人紀錄。"] : []),
  ].join("\n");
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, report + "\n");
  console.log(report);
}
