import { useCallback, useEffect, useState } from "react";
import type { ConfigInfo, JobSummary } from "../../src/server/api.js";
import { api, errorText, issueName } from "./api.js";
import { JobView } from "./JobView.js";
import { NewJob } from "./NewJob.js";
import { StageBadge } from "./StageBadge.js";

const currentJob = () => /^#\/jobs\/([\w-]+)$/.exec(location.hash)?.[1];
const dateTime = new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function App() {
  const [jobId, setJobId] = useState(currentJob);
  const [jobs, setJobs] = useState<JobSummary[]>();
  const [config, setConfig] = useState<ConfigInfo>();
  const [configError, setConfigError] = useState<string>();
  const [listError, setListError] = useState<string>();

  const refresh = useCallback(async () => {
    try { setJobs(await api.jobs()); setListError(undefined); } catch (e) { setListError(errorText(e)); }
  }, []);
  const loadConfig = useCallback(async () => {
    try { setConfig(await api.config()); setConfigError(undefined); } catch (e) { setConfigError(errorText(e)); }
  }, []);

  useEffect(() => {
    const onHash = () => setJobId(currentJob());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => { void loadConfig(); }, [loadConfig]);
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [refresh]);

  // 別のタブを見ていても、返答待ちに気付けるようにする
  const waiting = jobs?.filter((j) => j.active && j.stage === "waiting").length ?? 0;
  useEffect(() => { document.title = waiting ? `(${waiting}) 確認待ち - Pathfinder` : "Pathfinder"; }, [waiting]);

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <a href="#/">Pathfinder</a>
          {jobId && <a className="button" href="#/">新しいジョブ</a>}
        </div>
        <nav aria-label="ジョブの履歴">
          <h2>履歴</h2>
          {listError && <p className="error" role="alert">{listError}</p>}
          {jobs?.length === 0 && <p className="muted">まだジョブはありません。</p>}
          <ul className="jobs">
            {jobs?.map((j) => (
              <li key={j.id}>
                <a href={`#/jobs/${j.id}`} aria-current={j.id === jobId ? "page" : undefined}>
                  <span className="job-name">{issueName(j.url)}</span>
                  <span className="job-meta">
                    <time dateTime={j.startedAt}>{dateTime.format(new Date(j.startedAt))}</time>
                    <StageBadge stage={j.stage} active={j.active} />
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </aside>
      <main>
        {jobId
          ? <JobView key={jobId} id={jobId} onChange={refresh} />
          : <NewJob config={config} configError={configError} onReload={loadConfig}
              onStarted={(id) => { location.hash = `#/jobs/${id}`; void refresh(); }} />}
      </main>
    </div>
  );
}
