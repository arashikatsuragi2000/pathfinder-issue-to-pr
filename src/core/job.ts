import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { findRepo, type Config } from "./config.js";
import * as P from "./prompts.js";
import type {
  AgentRunner, IssueSource, Interaction, JobEvent, Plan, Publisher, Stage, Workspace, WorkspaceProvider,
} from "./types.js";

export interface JobDeps {
  config: Config;
  jobsDir: string;
  source: IssueSource;
  runner: AgentRunner;
  workspaces: WorkspaceProvider;
  publisher: Publisher;
  interaction: Interaction;
  onEvent: (e: JobEvent) => void;
}
export interface JobOptions { url: string; dryRun?: boolean; signal: AbortSignal }
export interface JobResult { jobId: string; prUrl?: string; workspace?: string }

type EventBody = JobEvent extends infer E ? (E extends JobEvent ? Omit<E, "at" | "jobId"> : never) : never;
const MAX_REVISIONS = 5;

/** Issue 1件をDraft PRにする。UIには依存せず、経過はすべてイベントで通知する。 */
export async function runJob(deps: JobDeps, opts: JobOptions): Promise<JobResult> {
  const { signal } = opts;
  const jobId = `${new Date().toISOString().slice(0, 10)}-${randomBytes(4).toString("hex")}`;
  const emit = (e: EventBody) => deps.onEvent({ at: new Date().toISOString(), jobId, ...e } as JobEvent);
  const stage = (s: Stage, message?: string) => {
    signal.throwIfAborted();
    emit({ type: "stage", stage: s, message });
  };
  let ws: Workspace | undefined;

  try {
    stage("accepted", opts.url);
    const ref = deps.source.parse(opts.url);
    const repo = findRepo(deps.config, ref.repo);

    stage("preparing");
    const issue = await deps.source.fetch(ref, signal);
    if (issue.state.toUpperCase() !== "OPEN") throw new Error(`Issue #${issue.number} は既に閉じられています。`);
    ws = await deps.workspaces.create(repo, ref, join(deps.jobsDir, jobId), signal);
    const setup = await ws.setup(signal);
    signal.throwIfAborted();
    if (!setup.ok) throw new Error(`setupに失敗しました:\n${setup.output}`);
    const dirty = await ws.stage();
    if (dirty.length) {
      throw new Error(`setupがGit管理対象のファイルを変更しました。PRに混ざるため中止します:\n${dirty.join("\n")}`);
    }

    let sessionId: string | undefined;
    let costUsd = 0;
    const cwd = ws.path;
    const ask = async (prompt: string, access: "read" | "edit", schema: object) => {
      const r = await deps.runner.run({
        cwd, prompt, access, schema, sessionId, signal,
        onProgress: (text) => emit({ type: "progress", text }),
      });
      if (r.sessionId !== sessionId) emit({ type: "session", sessionId: r.sessionId });
      sessionId = r.sessionId;
      costUsd += r.costUsd;
      return r.output;
    };

    // 調査。質問や修正依頼があれば、同じ会話で方針を更新する
    let prompt = P.investigatePrompt(issue);
    for (let i = 0; ; i++) {
      if (i > MAX_REVISIONS) throw new Error("方針が固まらないため中止しました。Issueの内容を具体化してください。");
      stage("investigating");
      const plan: Plan = P.parsePlan(await ask(prompt, "read", P.planJsonSchema));
      emit({ type: "plan", plan });
      let reply: string | null = null;
      if (plan.status === "needs_input") {
        if (repo.approval === "never") throw new Error(`確認が必要なため中止しました:\n${plan.questions.join("\n")}`);
        stage("waiting");
        reply = await deps.interaction.answer(plan, signal);
      } else if (repo.approval === "always") {
        stage("waiting");
        reply = await deps.interaction.approve(plan, signal);
      }
      if (reply === null) break;
      prompt = P.revisePrompt(reply);
    }

    // 実装と検証
    stage("implementing");
    let report = P.parseReport(await ask(P.implementPrompt(repo.verify), "edit", P.reportJsonSchema));
    for (let attempt = 0; ; attempt++) {
      // 検証で生成されるファイルを混ぜないよう、必ず検証の前にステージする
      const files = await ws.stage();
      if (!files.length) throw new Error(`変更がありませんでした。Claudeの報告:\n${report.summary}`);
      const blocked = files.filter((f) => repo.protectedPaths.some((p) => f === p || f.startsWith(p)));
      if (blocked.length) throw new Error(`保護対象のファイルが変更されたため中止しました:\n${blocked.join("\n")}`);

      stage("verifying");
      const v = await ws.verify(signal);
      signal.throwIfAborted();
      emit({ type: "verify", attempt, ...v });
      if (v.ok) break;
      if (attempt >= repo.maxFixAttempts) throw new Error(`検証が${attempt + 1}回失敗したため中止しました。`);
      stage("implementing", `検証の失敗を修正 (${attempt + 1}/${repo.maxFixAttempts})`);
      report = P.parseReport(await ask(P.fixPrompt(repo.verify, v.output), "edit", P.reportJsonSchema));
    }

    const title = P.prTitle(report);
    const diffStat = await ws.diffStat();
    await ws.commit(`${title}\n\nRefs #${issue.number}\n\nCo-Authored-By: Claude <noreply@anthropic.com>`);

    let prUrl: string | undefined;
    if (!opts.dryRun) {
      stage("publishing");
      await ws.push(signal);
      const body = P.prBody(issue, report, repo.verify);
      prUrl = (await deps.publisher.publish({ repo, issue, branch: ws.branch, title, body }, signal)).url;
    }
    const workspace = opts.dryRun ? ws.path : undefined;
    emit({ type: "result", prUrl, workspace, branch: ws.branch, diffStat, costUsd });
    if (!opts.dryRun) {
      // PRは作成済みなので、後片付けの失敗でジョブを失敗にしない
      await ws.remove().catch((e) => emit({ type: "progress", text: `作業フォルダを削除できませんでした: ${e.message}` }));
    }
    emit({ type: "stage", stage: "done" });
    return { jobId, prUrl, workspace };
  } catch (e) {
    const where = ws ? `\n作業フォルダ: ${ws.path}` : "";
    const message = e instanceof Error ? e.message : String(e);
    if (signal.aborted) emit({ type: "stage", stage: "stopped", message: `停止しました。${where}` });
    else emit({ type: "stage", stage: "failed", message: message + where });
    throw e;
  }
}
