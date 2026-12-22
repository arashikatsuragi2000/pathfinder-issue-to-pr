import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { runJob } from "../src/core/job.js";
import { BROKEN, FIXED, URL_, deps, edit, fixture, git, plan } from "./helpers.js";

const signal = () => new AbortController().signal;
const branches = (origin: string) => git(origin, "branch", "--format=%(refname:short)").trim().split("\n");

test("IssueからDraft PRまで進み、作業フォルダを片付ける", async () => {
  const f = fixture();
  const x = deps(f, [plan(), edit({ "sum.js": FIXED })]);
  const r = await runJob(x.d, { url: URL_, signal: signal() });
  assert.equal(r.prUrl, "https://github.com/me/demo/pull/8");
  assert.deepEqual(x.requests.map((q) => q.access), ["read", "edit"]);
  const p = x.published[0];
  assert.match(p.body, /Closes #7/);
  assert.doesNotMatch(p.body, /@someone/, "メンションは無効化する");
  assert.equal(git(f.origin, "show", `${p.branch}:sum.js`), FIXED);
  assert.equal(existsSync(x.requests[0]!.cwd), false);
});

test("検証に失敗したら出力を渡して同じ会話で直す", async () => {
  const f = fixture();
  const x = deps(f, [plan(), edit({ "sum.js": BROKEN }), edit({ "sum.js": FIXED })]);
  await runJob(x.d, { url: URL_, signal: signal() });
  assert.match(x.requests[2]!.prompt, /失敗しました/);
  assert.equal(x.requests[2]!.sessionId, "s1");
});

test("上限まで直らなければpushしない", async () => {
  const f = fixture();
  const x = deps(f, [plan(), edit({ "sum.js": BROKEN }), edit({ "sum.js": BROKEN })], { maxFixAttempts: 1 });
  await assert.rejects(runJob(x.d, { url: URL_, signal: signal() }), /2回失敗/);
  assert.deepEqual(branches(f.origin), ["main"]);
  assert.equal(x.published.length, 0);
});

test("質問への回答を渡して調査を続ける", async () => {
  const f = fixture();
  const x = deps(f, [plan("needs_input", ["何を返す?"]), plan(), edit({ "sum.js": FIXED })]);
  await runJob(x.d, { url: URL_, signal: signal() });
  assert.match(x.requests[1]!.prompt, /0を返す/);
  assert.equal(x.requests[1]!.access, "read");
});

test("approval: neverでは、質問が必要なら中止する", async () => {
  const f = fixture();
  const x = deps(f, [plan("needs_input", ["何を返す?"])], { approval: "never" });
  await assert.rejects(runJob(x.d, { url: URL_, signal: signal() }), /確認が必要/);
});

test("保護対象の変更は、検証もpushもせずに止める", async () => {
  const f = fixture();
  const x = deps(f, [plan(), edit({ "sum.js": FIXED, ".github/workflows/x.yml": "on: push\n" })]);
  await assert.rejects(runJob(x.d, { url: URL_, signal: signal() }), /保護対象/);
  assert.equal(x.events.some((e) => e.type === "verify"), false);
  assert.deepEqual(branches(f.origin), ["main"]);
});

test("dry-runはコミットだけ行い、作業フォルダを残す", async () => {
  const f = fixture();
  const x = deps(f, [plan(), edit({ "sum.js": FIXED })]);
  const r = await runJob(x.d, { url: URL_, dryRun: true, signal: signal() });
  assert.match(git(r.workspace!, "log", "-1", "--format=%B"), /Refs #7/);
  assert.deepEqual(branches(f.origin), ["main"]);
});

test("検証が生成したファイルはコミットに含めない", async () => {
  const f = fixture();
  const x = deps(f, [plan(), edit({ "sum.js": FIXED })], { verify: "echo x > junk.txt" });
  const r = await runJob(x.d, { url: URL_, dryRun: true, signal: signal() });
  assert.equal(git(r.workspace!, "show", "--name-only", "--format=").trim(), "sum.js");
});

test("停止すると、実行中のコマンドを終わらせてstoppedになる", async () => {
  const f = fixture();
  const ac = new AbortController();
  const x = deps(f, [plan(), edit({ "sum.js": FIXED })], { verify: "sleep 30" });
  const onEvent = x.d.onEvent;
  x.d.onEvent = (e) => {
    onEvent(e);
    if (e.type === "stage" && e.stage === "verifying") setTimeout(() => ac.abort(), 200);
  };
  const start = Date.now();
  await assert.rejects(runJob(x.d, { url: URL_, signal: ac.signal }));
  assert.ok(Date.now() - start < 10_000);
  const last = x.events.at(-1)!;
  assert.equal(last.type === "stage" && last.stage, "stopped");
});

test("未登録のリポジトリは実行しない", async () => {
  const f = fixture();
  const x = deps(f, []);
  await assert.rejects(runJob(x.d, { url: "https://github.com/evil/x/issues/1", signal: signal() }), /登録されていない/);
});
