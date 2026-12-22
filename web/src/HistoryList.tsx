import type { JobSummary } from "../../src/server/api.js";
import { issueName } from "./api.js";
import { inRepo } from "./repoFilter.js";
import { StageBadge } from "./StageBadge.js";

const dateTime = new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

interface Props {
  jobs?: JobSummary[];
  error?: string;
  selected?: string;
  /** 絞り込むリポジトリ。空文字は「すべて」 */
  repo: string;
}

export function HistoryList({ jobs, error, selected, repo }: Props) {
  const shown = jobs?.filter((j) => inRepo(j.url, repo));
  return (
    <>
      <h2>履歴</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {jobs?.length === 0 && <p className="muted">まだジョブはありません。</p>}
      {jobs && jobs.length > 0 && shown?.length === 0 && <p className="muted">このリポジトリのジョブはありません。</p>}
      <ul className="jobs">
        {shown?.map((j) => (
          <li key={j.id}>
            <a href={`#/history/${j.id}`} aria-current={j.id === selected ? "page" : undefined}>
              <span className="job-name">{issueName(j.url)}</span>
              <span className="job-meta">
                <time dateTime={j.startedAt}>{dateTime.format(new Date(j.startedAt))}</time>
                <StageBadge stage={j.stage} active={j.active} />
              </span>
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}
