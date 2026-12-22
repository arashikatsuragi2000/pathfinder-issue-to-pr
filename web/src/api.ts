import type { ConfigInfo, IssueList, JobSummary, RepoBody, Reply } from "../../src/server/api.js";

async function request<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
  } catch {
    throw new Error("サーバーに接続できません。起動しているか確認してください。");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? `サーバーがエラーを返しました (${res.status})`);
  return data as T;
}

export const api = {
  config: () => request<ConfigInfo>("/config"),
  addRepo: (version: string, repo: RepoBody) => request<ConfigInfo>("/repos", { version, repo }),
  updateRepo: (version: string, name: string, repo: RepoBody) => request<ConfigInfo>("/repos/update", { version, name, repo }),
  removeRepo: (version: string, name: string) => request<ConfigInfo>("/repos/remove", { version, name }),
  issues: (repo: string) => request<IssueList>(`/issues?repo=${encodeURIComponent(repo)}`),
  jobs: () => request<JobSummary[]>("/jobs"),
  start: (url: string, dryRun: boolean) => request<{ id: string }>("/jobs", { url, dryRun }),
  reply: (id: string, reply: Reply) => request<object>(`/jobs/${id}/reply`, reply),
  stop: (id: string) => request<object>(`/jobs/${id}/stop`, {}),
};

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** 履歴に残った不正なURLをリンクにしない */
export const isGitHubUrl = (url: string) => url.startsWith("https://github.com/");
export const issueName = (url: string) => {
  const m = /github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)/.exec(url);
  return m ? `${m[1]} #${m[2]}` : url || "不明なIssue";
};
