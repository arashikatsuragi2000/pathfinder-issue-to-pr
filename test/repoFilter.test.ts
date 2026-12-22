import assert from "node:assert/strict";
import { test } from "node:test";
import { inRepo, repoOfUrl } from "../web/src/repoFilter.js";

test("IssueのURLからリポジトリを判定する(大文字と小文字は区別しない)", () => {
  assert.equal(repoOfUrl("https://github.com/Foo/Bar/issues/12"), "foo/bar");
  assert.equal(repoOfUrl("not a url"), undefined);
  assert.equal(inRepo("https://github.com/Foo/Bar/issues/12", "foo/BAR"), true);
  assert.equal(inRepo("https://github.com/foo/baz/issues/12", "foo/bar"), false);
});

test("「すべて」では判定できないURLも含め、すべて対象にする", () => {
  assert.equal(inRepo("https://github.com/foo/bar/issues/1", ""), true);
  assert.equal(inRepo("broken", ""), true);
  assert.equal(inRepo("broken", "foo/bar"), false);
});
