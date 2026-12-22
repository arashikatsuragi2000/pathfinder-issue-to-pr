import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { JobEvent } from "../src/core/types.js";
import { createWebServer } from "../src/server/http.js";
import { JobManager } from "../src/server/jobs.js";
import { RepoStore } from "../src/server/repos.js";
import { FIXED, URL_, deps, edit, fixture, git, plan, type Step } from "./helpers.js";

async function serve(t: TestContext, steps: Step[], repoOptions: object = {}) {
  const f = fixture();
  const x = deps(f, steps, repoOptions);
  const jobs = new JobManager(x.d.jobsDir, () => x.d);
  const uiDir = join(f.root, "ui");
  mkdirSync(uiDir);
  writeFileSync(join(uiDir, "index.html"), "<p>ui</p>");
  writeFileSync(join(f.root, "secret.txt"), "secret");
  const file = join(f.root, "home", "config.yaml");
  const server = createWebServer({ jobs, repos: new RepoStore(() => file), uiDir });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => { await jobs.stopAll(); server.closeAllConnections(); server.close(); });
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(base + path, {
      method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json() as any };
  };
  return { ...x, base, port, post, root: f.root, file };
}

/** originがGitHubのURLになっているGitリポジトリを作る */
function gitRepo(root: string, name: string, slug: string) {
  const dir = join(root, name);
  mkdirSync(dir);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "remote", "add", "origin", `https://github.com/${slug}.git`);
  return dir;
}

/** 終了までイベントを読む。onEventで途中の操作を挟める */
async function follow(url: string, onEvent: (e: JobEvent) => unknown = () => {}, headers: Record<string, string> = {}) {
  const res = await fetch(url, { headers });
  assert.equal(res.status, 200);
  const events: JobEvent[] = [];
  let buf = "";
  for await (const chunk of res.body!.pipeThrough(new TextDecoderStream())) {
    buf += chunk;
    for (let i; (i = buf.indexOf("\n\n")) >= 0; buf = buf.slice(i + 2)) {
      const block = buf.slice(0, i);
      if (block.startsWith("event: end")) return events;
      const e = JSON.parse(/^data: (.*)$/m.exec(block)![1]!) as JobEvent;
      events.push(e);
      await onEvent(e);
    }
  }
  throw new Error("endが届く前に切断された");
}
const isWaiting = (e: JobEvent) => e.type === "stage" && e.stage === "waiting";

test("画面から質問への回答と承認を行い、PRまで進める", async (t) => {
  const s = await serve(t, [plan("needs_input", ["何を返す?"]), plan(), edit({ "sum.js": FIXED })], { approval: "always" });
  const { status, body: { id } } = await s.post("/api/jobs", { url: URL_ });
  assert.equal(status, 201);
  assert.equal((await s.post("/api/jobs", { url: URL_ })).status, 409, "同じIssueは二重に実行しない");

  let waits = 0;
  const events = await follow(`${s.base}/api/jobs/${id}/events`, async (e) => {
    if (!isWaiting(e)) return;
    if (++waits === 1) {
      assert.equal((await s.post(`/api/jobs/${id}/reply`, { type: "approve" })).status, 409, "質問は承認で飛ばせない");
      assert.equal((await s.post(`/api/jobs/${id}/reply`, { type: "answer", answers: ["0を返す"] })).status, 200);
    } else {
      assert.equal((await s.post(`/api/jobs/${id}/reply`, { type: "approve" })).status, 200);
    }
  });
  assert.equal(waits, 2);
  assert.match(s.requests[1]!.prompt, /質問: 何を返す\?\n回答: 0を返す/);
  const last = events.at(-1)!;
  assert.equal(last.type === "stage" && last.stage, "done");

  const [job] = await (await fetch(`${s.base}/api/jobs`)).json() as any[];
  assert.deepEqual([job.id, job.url, job.stage, job.active, job.prUrl],
    [id, URL_, "done", false, "https://github.com/me/demo/pull/8"]);
  // 終了後も履歴から同じ内容を返し、再接続では続きだけを返す
  assert.deepEqual(await follow(`${s.base}/api/jobs/${id}/events`), events);
  assert.deepEqual(await follow(`${s.base}/api/jobs/${id}/events`, undefined, { "Last-Event-ID": "1" }), events.slice(2));
});

test("確認待ちのジョブを停止できる", async (t) => {
  const s = await serve(t, [plan()], { approval: "always" });
  const { body: { id } } = await s.post("/api/jobs", { url: URL_ });
  const events = await follow(`${s.base}/api/jobs/${id}/events`, async (e) => {
    if (isWaiting(e)) assert.equal((await s.post(`/api/jobs/${id}/stop`, {})).status, 200);
  });
  const last = events.at(-1)!;
  assert.equal(last.type === "stage" && last.stage, "stopped");
  assert.equal((await s.post(`/api/jobs/${id}/stop`, {})).status, 409);
});

test("不正なURLと未登録のリポジトリは、ジョブを作らずに断る", async (t) => {
  const s = await serve(t, []);
  assert.equal((await s.post("/api/jobs", { url: "https://example.com" })).status, 400);
  assert.match((await s.post("/api/jobs", { url: "https://github.com/evil/x/issues/1" })).body.error, /登録されていない/);
  assert.deepEqual(await (await fetch(`${s.base}/api/jobs`)).json(), []);
});

test("登録したリポジトリのIssueだけを一覧にする", async (t) => {
  const s = await serve(t, []);
  const get = async (repo: string) => {
    const r = await fetch(`${s.base}/api/issues?repo=${encodeURIComponent(repo)}`);
    return { status: r.status, body: await r.json() as any };
  };
  const ok = await get("me/demo");
  assert.deepEqual([ok.status, ok.body.issues[0].url, ok.body.truncated], [200, URL_, false]);
  assert.equal((await get("evil/x")).status, 400);
  s.d.source.list = async () => { throw new Error("gh失敗"); };
  const ng = await get("me/demo");
  assert.equal(ng.status, 502);
  assert.match(ng.body.error, /gh失敗/);
});

test("画面から登録・編集・登録解除でき、コメントと他の設定を残す", async (t) => {
  const s = await serve(t, []);
  const a = gitRepo(s.root, "a", "me/a"), b = gitRepo(s.root, "b", "me/b");
  const config = async () => (await (await fetch(`${s.base}/api/config`)).json()) as any;
  const text = () => readFileSync(s.file, "utf8");

  const empty = await config();
  assert.deepEqual([empty.version, empty.repos, empty.defaults.baseBranch], ["", [], "main"]);
  const first = await s.post("/api/repos", { version: "", repo: { repo: "me/a", path: a, verify: "npm test" } });
  assert.equal(first.status, 200, "設定ファイルがなくても、最初の1件で作られる");
  assert.deepEqual(first.body.repos.map((r: any) => [r.repo, r.baseBranch, r.approval]), [["me/a", "main", "when-unclear"]]);

  // 手で書いたコメントと、repos以外の設定
  writeFileSync(s.file, `# 手で書いたコメント\nmodel: opus\n${text()}`);
  const v1 = (await config()).version;
  const second = await s.post("/api/repos", { version: v1, repo: { repo: "me/b", path: b, verify: "make test", approval: "never" } });
  assert.equal(second.status, 200);
  assert.match(text(), /^# 手で書いたコメント\nmodel: opus\n/);
  assert.equal(second.body.repos.length, 2);

  // 拒否される場合は、ファイルを変えない
  const before = text(), v2 = second.body.version;
  const reject = async (path: string, body: object, status: number, error: RegExp) => {
    const r = await s.post(path, body);
    assert.equal(r.status, status);
    assert.match(r.body.error, error);
    assert.equal(text(), before);
  };
  const ok = { repo: "me/c", path: a, verify: "npm test" };
  await reject("/api/repos", { version: v2, repo: { ...ok, repo: "ME/A" } }, 409, /既に登録/);
  await reject("/api/repos", { version: v1, repo: { ...ok, repo: "me/a" } }, 409, /変更されています/);
  await reject("/api/repos", { version: v2, repo: ok }, 400, /一致しません/);
  await reject("/api/repos", { version: v2, repo: { ...ok, repo: "me/a", path: join(s.root, "none") } }, 400, /見つかりません/);
  await reject("/api/repos", { version: v2, repo: { ...ok, path: s.root } }, 400, /Gitリポジトリではありません/);
  await reject("/api/repos", { version: v2, repo: { ...ok, repo: "me/b", path: b, verify: "" } }, 400, /verify/);
  await reject("/api/repos/update", { version: v2, name: "me/a", repo: { repo: "me/b", path: a, verify: "x" } }, 400, /一致しません/);
  await reject("/api/repos/update", { version: v2, name: "me/zzz", repo: { repo: "me/a", path: a, verify: "x" } }, 400, /登録されていません/);

  const edited = await s.post("/api/repos/update", { version: v2, name: "me/a", repo: { repo: "me/a", path: a, verify: "npm run check", maxFixAttempts: 5 } });
  assert.equal(edited.status, 200);
  assert.match(text(), /^# 手で書いたコメント\nmodel: opus\n/);
  assert.deepEqual(edited.body.repos.map((r: any) => [r.repo, r.verify, r.maxFixAttempts]), [["me/a", "npm run check", 5], ["me/b", "make test", 2]]);

  const removed = await s.post("/api/repos/remove", { version: edited.body.version, name: "me/b" });
  assert.deepEqual(removed.body.repos.map((r: any) => r.repo), ["me/a"]);
  assert.match(text(), /model: opus/);
  assert.ok(existsSync(b), "登録解除でフォルダは消さない");
  const last = await s.post("/api/repos/remove", { version: removed.body.version, name: "me/a" });
  assert.equal(last.status, 400);
  assert.deepEqual((await config()).repos.map((r: any) => r.repo), ["me/a"]);
});

test("編集しても、設定ファイルに明示した項目は既定値と同じでも残り、書いていない項目は書き足さない", async (t) => {
  const s = await serve(t, []);
  const a = gitRepo(s.root, "a", "me/a");
  const config = async () => (await (await fetch(`${s.base}/api/config`)).json()) as any;
  const text = () => readFileSync(s.file, "utf8");
  mkdirSync(join(s.file, ".."), { recursive: true });
  writeFileSync(s.file, `repos:\n  - repo: me/a\n    path: ${a}\n    verify: npm test\n    baseBranch: main\n    protectedPaths: [".github/"]\n    maxFixAttempts: 4\n`);

  const info = await config();
  assert.deepEqual(info.repos[0].explicit, ["baseBranch", "protectedPaths", "maxFixAttempts"]);

  // 別の項目(verify)だけを編集する。フォームは明示された値をそのまま送り、空欄の項目は送らない
  const edited = await s.post("/api/repos/update", {
    version: info.version, name: "me/a",
    repo: { repo: "me/a", path: a, verify: "npm run check", baseBranch: "main", protectedPaths: [".github/"], maxFixAttempts: 4 },
  });
  assert.equal(edited.status, 200);
  assert.match(text(), /baseBranch: main/);
  assert.match(text(), /protectedPaths:\s*\n?\s*- \.github\//);
  assert.doesNotMatch(text(), /approval/, "書いていない項目は書き足さない");
  assert.deepEqual(edited.body.repos[0].explicit, ["baseBranch", "protectedPaths", "maxFixAttempts"]);

  // 欄を空にした項目は削除され、既定値に戻る
  const cleared = await s.post("/api/repos/update", {
    version: edited.body.version, name: "me/a",
    repo: { repo: "me/a", path: a, verify: "npm run check", baseBranch: "main", protectedPaths: [".github/"] },
  });
  assert.equal(cleared.status, 200);
  assert.doesNotMatch(text(), /maxFixAttempts/);
  assert.deepEqual([cleared.body.repos[0].maxFixAttempts, cleared.body.repos[0].explicit], [2, ["baseBranch", "protectedPaths"]]);
});

test("設定を変えるAPIにも、Host・Origin・JSONの検査を適用する", async (t) => {
  const s = await serve(t, []);
  const a = gitRepo(s.root, "a", "me/a");
  const body = { version: "", repo: { repo: "me/a", path: a, verify: "npm test" } };
  for (const path of ["/api/repos", "/api/repos/update", "/api/repos/remove"]) {
    assert.equal((await s.post(path, body, { Origin: "https://evil.example" })).status, 403);
    assert.equal((await s.post(path, body, { "Content-Type": "text/plain" })).status, 415);
  }
  const raw = await new Promise<number>((resolve, reject) => {
    httpRequest({ host: "127.0.0.1", port: s.port, path: "/api/repos", method: "POST", headers: { host: "evil.example", "content-type": "application/json" } },
      (r) => { r.resume(); resolve(r.statusCode!); }).on("error", reject).end(JSON.stringify(body));
  });
  assert.equal(raw, 403);
  assert.equal((await s.post("/api/repos", { ...body, extra: 1 })).status, 400, "未知の項目は断る");
  assert.equal(existsSync(s.file), false);
});

test("別サイトからの操作とフォルダ外の読み取りを断る", async (t) => {
  const s = await serve(t, []);
  assert.equal((await s.post("/api/jobs", { url: URL_ }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await s.post("/api/jobs", { url: URL_ }, { "Content-Type": "text/plain" })).status, 415);
  // fetchはHostとパスを正規化するため、低レベルのAPIで送る
  const raw = (path: string, host: string) => new Promise<number>((resolve, reject) => {
    httpRequest({ host: "127.0.0.1", port: s.port, path, headers: { host } }, (r) => { r.resume(); resolve(r.statusCode!); })
      .on("error", reject).end();
  });
  assert.equal(await raw("/api/jobs", "evil.example"), 403);
  assert.equal(await raw("/", "localhost"), 200);
  assert.equal(await raw("/..%2fsecret.txt", "localhost"), 404);
});
