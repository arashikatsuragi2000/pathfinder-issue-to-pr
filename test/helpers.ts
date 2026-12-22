import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execOk } from "../src/adapters/exec.js";
import { createWorktree } from "../src/adapters/worktree.js";
import { parseConfig } from "../src/core/config.js";
import type { JobDeps } from "../src/core/job.js";
import type { AgentRequest, JobEvent } from "../src/core/types.js";
import { GitHubIssueSource } from "../src/adapters/github.js";

export const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
export const URL_ = "https://github.com/me/demo/issues/7";

/** ローカルのbareリポジトリをoriginに持つ、バグ入りの題材を作る */
export function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "pathfinder-")));
  const origin = join(root, "origin.git"), repo = join(root, "repo");
  git(root, "init", "-q", "--bare", "-b", "main", origin);
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "test");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "commit.gpgsign", "false");
  writeFileSync(join(repo, "package.json"), '{"type":"module"}\n');
  writeFileSync(join(repo, "sum.js"), "export const sum = (xs) => xs.reduce((a, b) => a + b);\n");
  writeFileSync(join(repo, "sum.test.js"),
    'import test from "node:test";\nimport assert from "node:assert";\nimport { sum } from "./sum.js";\n' +
    'test("sum", () => assert.equal(sum([1, 2]), 3));\n');
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "init");
  git(repo, "remote", "add", "origin", origin);
  git(repo, "push", "-q", "origin", "main");
  return { root, origin, repo };
}

export type Step = (r: AgentRequest) => unknown;

export function deps(f: ReturnType<typeof fixture>, steps: Step[], repoOptions: object = {}) {
  const events: JobEvent[] = [], requests: AgentRequest[] = [], published: any[] = [];
  const config = parseConfig(JSON.stringify({
    repos: [{ repo: "me/demo", path: f.repo, verify: "node --test", ...repoOptions }],
  }));
  const d: JobDeps = {
    config, jobsDir: join(f.root, "jobs"),
    source: {
      parse: (u) => new GitHubIssueSource().parse(u),
      list: async () => [{ number: 7, title: "sum([])が例外になる", url: URL_, labels: ["bug"], updatedAt: "2026-01-01T00:00:00Z" }],
      fetch: async (ref) => ({ ...ref, title: "sum([])が例外になる", body: "空配列では0を返してほしい", state: "OPEN", comments: [] }),
    },
    runner: {
      async run(r) {
        requests.push(r);
        const step = steps.shift();
        if (!step) throw new Error("想定外の呼び出し");
        return { sessionId: "s1", output: step(r), costUsd: 0.1 };
      },
    },
    workspaces: {
      create: (repo, issue, dir, signal) =>
        createWorktree(repo, issue, dir, 60_000, (a, x) => execOk("git", ["-C", repo.path, ...a], x), signal),
    },
    publisher: { async publish(r) { published.push(r); return { url: "https://github.com/me/demo/pull/8" }; } },
    interaction: { answer: async () => "0を返す", approve: async () => null },
    onEvent: (e) => events.push(e),
  };
  return { d, events, requests, published };
}

export const plan = (status = "ready", questions: string[] = []): Step => () => ({ status, summary: "方針", steps: ["直す"], questions });
export const edit = (files: Record<string, string>): Step => (r) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(r.cwd, name, ".."), { recursive: true });
    writeFileSync(join(r.cwd, name), text);
  }
  return { prTitle: "空配列の合計を0にする", summary: "cc @someone", changes: ["初期値を追加"], unverified: [] };
};
export const FIXED = "export const sum = (xs) => xs.reduce((a, b) => a + b, 0);\n";
export const BROKEN = "export const sum = () => 0;\n";
