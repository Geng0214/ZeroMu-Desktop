import type { NodeAiRequest, NodeAiResult, NodeAiTool } from "@toonflow/nodes-scaffold/runtime";
import { skillInstruction } from "./agentHost";

export type AgentContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export type AgentToolResult = { content: AgentContent[]; details: unknown };
export type CreationImage = { name: string; dataUrl: string };
export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
/** 宿主提问器（askUser）发来的提问，字段与宿主 QuestionRequest 一致；sessionId/callId 用来回答。 */
export type AgentQuestionField = { field: string; title: string; type: "input" | "textarea" | "radio" | "checkbox" | "select" | "inputNumber" | "switch"; required?: boolean; options?: string[]; placeholder?: string };
export type AgentQuestion = { sessionId: string; callId: string; title: string; question: string; options?: string[]; fields?: AgentQuestionField[] };
export type AgentQuestionAnswer = { answer?: string; values?: Record<string, string | number | boolean | string[] | null>; skipped?: boolean; cancelled?: boolean };
/** 生成途中用户发的“引导”：插件在下一次世界工具结果里交给模型（宿主 singleAgent 没有引导入口）。 */
export type AgentSteering = { id: string; text: string };
export type CreationProgress =
  | { type: "tool"; id: string; name: string; label: string; status: "running" | "success" | "error" | "interrupted"; detail?: string; args?: unknown; result?: string }
  | { type: "thinking"; id: string; text: string; done?: boolean }
  | { type: "text"; id: string; text: string; done?: boolean }
  | { type: "status"; message: string; warning?: boolean }
  | { type: "image"; id: string; label: string; src: string }
  | { type: "question"; id: string; question: AgentQuestion }
  | { type: "steered"; ids: string[] }
  | { type: "complete" };

function requestHostTools(body: object, signal: AbortSignal) {
  return fetch("/api/ai/previsTools", {
    method: "POST", headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
    body: JSON.stringify(body), signal,
  });
}

async function hostToolsJson<T>(body: object, signal: AbortSignal): Promise<T> {
  const response = await requestHostTools(body, signal);
  const result = await response.json().catch(() => undefined);
  if (!response.ok || result?.code !== 200) throw new Error(result?.message || `白模预演工具请求失败（HTTP ${response.status}）`);
  return result.data as T;
}

export async function answerAgentQuestion(question: Pick<AgentQuestion, "sessionId" | "callId">, answer: AgentQuestionAnswer) {
  await hostToolsJson({ action: "answer", sessionId: question.sessionId, callId: question.callId, ...answer }, AbortSignal.timeout(15000));
}

type HostTool = Pick<NodeAiTool, "name" | "description" | "parameters">;
type HostToolSession = { sessionId: string; tools: HostTool[]; warnings: string[] };
type HostToolEvent = ({ type: "question" } & Omit<AgentQuestion, "sessionId">) | { type: "result"; result: unknown } | { type: "error"; message: string };

async function callHostTool(sessionId: string, name: string, args: Record<string, unknown>, signal: AbortSignal, onQuestion: (question: AgentQuestion) => void) {
  const response = await requestHostTools({ action: "call", sessionId, name, args }, signal);
  if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("application/x-ndjson")) {
    const result = await response.json().catch(() => undefined);
    throw new Error(result?.message || `白模预演工具请求失败（HTTP ${response.status}）`);
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) throw new Error("白模预演工具的响应提前结束");
      const lines = (pending + value).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line) as HostToolEvent;
        if (event.type === "result") return event.result;
        if (event.type === "error") throw new Error(event.message);
        if (event.type === "question") onQuestion({ ...event, sessionId });
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

type AgentInput = {
  directory: string;
  providerId: string;
  modelId: string;
  thinkingLevel?: ThinkingLevel;
  mode: "scene" | "performance" | "stage";
  skill?: string;
  prompt: string;
  images?: CreationImage[];
  systemPrompt: string;
  tools: NodeAiTool[];
  takeSteering?: () => AgentSteering[];
  signal: AbortSignal;
  onStatus: (message: string) => void;
  onProgress?: (event: CreationProgress) => void;
};

function toolContent(value: unknown): AgentContent[] {
  if (value && typeof value === "object" && "content" in value && Array.isArray(value.content)) {
    return value.content.filter(part => part?.type === "text" && typeof part.text === "string"
      || part?.type === "image" && typeof part.data === "string" && /^image\//.test(part.mimeType));
  }
  return [{ type: "text", text: JSON.stringify(value ?? null) }];
}

function normalizeBatchArguments(args: Record<string, unknown>) {
  const { calls } = args;
  if (typeof calls !== "string" || !calls.trimStart().startsWith("[")) return args;
  // ACT: 有些模型把 calls 再编码成 JSON 字符串。只解开这一层，数组的数量和每项结构仍由工具校验。
  try {
    const parsed: unknown = JSON.parse(calls);
    return Array.isArray(parsed) ? { ...args, calls: parsed } : args;
  } catch { return args; }
}

export async function runHolodeckAgent(input: AgentInput, generate: (request: NodeAiRequest) => Promise<NodeAiResult>): Promise<{ text: string; incomplete?: string; closing?: Promise<void> }> {
  const images = (input.images ?? []).map(image => {
    const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/.exec(image.dataUrl);
    if (!match) throw new Error("参考图片格式无效，请使用 PNG、JPEG、WebP 或 GIF");
    return { type: "image" as const, mimeType: match[1]!, data: match[2]! };
  });
  if (images.reduce((total, image) => total + image.data.length, 0) > 5 * 1024 * 1024) throw new Error("请压缩参考图后再发送，白模预演需要为场景观察预留模型上下文");
  const host = await hostToolsJson<HostToolSession>({ action: "open", directory: input.directory, mode: input.mode }, input.signal).catch(error => {
    input.signal.throwIfAborted();
    input.onProgress?.({ type: "status", warning: true, message: error instanceof Error ? error.message : String(error) });
    return undefined;
  });
  try { return await generateWithTools(input, images, generate, host); }
  finally {
    if (host) await hostToolsJson({ action: "close", sessionId: host.sessionId }, AbortSignal.timeout(5000)).catch(() => {});
  }
}

async function generateWithTools(input: AgentInput, images: NonNullable<NodeAiRequest["images"]>, generate: (request: NodeAiRequest) => Promise<NodeAiResult>, host?: HostToolSession) {
  for (const message of host?.warnings ?? []) input.onProgress?.({ type: "status", warning: true, message });
  let text = "";
  let thinking = "";
  let attempt = 0;
  let stalled = 0;
  let lastText = "";
  const journal = new Set<string>();
  const activeTools = new Map<string, string>();
  const canModel = host?.tools.some(tool => tool.name === "kilnExport") === true;
  const tools = input.tools.filter(tool => canModel || tool.name !== "worldImportAsset");
  const names = new Set(tools.map(tool => tool.name));
  if (host) for (const tool of host.tools) if (!names.has(tool.name) && /^[a-z][a-zA-Z0-9_]{0,63}$/.test(tool.name)) {
    tools.push({ ...tool, execute: (args, toolSignal) => callHostTool(host.sessionId, tool.name, args,
      toolSignal ? AbortSignal.any([input.signal, toolSignal]) : input.signal, question => {
        input.onProgress?.({ type: "question", id: activeTools.get(tool.name) ?? question.callId, question });
      }) });
    names.add(tool.name);
  }
  const skillNote = input.skill ? await skillInstruction(input.skill, names.has("skillOperator"), input.signal) : "";
  const definitions = tools.map(tool => ({
    ...tool,
    ...(tool.name === "batch" ? { normalizeArguments: normalizeBatchArguments } : {}),
    formatResult(value: unknown) {
      const parts = toolContent(value);
      const steering = input.takeSteering?.() ?? [];
      if (steering.length) {
        parts.push({ type: "text", text: `用户的补充要求：\n${steering.map(item => item.text).join("\n")}` });
        input.onProgress?.({ type: "steered", ids: steering.map(item => item.id) });
      }
      return parts;
    },
  }));
  const initialPrompt = (skillNote ? `${skillNote}\n\n` : "") + input.prompt;
  const request: NodeAiRequest = {
    providerId: input.providerId, modelId: input.modelId, thinkingLevel: input.thinkingLevel,
    systemPrompt: [input.systemPrompt, canModel ? "" : "当前没有可用的 Kiln 建模工具；自定义物件使用内置素材、基础几何或用户导入的模型。"].filter(Boolean).join("\n"),
    prompt: initialPrompt, tools: definitions, images, trimToolImages: true, returnContinuation: true, signal: input.signal,
    onEvent(event) {
      if (event.type === "reasoning") {
        thinking = (thinking + event.delta).slice(-12000);
        input.onProgress?.({ type: "thinking", id: `thinking${attempt}`, text: thinking });
      } else if (event.type === "text") {
        text = (text + event.delta).slice(-12000);
        input.onProgress?.({ type: "text", id: `reply${attempt}`, text });
      } else if (event.type === "toolStart") {
        activeTools.set(event.name, event.id);
        const label = tools.find(tool => tool.name === event.name)?.description.split(/[。；：]/)[0]?.slice(0, 36) || event.name;
        input.onStatus(label);
        input.onProgress?.({ type: "tool", id: event.id, name: event.name, label, status: "running", args: event.args });
      } else if (event.type === "toolEnd") {
        activeTools.delete(event.name);
        const label = tools.find(tool => tool.name === event.name)?.description.split(/[。；：]/)[0]?.slice(0, 36) || event.name;
        const parts = event.isError ? [{ type: "text" as const, text: String(event.result) }] : toolContent(event.result);
        const result = parts.flatMap(part => part.type === "text" ? [part.text] : []).join("\n").slice(0, 12000);
        if (!event.isError) journal.add(`${event.name}：${result.slice(0, 1000)}`);
        input.onProgress?.({ type: "tool", id: event.id, name: event.name, label, status: event.isError ? "error" : "success", result });
        parts.forEach((part, index) => { if (part.type === "image") input.onProgress?.({ type: "image", id: `${event.id}:${index}`, label, src: `data:${part.mimeType};base64,${part.data}` }); });
      }
    },
  };
  input.onStatus("模型正在规划");
  // ACT: 草稿和宿主工具会话由外层持有，换模型对话时只交接最后的工具结果。连续三段无新结果就停止，最多接续十二次。
  for (;; attempt++) {
    const before = journal.size;
    const result = await generate(request);
    input.signal.throwIfAborted();
    lastText = result.text.trim() || lastText;
    if (!result.continuation) {
      input.onProgress?.({ type: "complete" });
      return result;
    }
    for (const [name, id] of activeTools) input.onProgress?.({ type: "tool", id, name, label: name, status: "interrupted" });
    activeTools.clear();
    stalled = journal.size === before ? stalled + 1 : 0;
    if (attempt >= 12 || stalled >= 3) {
      input.onProgress?.({ type: "complete" });
      return { text: lastText, incomplete: "模型多次达到本轮输出或工具调用上限，已结束自动续跑。可在当前对话继续完成剩余部分。" };
    }
    const status = "达到阶段上限，保留场景并继续";
    input.onStatus(status);
    input.onProgress?.({ type: "status", message: status });
    const recent = [...journal].slice(-18).join("\n").slice(-10000);
    const readTool = input.mode === "stage" ? "stageRead" : "worldRead";
    request.prompt = `${initialPrompt}\n\n上一段执行达到模型输出或工具调用上限。场景草稿和已完成的操作都在。请先调用 ${readTool} 查看实际进度，只做剩下的步骤。请把长工具参数拆成小批，最后用一两句说明结果。\n最近成功的工具调用：\n${recent || "（暂无成功调用）"}`;
    text = "";
    thinking = "";
  }
}
