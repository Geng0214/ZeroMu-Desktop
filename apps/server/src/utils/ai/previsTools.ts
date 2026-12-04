import { createQuestionContext, answerQuestion } from "@/agent/bridge/question";
import { createAgentToolContext } from "@/agent/tools";
import type { AgentEvent } from "@/agent/runtime/types";
import { listTools, loadTool, validateToolConfig } from "@/utils/plugins/tools";
import type { ToolDefinition } from "@toonflow/tools-scaffold/runtime";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

type QuestionEvent = Extract<AgentEvent, { type: "question" }>;
type LoadedPlugin = Awaited<ReturnType<typeof loadTool>>["plugin"];
type PrevisTools = {
  directory: string;
  tools: Map<string, ToolDefinition>;
  plugins: LoadedPlugin[];
  timer?: ReturnType<typeof setTimeout>;
  call?: AbortController;
  sendQuestion?: (event: QuestionEvent) => void;
};
const sessions = new Map<string, PrevisTools>();
const hostPlugins = new Set(["askUser", "assetOperator", "ffmpeg", "skillOperator", "trumanMap", "webFetch", "webSearch", "workspace"]);
const modellingTools = new Set(["kilnPrepare", "kilnTool", "kilnExport"]);

function expire(sessionId: string, session: PrevisTools) {
  clearTimeout(session.timer);
  if (sessions.get(sessionId) !== session || session.call) return;
  session.timer = setTimeout(() => { void closePrevisTools(sessionId); }, 600000);
  session.timer.unref();
}

export async function closePrevisTools(sessionId: string) {
  const session = sessions.get(sessionId);
  if (!session) return;
  sessions.delete(sessionId);
  clearTimeout(session.timer);
  session.call?.abort();
  await Promise.allSettled(session.plugins.map(plugin => plugin.dispose()));
}

export async function openPrevisTools(directory: string, mode: "stage" | "performance" | "scene", signal: AbortSignal) {
  if (sessions.size >= 16) throw Object.assign(new Error("同时运行的白模预演任务过多"), { status: 429 });
  const sessionId = crypto.randomUUID();
  const session: PrevisTools = { directory, plugins: [], tools: new Map() };
  sessions.set(sessionId, session);
  const warnings: string[] = [];
  const questions = createQuestionContext(sessionId, event => session.sendQuestion?.(event), () => session.call?.abort());
  const context = createAgentToolContext(directory, {}, undefined, questions.context);
  try {
    for (const item of await listTools()) {
      signal.throwIfAborted();
      if (!item.enabled || !hostPlugins.has(item.name) || mode === "stage" && item.name !== "askUser"
        || mode === "performance" && item.name === "trumanMap") continue;
      if (item.loadError) { warnings.push(`${item.displayName}：${item.loadError}`); continue; }
      let loaded: LoadedPlugin | undefined;
      try {
        loaded = (await loadTool(item.name)).plugin;
        const config = await validateToolConfig(loaded, item.config);
        const definitions = (await loaded.createTools({ ...context, config })).filter(tool =>
          item.name !== "trumanMap" || modellingTools.has(tool.name));
        for (const tool of definitions) {
          if (session.tools.has(tool.name)) throw new Error(`工具名称重复：${tool.name}`);
        }
        session.plugins.push(loaded);
        for (const tool of definitions) session.tools.set(tool.name, tool);
      } catch (error) {
        await loaded?.dispose().catch(() => {});
        warnings.push(`${item.displayName}：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    signal.throwIfAborted();
    expire(sessionId, session);
    return { sessionId, warnings, tools: [...session.tools.values()].map(({ name, description, parameters }) => ({ name, description, parameters })) };
  } catch (error) {
    questions.dispose();
    await closePrevisTools(sessionId);
    throw error;
  }
}

export async function callPrevisTool(sessionId: string, name: string, args: Record<string, unknown>, send: (event: QuestionEvent) => void, signal: AbortSignal) {
  const session = sessions.get(sessionId);
  if (!session) throw Object.assign(new Error("白模预演工具会话已结束"), { status: 404 });
  if (session.call) throw Object.assign(new Error("白模预演已在调用另一项工具"), { status: 409 });
  const tool = session.tools.get(name);
  if (!tool) throw Object.assign(new Error("当前会话未启用这项工具"), { status: 404 });
  const controller = session.call = new AbortController();
  const callSignal = AbortSignal.any([signal, controller.signal]);
  clearTimeout(session.timer);
  session.sendQuestion = send;
  try {
    callSignal.throwIfAborted();
    const context = new Proxy({ cwd: session.directory, mode: "rpc", hasUI: false, model: undefined, signal: callSignal }, {
      get(target, key) { if (key in target) return Reflect.get(target, key); throw new Error(`白模预演不提供宿主会话功能 ${String(key)}`); },
    }) as unknown as ExtensionContext;
    const result = await tool.execute(crypto.randomUUID(), args, callSignal, undefined, context);
    callSignal.throwIfAborted();
    return result;
  } finally {
    session.sendQuestion = undefined;
    session.call = undefined;
    expire(sessionId, session);
  }
}

export function answerPrevisQuestion(sessionId: string, callId: string, response: Parameters<typeof answerQuestion>[2]) {
  return answerQuestion(sessionId, callId, response);
}
