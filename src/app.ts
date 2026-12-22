import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ClaudeCliRunner } from "./adapters/claude.js";
import { GitHubIssueSource, GitHubPublisher } from "./adapters/github.js";
import { GitWorktreeProvider } from "./adapters/worktree.js";
import { appHome, loadConfig } from "./core/config.js";
import type { JobDeps } from "./core/job.js";
import type { JobEvent } from "./core/types.js";

export type BaseDeps = Omit<JobDeps, "interaction" | "onEvent">;

export const defaultJobsDir = () => join(appHome(), "jobs");

/** CLIとWeb UIで共通の部品を組み立てる。設定は呼び出すたびに読み直す。 */
export function createDeps(): BaseDeps {
  const config = loadConfig();
  return {
    config,
    jobsDir: defaultJobsDir(),
    source: new GitHubIssueSource(),
    publisher: new GitHubPublisher(),
    workspaces: new GitWorktreeProvider({ commandTimeoutMs: config.commandTimeoutMinutes * 60_000 }),
    runner: new ClaudeCliRunner({
      model: config.model, timeoutMs: config.agentTimeoutMinutes * 60_000, maxBudgetUsd: config.maxBudgetUsdPerRun,
    }),
  };
}

export const eventsFile = (jobsDir: string, jobId: string) => join(jobsDir, jobId, "events.jsonl");

export function recordEvent(jobsDir: string, e: JobEvent) {
  mkdirSync(join(jobsDir, e.jobId), { recursive: true, mode: 0o700 });
  appendFileSync(eventsFile(jobsDir, e.jobId), `${JSON.stringify(e)}\n`, { mode: 0o600 });
}
