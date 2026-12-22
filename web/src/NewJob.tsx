import { useRef, useState, type FormEvent } from "react";
import type { ConfigInfo } from "../../src/server/api.js";
import { api, errorText } from "./api.js";
import { IssuePicker } from "./IssuePicker.js";

const APPROVAL = { always: "毎回、方針を確認", "when-unclear": "不明点があれば質問", never: "確認なし" };

interface Props {
  config?: ConfigInfo;
  configError?: string;
  onReload: () => void;
  onStarted: (id: string) => void;
}

export function NewJob({ config, configError, onReload, onStarted }: Props) {
  const [url, setUrl] = useState("");
  const [dryRun, setDryRun] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitButton = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<string>();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try { onStarted((await api.start(url.trim(), dryRun)).id); } catch (e) { setError(errorText(e)); setBusy(false); }
  }

  return (
    <div className="page">
      <h1>IssueからDraft PRを作る</h1>
      {configError && (
        <div className="notice failed" role="alert">
          <p className="pre">{configError}</p>
          <button type="button" onClick={onReload}>設定を読み直す</button>
        </div>
      )}
      <form onSubmit={submit} className="stack">
        <label className="field">
          <span>GitHub IssueのURL</span>
          <input type="url" required autoFocus value={url} onChange={(e) => setUrl(e.target.value)}
            placeholder="https://github.com/owner/name/issues/123" />
        </label>
        <label className="check">
          <input type="checkbox" checked={dryRun} onChange={(e) => setDryRun(e.target.checked)} />
          <span>コミットまでで止める(pushとPR作成をしない)</span>
        </label>
        {error && <p className="error pre" role="alert">{error}</p>}
        <div><button ref={submitButton} className="primary" disabled={busy || !config}>{busy ? "開始しています…" : "開始する"}</button></div>
      </form>
      {config && (
        <section>
          <h2>未完了のIssueから選ぶ</h2>
          <ul className="repos">
            {config.repos.map((r) => (
              <li key={r.repo}>
                <div className="repo-head">
                  <strong>{r.repo}</strong>
                  <span className="muted">{APPROVAL[r.approval]}・検証 <code>{r.verify}</code></span>
                </div>
                <IssuePicker repo={r.repo} selected={url}
                  onSelect={(u) => { setUrl(u); setError(undefined); submitButton.current?.focus(); }} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
