import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { GitHubIssueSource } from "../src/adapters/github.js";
import { runSandboxed } from "../src/adapters/sandbox.js";
import { GitWorktreeProvider } from "../src/adapters/worktree.js";
import { parseConfig } from "../src/core/config.js";
import { fixture } from "./helpers.js";

test("Issue URLだけを受け付ける", () => {
  const s = new GitHubIssueSource();
  assert.deepEqual(s.parse("https://github.com/a/b.c/issues/12#issuecomment-1"),
    { repo: "a/b.c", number: 12, url: "https://github.com/a/b.c/issues/12" });
  for (const u of ["https://github.com/a/b/pull/1", "https://github.com.evil.com/a/b/issues/1", "--help"]) {
    assert.throws(() => s.parse(u));
  }
});

test("設定の誤字を見逃さない", () => {
  assert.throws(() => parseConfig("repos:\n  - {repo: a/b, path: /x, verify: t, aproval: never}"), /aproval/);
});

test("originが設定と違えば中止する", async () => {
  const f = fixture();
  const repo = parseConfig(JSON.stringify({ repos: [{ repo: "me/demo", path: f.repo, verify: "true" }] })).repos[0]!;
  await assert.rejects(
    new GitWorktreeProvider({ commandTimeoutMs: 1000 }).create(
      repo, { repo: "me/demo", number: 1, url: "" }, join(f.root, "job"), new AbortController().signal),
    /一致しません/);
});

test("サンドボックス: 外への書き込み、秘密情報、外部通信を遮断する", async () => {
  const f = fixture();
  const worktree = join(f.root, "wt"), scratch = join(f.root, "scratch");
  mkdirSync(worktree);
  writeFileSync(join(worktree, ".git"), "original");
  process.env.PATHFINDER_TEST_SECRET = "leak";
  const run = (cmd: string, network = false) =>
    runSandboxed(cmd, { worktree, scratch, network, timeoutMs: 20_000, signal: new AbortController().signal });

  assert.equal((await run("echo ok > in.txt && echo ok > $TMPDIR/t && echo ok > ~/h")).ok, true);
  assert.equal((await run(`echo x > '${join(f.root, "out.txt")}'`)).ok, false);
  assert.equal(existsSync(join(f.root, "out.txt")), false);
  assert.equal((await run("echo x > .git")).ok, false);
  assert.equal((await run("rm .git; mv .git y")).ok, false);
  assert.equal(readFileSync(join(worktree, ".git"), "utf8"), "original");
  if (existsSync(join(homedir(), ".claude"))) assert.equal((await run(`ls '${homedir()}/.claude'`)).ok, false);
  assert.doesNotMatch((await run("env")).output, /leak/);
  assert.equal((await run("curl -sS -m 5 https://example.com")).ok, false);
  const local = `node -e 'const s=require("http").createServer((q,r)=>r.end("hi")).listen(0,"127.0.0.1",async()=>{const t=await(await fetch("http://127.0.0.1:"+s.address().port)).text();s.close();process.exit(t==="hi"?0:1)})'`;
  const r = await run(local);
  assert.equal(r.ok, true, r.output);
});
