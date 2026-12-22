import { mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { CommandResult } from "../core/types.js";
import { exec } from "./exec.js";

const q = (p: string) => `"${p.replace(/[\\"]/g, "\\$&")}"`;
const SECRET_DIRS = [
  ".ssh", ".aws", ".gnupg", ".kube", ".docker", ".azure", ".claude", ".claude.json", ".netrc", ".npmrc",
  ".git-credentials", ".config/gh", ".config/gcloud", "Library/Keychains", "Library/Application Support",
  "Library/Cookies", "Library/Safari", "Library/Messages", "Library/Mail",
];

export function sandboxProfile(worktree: string, scratch: string, network: boolean): string {
  const home = realpathSync(homedir());
  return `(version 1)
(allow default)
(deny file-write*)
(allow file-write* (subpath ${q(worktree)}) (subpath ${q(scratch)}) (literal "/dev/null") (literal "/dev/tty") (subpath "/dev/fd"))
(deny file-write* (literal ${q(join(worktree, ".git"))}))
(deny file-read* ${SECRET_DIRS.map((d) => `(subpath ${q(join(home, d))})`).join(" ")})
(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc"))
(deny appleevent-send)
(deny process-exec (literal "/usr/bin/open") (literal "/usr/bin/osascript") (literal "/bin/launchctl"))
${network ? "" : `(deny network*)
(allow network* (local ip "localhost:*"))
(allow network-outbound (remote ip "localhost:*"))`}
`;
}

/** リポジトリのコマンドをmacOSのサンドボックス内で実行する。環境変数は必要最小限だけ渡す。 */
export async function runSandboxed(
  command: string,
  o: { worktree: string; scratch: string; network: boolean; timeoutMs: number; signal: AbortSignal },
): Promise<CommandResult> {
  if (process.platform !== "darwin") throw new Error("サンドボックスは現在macOSのみ対応しています。");
  const home = join(o.scratch, "home"), tmp = join(o.scratch, "tmp");
  mkdirSync(home, { recursive: true });
  mkdirSync(tmp, { recursive: true });
  const profile = sandboxProfile(realpathSync(o.worktree), realpathSync(o.scratch), o.network);
  const r = await exec("/usr/bin/sandbox-exec", ["-p", profile, "/bin/bash", "-c", command], {
    cwd: o.worktree, signal: o.signal, timeoutMs: o.timeoutMs,
    env: { PATH: process.env.PATH, LANG: process.env.LANG ?? "en_US.UTF-8", HOME: home, TMPDIR: tmp, CI: "1" },
  });
  return { ok: r.code === 0 && !r.timedOut, output: r.timedOut ? `${r.tail}\n(時間切れ)` : r.tail };
}
