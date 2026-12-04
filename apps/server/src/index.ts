import { resolve } from "node:path";
import { createApp } from "./app";
import { containerGateway } from "./lib/localRequest";

const startTime = Date.now();
// 默认仍为 3000；同机并跑多个项目时可用 TOONFLOW_PORT 换端口，网页开发代理读同一个变量。
const realPort = Number(process.env.TOONFLOW_PORT) || 3000;
// 源码位于 apps/server/src，生产构建位于 build/server，均从文件位置定位根目录。
const fromSource = import.meta.path.endsWith(".ts");
const appDirectory = resolve(import.meta.dirname, fromSource ? "../../.." : "../..");
const dataDirectory = process.env.TOONFLOW_DATA_DIR ?? resolve(appDirectory, "data");
const app = await createApp({
  webRoot: resolve(appDirectory, "build/web"),
  dataDirectory,
  toolsRoot: resolve(appDirectory, "build/tools"),
  nodesRoot: resolve(appDirectory, "build/nodes"),
  // ACT: 暂不安装内置团队，随团队打包一同恢复。
  // agentsRoot: resolve(appDirectory, "build/agents"),
  skillsRoot: resolve(appDirectory, fromSource ? "packages/skills" : "build/skills"),
});
const { initializeMcpRuntime } = await import("./utils/mcp/runtime");
const { startAutomations, stopAutomations } = await import("./agent/runtime/automations");
// 端口冲突后 Bun 仍可能补发 listening 回调，用标志避免「启动失败」和「启动成功」同时出现。
let listenFailed = false;
const server = app.listen(realPort, containerGateway ? "0.0.0.0" : "127.0.0.1", async () => {
  if (listenFailed) return;
  await initializeMcpRuntime(app, `http://127.0.0.1:${realPort}`, resolve(appDirectory, fromSource ? "packages/mcp/src/stdio.ts" : "build/mcp/stdio.js"));
  startAutomations();
  console.log(`[服务启动成功]: http://localhost:${realPort}`);
  console.log(`[启动耗时]: ${(Date.now() - startTime).toFixed(2)}ms`);
});
server.once("close", () => { void stopAutomations(); });
// 端口被占用时默认只抛原始栈，看不出是冲突还是代码问题；这里给可执行的下一步。
server.on("error", (error: NodeJS.ErrnoException) => {
  listenFailed = true;
  if (error.code === "EADDRINUSE") console.error(`[启动失败] 端口 ${realPort} 已被占用。结束占用该端口的程序，或换一个再启动：TOONFLOW_PORT=3100 bun run start:server（网页开发代理需同时导出同一变量）`);
  else console.error("[启动失败]", error);
  process.exit(1);
});
