import { useState } from "react";
import type { ConfigInfo } from "../../src/server/api.js";
import { IssuePicker } from "./IssuePicker.js";

interface Props {
  config?: ConfigInfo;
  configError?: string;
  onReload: () => void;
  selected?: string;
}

const KEY = "pathfinder.issueRepo";
const ALL = "";

export function IssueList({ config, configError, onReload, selected }: Props) {
  const [filter, setFilter] = useState(() => { try { return localStorage.getItem(KEY) ?? ALL; } catch { return ALL; } });
  // 登録解除されたリポジトリが保存されていたら「すべて」に戻す
  const value = config?.repos.some((r) => r.repo === filter) ? filter : ALL;
  const shown = config?.repos.filter((r) => value === ALL || r.repo === value) ?? [];
  const choose = (v: string) => {
    setFilter(v);
    try { localStorage.setItem(KEY, v); } catch { /* 保存できなくても表示は切り替える */ }
  };

  return (
    <>
      <h2>Issueリスト</h2>
      {configError && (
        <div className="notice failed" role="alert">
          <p className="pre">{configError}</p>
          <button type="button" onClick={onReload}>設定を読み直す</button>
        </div>
      )}
      {config && config.repos.length === 0 && (
        <p className="muted">リポジトリが登録されていません。<a href="#/repos/new">登録する</a></p>
      )}
      {config && config.repos.length > 0 && (
        <label className="field repo-filter">表示するリポジトリ
          <select value={value} onChange={(e) => choose(e.target.value)}>
            <option value={ALL}>すべて</option>
            {config.repos.map((r) => <option key={r.repo} value={r.repo}>{r.repo}</option>)}
          </select>
        </label>
      )}
      {config && (
        <ul className="repos">
          {shown.map((r) => (
            <li key={r.repo}>
              <strong>{r.repo}</strong>
              <IssuePicker repo={r.repo} selected={selected ?? ""}
                onSelect={(u) => { location.hash = `#/issues/${encodeURIComponent(u)}`; }} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
