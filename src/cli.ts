#!/usr/bin/env node
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { ClaudeCliRunner } from "./adapters/claude.js";
import { GitHubIssueSource, GitHubPublisher } from "./adapters/github.js";
import { GitWorktreeProvider } from "./adapters/worktree.js";
import { appHome, loadConfig } from "./core/config.js";
import { runJob } from "./core/job.js";
import type { Interaction, JobEvent, Stage } from "./core/types.js";

const USAGE = `使い方: pathfinder-issue-to-pr <IssueのURL> [--dry-run]

  --dry-run   コミットまで行い、pushとPR作成はしない`;

const LABEL: Record<Stage, string> = {
  accepted: "受付", preparing: "準備", investigating: "調査", waiting: "確認待ち", implementing: "実装",
  verifying: "検証", publishing: "PR作成", done: "完了", failed: "失敗", stopped: "停止",
};

// Issue由来の文字列で端末を操作されないよう、制御文字を取り除く
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
const print = (s: string) => console.log(clean(s));

function show(e: JobEvent) {
  switch (e.type) {
    case "stage": return print(`\n■ ${LABEL[e.stage]}${e.message ? `: ${e.message}` : ""}`);
    case "progress": return print(`  ${e.text.split("\n")[0]}`);
    case "session": return print(`  セッション: ${e.sessionId}`);
    case "plan":
      print(`\n${e.plan.summary}`);
      return e.plan.steps.forEach((s, i) => print(`  ${i + 1}. ${s}`));
    case "verify": return print(e.ok ? "  成功" : `  失敗\n${e.output}`);
    case "result":
      print(`\n${e.diffStat}`);
      print(e.prUrl ? `Draft PR: ${e.prUrl}` : `作業フォルダ: ${e.workspace}\nブランチ: ${e.branch}`);
      return print(`Claudeの利用額(API換算): $${e.costUsd.toFixed(2)}`);
  }
}

async function question(text: string, signal: AbortSignal): Promise<string> {
  if (!process.stdin.isTTY) throw new Error("確認が必要ですが、対話できる端末ではないため中止しました。");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  // readlineが受け取ったCtrl+Cを、ジョブの停止につなげる
  rl.on("SIGINT", () => process.kill(process.pid, "SIGINT"));
  try { return (await rl.question(text, { signal })).trim(); } finally { rl.close(); }
}

const interaction: Interaction = {
  async answer(plan, signal) {
    const out: string[] = [];
    for (const q of plan.questions) out.push(`質問: ${q}\n回答: ${await question(`\n${clean(q)}\n> `, signal)}`);
    return out.join("\n\n") || (await question("\n補足を入力してください\n> ", signal));
  },
  async approve(_plan, signal) {
    const a = await question("\nこの方針で進めますか？ (yで承認 / 修正内容を入力)\n> ", signal);
    if (!a) return this.approve(_plan, signal);
    return /^y(es)?$/i.test(a) ? null : a;
  },
};

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } },
  });
  if (values.help || positionals.length !== 1) {
    console.log(USAGE);
    process.exitCode = values.help ? 0 : 2;
    return;
  }
  const config = loadConfig();
  const jobsDir = join(appHome(), "jobs");
  const abort = new AbortController();
  process.on("SIGINT", () => abort.abort());
  process.on("SIGTERM", () => abort.abort());

  await runJob({
    config, jobsDir, interaction,
    source: new GitHubIssueSource(),
    publisher: new GitHubPublisher(),
    workspaces: new GitWorktreeProvider({ commandTimeoutMs: config.commandTimeoutMinutes * 60_000 }),
    runner: new ClaudeCliRunner({
      model: config.model, timeoutMs: config.agentTimeoutMinutes * 60_000, maxBudgetUsd: config.maxBudgetUsdPerRun,
    }),
    onEvent(e) {
      const dir = join(jobsDir, e.jobId);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      appendFileSync(join(dir, "events.jsonl"), `${JSON.stringify(e)}\n`, { mode: 0o600 });
      show(e);
    },
  }, { url: positionals[0]!, dryRun: values["dry-run"], signal: abort.signal })
    .catch(() => { process.exitCode = 1; }); // 内容はイベントとして表示済み
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
