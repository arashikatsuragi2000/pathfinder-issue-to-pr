import type { DefaultedKey, RepoConfig } from "../core/config.js";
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
type RepoFields = Pick<RepoConfig,
  "repo" | "path" | "baseBranch" | "setup" | "verify" | "approval" | "protectedPaths" | "maxFixAttempts">;
export type RepoInfo = RepoFields & {
  /** 設定ファイルに書かれている項目。既定値と同じ値でも、書かれていれば含む */
  explicit: DefaultedKey[];
};
export interface ConfigInfo {
  /** 設定ファイルの版。変更するときに送り返し、別の方法で変更されていないかを確かめる */
  version: string;
  repos: RepoInfo[];
  /** 省略できる項目の既定値 */
  defaults: Pick<RepoConfig, "baseBranch" | "approval" | "protectedPaths" | "maxFixAttempts">;
}
/** 画面から送る1件分。省略した項目は既定値になる */
export type RepoBody = Pick<RepoFields, "repo" | "path" | "verify"> & Partial<Omit<RepoFields, "repo" | "path" | "verify">>;
export interface IssueList { issues: IssueSummary[]; /** 上限で打ち切ったか */ truncated: boolean }
export type Reply =
  | { type: "approve" }
  | { type: "revise"; text: string }
  | { type: "answer"; answers: string[] };
