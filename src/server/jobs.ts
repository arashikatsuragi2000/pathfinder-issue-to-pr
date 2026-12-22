import { readdirSync, readFileSync } from "node:fs";
import { eventsFile, recordEvent, type BaseDeps } from "../app.js";
import { findRepo } from "../core/config.js";
import { runJob } from "../core/job.js";
import { formatAnswers } from "../core/prompts.js";
import type { Interaction, JobEvent, Plan } from "../core/types.js";
import type { IssueList, JobSummary, Reply } from "./api.js";

export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

interface Listener { event(e: JobEvent): void; end(): void }
interface Pending { kind: "answer" | "approve"; plan: Plan; resolve: (reply: string | null) => void }
interface ActiveJob {
  issueUrl: string;
  abort: AbortController;
  listeners: Set<Listener>;
  pending?: Pending;
  finished: Promise<void>;
}

const MAX_ISSUES = 100;
const JOB_ID = /^\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** ジョブを起動し、画面からの返答と停止を取り次ぐ。履歴はCLIと同じevents.jsonlから読む。 */
export class JobManager {
  private readonly active = new Map<string, ActiveJob>();

  constructor(private readonly jobsDir: string, private readonly createDeps: () => BaseDeps) {}

  async issues(repo: string, signal: AbortSignal): Promise<IssueList> {
    let deps: BaseDeps, name: string;
    try {
      deps = this.createDeps();
      name = findRepo(deps.config, repo).repo;
    } catch (e) {
      throw new HttpError(400, message(e));
    }
    try {
      const found = await deps.source.list(name, MAX_ISSUES + 1, signal);
      return { issues: found.slice(0, MAX_ISSUES), truncated: found.length > MAX_ISSUES };
    } catch (e) {
      throw new HttpError(502, `Issueの一覧を取得できませんでした:\n${message(e)}`);
    }
  }

  start(url: string, dryRun: boolean): string {
    let deps: BaseDeps, issueUrl: string;
    try {
      deps = this.createDeps();
      const ref = deps.source.parse(url);
      findRepo(deps.config, ref.repo);
      issueUrl = ref.url;
    } catch (e) {
      throw new HttpError(400, message(e));
    }
    for (const j of this.active.values()) {
      if (j.issueUrl.toLowerCase() === issueUrl.toLowerCase()) throw new HttpError(409, "このIssueは既に実行中です。");
    }

    const job: ActiveJob = { issueUrl, abort: new AbortController(), listeners: new Set(), finished: Promise.resolve() };
    let id = "";
    const wait = (kind: Pending["kind"], plan: Plan, signal: AbortSignal) =>
      new Promise<string | null>((resolve, reject) => {
        const onAbort = () => { job.pending = undefined; reject(signal.reason); };
        if (signal.aborted) return onAbort();
        signal.addEventListener("abort", onAbort, { once: true });
        job.pending = {
          kind, plan,
          resolve: (reply) => {
            job.pending = undefined;
            signal.removeEventListener("abort", onAbort);
            resolve(reply);
          },
        };
      });
    const interaction: Interaction = {
      answer: async (plan, signal) => (await wait("answer", plan, signal)) ?? "",
      approve: (plan, signal) => wait("approve", plan, signal),
    };

    const run = runJob({
      ...deps, jobsDir: this.jobsDir, interaction,
      onEvent: (e) => {
        id = e.jobId;
        recordEvent(this.jobsDir, e);
        for (const l of job.listeners) l.event(e);
      },
    }, { url: issueUrl, dryRun, signal: job.abort.signal });
    // 最初のイベントは同期的に届くため、ここでidが決まっている
    if (!id) {
      job.abort.abort();
      run.catch(() => {});
      throw new HttpError(500, "ジョブを開始できませんでした。");
    }
    this.active.set(id, job);
    job.finished = run.then(() => {}, () => {}).then(() => { // 失敗の内容はイベントとして記録済み
      this.active.delete(id);
      for (const l of job.listeners) l.end();
    });
    return id;
  }

  reply(id: string, r: Reply) {
    const p = this.running(id).pending;
    const kind = r.type === "answer" ? "answer" : "approve";
    if (!p || p.kind !== kind) throw new HttpError(409, "このジョブは、いま返答を待っていません。");
    if (r.type === "approve") return p.resolve(null);
    if (r.type === "revise") return p.resolve(r.text);
    // 質問が空のときは、補足1件として受け取る
    const n = p.plan.questions.length;
    if (r.answers.length !== Math.max(n, 1)) throw new HttpError(400, "回答の数が質問と合いません。");
    p.resolve(n ? formatAnswers(p.plan.questions, r.answers) : r.answers[0]!);
  }

  stop(id: string) { this.running(id).abort.abort(); }

  async stopAll() {
    const jobs = [...this.active.values()];
    for (const j of jobs) j.abort.abort();
    await Promise.all(jobs.map((j) => j.finished));
  }

  list(): JobSummary[] {
    let ids: string[];
    try { ids = readdirSync(this.jobsDir).filter((d) => JOB_ID.test(d)); } catch { return []; }
    return ids.flatMap((id) => {
      const events = this.read(id);
      const first = events[0];
      if (!first) return [];
      const summary: JobSummary = {
        id, url: "", startedAt: first.at, stage: "accepted", active: this.active.has(id),
      };
      for (const e of events) {
        if (e.type === "stage") {
          summary.stage = e.stage;
          if (e.stage === "accepted") summary.url = e.message ?? "";
        }
        if (e.type === "result") summary.prUrl = e.prUrl;
      }
      return [summary];
    }).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  /** 記録済みのイベントを流し、実行中なら続きも流す。戻り値で購読をやめる。 */
  subscribe(id: string, l: Listener): () => void {
    const events = this.read(id);
    if (!events.length) throw new HttpError(404, "ジョブが見つかりません。");
    // 読み込みから登録までは同期処理なので、間のイベントを取りこぼさない
    for (const e of events) l.event(e);
    const job = this.active.get(id);
    if (!job) { l.end(); return () => {}; }
    job.listeners.add(l);
    return () => job.listeners.delete(l);
  }

  private running(id: string): ActiveJob {
    const job = this.active.get(id);
    if (!job) throw new HttpError(409, "このジョブは実行中ではありません。");
    return job;
  }

  private read(id: string): JobEvent[] {
    if (!JOB_ID.test(id)) return [];
    let text: string;
    try { text = readFileSync(eventsFile(this.jobsDir, id), "utf8"); } catch { return []; }
    return text.split("\n").flatMap((line) => {
      // 強制終了で途中まで書かれた行は読み飛ばす
      try { return line ? [JSON.parse(line) as JobEvent] : []; } catch { return []; }
    });
  }
}
