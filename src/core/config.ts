import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { isMap, isSeq, parse, parseDocument, type YAMLMap } from "yaml";
import { z } from "zod";

/** 省略できる項目の既定値 */
export const REPO_DEFAULTS = {
  baseBranch: "main",
  approval: "when-unclear",
  protectedPaths: [".github/"],
  maxFixAttempts: 2,
} as const;

export const resolvePath = (p: string) => resolve(p.replace(/^~(?=\/|$)/, homedir()));

const RepoSchema = z.strictObject({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, "owner/name の形式で指定してください"),
  path: z.string().transform(resolvePath),
  baseBranch: z.string().regex(/^[\w./][\w./-]*$/).default(REPO_DEFAULTS.baseBranch),
  setup: z.string().optional(),
  verify: z.string().min(1),
  approval: z.enum(["always", "when-unclear", "never"]).default(REPO_DEFAULTS.approval),
  /** これらのパスへの変更を含む場合は、pushせずに止める */
  protectedPaths: z.array(z.string().min(1)).default([...REPO_DEFAULTS.protectedPaths]),
  maxFixAttempts: z.number().int().min(0).default(REPO_DEFAULTS.maxFixAttempts),
});
const ConfigSchema = z.strictObject({
  model: z.string().optional(),
  agentTimeoutMinutes: z.number().positive().default(20),
  commandTimeoutMinutes: z.number().positive().default(15),
  /** Claude呼び出し1回あたりの上限(USD) */
  maxBudgetUsdPerRun: z.number().positive().optional(),
  repos: z.array(RepoSchema).min(1),
});
export type RepoConfig = z.infer<typeof RepoSchema>;
export type RepoInput = z.input<typeof RepoSchema>;
export type Config = z.infer<typeof ConfigSchema>;

export const appHome = () =>
  process.env.PATHFINDER_HOME ?? join(homedir(), ".pathfinder-issue-to-pr");
export const configFile = () => join(appHome(), "config.yaml");

/** repos の1件分だけを検証する */
export function parseRepo(input: unknown): RepoConfig {
  const r = RepoSchema.safeParse(input);
  if (!r.success) throw new Error(`入力に誤りがあります:\n${z.prettifyError(r.error)}`);
  return r.data;
}

export function parseConfig(text: string): Config {
  const r = ConfigSchema.safeParse(parse(text));
  if (!r.success) throw new Error(`設定ファイルに誤りがあります:\n${z.prettifyError(r.error)}`);
  return r.data;
}

export function loadConfig(file = join(appHome(), "config.yaml")): Config {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new Error(`設定ファイルを読めません: ${file}\nconfig.example.yaml をコピーして作成してください。`);
  }
  return parseConfig(text);
}

/** 設定ファイルの本文と版(本文のハッシュ)。ファイルがなければ本文も版も空 */
export function readConfigFile(file = configFile()): { text: string; version: string } {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw new Error(`設定ファイルを読めません: ${file}`);
  }
  return { text, version: text ? createHash("sha256").update(text).digest("hex") : "" };
}

/** 画面を開いた後に設定が変わっていた場合と、同じリポジトリの二重登録 */
export class ConfigConflictError extends Error {}

export type RepoChange =
  | { type: "add"; repo: RepoInput }
  | { type: "update"; name: string; repo: RepoInput }
  | { type: "remove"; name: string };

/** 省略すると既定値になる項目 */
export const DEFAULTED_KEYS = ["baseBranch", "approval", "protectedPaths", "maxFixAttempts"] as const;
export type DefaultedKey = (typeof DEFAULTED_KEYS)[number];

/** repos の各件について、設定ファイルに明示されている既定値つきの項目(repos と同じ順) */
export function explicitKeys(text: string): DefaultedKey[][] {
  const repos = parseDocument(text).get("repos");
  return isSeq(repos) ? repos.items.map((n) => (isMap(n) ? DEFAULTED_KEYS.filter((k) => n.has(k)) : [])) : [];
}

const REPO_KEYS = ["repo", "path", "baseBranch", "setup", "verify", "approval", "protectedPaths", "maxFixAttempts"] as const;

/**
 * repos だけを書き換える。コメントと repos 以外の設定は残す。
 * 検証に通らなければ保存せず、保存は一時ファイルを置き換える形で行う。戻り値は保存後の版。
 */
export function changeRepos(change: RepoChange, expectedVersion: string, file = configFile()): string {
  const { text, version } = readConfigFile(file);
  if (version !== expectedVersion) {
    throw new ConfigConflictError("設定ファイルが別の方法で変更されています。読み直してからやり直してください。");
  }
  const doc = parseDocument(text);
  if (doc.errors.length) throw new Error(`設定ファイルを読めません: ${doc.errors[0]!.message}`);

  const repos = doc.get("repos");
  const items: unknown[] = isSeq(repos) ? repos.items : [];
  const find = (name: string) => items.findIndex((n) => {
    const v = isMap(n) ? n.get("repo") : undefined;
    return typeof v === "string" && v.toLowerCase() === name.toLowerCase();
  });
  const duplicated = (name: string) => new ConfigConflictError(`${name} は既に登録されています。`);

  if (change.type === "add") {
    if (find(change.repo.repo) >= 0) throw duplicated(change.repo.repo);
    if (isSeq(repos)) repos.add(doc.createNode(change.repo));
    else doc.set("repos", doc.createNode([change.repo]));
  } else {
    const i = find(change.name);
    if (i < 0) throw new Error(`${change.name} は登録されていません。`);
    if (change.type === "remove") {
      if (items.length === 1) throw new Error("最後の1件は登録解除できません。設定には1件以上のリポジトリが必要です。");
      (repos as { items: unknown[] }).items.splice(i, 1);
    } else {
      if (find(change.repo.repo) >= 0 && find(change.repo.repo) !== i) throw duplicated(change.repo.repo);
      const node = items[i] as YAMLMap;
      const next: Record<string, unknown> = { ...change.repo };
      const oldPath = node.get("path");
      // 「~」を使った書き方は、パスが変わらない限りそのまま残す
      if (typeof oldPath === "string" && typeof next.path === "string" && resolvePath(oldPath) === resolvePath(next.path)) {
        next.path = oldPath;
      }
      for (const k of REPO_KEYS) {
        const v = next[k];
        if (v === undefined) node.delete(k);
        else node.set(k, Array.isArray(v) ? doc.createNode(v) : v);
      }
    }
  }

  const out = doc.toString({ lineWidth: 0 });
  parseConfig(out);

  const target = existsSync(file) ? realpathSync(file) : file;
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, out, { mode: 0o600 });
    if (existsSync(target)) chmodSync(tmp, statSync(target).mode & 0o777);
    renameSync(tmp, target);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
  return createHash("sha256").update(out).digest("hex");
}

export function findRepo(config: Config, repo: string): RepoConfig {
  const found = config.repos.find((r) => r.repo.toLowerCase() === repo.toLowerCase());
  if (!found) throw new Error(`${repo} は設定ファイルに登録されていないため、実行しません。`);
  return found;
}
