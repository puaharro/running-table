import { parseArgs } from "node:util";
import { appendFileSync } from "node:fs";
import { raceCatalog } from "../content-management/store.mjs";
import { preview, scanCatalog } from "./scan.mjs";
import { GitHubMonitor, recordPrefix } from "./github.mjs";
import { runMonitoring } from "./runner.mjs";

const { values } = parseArgs({
  options: {
    preview: { type: "boolean" },
    refresh: { type: "boolean" },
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
  const output = process.env.GITHUB_STEP_SUMMARY;
  const scheduled = process.env.GITHUB_EVENT_NAME === "schedule";
  const dueOnly = !scheduled && !values.refresh && !Object.values(select).some(Boolean);
  let summary;
  try {
    summary = await runMonitoring({
      journal,
      publication,
      prefix,
      id,
      select,
      scheduled,
      dueOnly,
    });
  } catch (error) {
    if (output)
      appendFileSync(
        output,
        "## 賽事巡查未完成\n\n私人紀錄或 PR 提交未完成。請查看錯誤，再重跑同一個工作。\n",
      );
    throw error;
  }
  const report = [
    "## 賽事巡查",
    "",
    `${summary.scheduled ? "定時" : dueOnly ? "手動補跑到期項目" : "手動重查"}執行 · ${summary.at}`,
    "",
    "| 已讀來源 | 未能讀取來源 | 資料差異 | 待跟進欄位 | 已連結 PR | 提交衝突 | 其他待人工提交 |",
    "| ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    `| ${summary.read} | ${summary.unavailable} | ${summary.changes} | ${summary.followUps} | ${summary.linked} | ${summary.conflicts} | ${summary.manual} |`,
    "",
    "私人巡查紀錄及摘要已保存。",
    ...(summary.researchDue === undefined ? [] : [`今日到期嘅賽後研究工作：${summary.researchDue} 個。完成進度以私人 CMS 為準。`]),
    "",
    `耗時 ${summary.efficiency.durationMs} ms · 官方請求 ${summary.efficiency.requests ?? 0} · 下載 ${summary.efficiency.bytes ?? 0} bytes · 重用 ${summary.efficiency.reused ?? 0} · 延後 ${summary.efficiency.deferred ?? 0} · GitHub API ${summary.efficiency.githubRequests}`,
  ].join("\n");
  if (output) appendFileSync(output, report + "\n");
  console.log(report);
}
