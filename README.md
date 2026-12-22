# pathfinder-issue-to-pr

GitHub IssueのURLを渡すと、ローカルの`claude`が調査と実装を行い、検証に通ったものをDraft PRにするツールです。現在はCLIのみで、Web UIはこの上に載せる予定です。

## 準備
必要なもの: macOS、Node.js 20以上、git、ログイン済みの`gh`と`claude`

```sh
npm install
mkdir -p ~/.pathfinder-issue-to-pr
cp config.example.yaml ~/.pathfinder-issue-to-pr/config.yaml   # 対象リポジトリを書く
```

## 使い方
```sh
npm run dev -- https://github.com/owner/name/issues/123 --dry-run  # コミットまで
npm run dev -- https://github.com/owner/name/issues/123            # Draft PRまで
```

経過は`~/.pathfinder-issue-to-pr/jobs/<ジョブID>/events.jsonl`に残ります。失敗、停止、dry-runのときは作業フォルダも残るので、`cd <作業フォルダ> && claude --resume <セッションID>`で引き継げます。不要になったら、対象リポジトリで`git worktree remove --force <作業フォルダ>`を実行します。

## 構成
- `src/core/`: ジョブの進行、設定、プロンプト。UIや外部サービスに依存しない
- `src/adapters/`: GitHub、Claude CLI、git worktree、サンドボックスの実装
- `src/cli.ts`: 部品の組み立てと端末表示

差し替えられる境界は`src/core/types.ts`の`IssueSource`、`AgentRunner`、`WorkspaceProvider`、`Publisher`、`Interaction`です。

## 安全のための制限
- 設定に登録したリポジトリだけを対象にする
- Claudeはコマンドを実行できず、作業フォルダ内のファイルだけを扱う
- `setup`と`verify`はmacOSのサンドボックスで動く。書き込みは作業フォルダと専用の一時領域のみ、環境変数は最小限。`verify`はlocalhost以外と通信できない
- `protectedPaths`(既定は`.github/`)が変更されたら、pushせずに止める
- コミットとpushでは、対象リポジトリのGitフックを実行しない(Git LFSのpushも未対応)

サンドボックスは完全な隔離ではありません。主な認証情報の場所は読めないようにしていますが、それ以外のファイルは読めます。また`setup`は外部と通信できます。

## 開発
```sh
npm test
npm run typecheck
```
