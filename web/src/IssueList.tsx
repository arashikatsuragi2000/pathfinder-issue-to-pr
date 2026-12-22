import type { ConfigInfo } from "../../src/server/api.js";
import { IssuePicker } from "./IssuePicker.js";

interface Props {
  config?: ConfigInfo;
  configError?: string;
  onReload: () => void;
  selected?: string;
  /** 絞り込むリポジトリ。空文字は「すべて」 */
  repo: string;
}

export function IssueList({ config, configError, onReload, selected, repo }: Props) {
  const shown = config?.repos.filter((r) => repo === "" || r.repo === repo) ?? [];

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
