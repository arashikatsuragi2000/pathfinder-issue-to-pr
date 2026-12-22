import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

const RepoSchema = z.strictObject({
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, "owner/name の形式で指定してください"),
  path: z.string().transform((p) => resolve(p.replace(/^~(?=\/|$)/, homedir()))),
  baseBranch: z.string().regex(/^[\w./][\w./-]*$/).default("main"),
  setup: z.string().optional(),
  verify: z.string().min(1),
  approval: z.enum(["always", "when-unclear", "never"]).default("when-unclear"),
  /** これらのパスへの変更を含む場合は、pushせずに止める */
  protectedPaths: z.array(z.string().min(1)).default([".github/"]),
  maxFixAttempts: z.number().int().min(0).default(2),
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
export type Config = z.infer<typeof ConfigSchema>;

export const appHome = () =>
  process.env.PATHFINDER_HOME ?? join(homedir(), ".pathfinder-issue-to-pr");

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

export function findRepo(config: Config, repo: string): RepoConfig {
  const found = config.repos.find((r) => r.repo.toLowerCase() === repo.toLowerCase());
  if (!found) throw new Error(`${repo} は設定ファイルに登録されていないため、実行しません。`);
  return found;
}
