#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createDeps, defaultJobsDir } from "./app.js";
import { loadConfig } from "./core/config.js";
import { createWebServer } from "./server/http.js";
import { JobManager } from "./server/jobs.js";

const { values } = parseArgs({ options: { port: { type: "string", default: "4580" } } });
const port = Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`ポート番号が正しくありません: ${values.port}`);
  process.exit(2);
}

const jobs = new JobManager(defaultJobsDir(), createDeps);
const server = createWebServer({
  jobs,
  config: () => ({ repos: loadConfig().repos.map(({ repo, approval, verify }) => ({ repo, approval, verify })) }),
  // src/web.ts と dist/web.js のどちらから見ても同じ場所になる
  uiDir: fileURLToPath(new URL("../dist/ui", import.meta.url)),
});
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `ポート${port}は使用中です。--port で変更してください。` : e.message);
  process.exit(1);
});
// 同じMacの中からだけ接続できるようにする
server.listen(port, "127.0.0.1", () => console.log(`http://localhost:${port} で起動しました (Ctrl+Cで終了)`));

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  console.log("実行中のジョブを停止しています…");
  server.close();
  await jobs.stopAll();
  server.closeAllConnections();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
