import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { JobEvent } from "../src/core/types.js";
import { createWebServer } from "../src/server/http.js";
import { JobManager } from "../src/server/jobs.js";
import { FIXED, URL_, deps, edit, fixture, plan, type Step } from "./helpers.js";

async function serve(t: TestContext, steps: Step[], repoOptions: object = {}) {
  const f = fixture();
  const x = deps(f, steps, repoOptions);
  const jobs = new JobManager(x.d.jobsDir, () => x.d);
  const uiDir = join(f.root, "ui");
  mkdirSync(uiDir);
  writeFileSync(join(uiDir, "index.html"), "<p>ui</p>");
  writeFileSync(join(f.root, "secret.txt"), "secret");
  const server = createWebServer({ jobs, config: () => ({ repos: [] }), uiDir });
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
  return { ...x, base, port, post };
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
