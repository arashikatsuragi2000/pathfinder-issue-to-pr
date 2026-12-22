import { useCallback, useEffect, useState } from "react";
import type { ConfigInfo, JobSummary } from "../../src/server/api.js";
import { api, errorText } from "./api.js";
import { HistoryList } from "./HistoryList.js";
import { IssueList } from "./IssueList.js";
import { IssueStart } from "./IssueStart.js";
import { JobView } from "./JobView.js";
import { RepoForm } from "./RepoForm.js";
import { RepoList } from "./RepoList.js";

/** 左の機能。追加するときはここに1行足し、リストと詳細を App に対応させる */
const FEATURES = [
  { id: "history", label: "履歴" },
  { id: "issues", label: "Issueリスト" },
  { id: "repos", label: "リポジトリ" },
] as const;
type FeatureId = (typeof FEATURES)[number]["id"];

/** #/history, #/history/<ジョブID>, #/issues, #/issues/<IssueのURL(エンコード済み)>, #/repos, #/repos/<owner/name(エンコード済み)|new> */
function parseHash() {
  const [, feature, item] = /^#\/(history|issues|repos)(?:\/(.+))?$/.exec(location.hash) ?? [];
  const id: FeatureId = feature === "history" || feature === "repos" ? feature : "issues";
  let selected = item;
  if (id !== "history" && item) {
    try { selected = decodeURIComponent(item); } catch { selected = undefined; }
  }
  return { feature: id, selected };
}

export function App() {
  const [route, setRoute] = useState(parseHash);
  const [jobs, setJobs] = useState<JobSummary[]>();
  const [config, setConfig] = useState<ConfigInfo>();
  const [configError, setConfigError] = useState<string>();
  const [listError, setListError] = useState<string>();
  /** 直前に保存したリポジトリ。移動先で「保存しました。」を出すために覚える */
  const [savedRepo, setSavedRepo] = useState<string>();

  const refresh = useCallback(async () => {
    try { setJobs(await api.jobs()); setListError(undefined); } catch (e) { setListError(errorText(e)); }
  }, []);
  const loadConfig = useCallback(async () => {
    try { setConfig(await api.config()); setConfigError(undefined); } catch (e) { setConfigError(errorText(e)); }
  }, []);

  useEffect(() => {
    const onHash = () => {
      const r = parseHash();
      setRoute(r);
      // 保存したリポジトリの画面に移った場合だけ、「保存しました。」を引き継ぐ
      setSavedRepo((s) => (r.feature === "repos" && r.selected === s ? s : undefined));
    };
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

  const { feature, selected } = route;
  return (
    <div className="layout" data-selected={selected ? "" : undefined}>
      <nav className="features" aria-label="機能">
        <a className="brand" href="#/">Pathfinder</a>
        <ul>
          {FEATURES.map((f) => (
            <li key={f.id}>
              <a href={`#/${f.id}`} aria-current={f.id === feature ? "page" : undefined}>
                {f.label}
                {f.id === "history" && waiting > 0 && <span className="count" aria-label={`確認待ち ${waiting}件`}>{waiting}</span>}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <section className="list-pane" aria-label={FEATURES.find((f) => f.id === feature)?.label}>
        {feature === "history" && <HistoryList jobs={jobs} error={listError} selected={selected} />}
        {feature === "issues" && <IssueList config={config} configError={configError} onReload={loadConfig} selected={selected} />}
        {feature === "repos" && <RepoList config={config} configError={configError} onReload={loadConfig} selected={selected} />}
      </section>
      <main>
        {selected && <a className="back" href={`#/${feature}`}>← 一覧に戻る</a>}
        {feature === "history" && (selected
          ? <JobView key={selected} id={selected} onChange={refresh} />
          : <div className="page"><p className="muted">左のリストからジョブを選んでください。</p></div>)}
        {feature === "issues" && (selected
          ? <IssueStart key={selected} url={selected} config={config}
              onStarted={(id) => { location.hash = `#/history/${id}`; void refresh(); }} />
          : <div className="page"><p className="muted">リストからIssueを選んでください。</p></div>)}
        {feature === "repos" && (selected && config
          ? <RepoForm key={selected} config={config} selected={selected}
              savedAtStart={savedRepo === selected} onSaved={setSavedRepo}
              onChange={(c) => { setConfig(c); setConfigError(undefined); }} onReload={loadConfig} />
          : <div className="page"><p className="muted">リストからリポジトリを選ぶか、追加してください。</p></div>)}
      </main>
    </div>
  );
}
