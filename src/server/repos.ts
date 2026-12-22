import { checkRepoDir } from "../adapters/worktree.js";
import {
  ConfigConflictError, REPO_DEFAULTS, changeRepos, configFile, explicitKeys, parseConfig, parseRepo, readConfigFile,
  type RepoChange,
} from "../core/config.js";
import type { ConfigInfo } from "./api.js";
import { HttpError } from "./jobs.js";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 画面からのリポジトリの登録・編集・登録解除。保存先は config.yaml */
export class RepoStore {
  constructor(private readonly file: () => string = configFile) {}

  /** 設定ファイルがまだなければ、登録は0件として返す */
  info(): ConfigInfo {
    const { text, version } = readConfigFile(this.file());
    const explicit = version ? explicitKeys(text) : [];
    const repos = version ? parseConfig(text).repos.map((r, i) => ({ ...r, explicit: explicit[i] ?? [] })) : [];
    return { version, repos, defaults: { ...REPO_DEFAULTS, protectedPaths: [...REPO_DEFAULTS.protectedPaths] } };
  }

  async change(version: string, change: RepoChange): Promise<ConfigInfo> {
    try {
      // フォルダの確認は時間がかかるので、版の確認と保存(同期処理)の前に済ませる
      if (change.type !== "remove") await checkRepoDir(parseRepo(change.repo));
      changeRepos(change, version, this.file());
      return this.info();
    } catch (e) {
      throw new HttpError(e instanceof ConfigConflictError ? 409 : 400, message(e));
    }
  }
}
