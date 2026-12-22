import type { RepoConfig } from "../core/config.js";
import type { IssueSummary, Stage } from "../core/types.js";

// 画面とサーバーの間でやり取りする型
export interface JobSummary {
  id: string;
  url: string;
  startedAt: string;
  stage: Stage;
  /** このサーバーが実行中のジョブか。falseなら画面から停止や返答はできない */
  active: boolean;
  prUrl?: string;
}
export interface ConfigInfo { repos: Pick<RepoConfig, "repo" | "approval" | "verify">[] }
export interface IssueList { issues: IssueSummary[]; /** 上限で打ち切ったか */ truncated: boolean }
export type Reply =
  | { type: "approve" }
  | { type: "revise"; text: string }
  | { type: "answer"; answers: string[] };
