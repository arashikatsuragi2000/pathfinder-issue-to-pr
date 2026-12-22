import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { z } from "zod";
import { HttpError, type JobManager } from "./jobs.js";
import type { RepoStore } from "./repos.js";

const short = z.string().max(2_000);
const RepoBody = z.strictObject({
  repo: short, path: short, baseBranch: short.optional(), setup: short.optional(), verify: short,
  approval: z.enum(["always", "when-unclear", "never"]).optional(),
  protectedPaths: z.array(short).max(100).optional(),
  maxFixAttempts: z.number().optional(),
});
const version = z.string().max(100);
const AddSchema = z.strictObject({ version, repo: RepoBody });
const UpdateSchema = z.strictObject({ version, name: short, repo: RepoBody });
const RemoveSchema = z.strictObject({ version, name: short });

const StartSchema = z.strictObject({ url: z.string().min(1).max(2_000), dryRun: z.boolean().default(false) });
const text = z.string().trim().min(1).max(20_000);
const ReplySchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("approve") }),
  z.strictObject({ type: z.literal("revise"), text }),
  z.strictObject({ type: z.literal("answer"), answers: z.array(text).min(1).max(50) }),
]);

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2",
};
const MAX_BODY = 1_000_000;

export interface ServerOptions { jobs: JobManager; repos: RepoStore; uiDir: string }

export function createWebServer(o: ServerOptions): Server {
  return createServer((req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Content-Security-Policy", "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    handle(o, req, res).catch((e) => {
      if (res.headersSent) return res.destroy();
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      json(res, status, { error: e instanceof Error ? e.message : String(e) });
    });
  });
}

async function handle(o: ServerOptions, req: IncomingMessage, res: ServerResponse) {
  guard(req);
  const { pathname: path, searchParams } = new URL(req.url ?? "/", "http://localhost");
  const route = `${req.method} ${path}`;

  if (route === "GET /api/config") {
    try { return json(res, 200, o.repos.info()); } catch (e) { throw new HttpError(400, (e as Error).message); }
  }
  // 設定を変える操作。setupとverifyは実行されるコマンドなので、guard()の検査をそのまま適用する
  if (route === "POST /api/repos") {
    const b = await body(req, AddSchema);
    return json(res, 200, await o.repos.change(b.version, { type: "add", repo: b.repo }));
  }
  if (route === "POST /api/repos/update") {
    const b = await body(req, UpdateSchema);
    return json(res, 200, await o.repos.change(b.version, { type: "update", name: b.name, repo: b.repo }));
  }
  if (route === "POST /api/repos/remove") {
    const b = await body(req, RemoveSchema);
    return json(res, 200, await o.repos.change(b.version, { type: "remove", name: b.name }));
  }
  if (route === "GET /api/issues") {
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    return json(res, 200, await o.jobs.issues(searchParams.get("repo") ?? "", abort.signal));
  }
  if (route === "GET /api/jobs") return json(res, 200, o.jobs.list());
  if (route === "POST /api/jobs") {
    const b = await body(req, StartSchema);
    return json(res, 201, { id: o.jobs.start(b.url, b.dryRun) });
  }
  const m = /^(GET|POST) \/api\/jobs\/([\w-]+)\/(events|reply|stop)$/.exec(route);
  if (m) {
    const id = m[2]!, action = `${m[1]} ${m[3]}`;
    if (action === "GET events") return stream(o.jobs, id, req, res);
    if (action === "POST reply") {
      o.jobs.reply(id, await body(req, ReplySchema));
      return json(res, 200, {});
    }
    if (action === "POST stop") {
      await body(req, z.object({}));
      o.jobs.stop(id);
      return json(res, 200, {});
    }
  }
  if (path.startsWith("/api/")) throw new HttpError(404, "APIが見つかりません。");
  if (req.method !== "GET") throw new HttpError(405, "この操作はできません。");
  await serveFile(o.uiDir, path, res);
}

/** 閲覧中の別サイトから、このサーバーを操作されないようにする(DNSリバインディングとCSRF対策) */
function guard(req: IncomingMessage) {
  const host = req.headers.host ?? "";
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) throw new HttpError(403, "許可されていないHostです。");
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== `http://${host}`) throw new HttpError(403, "許可されていないOriginです。");
  if (req.method === "POST" && !/^application\/json\b/.test(req.headers["content-type"] ?? "")) {
    throw new HttpError(415, "JSONで送信してください。");
  }
}

async function body<T extends z.ZodType>(req: IncomingMessage, schema: T): Promise<z.infer<T>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new HttpError(413, "送信内容が大きすぎます。");
    chunks.push(c);
  }
  let value: unknown;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { throw new HttpError(400, "JSONを読めません。"); }
  const r = schema.safeParse(value);
  if (!r.success) throw new HttpError(400, `入力に誤りがあります:\n${z.prettifyError(r.error)}`);
  return r.data;
}

function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

/** Server-Sent Events。再接続時はLast-Event-IDの続きから送る。 */
function stream(jobs: JobManager, id: string, req: IncomingMessage, res: ServerResponse) {
  const last = Number(req.headers["last-event-id"] ?? -1);
  let index = 0;
  const open = () => {
    if (!res.headersSent) res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
  };
  const unsubscribe = jobs.subscribe(id, {
    event(e) {
      open();
      const i = index++;
      if (!(i <= last)) res.write(`id: ${i}\ndata: ${JSON.stringify(e)}\n\n`);
    },
    end() {
      open();
      res.end("event: end\ndata: {}\n\n");
    },
  });
  res.on("close", unsubscribe);
}

async function serveFile(uiDir: string, path: string, res: ServerResponse) {
  const root = resolve(uiDir);
  let file: string;
  try { file = resolve(join(root, decodeURIComponent(path === "/" ? "/index.html" : path))); } catch { throw new HttpError(400, "URLが正しくありません。"); }
  if (!file.startsWith(root + sep)) throw new HttpError(404, "見つかりません。");
  let data: Buffer;
  try { data = await readFile(file); } catch {
    throw new HttpError(404, path === "/" ? "画面がビルドされていません。npm run build:ui を実行してください。" : "見つかりません。");
  }
  res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache" });
  res.end(data);
}
