import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ConfigInfo, JobSummary } from "../../src/server/api.js";
import { api, errorText } from "./api.js";
import { HistoryList } from "./HistoryList.js";
import { IssueList } from "./IssueList.js";
import { IssueStart } from "./IssueStart.js";
import { JobView } from "./JobView.js";
import { RepoForm } from "./RepoForm.js";
import { RepoList } from "./RepoList.js";
import { displayWidths, maxWidth, MIN_WIDTHS, parseStored, resetWidth, setWidth, type Pane, type Widths } from "./paneWidth.js";
import { PaneResizer } from "./PaneResizer.js";
import { inRepo } from "./repoFilter.js";

const WIDTHS_KEY = "pathfinder.paneWidths";
const loadWidths = () => { try { return parseStored(localStorage.getItem(WIDTHS_KEY)); } catch { return parseStored(null); } };
const saveWidths = (w: Widths) => {
  try { localStorage.setItem(WIDTHS_KEY, JSON.stringify(w)); } catch { /* 保存できなくても幅は変えられる */ }
};

const REPO_KEY = "pathfinder.issueRepo";
const ALL = "";
const loadRepo = () => { try { return localStorage.getItem(REPO_KEY) ?? ALL; } catch { return ALL; } };
const saveRepo = (v: string) => {
  try { localStorage.setItem(REPO_KEY, v); } catch { /* 保存できなくても表示は切り替える */ }
};

/** 左の機能。追加するときはここに1行足し、リストと詳細を App に対応させる。「リポジトリ」は選択欄の横のリンクから開く */
const FEATURES = [
  { id: "issues", label: "Issueリスト" },
  { id: "history", label: "履歴" },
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
  const [repoFilter, setRepoFilter] = useState(loadRepo);
  /** 保存する幅。ウィンドウが狭い間の表示は shown で縮めるだけで、ここは書き換えない */
  const [widths, setWidths] = useState(loadWidths);
  const [viewport, setViewport] = useState(innerWidth);
  const [resizing, setResizing] = useState(false);
  const layoutRef = useRef<HTMLDivElement>(null);
  const shown = displayWidths(widths, viewport);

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
  useEffect(() => {
    const onResize = () => setViewport(innerWidth);
    addEventListener("resize", onResize);
    return () => removeEventListener("resize", onResize);
  }, []);
  useEffect(() => { saveWidths(widths); }, [widths]);
  // インラインスタイル(style属性)はCSPで止まるため、CSSOM経由でCSS変数に渡す
  useLayoutEffect(() => {
    layoutRef.current?.style.setProperty("--w-left", `${shown.left}px`);
    layoutRef.current?.style.setProperty("--w-mid", `${shown.mid}px`);
  }, [shown.left, shown.mid]);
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

  // 設定を読めている間に、登録解除されたリポジトリが選ばれていたら「すべて」に戻す
  const repo = config && !config.repos.some((r) => r.repo === repoFilter) ? ALL : repoFilter;
  useEffect(() => {
    if (repo !== repoFilter) { setRepoFilter(repo); saveRepo(repo); }
  }, [repo, repoFilter]);

  const chooseRepo = (v: string) => {
    setRepoFilter(v);
    saveRepo(v);
    // 右に表示中のジョブやIssueが対象外になったら閉じる(実行中のジョブは止めない)
    if (selected && (feature === "history" || feature === "issues")) {
      const url = feature === "issues" ? selected : jobs?.find((j) => j.id === selected)?.url;
      if (url !== undefined && !inRepo(url, v)) location.hash = `#/${feature}`;
    }
  };

  const resizer = (pane: Pane, label: string) => (
    <PaneResizer pane={pane} label={label} value={shown[pane]} min={MIN_WIDTHS[pane]} max={maxWidth(pane, shown, viewport)}
      onChange={(v) => setWidths((w) => setWidth(w, pane, v, viewport))}
      onDragging={setResizing} onReset={() => setWidths((w) => resetWidth(w, pane))} />
  );

  return (
    <div className="layout" ref={layoutRef} data-selected={selected ? "" : undefined} data-resizing={resizing ? "" : undefined}>
      <nav className="features" aria-label="機能">
        <a className="brand" href="#/">Pathfinder</a>
        <div className="repo-switch">
          {config && config.repos.length > 0 && (
            <label className="field repo-filter">リポジトリ
              <select value={repo} onChange={(e) => chooseRepo(e.target.value)}>
                <option value={ALL}>すべて</option>
                {config.repos.map((r) => <option key={r.repo} value={r.repo}>{r.repo}</option>)}
              </select>
            </label>
          )}
          <a href="#/repos" aria-current={feature === "repos" ? "page" : undefined}>登録・編集</a>
        </div>
        <ul>
          {FEATURES.filter((f) => f.id !== "repos").map((f) => (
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
        {feature === "history" && <HistoryList jobs={jobs} error={listError} selected={selected} repo={repo} />}
        {feature === "issues" && <IssueList config={config} configError={configError} onReload={loadConfig} selected={selected} repo={repo} />}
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
      {resizer("left", "機能の幅")}
      {resizer("mid", "リストの幅")}
    </div>
  );
}
