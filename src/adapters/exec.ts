import { spawn } from "node:child_process";

export interface ExecOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  input?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  onLine?: (line: string) => void;
}
export interface ExecResult { code: number | null; stdout: string; stderr: string; tail: string; timedOut: boolean }

const TAIL = 12_000;

/** シェルを介さずに実行する。停止と時間切れでは、子孫プロセスもまとめて終了させる。 */
export function exec(cmd: string, args: string[], o: ExecOptions = {}): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) return reject(o.signal.reason);
    const child = spawn(cmd, args, { cwd: o.cwd, env: o.env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "", stderr = "", tail = "", buf = "", timedOut = false;
    let killTimer: NodeJS.Timeout | undefined;
    const signalGroup = (s: NodeJS.Signals) => {
      try { if (child.pid) process.kill(-child.pid, s); } catch { /* 既に終了している */ }
    };
    const kill = () => {
      signalGroup("SIGTERM");
      killTimer ??= setTimeout(() => signalGroup("SIGKILL"), 5_000);
    };
    const timer = o.timeoutMs ? setTimeout(() => { timedOut = true; kill(); }, o.timeoutMs) : undefined;
    o.signal?.addEventListener("abort", kill, { once: true });
    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      o.signal?.removeEventListener("abort", kill);
    };

    child.stdout.setEncoding("utf8").on("data", (d: string) => {
      tail = (tail + d).slice(-TAIL);
      if (!o.onLine) { stdout += d; return; }
      buf += d;
      const lines = buf.split("\n");
      buf = lines.pop()!;
      lines.forEach(o.onLine);
    });
    child.stderr.setEncoding("utf8").on("data", (d: string) => {
      tail = (tail + d).slice(-TAIL);
      stderr = (stderr + d).slice(-TAIL);
    });
    child.stdin.on("error", () => { /* 相手が先に終了した場合。結果は終了コードで判断する */ });
    child.stdin.end(o.input ?? "");
    child.on("error", (e) => { cleanup(); reject(e); });
    child.on("close", (code) => {
      cleanup();
      if (buf) o.onLine?.(buf);
      if (o.signal?.aborted) reject(o.signal.reason);
      else resolve({ code, stdout, stderr, tail, timedOut });
    });
  });
}

export async function execOk(cmd: string, args: string[], o: ExecOptions = {}): Promise<string> {
  const r = await exec(cmd, args, o);
  if (r.timedOut) throw new Error(`${cmd} ${args[0]} が時間切れになりました。`);
  if (r.code !== 0) throw new Error(`${cmd} ${args[0]} が失敗しました (${r.code}):\n${r.stderr.trim()}`);
  return r.stdout;
}
