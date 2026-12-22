import { useCallback, useEffect, useState } from "react";
import type { IssueList } from "../../src/server/api.js";
import { api, errorText } from "./api.js";

const INTERVAL = 60_000;

export function IssuePicker({ repo, selected, onSelect }: { repo: string; selected: string; onSelect: (url: string) => void }) {
  const [list, setList] = useState<IssueList>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setList(await api.issues(repo)); setError(undefined); } catch (e) { setError(errorText(e)); }
    setLoading(false);
  }, [repo]);

  useEffect(() => {
    void load();
    // 見ていない間はGitHubに問い合わせない
    const timer = setInterval(() => { if (!document.hidden) void load(); }, INTERVAL);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <>
      {error && <p className="error pre" role="alert">{error}</p>}
      {list?.issues.length === 0 && <p className="muted">未完了のIssueはありません。</p>}
      {list && list.issues.length > 0 && (
        <ul className="issues">
          {list.issues.map((i) => (
            <li key={i.number}>
              <button type="button" aria-pressed={i.url === selected} onClick={() => onSelect(i.url)}>
                <span className="muted">#{i.number}</span>
                <span className="issue-title">{i.title}</span>
                {i.labels.map((l) => <span key={l} className="badge">{l}</span>)}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="issue-foot muted">
        <button type="button" onClick={load} disabled={loading}>{loading ? "取得しています…" : "更新"}</button>
        {list?.truncated && <span>新しい{list.issues.length}件だけを表示しています。ほかはURLで指定してください。</span>}
      </div>
    </>
  );
}
