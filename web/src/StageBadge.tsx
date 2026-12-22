import { STAGE_LABEL } from "../../src/core/labels.js";
import type { Stage } from "../../src/core/types.js";

export const isFinal = (s: Stage) => s === "done" || s === "failed" || s === "stopped";

export function StageBadge({ stage, active }: { stage: Stage; active: boolean }) {
  // 終わっていないのに、このサーバーが動かしていないジョブ(CLIで実行中か、強制終了)
  if (!active && !isFinal(stage)) return <span className="badge">{STAGE_LABEL[stage]}(管理外)</span>;
  const tone = isFinal(stage) || stage === "waiting" ? stage : "running";
  return <span className={`badge ${tone}`}>{STAGE_LABEL[stage]}</span>;
}
