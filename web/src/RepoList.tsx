import type { ConfigInfo } from "../../src/server/api.js";

interface Props {
  config?: ConfigInfo;
  configError?: string;
  onReload: () => void;
  selected?: string;
}

export function RepoList({ config, configError, onReload, selected }: Props) {
  return (
    <>
      <h2>リポジトリ</h2>
      {configError && (
        <div className="notice failed" role="alert">
          <p className="pre">{configError}</p>
          <button type="button" onClick={onReload}>設定を読み直す</button>
        </div>
      )}
      {config && (
        <>
          <ul className="jobs">
            {config.repos.map((r) => (
              <li key={r.repo}>
                <a href={`#/repos/${encodeURIComponent(r.repo)}`} aria-current={r.repo === selected ? "page" : undefined}>
                  <span className="job-name">{r.repo}</span>
                </a>
              </li>
            ))}
          </ul>
          {config.repos.length === 0 && <p className="muted">登録されたリポジトリはありません。</p>}
          <p><a className="button" href="#/repos/new" aria-current={selected === "new" ? "page" : undefined}>リポジトリを追加</a></p>
        </>
      )}
    </>
  );
}
