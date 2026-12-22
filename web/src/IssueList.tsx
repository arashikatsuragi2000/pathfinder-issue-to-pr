import type { ConfigInfo } from "../../src/server/api.js";
import { IssuePicker } from "./IssuePicker.js";

interface Props {
  config?: ConfigInfo;
  configError?: string;
  onReload: () => void;
  selected?: string;
}

export function IssueList({ config, configError, onReload, selected }: Props) {
  return (
    <>
      <h2>Issueリスト</h2>
      {configError && (
        <div className="notice failed" role="alert">
          <p className="pre">{configError}</p>
          <button type="button" onClick={onReload}>設定を読み直す</button>
        </div>
      )}
      {config && (
        <ul className="repos">
          {config.repos.map((r) => (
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
