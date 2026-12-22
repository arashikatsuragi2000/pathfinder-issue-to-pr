# AGENTS.md

このリポジトリで作業するAIコーディングエージェント向けの案内。`CLAUDE.md`はこのファイルを読み込むだけなので、内容はここに書く。

GitHub IssueのURLを受け取り、ローカルの`claude`に調査と実装をさせ、検証に通ったものをDraft PRにするツール。CLIとWeb UIがある。コード内のコメント、画面の文言、テスト名、コミットメッセージは日本語で書く。

## コマンド

```sh
npm test                                                      # 全テスト
npx tsx --test test/server.test.ts                            # 1ファイルだけ
npx tsx --test --test-name-pattern='未登録' test/job.test.ts   # 名前で1件だけ
npm run typecheck                                             # ルート(src, test)と web/ の両方
npm run build:ui                                              # 画面だけを dist/ui にビルド
npm run build                                                 # 画面 + dist/ へのコンパイル
npm run web                                                   # 画面をビルドして http://localhost:4580 で起動
npm run dev -- <IssueのURL> --dry-run                          # CLI。コミットまで
```

- 画面の開発は`npm run dev:server`と`npm run dev:ui`を別々の端末で起動し、http://localhost:5173 を開く(`/api`は4580へ転送)。
- `npm run web`のサーバーは`dist/ui`を配信する。`web/`の変更は`npm run build:ui`とブラウザの再読み込みで反映され、`src/`の変更はサーバーの再起動が必要。再起動すると実行中のジョブも止まる。
- `PATHFINDER_HOME`で設定とジョブの置き場所(既定は`~/.pathfinder-issue-to-pr`)を変えられる。動作確認では一時フォルダを指定し、本物の設定を触らない。
- リンターはない。
- テストはmacOSの`sandbox-exec`を使うため、別のサンドボックスの中では失敗する。このリポジトリ自身をジョブの対象にするときに、`verify`へ`npm test`を指定できないのもこのため。

## 構成

`src/core/job.ts`の`runJob`が処理全体の流れを持つ: Issue取得 → worktree作成と`setup` → 調査(読み取りのみ) → 必要なら質問や承認 → 実装 → `verify`(失敗したら同じセッションで修正) → コミット → push → Draft PR。

- `src/core/`はUIにも外部サービスにも依存しない。外部とのやり取りは`src/core/types.ts`のインターフェース(`IssueSource`、`AgentRunner`、`WorkspaceProvider`、`Publisher`、`Interaction`)越しに行い、実装は`src/adapters/`に置く。インターフェースを変えたら`test/helpers.ts`の偽物も直す。
- `src/app.ts`の`createDeps`がCLIとWeb UIで共通の部品を組み立てる。両者の違いは`Interaction`(人への質問と承認)と`onEvent`(経過の表示)だけ。
- **経過はすべて`JobEvent`で表す。** `jobs/<ジョブID>/events.jsonl`への追記が唯一の記録で、履歴、画面の再接続、一覧の状態はすべてここから復元する。イベントの形を変えるときは、過去の記録も読めるようにする。
- `src/server/jobs.ts`の`JobManager`は、このサーバーが実行中のジョブだけをメモリに持つ(`active`)。CLIで実行したジョブや強制終了したジョブは履歴に出るが、操作はできない。
- 画面への経過の配信はServer-Sent Events。記録済みの分を流してから続きを流し、最後に`end`を送る。`JobManager.subscribe`は、読み込みと購読の登録を同期処理で行うことで取りこぼしを防いでいる。間に`await`を入れない。
- 設定(`config.yaml`)は使うたびに読み直す。画面からの変更は`changeRepos`(`src/core/config.ts`)が行い、コメントと他の設定を残し、版(本文のハッシュ)で競合を検出し、一時ファイルの置き換えで保存する。
- `web/`は`src/`の型と定数(`src/server/api.ts`、`src/core/types.ts`、`src/core/labels.ts`)を直接importする。ブラウザで動くため、Node.jsのAPIを使うモジュールからは型だけをimportする。
- 画面の状態はURLのハッシュ(`#/issues/…`、`#/history/…`、`#/repos/…`)で持つ。左の機能は`web/src/App.tsx`の`FEATURES`で定義する。計算だけの処理は`paneWidth.ts`や`repoFilter.ts`のように部品から分け、`test/`でテストする。

## 崩してはいけない安全上の制限

- 設定に登録したリポジトリだけを対象にする(`findRepo`)。
- `claude`にはコマンドを実行させない。使えるツールは`src/adapters/claude.ts`で読み取りと編集だけに絞っている。
- `setup`と`verify`は必ず`runSandboxed`で実行する。`verify`はlocalhost以外と通信できない。
- 検証の**前**にステージする。検証が生成したファイルをコミットに混ぜないため。`protectedPaths`の変更は、検証もpushもせずに止める。
- worktreeでのgit操作はフックとfsmonitorを無効にし、`GIT_DIR`を直接指定する(`src/adapters/worktree.ts`)。作業フォルダ内のファイルがフックとして実行されるのを防ぐため。
- 外部コマンドは`exec`(`src/adapters/exec.ts`)でシェルを介さずに呼ぶ。停止と時間切れで子孫プロセスまで終了させるため。
- Issueの本文やコマンドの出力は信頼できない入力として扱う。プロンプトでは資料として区切り、端末表示では制御文字を除き、PR本文では`@`のメンションを無効にし、画面では`https://github.com/`で始まるURLだけをリンクにする。
- Web UIは127.0.0.1だけで待ち受け、すべてのリクエストを`src/server/http.ts`の`guard`(Host、Origin、JSON)に通す。Content-Security-Policyは`default-src 'self'`なので、HTMLのインラインスタイルやインラインスクリプトは使えない。
