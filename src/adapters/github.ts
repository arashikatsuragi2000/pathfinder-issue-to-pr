import { z } from "zod";
import type { Issue, IssueRef, IssueSource, Publisher } from "../core/types.js";
import { execOk } from "./exec.js";

const IssueSchema = z.object({
  url: z.string(),
  title: z.string(),
  body: z.string(),
  state: z.string(),
  comments: z.array(z.object({ author: z.object({ login: z.string() }).nullable(), body: z.string() })),
});

export class GitHubIssueSource implements IssueSource {
  parse(url: string): IssueRef {
    const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)\/?(?:[?#].*)?$/.exec(url.trim());
    if (!m) throw new Error(`GitHub IssueのURLではありません: ${url}`);
    return { repo: m[1]!, number: Number(m[2]), url: `https://github.com/${m[1]}/issues/${m[2]}` };
  }

  async fetch(ref: IssueRef, signal: AbortSignal): Promise<Issue> {
    const out = await execOk("gh", ["issue", "view", ref.url, "--json", "url,title,body,state,comments"], { signal, timeoutMs: 60_000 });
    const { url, ...d } = IssueSchema.parse(JSON.parse(out));
    // ghはPRの番号を渡しても応答するため、URLで見分ける
    if (!/\/issues\/\d+$/.test(url)) throw new Error(`#${ref.number} はIssueではありません: ${url}`);
    return { ...ref, ...d, comments: d.comments.map((c) => ({ author: c.author?.login ?? "不明", body: c.body })) };
  }
}

export class GitHubPublisher implements Publisher {
  async publish(req: Parameters<Publisher["publish"]>[0], signal: AbortSignal) {
    const out = await execOk("gh", [
      "pr", "create", "--draft", "--repo", req.repo.repo, "--base", req.repo.baseBranch,
      "--head", req.branch, "--title", req.title, "--body-file", "-",
    ], { input: req.body, signal, timeoutMs: 60_000 });
    const url = /https:\/\/\S+\/pull\/\d+/.exec(out)?.[0];
    if (!url) throw new Error(`PRのURLを取得できませんでした: ${out}`);
    return { url };
  }
}
