import type { Stage } from "./types.js";

export const STAGE_LABEL: Record<Stage, string> = {
  accepted: "受付", preparing: "準備", investigating: "調査", waiting: "確認待ち", implementing: "実装",
  verifying: "検証", publishing: "PR作成", done: "完了", failed: "失敗", stopped: "停止",
};
