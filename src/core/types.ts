import type { RepoConfig } from "./config.js";

export interface IssueRef { repo: string; number: number; url: string }
export interface Issue extends IssueRef {
  title: string;
  body: string;
  state: string;
  comments: { author: string; body: string }[];
}

export interface IssueSummary { number: number; title: string; url: string; labels: string[]; updatedAt: string }

export interface Plan {
  status: "ready" | "needs_input";
  summary: string;
  steps: string[];
  questions: string[];
}
export interface ChangeReport {
  prTitle: string;
  summary: string;
  changes: string[];
  unverified: string[];
}

// --- 拡張ポイント: 差し替えられる境界はこの4つと、人とのやり取り(Interaction)だけ ---

export interface IssueSource {
  parse(url: string): IssueRef;
  fetch(ref: IssueRef, signal: AbortSignal): Promise<Issue>;
  /** 未完了のIssueを新しい順に返す */
  list(repo: string, limit: number, signal: AbortSignal): Promise<IssueSummary[]>;
}

export interface AgentRequest {
  cwd: string;
  prompt: string;
  /** read: 読み取りのみ / edit: ファイル編集まで。どちらもコマンド実行は不可 */
  access: "read" | "edit";
  schema: object;
  /** 指定すると同じ会話を続ける */
  sessionId?: string;
  signal: AbortSignal;
  onProgress: (text: string) => void;
}
export interface AgentResult { sessionId: string; output: unknown; costUsd: number }
export interface AgentRunner { run(req: AgentRequest): Promise<AgentResult> }

export interface CommandResult { ok: boolean; output: string }
export interface Workspace {
  path: string;
  branch: string;
  setup(signal: AbortSignal): Promise<CommandResult>;
  verify(signal: AbortSignal): Promise<CommandResult>;
  /** 全変更をステージし、変更されたファイルの一覧を返す */
  stage(): Promise<string[]>;
  diffStat(): Promise<string>;
  commit(message: string): Promise<void>;
  push(signal: AbortSignal): Promise<void>;
  remove(): Promise<void>;
}
export interface WorkspaceProvider {
  create(repo: RepoConfig, issue: IssueRef, jobDir: string, signal: AbortSignal): Promise<Workspace>;
}

export interface Publisher {
  publish(
    req: { repo: RepoConfig; issue: Issue; branch: string; title: string; body: string },
    signal: AbortSignal,
  ): Promise<{ url: string }>;
}

export interface Interaction {
  answer(plan: Plan, signal: AbortSignal): Promise<string>;
  /** 承認ならnull、修正してほしい場合はその内容を返す */
  approve(plan: Plan, signal: AbortSignal): Promise<string | null>;
}

export type Stage =
  | "accepted" | "preparing" | "investigating" | "waiting" | "implementing"
  | "verifying" | "publishing" | "done" | "failed" | "stopped";

export type JobEvent = { at: string; jobId: string } & (
  | { type: "stage"; stage: Stage; message?: string }
  | { type: "progress"; text: string }
  | { type: "session"; sessionId: string }
  | { type: "plan"; plan: Plan }
  | { type: "verify"; attempt: number; ok: boolean; output: string }
  | { type: "result"; prUrl?: string; workspace?: string; branch: string; diffStat: string; costUsd: number }
);
