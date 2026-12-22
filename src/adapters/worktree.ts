import { mkdirSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import type { RepoConfig } from "../core/config.js";
import type { IssueRef, Workspace, WorkspaceProvider } from "../core/types.js";
import { execOk, type ExecOptions } from "./exec.js";
import { runSandboxed } from "./sandbox.js";

// 作業フォルダ内のファイルがフックとして実行されるのを防ぐ
const SAFE = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

export class GitWorktreeProvider implements WorkspaceProvider {
  constructor(private readonly o: { commandTimeoutMs: number }) {}

  async create(repo: RepoConfig, issue: IssueRef, jobDir: string, signal: AbortSignal): Promise<Workspace> {
    const main = (args: string[], x: ExecOptions = {}) => execOk("git", [...SAFE, "-C", repo.path, ...args], x);
    await assertOrigin(repo, main);
    return createWorktree(repo, issue, jobDir, this.o.commandTimeoutMs, main, signal);
  }
}

async function assertOrigin(repo: Pick<RepoConfig, "repo" | "path">, main: (args: string[], x?: ExecOptions) => Promise<string>) {
  const origin = (await main(["remote", "get-url", "origin"])).trim();
  const slug = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(origin)?.[1];
  if (slug?.toLowerCase() !== repo.repo.toLowerCase()) {
    throw new Error(`${repo.path} のoriginが ${repo.repo} と一致しません。`);
  }
}

/** 登録するフォルダが、originがrepoと一致するGitリポジトリの最上位であることを確かめる */
export async function checkRepoDir(repo: Pick<RepoConfig, "repo" | "path">): Promise<void> {
  let dir: string;
  try { dir = realpathSync(repo.path); } catch { throw new Error(`${repo.path} が見つかりません。`); }
  const main = (args: string[], x: ExecOptions = {}) =>
    execOk("git", [...SAFE, "-C", dir, ...args], { timeoutMs: 30_000, ...x });
  let top: string;
  try { top = realpathSync((await main(["rev-parse", "--show-toplevel"])).trim()); } catch {
    throw new Error(`${repo.path} はGitリポジトリではありません。`);
  }
  if (top !== dir) throw new Error(`${repo.path} はGitリポジトリの最上位のフォルダではありません。`);
  await assertOrigin(repo, main);
}

export async function createWorktree(
  repo: RepoConfig, issue: IssueRef, jobDir: string, timeoutMs: number,
  main: (args: string[], x?: ExecOptions) => Promise<string>, signal: AbortSignal,
): Promise<Workspace> {
  mkdirSync(jobDir, { recursive: true });
  const dir = realpathSync(jobDir);
  const path = join(dir, "worktree"), scratch = join(dir, "scratch");
  const branch = `pathfinder/issue-${issue.number}-${basename(dir).slice(-8)}`;
  await main(["fetch", "origin", `+refs/heads/${repo.baseBranch}:refs/remotes/origin/${repo.baseBranch}`], { signal, timeoutMs: 300_000 });
  await main(["worktree", "add", "--no-track", "-b", branch, path, `refs/remotes/origin/${repo.baseBranch}`], { signal });

  // 以降は.gitファイルを参照せず、作成直後に得た場所を直接指定する(テスト等による差し替え対策)
  const gitDir = (await execOk("git", [...SAFE, "-C", path, "rev-parse", "--absolute-git-dir"])).trim();
  const env = { ...process.env, GIT_DIR: gitDir, GIT_WORK_TREE: path };
  const git = (args: string[], x: ExecOptions = {}) => execOk("git", [...SAFE, ...args], { cwd: path, env, ...x });
  const sandboxed = (cmd: string, network: boolean, s: AbortSignal) =>
    runSandboxed(cmd, { worktree: path, scratch, network, timeoutMs, signal: s });

  return {
    path, branch,
    setup: async (s) => (repo.setup ? sandboxed(repo.setup, true, s) : { ok: true, output: "" }),
    verify: (s) => sandboxed(repo.verify, false, s),
    async stage() {
      await git(["add", "-A"]);
      return (await git(["diff", "--cached", "--name-only", "--no-renames", "-z"])).split("\0").filter(Boolean);
    },
    diffStat: () => git(["diff", "--cached", "--stat", "--no-ext-diff"]),
    commit: async (message) => { await git(["commit", "-q", "-F", "-"], { input: message }); },
    push: async (s) => {
      await git(["push", "origin", `refs/heads/${branch}:refs/heads/${branch}`], { signal: s, timeoutMs: 300_000 });
    },
    remove: async () => { await main(["worktree", "remove", "--force", path]); },
  };
}
