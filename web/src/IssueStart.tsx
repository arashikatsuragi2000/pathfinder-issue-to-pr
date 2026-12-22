import { useState } from "react";
import type { ConfigInfo } from "../../src/server/api.js";
import { api, errorText, isGitHubUrl, issueName } from "./api.js";

const APPROVAL = { always: "毎回、方針を確認", "when-unclear": "不明点があれば質問", never: "確認なし" };

interface Props {
  url: string;
  config?: ConfigInfo;
  onStarted: (id: string) => void;
}

/** 選んだIssueのジョブを開始する画面。選んだだけでは開始しない */
export function IssueStart({ url, config, onStarted }: Props) {
  const [dryRun, setDryRun] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const name = issueName(url);
  const repo = config?.repos.find((r) => name.startsWith(`${r.repo} #`));

  async function start() {
    setBusy(true);
    setError(undefined);
    try { onStarted((await api.start(url, dryRun)).id); } catch (e) { setError(errorText(e)); setBusy(false); }
  }

  return (
    <div className="page">
      <h1>{isGitHubUrl(url) ? <a href={url} target="_blank" rel="noreferrer">{name}</a> : name}</h1>
      {repo && <p className="muted">{APPROVAL[repo.approval]}・検証 <code>{repo.verify}</code></p>}
      <div className="stack">
        <label className="check">
          <input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.target.checked)} />
          <span>コミットまでで止める(pushとPR作成をしない)</span>
        </label>
        {error && <p className="error pre" role="alert">{error}</p>}
        <div><button type="button" className="primary" onClick={start} disabled={busy || !config}>{busy ? "開始しています…" : "開始する"}</button></div>
      </div>
    </div>
  );
}
