import { ResearchBridge } from "./research-bridge.mjs";
import { catalogSelection } from "./catalog-release.mjs";
import { scoredSelection } from "./scored-release.mjs";
import { renderPublicSelection } from "./public-selection-view.mjs";
import { EditorialJobs, createScoredCopy } from "./editorial-jobs.mjs";
import { renderEditorial } from "./editorial-view.mjs";
import { RegistrationReview } from "./registration-review.mjs";
import { Releases, releasePage } from "./releases.mjs";
import { Workflow } from "./workflow.mjs";
import { confirmedHandoff, handoffHtml } from "./handoff.mjs";
import { AgentService } from "./agent.mjs";
import {
  renderRaceEditor,
  renderProgress,
  renderWebsite,
  renderWebsiteIndex,
} from "./workflow-view.mjs";
import { ProposalService } from "./proposals.mjs";
import { renderProposals } from "./proposal-view.mjs";
import { materials, importMaterials, draftFromMaterials, privateBackup } from "./materials.mjs";
import { renderMaterials } from "./views.mjs";
import { ReviewError } from "../threads/review-store.mjs";
import { GitHubMonitor } from "../race-monitoring/github.mjs";
import { MonitoringStore } from "../race-monitoring/store.mjs";
import { monitoringDetail, monitoringScript } from "../race-monitoring/view.mjs";
import { renderRaceDetail } from "./race-detail-view.mjs";
import { shell, renderRaces, renderDrafts } from "./views.mjs";

// Called behind the manual server's Host/Origin/token and JSON checks.
export async function serveContent({
  request,
  response,
  content,
  store,
  reviews,
  token,
  readBody,
}) {
  if (!content) return false;
  const url = new URL(request.url, "http://localhost");
  const json = (body) =>
    response
      .writeHead(200, { "Content-Type": "application/json; charset=utf-8" })
      .end(JSON.stringify(body));
  const html = (body) =>
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(body);
  if (request.method === "POST" && url.pathname === "/api/content/research/prepare-materials") {
    const input = await readBody(request);
    json(new ResearchBridge(content, store, reviews).prepare(input));
    return true;
  }
  if (request.method === "GET" && url.pathname === "/race-monitoring") {
    html(
      shell(
        "monitoring",
        content.mode,
        token,
        monitoringDetail(content, url.searchParams),
        monitoringScript,
        "article.panel:target{outline:2px solid #166746;outline-offset:2px;scroll-margin-top:18px} [data-blocked-source-group] summary{overflow-wrap:anywhere}",
      ),
    );
    return true;
  }
  if (request.method === "POST" && url.pathname.startsWith("/api/content/monitoring/")) {
    const input = await readBody(request);
    const monitor = new MonitoringStore(content);
    const command = url.pathname.split("/").at(-1);
    if (command === "decide") json(await monitor.decide(input));
    else if (command === "match") json(monitor.match(input));
    else if (command === "deployment") json(monitor.recordDeployment(input));
    else {
      if (content.mode !== "manual") throw new ReviewError(403, "示範工作只供測試。");
      try {
        if (command === "sync")
          json(
            await monitor.sync(
              new GitHubMonitor(
                process.env.RACE_MONITOR_HISTORY_REPO,
                process.env.RACE_MONITOR_HISTORY_TOKEN,
              ),
            ),
          );
        else if (command === "submit")
          json(
            await monitor.submit(
              new GitHubMonitor(
                process.env.RACE_MONITOR_PUBLIC_REPO ?? "puaharro/running-table",
                process.env.RACE_MONITOR_PUBLIC_TOKEN,
              ),
              input.key,
            ),
          );
        else throw new ReviewError(404, "找不到巡查操作。");
      } catch (error) {
        if (error instanceof ReviewError) throw error;
        throw new ReviewError(503, "巡查同步或提交失敗，請核對設定後重試。");
      }
    }
    return true;
  }
  if (request.method === "POST" && url.pathname === "/api/content/registration/decide") {
    json(new RegistrationReview(content).decide(await readBody(request)));
    return true;
  }
  if (request.method === "GET" && ["/", "/editorial"].includes(url.pathname)) {
    html(renderEditorial(content, token, url.searchParams));
    return true;
  }
  if (
    request.method === "POST" &&
    [
      "/api/content/editorial/start",
      "/api/content/editorial/decide",
      "/api/content/editorial/copy",
    ].includes(url.pathname)
  ) {
    const input = await readBody(request);
    const jobs = new EditorialJobs(content);
    const command = url.pathname.split("/").at(-1);
    json(
      command === "start"
        ? jobs.start(input)
        : command === "decide"
          ? jobs.decide(input)
          : createScoredCopy(content, input),
    );
    return true;
  }
  if (
    request.method === "POST" &&
    ["/api/content/public-selection/catalog", "/api/content/public-selection/score"].includes(
      url.pathname,
    )
  ) {
    const input = await readBody(request, 262144);
    json(
      url.pathname.endsWith("/score")
        ? scoredSelection(content, input)
        : await catalogSelection(content, input),
    );
    return true;
  }
  if (request.method === "GET" && url.pathname === "/public-selection") {
    const id = url.searchParams.get("id");
    if (url.searchParams.get("kind") === "score") {
      const row = new Workflow(content).get(id);
      if (row.status !== "confirmed" || !row.data.assessment_id)
        throw new ReviewError(409, "請先確認指定評分稿。");
      html(
        renderPublicSelection(content, token, {
          kind: "score",
          id,
          revision: row.revision,
          title: row.data.title,
        }),
      );
    } else {
      const job = new EditorialJobs(content).get(id);
      const index = Number(url.searchParams.get("index") ?? -1);
      const item = job.items[index];
      if (!item || item.decision !== "accepted") throw new ReviewError(409, "請先接納資料變更。");
      html(
        renderPublicSelection(content, token, {
          kind: "catalog",
          id,
          index,
          revision: job.revision,
          title: [item.race, item.group, item.field].filter(Boolean).join(" · "),
          newRace: item.field === "new_race",
          related:
            item.field === "new_race"
              ? []
              : job.items
                  .map((entry, i) => ({ ...entry, index: i }))
                  .filter(
                    (entry) =>
                      entry.index !== index &&
                      entry.field !== "new_race" &&
                      entry.decision === "accepted" &&
                      (entry.race_id ?? entry.race) === (item.race_id ?? item.race),
                  ),
        }),
      );
    }
    return true;
  }
  const workflow = new Workflow(content);
  if (request.method === "GET" && url.pathname === "/site-release") {
    html(releasePage(content, token, url.searchParams.get("id")));
    return true;
  }
  if (request.method === "GET" && url.pathname === "/release-preview") {
    html(new Releases(content).preview(url.searchParams.get("id")));
    return true;
  }
  if (request.method === "GET" && url.pathname === "/api/content/releases/package") {
    const service = new Releases(content),
      r = service.get(url.searchParams.get("id"));
    if (!service.current(r)) throw new ReviewError(409, "版本已過期。");
    response.setHeader("Content-Disposition", 'attachment; filename="site-integration.json"');
    json(r.payload);
    return true;
  }
  if (
    request.method === "POST" &&
    ["/api/content/releases/prepare", "/api/content/releases/qa"].includes(url.pathname)
  ) {
    const service = new Releases(content),
      input = await readBody(request);
    json(url.pathname.endsWith("prepare") ? service.prepare(input) : service.record(input));
    return true;
  }
  // Keep bookmarked URLs working; research has one shared interface.
  if (request.method === "GET" && url.pathname === "/agent-tools") {
    response.writeHead(302, { Location: "/materials" }).end();
    return true;
  }
  if (request.method === "POST" && url.pathname.startsWith("/api/content/workflow/")) {
    const input = await readBody(request, 262144);
    if (url.pathname === "/api/content/workflow/save") json(workflow.save(input));
    else if (url.pathname === "/api/content/workflow/confirm") json(workflow.confirm(input));
    else if (
      ["/api/content/workflow/export", "/api/content/workflow/handoff"].includes(url.pathname)
    ) {
      if (
        !input ||
        Object.keys(input).sort().join() !== "expected_revision,id" ||
        !Number.isInteger(input.expected_revision)
      )
        throw new ReviewError(400, "請指定版本。");
      const bundle = url.pathname.endsWith("/handoff")
        ? confirmedHandoff(content, input.id, input.expected_revision, { audit: true })
        : workflow.export(input.id, input.expected_revision);
      response.setHeader("Content-Disposition", 'attachment; filename="confirmed-content.json"');
      json(bundle);
    } else return false;
    return true;
  }
  if (request.method === "GET" && url.pathname === "/handoff-preview") {
    html(
      handoffHtml(
        confirmedHandoff(
          content,
          url.searchParams.get("id"),
          Number(url.searchParams.get("revision")),
        ),
      ),
    );
    return true;
  }
  if (request.method === "GET" && url.pathname === "/race-workspace") {
    const race = workflow.race(url.searchParams.get("race"));
    const year = Number(url.searchParams.get("year") || race.year || race.date.slice(0, 4));
    if (!Number.isInteger(year) || year < 1900 || year > 2200)
      throw new ReviewError(400, "請填有效年份。");
    const selected = url.searchParams.get("website");
    const copy = selected
      ? workflow.get(selected)
      : workflow.list("website").find((r) => r.data.race_id === race.id && r.data.year === year);
    if (
      copy &&
      (copy.kind !== "website" || copy.data.race_id !== race.id || copy.data.year !== year)
    )
      throw new ReviewError(400, "網站稿與研究賽事／屆次不符。");
    const draft = content.list().find((d) => d.race_id === race.id && d.year === year);
    html(
      renderWebsite(content, token, {
        id: copy?.id,
        raceId: race.id,
        year,
        draftId: draft?.id,
        workspace: true,
      }),
    );
    return true;
  }
  if (request.method === "GET" && url.pathname === "/race-detail") {
    const race = workflow.race(url.searchParams.get("race"));
    html(renderRaceDetail(content, token, race));
    return true;
  }
  if (request.method === "GET" && url.pathname === "/race-editor") {
    const discoveryId = url.searchParams.get("discovery");
    const index = url.searchParams.get("index");
    const item =
      discoveryId && /^\d+$/.test(index ?? "")
        ? new EditorialJobs(content).get(discoveryId).items[Number(index)]
        : null;
    const discovery = item?.field === "new_race" && item.decision === "accepted" ? item : null;
    html(renderRaceEditor(content, token, url.searchParams.get("id"), discovery));
    return true;
  }
  if (request.method === "GET" && url.pathname === "/website-copies") {
    html(renderWebsiteIndex(content, token));
    return true;
  }
  if (request.method === "GET" && ["/research-progress", "/website-copy"].includes(url.pathname)) {
    const id = url.searchParams.get("id"),
      raceId = url.searchParams.get("race");
    if (url.pathname === "/website-copy" && id) {
      html(renderWebsite(content, token, { id, groupId: url.searchParams.get("group") }));
      return true;
    }
    const race = workflow.race(raceId);
    const year = Number(url.searchParams.get("year") || race.year || race.date.slice(0, 4));
    if (!Number.isInteger(year) || year < 1900 || year > 2200)
      throw new ReviewError(400, "請填有效年份。");
    html(
      url.pathname === "/research-progress"
        ? renderProgress(content, token, raceId, year, {
            jobId: url.searchParams.get("job"),
            round: Number(url.searchParams.get("round")),
          })
        : renderWebsite(content, token, { raceId, year, draftId: url.searchParams.get("draft") }),
    );
    return true;
  }
  if (url.pathname === "/proposals" && request.method === "GET") {
    html(renderProposals(content, new ProposalService(content), token));
    return true;
  }
  if (url.pathname === "/api/content/proposals/decide" && request.method === "POST") {
    json(new ProposalService(content).decide(await readBody(request)));
    return true;
  }
  if (request.method === "POST" && url.pathname === "/api/content/materials/legacy") {
    const input = await readBody(request);
    const batch = store?.batches().find((b) => b.id === input.batch_id);
    if (!batch || !Number.isInteger(input.year))
      throw new ReviewError(400, "請選研究批次及目標年份。");
    const rows = store.entries(batch.id).map(({ record: r }) => ({
      race_id: input.race_id,
      year: input.year,
      group: r.race_group ?? "",
      platform: r.source_platform ?? "threads",
      url: r.permalink ?? r.source_post_url,
      text: r.text,
      posted_at: r.posted_date ?? null,
      scope: `舊研究批次 ${batch.id}；屆次及內容仍待覆核。${r.username ?? "作者未知"}；${r.note ?? ""}；${r.runner_segment ?? "跑手位置未知"}`,
      topic: "other",
    }));
    json(importMaterials(content, rows));
    return true;
  }
  if (request.method === "POST" && url.pathname === "/api/content/materials/import") {
    json(importMaterials(content, await readBody(request, 1500000)));
    return true;
  }
  if (request.method === "POST" && url.pathname === "/api/content/materials/draft") {
    json(draftFromMaterials(content, await readBody(request)));
    return true;
  }
  if (request.method === "POST" && url.pathname === "/api/content/backup") {
    await readBody(request);
    json(await privateBackup({ content, store, reviews }));
    return true;
  }
  if (request.method === "GET" && url.pathname === "/api/content/materials") {
    json(materials(content, url.searchParams.get("race")));
    return true;
  }
  if (request.method === "GET" && url.pathname === "/materials") {
    const agent = new AgentService(content, { store, reviews });
    const year = url.searchParams.get("year") ? Number(url.searchParams.get("year")) : null;
    if (year !== null && (!Number.isInteger(year) || year < 1900 || year > 2200))
      throw new ReviewError(400, "研究年份無效。");
    html(
      renderMaterials(content, token, url.searchParams.get("race"), store?.batches() ?? [], {
        links: agent.research.links(),
        audit: agent.audit(),
        year,
        group: url.searchParams.get("group")?.slice(0, 120) ?? "",
      }),
    );
    return true;
  }
  if (request.method === "POST" && url.pathname === "/api/content/drafts/save") {
    json(content.save(await readBody(request, 131072)));
    return true;
  }
  if (request.method === "POST" && url.pathname === "/api/content/drafts/pending") {
    json(content.markPending(await readBody(request)));
    return true;
  }
  if (request.method !== "GET") return false;
  if (url.pathname === "/races") {
    html(
      renderRaces(
        content,
        token,
        url.searchParams.get("view"),
        Date.now(),
        url.searchParams.get("reason"),
      ),
    );
    return true;
  }
  if (url.pathname === "/drafts") {
    const id = url.searchParams.get("id");
    const raceId = url.searchParams.get("race");
    if (raceId && !content.catalog.some((r) => r.id === raceId))
      throw new ReviewError(400, "請選擇現有賽事。");
    html(
      renderDrafts(content, token, id ? content.get(id) : null, {
        race_id: raceId,
        kind: url.searchParams.get("kind") === "race-data" ? "race-data" : "review",
      }),
    );
    return true;
  }
  const exp = url.pathname.match(/^\/api\/content\/drafts\/([a-f0-9-]{36})\/export$/);
  if (exp) {
    response.setHeader("Content-Disposition", 'attachment; filename="private-content-draft.json"');
    json({
      ...content.export(exp[1]),
      materials: materials(content).filter((r) =>
        (content.get(exp[1]).material_ids ?? []).includes(r.id),
      ),
    });
    return true;
  }
  return false;
}
