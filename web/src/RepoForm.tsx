import { useState, type FormEvent } from "react";
import type { ConfigInfo, RepoBody, RepoInfo } from "../../src/server/api.js";
import { api, errorText } from "./api.js";

const APPROVAL = { always: "毎回、方針を確認", "when-unclear": "不明点があれば質問", never: "確認なし" };

interface Props {
  config: ConfigInfo;
  /** 登録済みのリポジトリ名。"new" なら新規登録 */
  selected: string;
  onChange: (config: ConfigInfo) => void;
  onReload: () => void;
  /** 表示を引き継ぐ。保存したあとに画面が作り直されても「保存しました。」を出すため、App が覚えておく */
  savedAtStart: boolean;
  /** 保存したリポジトリ名を知らせる。入力を変えたときは undefined */
  onSaved: (repo?: string) => void;
}

/** 設定ファイルに明示されている項目は、既定値と同じでも値を入れる。書かれていない項目は空にして、プレースホルダーで既定値を示す */
function initial(r: RepoInfo | undefined) {
  const has = (k: RepoInfo["explicit"][number]) => !!r?.explicit.includes(k);
  return {
    repo: r?.repo ?? "",
    path: r?.path ?? "",
    baseBranch: r && has("baseBranch") ? r.baseBranch : "",
    setup: r?.setup ?? "",
    verify: r?.verify ?? "",
    approval: r && has("approval") ? r.approval : "",
    protectedPaths: r && has("protectedPaths") ? r.protectedPaths.join("\n") : "",
    maxFixAttempts: r && has("maxFixAttempts") ? String(r.maxFixAttempts) : "",
  };
}

/** リポジトリの追加と編集。保存や登録解除のあとは、サーバーが返した最新の設定に置き換える */
export function RepoForm({ config, selected, onChange, onReload, savedAtStart, onSaved }: Props) {
  const current = selected === "new" ? undefined : config.repos.find((r) => r.repo === selected);
  const [f, setF] = useState(() => initial(current));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(savedAtStart);
  const d = config.defaults;

  if (selected !== "new" && !current && !saved) {
    return <div className="page"><p className="muted">このリポジトリは登録されていません。</p></div>;
  }
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setSaved(false); onSaved(undefined); };

  function body(): RepoBody {
    const b: RepoBody = { repo: f.repo.trim(), path: f.path.trim(), verify: f.verify };
    if (f.baseBranch.trim()) b.baseBranch = f.baseBranch.trim();
    if (f.setup.trim()) b.setup = f.setup;
    if (f.approval) b.approval = f.approval as RepoBody["approval"];
    const paths = f.protectedPaths.split("\n").map((s) => s.trim()).filter(Boolean);
    if (paths.length) b.protectedPaths = paths;
    if (f.maxFixAttempts.trim()) b.maxFixAttempts = Number(f.maxFixAttempts);
    return b;
  }

  async function run(action: () => Promise<ConfigInfo>, done: () => void) {
    setBusy(true);
    setError(undefined);
    try { onChange(await action()); setSaved(true); done(); } catch (e) { setError(errorText(e)); }
    setBusy(false);
  }

  function save(e: FormEvent) {
    e.preventDefault();
    const b = body();
    void run(
      () => (current ? api.updateRepo(config.version, current.repo, b) : api.addRepo(config.version, b)),
      () => { onSaved(b.repo); location.hash = `#/repos/${encodeURIComponent(b.repo)}`; },
    );
  }

  function remove() {
    if (!current) return;
    if (!confirm(`${current.repo} の登録を解除しますか?\n設定から外すだけで、クローンしたフォルダは削除されません。`)) return;
    void run(() => api.removeRepo(config.version, current.repo), () => { location.hash = "#/repos"; });
  }

  return (
    <form className="page" onSubmit={save}>
      <h1>{current ? current.repo : "リポジトリを追加"}</h1>
      <div className="stack">
        <label className="field">リポジトリ (owner/name)
          <input type="text" value={f.repo} onChange={set("repo")} placeholder="owner/name" required />
        </label>
        <label className="field">クローンしたフォルダ
          <input type="text" value={f.path} onChange={set("path")} placeholder="~/dev/name" required />
        </label>
        <label className="field">ベースブランチ
          <input type="text" value={f.baseBranch} onChange={set("baseBranch")} placeholder={d.baseBranch} />
        </label>
        <label className="field">セットアップのコマンド (省略可)
          <input type="text" value={f.setup} onChange={set("setup")} placeholder="npm ci" />
        </label>
        <label className="field">検証のコマンド
          <input type="text" value={f.verify} onChange={set("verify")} placeholder="npm test" required />
        </label>
        <label className="field">方針の確認
          <select value={f.approval} onChange={set("approval")}>
            <option value="">既定 ({APPROVAL[d.approval]})</option>
            {Object.entries(APPROVAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="field">変更するとpushせずに止めるパス (1行に1つ)
          <textarea rows={3} value={f.protectedPaths} onChange={set("protectedPaths")} placeholder={d.protectedPaths.join("\n")} />
        </label>
        <label className="field">検証に失敗したときの修正の上限回数
          <input type="number" min={0} step={1} value={f.maxFixAttempts} onChange={set("maxFixAttempts")} placeholder={String(d.maxFixAttempts)} />
        </label>
        <p className="muted"><code>setup</code> と <code>verify</code> は、ジョブの実行時にそのまま実行されます。空にした項目は既定値になります。</p>
        {error && (
          <div className="notice failed" role="alert">
            <p className="pre">{error}</p>
            <button type="button" onClick={onReload}>設定を読み直す</button>
          </div>
        )}
        {saved && !error && <p className="muted" role="status">保存しました。</p>}
        <div className="actions">
          <button type="submit" className="primary" disabled={busy}>{busy ? "保存しています…" : "保存"}</button>
          {current && <button type="button" className="danger" onClick={remove} disabled={busy}>登録を解除</button>}
        </div>
      </div>
    </form>
  );
}
