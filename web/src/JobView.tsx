import { useCallback, useRef, useState } from "react";
import { STAGE_LABEL } from "../../src/core/labels.js";
import type { JobEvent, Stage } from "../../src/core/types.js";
import { api, errorText, isGitHubUrl, issueName } from "./api.js";
import { ReplyPanel } from "./ReplyPanel.js";
import { isFinal, StageBadge } from "./StageBadge.js";
import { useJobEvents } from "./useJobEvents.js";

type EventOf<T extends JobEvent["type"]> = Extract<JobEvent, { type: T }>;
interface Section { stage: Stage; at: string; message?: string; events: JobEvent[] }

const time = new Intl.DateTimeFormat("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const last = <T extends JobEvent["type"]>(events: JobEvent[], type: T) =>
  events.findLast((e): e is EventOf<T> => e.type === type);

function toSections(events: JobEvent[]): Section[] {
  const out: Section[] = [];
  for (const e of events) {
    if (e.type === "stage") out.push({ stage: e.stage, at: e.at, message: e.message, events: [] });
    else out.at(-1)?.events.push(e);
  }
  return out;
}

export function JobView({ id, onChange }: { id: string; onChange: () => void }) {
  // 履歴の再生で段階が続けて届くため、一覧の更新はまとめる
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onStage = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(onChange, 150);
  }, [onChange]);
  const { events, connection } = useJobEvents(id, onStage);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string>();

  if (connection === "error" && !events.length) {
    return <div className="page"><h1>ジョブを表示できません</h1><p>記録が見つからないか、サーバーに接続できません。</p></div>;
  }
  const sections = toSections(events);
  const current = sections.at(-1);
  if (!current) return <div className="page"><p className="muted">読み込んでいます…</p></div>;

  const active = connection !== "ended";
  const url = sections[0]?.message ?? "";
  const plan = last(events, "plan");
  const result = last(events, "result");
  const session = last(events, "session");
  // 返答パネルに出している方針は、経過には重ねて表示しない
  const panelPlan = active && current.stage === "waiting" ? plan : undefined;

  async function stop() {
    if (!confirm("このジョブを停止しますか？ 作業フォルダは残ります。")) return;
    setStopping(true);
    setError(undefined);
    try { await api.stop(id); } catch (e) { setError(errorText(e)); setStopping(false); }
  }

  return (
    <div className="page">
      <header className="job-header">
        <div>
          <h1>{isGitHubUrl(url) ? <a href={url} target="_blank" rel="noreferrer">{issueName(url)}</a> : issueName(url)}</h1>
          <StageBadge stage={current.stage} active={active} />
        </div>
        {active && !isFinal(current.stage) && (
          <button type="button" className="danger" onClick={stop} disabled={stopping}>{stopping ? "停止しています…" : "停止する"}</button>
        )}
      </header>

      {error && <p className="error" role="alert">{error}</p>}
      {(connection === "retrying" || connection === "error") && (
        <p className="notice waiting" role="status">サーバーとの接続が切れました。{connection === "retrying" ? "再接続しています…" : "ページを再読み込みしてください。"}</p>
      )}
      {!active && !isFinal(current.stage) && (
        <p className="notice">このジョブは、この画面からは操作できません。CLIで実行中か、途中で強制終了しています。</p>
      )}
      {panelPlan && <ReplyPanel key={panelPlan.at} jobId={id} plan={panelPlan.plan} />}
      {(current.stage === "failed" || current.stage === "stopped") && (
        <div className={`notice ${current.stage}`}>
          <p className="pre">{current.message}</p>
          {session && <p>作業フォルダで <code>claude --resume {session.sessionId}</code> を実行すると引き継げます。</p>}
        </div>
      )}
      {result && <Result result={result} sessionId={session?.sessionId} />}

      <section>
        <h2>経過</h2>
        <ol className="timeline">
          {sections.map((s, i) => <TimelineItem key={i} section={s} current={i === sections.length - 1 && active} hidePlan={panelPlan} />)}
        </ol>
      </section>
    </div>
  );
}

function Result({ result, sessionId }: { result: EventOf<"result">; sessionId?: string }) {
  return (
    <section className="notice done">
      {result.prUrl
        ? <p>Draft PRを作成しました。<br />{isGitHubUrl(result.prUrl) ? <a href={result.prUrl} target="_blank" rel="noreferrer">{result.prUrl}</a> : result.prUrl}</p>
        : <p>コミットまで完了しました。pushはしていません。</p>}
      <dl>
        <dt>ブランチ</dt><dd><code>{result.branch}</code></dd>
        {result.workspace && <><dt>作業フォルダ</dt><dd><code>{result.workspace}</code></dd></>}
        {result.workspace && sessionId && <><dt>引き継ぎ</dt><dd><code>claude --resume {sessionId}</code></dd></>}
        <dt>利用額(API換算)</dt><dd>${result.costUsd.toFixed(2)}</dd>
      </dl>
      <pre>{result.diffStat}</pre>
    </section>
  );
}

function TimelineItem({ section: s, current, hidePlan }: { section: Section; current: boolean; hidePlan?: JobEvent }) {
  const progress = s.events.filter((e) => e.type === "progress");
  // 失敗の詳細は上に出しているため、ここでは繰り返さない
  const message = isFinal(s.stage) ? undefined : s.message;
  return (
    <li className={current && !isFinal(s.stage) ? "current" : undefined}>
      <h3>{STAGE_LABEL[s.stage]} <time dateTime={s.at}>{time.format(new Date(s.at))}</time></h3>
      {message && <p className="muted pre">{message}</p>}
      {progress.length > 0 && (
        <details open={current}>
          <summary>作業ログ {progress.length}件</summary>
          <ul className="log">{progress.map((e, i) => <li key={i}>{e.text}</li>)}</ul>
        </details>
      )}
      {s.events.map((e, i) => {
        if (e.type === "plan") {
          if (e === hidePlan) return null;
          return (
            <div key={i} className="plan">
              <p className="pre">{e.plan.summary}</p>
              {e.plan.steps.length > 0 && <ol>{e.plan.steps.map((x, n) => <li key={n}>{x}</li>)}</ol>}
            </div>
          );
        }
        if (e.type === "verify") {
          return (
            <details key={i} open={!e.ok}>
              <summary>{e.ok ? "検証に成功しました" : `検証に失敗しました(${e.attempt + 1}回目)`}</summary>
              <pre>{e.output || "(出力なし)"}</pre>
            </details>
          );
        }
        return null;
      })}
    </li>
  );
}
