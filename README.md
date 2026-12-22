# pathfinder-issue-to-pr

GitHub IssueのURLを渡すと、ローカルの`claude`が調査と実装を行い、検証に通ったものをDraft PRにするツールです。Web UIとCLIのどちらからでも使えます。

## 準備
必要なもの: macOS、Node.js 20以上、git、ログイン済みの`gh`と`claude`

```sh
npm install
mkdir -p ~/.pathfinder-issue-to-pr
cp config.example.yaml ~/.pathfinder-issue-to-pr/config.yaml   # 対象リポジトリを書く
```

## 使い方
### Web UI
```sh
npm run web   # 画面をビルドして http://localhost:4580 で起動
```

画面は左から「機能」「リスト」「詳細」の3領域です。左の領域は上から、リポジトリの選択、Issueリスト、履歴の順に並びます。「Issueリスト」には、登録したリポジトリの未完了Issueが自動で表示されます(1分ごとに更新、最大100件)。Issueを選んで詳細の「開始する」を押すと、経過の確認、質問への回答、方針の承認、停止を画面から行えます。「リポジトリ」では、対象リポジトリの登録、編集、登録解除を画面から行えます。保存先は`config.yaml`で、コメントと`repos`以外の設定は残ります。設定ファイルがなくても、最初の1件を登録すれば作られます。保存した内容は、再起動せずにIssueリストへ反映され、実行中のジョブには影響しません。`path`は、`origin`が`repo`と一致するGitリポジトリである必要があります。登録解除は設定から外すだけで、クローンしたフォルダは削除しません。画面を開いた後に`config.yaml`が別の方法で変更されていたら、上書きせずに知らせます。`config.yaml`を直接編集する方法も引き続き使えます。左の領域の一番上にあるリポジトリの選択で、履歴とIssueリストの両方を、選んだリポジトリだけに絞り込めます(「すべて」で全リポジトリ。選択はブラウザに保存され、登録を解除すると「すべて」に戻ります)。確認待ちの件数は、選択に関係なく全リポジトリ分を数えます。ポートは`npm run web -- --port 5000`のように変えられます。サーバーを終了すると、実行中のジョブも停止します。CLIで実行したジョブも履歴に出ますが、画面からは操作できません。

### CLI
```sh
npm run dev -- https://github.com/owner/name/issues/123 --dry-run  # コミットまで
npm run dev -- https://github.com/owner/name/issues/123            # Draft PRまで
```

経過は`~/.pathfinder-issue-to-pr/jobs/<ジョブID>/events.jsonl`に残ります。失敗、停止、dry-runのときは作業フォルダも残るので、`cd <作業フォルダ> && claude --resume <セッションID>`で引き継げます。不要になったら、対象リポジトリで`git worktree remove --force <作業フォルダ>`を実行します。

## 構成
- `src/core/`: ジョブの進行、設定、プロンプト。UIや外部サービスに依存しない
- `src/adapters/`: GitHub、Claude CLI、git worktree、サンドボックスの実装
- `src/app.ts`: CLIとWeb UIで共通の部品の組み立てと、イベントの記録
- `src/cli.ts`: CLIの端末表示
- `src/web.ts`、`src/server/`: Web UI用のローカルサーバー
- `web/`: 画面(React + Vite)

差し替えられる境界は`src/core/types.ts`の`IssueSource`、`AgentRunner`、`WorkspaceProvider`、`Publisher`、`Interaction`です。

## 安全のための制限
- 設定に登録したリポジトリだけを対象にする
- Claudeはコマンドを実行できず、作業フォルダ内のファイルだけを扱う
- `setup`と`verify`はmacOSのサンドボックスで動く。書き込みは作業フォルダと専用の一時領域のみ、環境変数は最小限。`verify`はlocalhost以外と通信できない
- `protectedPaths`(既定は`.github/`)が変更されたら、pushせずに止める
- Web UIのサーバーは127.0.0.1だけで待ち受け、別サイトからの操作を拒否する。ログイン機能はないため、外部に公開しない
- コミットとpushでは、対象リポジトリのGitフックを実行しない(Git LFSのpushも未対応)

サンドボックスは完全な隔離ではありません。主な認証情報の場所は読めないようにしていますが、それ以外のファイルは読めます。また`setup`は外部と通信できます。

## 画面の幅
左と真ん中の幅は、領域の境界をドラッグして変えられます。境界にフォーカスして左右の矢印キー(Shiftで大きく)でも変えられ、ダブルクリックで初期の幅に戻ります。変えた幅はブラウザ(localStorage)に保存されます。ウィンドウが狭いときは表示だけ縮め、保存した幅は変えません。幅が760px以下の縦並びの画面では、境界は表示せず保存した幅も使いません。

## 開発
```sh
npm test
npm run typecheck
```

画面を編集するときは、`npm run dev:server`と`npm run dev:ui`を別々の端末で起動し、http://localhost:5173 を開きます。画面の変更はすぐに反映されます。
