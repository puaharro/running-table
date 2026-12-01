const catalogPath = "src/data/catalog.json";
const shaPattern = /^[0-9a-f]{40}$/;
export const recordPrefix = "race-monitoring/v1/";
const repositoryPattern = /^[\w.-]+\/[\w.-]+$/;
const maxBytes = 8_000_000;

export class GitHubMonitor {
  constructor(repo, token, request = fetch) {
    if (!repositoryPattern.test(repo ?? "") || !token)
      throw new Error("請設定巡查 GitHub repo 同授權");
    Object.assign(this, { repo, token, request });
    this.requests = 0;
  }

  async api(path, { method = "GET", body, missing = false, raw = false } = {}) {
    this.requests++;
    const response = await this.request("https://api.github.com/repos/" + this.repo + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      headers: {
        Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        Authorization: "Bearer " + this.token,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (missing && response.status === 404) return null;
    if (!response.ok) throw new Error("GitHub 巡查請求失敗（HTTP " + response.status + "）");
    const decoder = new TextDecoder();
    let size = 0;
    let text = "";
    for await (const chunk of response.body ?? []) {
      size += chunk.length;
      if (size > maxBytes) throw new Error("GitHub 巡查記錄超出大小上限");
      text += decoder.decode(chunk, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  }

  async privateBranch() {
    const repo = await this.api("");
    if (!repo.private || repo.visibility === "public")
      throw new Error("巡查歷史只可保存到私人 repo");
    return repo.default_branch;
  }

  async records() {
    const branch = await this.privateBranch();
    const head = await this.ref(branch);
    const { tree: root } = await this.api("/git/commits/" + head);
    const tree = await this.api("/git/trees/" + root.sha + "?recursive=1");
    if (tree.truncated) throw new Error("私人巡查索引不完整，請分割紀錄庫");
    return tree.tree
      .filter(
        (entry) =>
          entry.type === "blob" &&
          /^race-monitoring\/v1\/\d{4}-\d{2}\/[-\w.]+\.json$/.test(entry.path),
      )
      .map(({ path }) => ({
        path,
        read: () => this.api("/contents/" + path + "?ref=" + head, { raw: true }),
      }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  async incrementalRecords(checkpoints) {
    const branch = await this.privateBranch();
    const head = await this.ref(branch);
    const contents = "/contents/" + recordPrefix;
    const repository = this.repo.toLowerCase();
    const months = (await this.api(contents.slice(0, -1) + "?ref=" + head, { missing: true })) ?? [];
    if (!Array.isArray(months) || months.length >= 1000)
      throw new Error("私人巡查月份索引不完整");
    const files = [];
    const completedMonths = [];
    for (const entry of months) {
      if (entry.type !== "dir" || !/^\d{4}-\d{2}$/.test(entry.name) || !shaPattern.test(entry.sha))
        continue;
      if (checkpoints.get(entry.name) === entry.sha) continue;
      const tree = await this.api("/git/trees/" + entry.sha);
      if (tree.truncated) throw new Error("私人巡查月份索引不完整");
      const month = entry.name;
      for (const file of tree.tree) {
        if (file.type !== "blob" || !/^[-\w.]+\.json$/.test(file.path)) continue;
        const path = recordPrefix + month + "/" + file.path;
        files.push({ path, read: () => this.api("/contents/" + path + "?ref=" + head, { raw: true }) });
      }
      completedMonths.push({ month, sha: entry.sha });
    }
    return { files: files.sort((a, b) => a.path.localeCompare(b.path)), completedMonths, repository };
  }

  async putRecord(path, value) {
    const branch = await this.privateBranch();
    const contentPath = "/contents/" + path;
    const read = () =>
      this.api(contentPath + "?ref=" + encodeURIComponent(branch), {
        raw: true,
        missing: true,
      });
    const existing = await read();
    if (existing) return existing;
    const content = Buffer.from(JSON.stringify(value)).toString("base64");
    if (content.length > maxBytes) throw new Error("巡查記錄超出大小上限");
    try {
      await this.api(contentPath, {
        method: "PUT",
        body: { message: "Record race monitoring event", content, branch },
      });
      return value;
    } catch (error) {
      const recovered = await read();
      if (recovered) return recovered;
      throw error;
    }
  }

  async ref(branch, missing = false) {
    const ref = await this.api(
      "/git/ref/heads/" + branch.split("/").map(encodeURIComponent).join("/"),
      { missing },
    );
    return ref?.object.sha ?? null;
  }

  catalog(ref) {
    if (!shaPattern.test(ref)) throw new Error("無效 catalog ref");
    return this.api("/contents/" + catalogPath + "?ref=" + ref, { raw: true });
  }

  async commitCatalog(branch, head, catalog, message) {
    const { tree: base } = await this.api("/git/commits/" + head);
    const tree = await this.api("/git/trees", {
      method: "POST",
      body: {
        base_tree: base.sha,
        tree: [
          {
            path: catalogPath,
            mode: "100644",
            type: "blob",
            content: JSON.stringify(catalog, null, 2) + "\n",
          },
        ],
      },
    });
    const commit = await this.api("/git/commits", {
      method: "POST",
      body: {
        message,
        tree: tree.sha,
        parents: [head],
      },
    });
    await this.api("/git/refs/heads/" + branch, {
      method: "PATCH",
      body: { sha: commit.sha, force: false },
    });
    return commit.sha;
  }

  async writeCatalog(branch, head, catalog, message) {
    const path = "/contents/" + catalogPath;
    const prior = await this.api(path + "?ref=" + head);
    const content = Buffer.from(JSON.stringify(catalog, null, 2) + "\n").toString("base64");
    return this.api(path, { method: "PUT", body: { branch, sha: prior.sha, content, message } });
  }
}

export function monitorConnections(env = process.env) {
  return {
    journal: new GitHubMonitor(env.RACE_MONITOR_HISTORY_REPO, env.RACE_MONITOR_HISTORY_TOKEN),
    publication: new GitHubMonitor(
      env.RACE_MONITOR_PUBLIC_REPO ?? "puaharro/running-table",
      env.RACE_MONITOR_PUBLIC_TOKEN,
    ),
  };
}
