import type { AgentRequest, AgentResult, AgentRunner } from "../core/types.js";
import { exec } from "./exec.js";

export interface ClaudeOptions { model?: string; timeoutMs: number; maxBudgetUsd?: number; command?: string }

/** ローカルのclaudeをヘッドレスで呼ぶ。--restrictedにより、コマンド実行と作業フォルダ外へのアクセスを禁止する。 */
export class ClaudeCliRunner implements AgentRunner {
  constructor(private readonly o: ClaudeOptions) {}

  async run(req: AgentRequest): Promise<AgentResult> {
    const edit = req.access === "edit";
    const args = [
      "-p", "--restricted", "--strict-mcp-config",
      "--tools", edit ? "Read,Grep,Glob,Edit,Write" : "Read,Grep,Glob",
      "--permission-mode", edit ? "acceptEdits" : "dontAsk",
      "--permission-prompts", "none",
      "--output-format", "stream-json", "--verbose",
      "--json-schema", JSON.stringify(req.schema),
    ];
    if (req.sessionId) args.push("--resume", req.sessionId);
    if (this.o.model) args.push("--model", this.o.model);
    if (this.o.maxBudgetUsd) args.push("--max-budget-usd", String(this.o.maxBudgetUsd));

    let result: any;
    const r = await exec(this.o.command ?? "claude", args, {
      cwd: req.cwd, input: req.prompt, signal: req.signal, timeoutMs: this.o.timeoutMs,
      onLine: (line) => {
        let m: any;
        try { m = JSON.parse(line); } catch { return; }
        if (m.type === "result") result = m;
        if (m.type !== "assistant") return;
        for (const b of m.message?.content ?? []) {
          if (b.type === "text" && b.text.trim()) req.onProgress(b.text.trim());
          if (b.type === "tool_use" && b.name !== "StructuredOutput") {
            const target = b.input?.file_path ?? b.input?.pattern ?? "";
            req.onProgress(`[${b.name}] ${String(target).replace(`${req.cwd}/`, "")}`);
          }
        }
      },
    });
    if (r.timedOut) throw new Error("Claudeの実行が時間切れになりました。");
    if (!result) throw new Error(`Claudeが結果を返しませんでした (${r.code}):\n${r.tail}`);
    if (result.is_error || result.subtype !== "success") {
      throw new Error(`Claudeの実行に失敗しました (${result.subtype}): ${result.result ?? result.errors?.join("\n") ?? ""}`);
    }
    if (result.structured_output === undefined) throw new Error("Claudeの結果に構造化出力がありません。");
    return { sessionId: result.session_id, output: result.structured_output, costUsd: result.total_cost_usd ?? 0 };
  }
}
