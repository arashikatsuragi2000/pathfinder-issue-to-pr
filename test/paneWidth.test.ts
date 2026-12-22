import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_WIDTHS, MAX_WIDTHS, MIN_WIDTHS, RIGHT_MIN, displayWidths, maxWidth, parseStored, resetWidth, setWidth,
} from "../web/src/paneWidth.js";

test("初期の幅は今までの固定値と同じ", () => {
  assert.deepEqual(DEFAULT_WIDTHS, { left: 168, mid: 320 });
});

test("最小幅と最大幅の範囲に収める", () => {
  assert.deepEqual(displayWidths({ left: 10, mid: 9999 }, 3000), { left: MIN_WIDTHS.left, mid: MAX_WIDTHS.mid });
  assert.deepEqual(setWidth(DEFAULT_WIDTHS, "left", 0, 3000), { left: MIN_WIDTHS.left, mid: 320 });
  assert.deepEqual(setWidth(DEFAULT_WIDTHS, "mid", 5000, 3000), { left: 168, mid: MAX_WIDTHS.mid });
  assert.deepEqual(setWidth(DEFAULT_WIDTHS, "mid", 400.4, 3000), { left: 168, mid: 400 });
});

test("ウィンドウが狭いと、右の最低幅を残すように表示を縮め、保存した幅は変えない", () => {
  const saved = { left: 300, mid: 500 };
  const narrow = displayWidths(saved, 1000);
  assert.equal(narrow.left + narrow.mid, 1000 - RIGHT_MIN);
  assert.equal(narrow.left, 300);
  assert.deepEqual(saved, { left: 300, mid: 500 });
  // 広げると元に戻る
  assert.deepEqual(displayWidths(saved, 3000), saved);
});

test("とても狭いときも、それぞれの最小幅より小さくしない", () => {
  assert.deepEqual(displayWidths({ left: 300, mid: 500 }, 400), MIN_WIDTHS);
  assert.deepEqual(displayWidths({ left: 300, mid: 500 }, NaN), { left: 300, mid: 500 });
});

test("ウィンドウ幅による上限を超えて広げられない", () => {
  const shown = displayWidths(DEFAULT_WIDTHS, 1000);
  assert.equal(maxWidth("mid", shown, 1000), 1000 - RIGHT_MIN - 168);
  assert.equal(setWidth(DEFAULT_WIDTHS, "mid", 600, 1000).mid, 1000 - RIGHT_MIN - 168);
  // 上限が最小幅を下回るほど狭くても、最小幅は保つ
  assert.equal(maxWidth("left", MIN_WIDTHS, 400), MIN_WIDTHS.left);
});

test("縮んでいる間に片方を動かしても、もう一方の保存した幅は変わらない", () => {
  const saved = { left: 300, mid: 500 };
  const next = setWidth(saved, "left", 200, 1000);
  assert.deepEqual(next, { left: 200, mid: 500 });
});

test("保存された値が不正なら初期の幅を使う", () => {
  for (const raw of [null, "", "abc", "null", "[]", "5", '{"left":"x","mid":null}', '{"left":-1,"mid":99999}', '{"left":1e999}']) {
    assert.deepEqual(parseStored(raw), DEFAULT_WIDTHS, String(raw));
  }
  assert.deepEqual(parseStored('{"left":200,"mid":999999}'), { left: 200, mid: 320 });
  assert.deepEqual(parseStored('{"left":200,"mid":400}'), { left: 200, mid: 400 });
});

test("初期の幅に戻すのは指定した領域だけ", () => {
  assert.deepEqual(resetWidth({ left: 200, mid: 400 }, "left"), { left: 168, mid: 400 });
  assert.deepEqual(resetWidth({ left: 200, mid: 400 }, "mid"), { left: 200, mid: 320 });
});
