/** 左(機能)と真ん中(リスト)の幅の計算。画面の部品に依存しない。右は残りの幅を使う */
export type Pane = "left" | "mid";
export type Widths = Record<Pane, number>;

/** 初期の幅(今までの固定値と同じ) */
export const DEFAULT_WIDTHS: Widths = { left: 168, mid: 320 };
export const MIN_WIDTHS: Widths = { left: 140, mid: 220 };
export const MAX_WIDTHS: Widths = { left: 360, mid: 640 };
/** 右の領域に最低限残す幅 */
export const RIGHT_MIN = 360;
/** この幅以下では縦に並べ、境界も保存した幅も使わない(styles.css の @media と合わせる) */
export const STACK_MAX = 760;

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

/** 保存された文字列を読む。不正な項目は初期の幅にする */
export function parseStored(raw: string | null): Widths {
  let data: unknown;
  try { data = raw === null ? undefined : JSON.parse(raw); } catch { data = undefined; }
  const obj = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  const pick = (p: Pane) => {
    const v = obj[p];
    return typeof v === "number" && Number.isFinite(v) && v >= MIN_WIDTHS[p] && v <= MAX_WIDTHS[p]
      ? Math.round(v)
      : DEFAULT_WIDTHS[p];
  };
  return { left: pick("left"), mid: pick("mid") };
}

/** 表示する幅。ウィンドウが狭いときは縮めるが、保存した幅(引数)は書き換えない */
export function displayWidths(saved: Widths, viewport: number): Widths {
  const left = clamp(saved.left, MIN_WIDTHS.left, MAX_WIDTHS.left);
  const mid = clamp(saved.mid, MIN_WIDTHS.mid, MAX_WIDTHS.mid);
  if (!Number.isFinite(viewport)) return { left, mid };
  let over = left + mid - Math.max(viewport - RIGHT_MIN, 0);
  if (over <= 0) return { left, mid };
  // 先に真ん中、次に左を、それぞれの最小幅まで縮める
  const newMid = Math.max(mid - over, MIN_WIDTHS.mid);
  over -= mid - newMid;
  const newLeft = Math.max(left - over, MIN_WIDTHS.left);
  return { left: newLeft, mid: newMid };
}

/** いま動かせる上限。もう一方の表示幅と、右の最低幅から決まる */
export function maxWidth(pane: Pane, shown: Widths, viewport: number): number {
  const other = pane === "left" ? shown.mid : shown.left;
  const room = Number.isFinite(viewport) ? viewport - RIGHT_MIN - other : Infinity;
  return Math.max(MIN_WIDTHS[pane], Math.min(MAX_WIDTHS[pane], room));
}

/** 片方の幅を value にした、新しい保存用の幅。もう一方は変えない */
export function setWidth(saved: Widths, pane: Pane, value: number, viewport: number): Widths {
  const max = maxWidth(pane, displayWidths(saved, viewport), viewport);
  return { ...saved, [pane]: Math.round(clamp(value, MIN_WIDTHS[pane], max)) };
}

/** 領域を初期の幅に戻す */
export function resetWidth(saved: Widths, pane: Pane): Widths {
  return { ...saved, [pane]: DEFAULT_WIDTHS[pane] };
}
