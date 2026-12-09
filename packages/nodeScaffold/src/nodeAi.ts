import { computed, inject, onScopeDispose, toValue, watch, type MaybeRefOrGetter, type Ref } from "vue";
import { runAgentLoop, type AgentTool, type AgentToolResult } from "@earendil-works/pi-agent-core";
import { createAssistantMessageEventStream, type AssistantMessage, type Context, type ImageContent, type Message, type Model, type TextContent } from "@earendil-works/pi-ai";
import { EventSourceParserStream } from "eventsource-parser/stream";
import type { MediaGenerationRequest, MediaModel, MediaTaskRecord, MediaTaskSource } from "@toonflow/tools-scaffold/runtime";
import type { NodeOutput } from "./values";
import { modelCache } from "./modelCache";
import { readNodeModels, subscribeNodeModels } from "./modelCatalog";
export { invalidateNodeModels, readNodeModels, subscribeNodeModels } from "./modelCatalog";

export type NodeThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export type NodeAiModel = {
  providerId: string;
  providerLabel: string;
  modelId: string;
  label: string;
  protocol: "openai-completions" | "openai-responses" | "anthropic-messages";
  contextWindow?: number;
  maxOutputTokens?: number;
  reasoningLevels?: readonly NodeThinkingLevel[];
};
export type ModelReasoningSelection = Pick<NodeAiModel, "providerId" | "modelId">;
export type ModelReasoningPreferences = {
  getSelectedModel(): ModelReasoningSelection | undefined;
  setSelectedModel(model: ModelReasoningSelection): void;
  getMediaModel(type: NodeMediaType): ModelReasoningSelection | undefined;
  setMediaModel(type: NodeMediaType, model: ModelReasoningSelection): void;
  get(model: ModelReasoningSelection): NodeThinkingLevel | undefined;
  set(model: ModelReasoningSelection, level: NodeThinkingLevel): void;
};
// 节点与 Web 应用分别打包，两端用同一个字符串注入键。
export const modelReasoningPreferencesKey = "modelReasoningPreferences";

export function useModelReasoningPreferences() {
  return inject<ModelReasoningPreferences | undefined>(modelReasoningPreferencesKey, undefined);
}

export type NodeMediaModel = Omit<MediaModel, "mode"> & {
  routeId?: string;
  mode?: (string | string[])[];
};
export type NodeMediaType = NodeMediaModel["type"];

export function useMediaModelSelection(type: NodeMediaType, models: MaybeRefOrGetter<readonly NodeMediaModel[]>, legacySelection: Ref<string>, refreshModels?: () => void) {
  const preferences = useModelReasoningPreferences();
  const keyOf = (model: ModelReasoningSelection) => JSON.stringify([model.providerId, model.modelId]);
  const choices = computed(() => new Map(toValue(models).map(model => [keyOf(model), model])));
  const preferredKey = computed(() => {
    const model = preferences?.getMediaModel(type);
    return model ? keyOf(model) : undefined;
  });
  watch(preferredKey, key => {
    if (key && !choices.value.has(key)) refreshModels?.();
  });
  return computed({
    get: () => {
      const key = preferredKey.value;
      if (!key) return legacySelection.value;
      return choices.value.has(key) ? key : choices.value.keys().next().value ?? "";
    },
    set: (value: string) => {
      const model = choices.value.get(value);
      if (!model) return;
      if (preferences) preferences.setMediaModel(type, model);
      else legacySelection.value = value;
    },
  });
}

export type NodeImageRequest = {
  directory: string;
  providerId: string;
  modelId: string;
  prompt: string;
  outputDirectory: string;
  images?: { path: string; mimeType: string }[];
  ratio?: string;
  size?: string;
  n?: number;
  quality?: string;
};
export type NodeImageResult = { warning?: string; path: string; mimeType: string; mediaType: "image" };
export type NodeVideoRequest = Omit<MediaGenerationRequest, "size"> & { directory: string; outputDirectory: string };
export type NodeVideoResult = { path: string; mimeType: string; mediaType: "video" };
export type NodeAudioRequest = Pick<MediaGenerationRequest, "providerId" | "modelId" | "prompt" | "voice" | "speed" | "format"> & { directory: string; outputDirectory: string };
export type NodeAudioResult = { path: string; mimeType: string; mediaType: "audio" };

// ===== 与上游对齐的模型身份、报价与任务 API（供 @toonflow/node-shared 使用） =====

export type NodeModelMemory = { get(type: string): string; set(type: string, key: string): void };

/** 宿主未提供记忆能力时读取为空、写入忽略，节点回退到首个可用模型。 */
export function useNodeModelMemory(type: string) {
  const memory = inject<NodeModelMemory | undefined>("nodeModelMemory", undefined);
  return { get: () => memory?.get(type) ?? "", set: (key: string) => memory?.set(type, key) };
}

type ModelIdentity = { providerId: string; modelId: string; routeId?: string };

export function getNodeModelIdentity(model: ModelIdentity) {
  return { providerId: model.providerId, modelId: model.providerId === "multiTenant" ? model.routeId ?? model.modelId : model.modelId };
}

export function getNodeModelKey(model: ModelIdentity) {
  const identity = getNodeModelIdentity(model);
  return JSON.stringify([identity.providerId, identity.modelId]);
}

export function findNodeModel<T extends ModelIdentity>(models: readonly T[], selection: string | Pick<ModelIdentity, "providerId" | "modelId">): T | undefined {
  let identity: Pick<ModelIdentity, "providerId" | "modelId">;
  if (typeof selection === "string") {
    let value: unknown;
    try { value = JSON.parse(selection); } catch { return; }
    if (!Array.isArray(value) || value.length !== 2 || !value.every(item => typeof item === "string")) return;
    identity = { providerId: value[0], modelId: value[1] };
  } else identity = selection;
  if (!identity || typeof identity.providerId !== "string" || !identity.providerId
    || typeof identity.modelId !== "string" || !identity.modelId) return;
  return models.find(model => model.providerId === identity.providerId && (model.modelId === identity.modelId
    || identity.providerId === "multiTenant" && model.routeId === identity.modelId));
}

export function useNodeModelSelection<T extends ModelIdentity>(models: MaybeRefOrGetter<readonly T[]>, selection: Ref<string>) {
  const selected = computed(() => findNodeModel(toValue(models), selection.value));
  watch(selected, model => {
    if (!model || model.providerId !== "multiTenant") return;
    const key = getNodeModelKey(model);
    if (selection.value !== key) selection.value = key;
  }, { immediate: true, flush: "sync" });
  return selected;
}

/** videoDurations 仅用于报价：参考视频提交前会被截取时，按截取后的时长估价。 */
export type NodeMediaPriceRequest = (NodeImageRequest & { mediaType: "image" })
  | (NodeVideoRequest & { mediaType: "video"; videoDurations?: number[] })
  | (NodeAudioRequest & { mediaType: "audio" });
export type NodeMediaPrice = { price: string; tips: string; totalAmount?: number };

export function getMediaPriceKey(input: NodeMediaPriceRequest) {
  // 保存目录不参与计价；重绘的临时输出目录、对象属性顺序也不改变同一次报价。
  return JSON.stringify({ ...input, outputDirectory: undefined }, (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}

export type NodeMediaResult = NodeImageResult | NodeVideoResult | NodeAudioResult;
export type NodeMediaTaskStatus = {
  taskId: string;
  state?: "running" | "interrupted" | "succeeded" | "failed" | "cancelled";
  resumable?: boolean;
  providerData?: unknown;
  nodeId?: string;
  canvasPath?: string;
  result?: { code: number; data: NodeMediaResult[] | null; message: string };
};
export type NodeMediaTaskOptions = {
  taskId?: string;
  nodeId?: string;
  canvasPath?: string;
  onStatus?: (status: NodeMediaTaskStatus) => void | Promise<void>;
  isCancelled?: () => boolean;
};
export type NodeAiRequest = {
  providerId: string;
  modelId: string;
  prompt: string;
  systemPrompt?: string;
  thinkingLevel?: NodeThinkingLevel;
  directory?: string;
  references?: Extract<NodeOutput, { dataType: "STRING" | "IMAGE" | "VIDEO" }>[];
  images?: ImageContent[];
  tools?: NodeAiTool[];
  trimToolImages?: boolean;
  returnContinuation?: boolean;
  onEvent?: (event: NodeAiEvent) => void;
  signal?: AbortSignal;
};
export type NodeAiResult = {
  text: string;
  reasoning?: string;
  continuation?: "length" | "turns";
};
export type NodeAiEvent = { type: "text" | "reasoning"; delta: string }
  | { type: "toolStart"; id: string; name: string; args: unknown }
  | { type: "toolEnd"; id: string; name: string; result: unknown; isError: boolean };
export type NodeAiTool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  normalizeArguments?(args: Record<string, unknown>): Record<string, unknown>;
  formatResult?(result: unknown): (TextContent | ImageContent)[];
  execute(args: Record<string, unknown>, signal?: AbortSignal): unknown | Promise<unknown>;
};

export function groupNodeModels<T extends Pick<NodeAiModel, "providerId" | "providerLabel">>(models: readonly T[]) {
  return [...Map.groupBy(models, item => item.providerId)].map(([id, items]) => ({
    id, label: items[0]!.providerLabel, models: items,
  }));
}

export function resolveReasoningLevel(levels: NodeAiModel["reasoningLevels"], selected: string | undefined): NodeThinkingLevel | undefined {
  return levels?.find(level => level === selected) ?? levels?.[0];
}

async function readResult<T>(response: Response): Promise<T> {
  const result = await response.json();
  if (!response.ok || result.code !== 200) throw new Error(result.message || `AI 请求失败（HTTP ${response.status}）`);
  return result.data;
}

async function readModels<T>(url: string, signal: AbortSignal): Promise<T[]> {
  signal.throwIfAborted();
  let pending = modelCache.get(url);
  if (!pending) {
    const request = fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15000) }).then(readResult<unknown[]>).catch(error => {
      if (modelCache.get(url) === request) modelCache.delete(url);
      throw error;
    });
    pending = request;
    modelCache.set(url, request);
  }
  // 单个节点关闭只取消自己的等待，不能中断其他节点共用的请求。
  let cancel = () => {};
  try {
    const models = await Promise.race([
      pending,
      new Promise<never>((_resolve, reject) => {
        cancel = () => reject(signal.reason);
        signal.addEventListener("abort", cancel, { once: true });
      }),
    ]);
    signal.throwIfAborted();
    return modelCache.get(url) === pending ? models as T[] : readModels<T>(url, signal);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

function trimToolImages(context: Context): Context {
  let budget = new TextEncoder().encode(JSON.stringify(context)).byteLength - 7_990_000;
  if (budget <= 0) return context;
  // ACT: 先丢弃更早的观察图，保留同次调用的文字结果和尽可能多的最新观察图。
  const messages = context.messages.map(message => {
    if (budget <= 0 || message.role !== "toolResult") return message;
    const content = message.content.filter(part => {
      if (budget <= 0 || part.type !== "image") return true;
      budget -= part.data.length;
      return false;
    });
    if (content.length === message.content.length) return message;
    return { ...message, content: content.length ? content : [{ type: "text" as const, text: "更早的工具观察图已从本轮模型上下文移除。" }] };
  });
  return { ...context, messages };
}

async function requestModel(input: NodeAiRequest, context: Context, model: Model<NodeAiModel["protocol"]>, signal: AbortSignal) {
  const { providerId, modelId, references, directory, thinkingLevel, onEvent } = input;
  const stream = createAssistantMessageEventStream();
  try {
    signal.throwIfAborted();
    const response = await fetch("/api/ai/generate", {
      method: "POST", headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ providerId, modelId, context: input.trimToolImages ? trimToolImages(context) : context, directory, references, thinkingLevel }), signal,
    });
    if (!response.ok) await readResult(response);
    if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) throw new Error("AI 未返回 SSE 数据流");
    const reader = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream()).getReader();
    try {
      while (true) {
        const { value, done } = await reader.read();
        signal.throwIfAborted();
        if (done) throw new Error("AI 数据流提前结束，请重试");
        const event = JSON.parse(value.data);
        if (event.type === "error") throw new Error(event.message || "AI 生成失败");
        if (event.type === "text" || event.type === "reasoning") onEvent?.(event);
        if (event.type !== "done") continue;
        const message = event.message as AssistantMessage;
        if (message?.role !== "assistant" || !Array.isArray(message.content)) throw new Error("AI 返回消息不完整，请确认服务端已更新");
        if (message.stopReason === "deferred" || message.stopReason === "pending") throw new Error("AI 返回了未完成的任务");
        if (message.stopReason === "error" || message.stopReason === "aborted") throw new Error(message.errorMessage || "AI 请求失败");
        for (const part of message.content) {
          if (part.type !== "toolCall") continue;
          const normalize = input.tools?.find(tool => tool.name === part.name)?.normalizeArguments;
          if (normalize) part.arguments = normalize(part.arguments);
        }
        // ACT: 增量直接通知 UI；SDK 只消费完整单轮消息，避免每个 token 传输全量快照。
        stream.push({ type: "start", partial: { ...message, content: [], stopReason: "pending" } });
        stream.push({ type: "done", reason: message.stopReason, message });
        break;
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  } catch (error) {
    const reason = signal.aborted ? "aborted" : "error";
    stream.push({ type: "error", reason, error: {
      role: "assistant", content: [], api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
      stopReason: reason, errorMessage: error instanceof Error ? error.message : "AI 请求失败",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    } });
  }
  return stream;
}

export function useNodeAi(
  sourceOrOptions?: (() => MediaTaskSource) | { source?: () => MediaTaskSource; onModelsChanged?: () => unknown },
  onTask?: (taskId: string) => void,
) {
  const options = typeof sourceOrOptions === "function" ? { source: sourceOrOptions } : sourceOrOptions ?? {};
  const source = options.source;
  const controller = new AbortController();
  type NodeAiBridge = { canGenerate?: boolean; getModels(signal?: AbortSignal): Promise<NodeAiModel[]>; getMediaModels(signal?: AbortSignal): Promise<NodeMediaModel[]> };
  const frameHost = globalThis as typeof globalThis & { toonflowNodeHost?: { nodeAiBridge?: NodeAiBridge } };
  const nodeAiBridge = inject<NodeAiBridge | undefined>("nodeAiBridge", undefined) ?? (globalThis.origin === "null" ? frameHost.toonflowNodeHost?.nodeAiBridge : undefined);
  const generationDisabled = inject<boolean>("nodeGenerationDisabled", false);
  const canGenerate = !generationDisabled && (globalThis.origin !== "null" || nodeAiBridge?.canGenerate === true);
  onScopeDispose(() => controller.abort());
  const requestSignal = (signal?: AbortSignal) => signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
  // ACT: 只在确实加载过某类模型后才响应变更，避免未使用的节点被动请求。
  const loadedTypes = new Set<"language" | "media">();
  const unsubscribe = subscribeNodeModels(type => {
    if (!loadedTypes.has(type) || controller.signal.aborted || !options.onModelsChanged) return;
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) return options.onModelsChanged?.();
    }).catch(() => {});
  });
  onScopeDispose(unsubscribe);

  async function getModels(signal?: AbortSignal) {
    loadedTypes.add("language");
    if (globalThis.origin === "null" && !nodeAiBridge) throw new Error("节点模型列表未连接到宿主");
    return nodeAiBridge ? nodeAiBridge.getModels(requestSignal(signal)) : readModels<NodeAiModel>("/api/ai/models", requestSignal(signal));
  }

  async function getMediaModels(signal?: AbortSignal, fresh = false) {
    loadedTypes.add("media");
    if (globalThis.origin === "null" && !nodeAiBridge) throw new Error("节点媒体模型列表未连接到宿主");
    return nodeAiBridge ? nodeAiBridge.getMediaModels(requestSignal(signal)) : readNodeModels<NodeMediaModel>("media", requestSignal(signal), fresh);
  }

  // ACT: 报价走零幕本地计费策略；没有匹配单价时返回 null，节点不展示价格而不是报错。
  async function getMediaPrice(input: NodeMediaPriceRequest, signal?: AbortSignal): Promise<NodeMediaPrice | null> {
    const callSignal = requestSignal(signal);
    callSignal.throwIfAborted();
    const { mediaType, ...request } = input;
    const quote = await readResult<{ kind?: string; money?: { currency: string; amount: string }; rate?: { unitPrice: string; unit: string } }>(await fetch("/api/ai/media/costs/quote", {
      method: "POST", headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ mediaType, request }), signal: AbortSignal.timeout(15000),
    }));
    if (!quote || quote.kind !== "estimated" || !quote.money) return null;
    const totalAmount = Number(quote.money.amount);
    return {
      price: `${quote.money.currency} ${quote.money.amount}`,
      tips: quote.rate ? `单价 ${quote.rate.unitPrice} / ${quote.rate.unit}` : "",
      ...(Number.isFinite(totalAmount) ? { totalAmount } : {}),
    };
  }

  async function cancelMedia(directory: string, taskId: string) {
    await readResult(await fetch("/api/ai/media/tasks/cancel", {
      method: "POST", headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ id: taskId, directory }), signal: AbortSignal.timeout(10000),
    }));
  }

  async function resumeMedia(directory: string, taskId: string, signal?: AbortSignal, options?: NodeMediaTaskOptions) {
    const callSignal = requestSignal(signal);
    callSignal.throwIfAborted();
    const resumed = await readResult<MediaTaskRecord>(await fetch("/api/ai/media/tasks/resume", {
      method: "POST", headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ id: taskId, directory }), signal: callSignal,
    }));
    const task = await waitForMediaTask(directory, taskId, resumed, callSignal);
    if (!task?.results.length) throw new Error(`任务 ${taskId}：${task?.error || "生成未完成"}；请在任务中心查看，勿重复提交。`);
    await options?.onStatus?.({ taskId, state: task.status === "failed" ? "failed" : "succeeded" });
    return task.results.map(item => ({ ...item, ...(task.error ? { warning: task.error } : {}) }));
  }

  async function getMediaTask(directory: string, id: string, signal: AbortSignal) {
    const query = new URLSearchParams({ id, directory });
    const response = await fetch(`/api/ai/media/tasks/get?${query}`, {
      headers: { "x-toonflow-workspace": "1" }, signal, cache: "no-store",
    });
    return response.status === 404 ? undefined : readResult<MediaTaskRecord>(response);
  }

  async function waitForMediaTask(directory: string, id: string, task: MediaTaskRecord | undefined, callSignal: AbortSignal) {
    while (task && ["queued", "submitting", "running", "downloading"].includes(task.status)) {
      await new Promise<void>((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(callSignal.reason); };
        const timer = setTimeout(() => { callSignal.removeEventListener("abort", abort); resolve(); }, 1500);
        callSignal.addEventListener("abort", abort, { once: true });
        if (callSignal.aborted) abort();
      });
      callSignal.throwIfAborted();
      task = await getMediaTask(directory, id, callSignal);
    }
    return task;
  }

  async function resumeMediaTask(directory: string, id: string, signal?: AbortSignal) {
    const callSignal = requestSignal(signal);
    callSignal.throwIfAborted();
    return waitForMediaTask(directory, id, await getMediaTask(directory, id, callSignal), callSignal);
  }

  async function generateMedia<T extends "image" | "video" | "audio">(mediaType: T, input: NodeImageRequest | NodeVideoRequest | NodeAudioRequest, signal?: AbortSignal, taskOptions?: NodeMediaTaskOptions) {
    if (!canGenerate) throw new Error("当前节点环境已关闭生成");
    const callSignal = requestSignal(signal);
    callSignal.throwIfAborted();
    const { directory, ...request } = input;
    const id = taskOptions?.taskId ?? crypto.randomUUID();
    if (!taskOptions?.taskId) onTask?.(id);
    const initial = await readResult<MediaTaskRecord>(await fetch("/api/ai/media/tasks/start", {
      method: "POST", headers: { "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ id, directory, mediaType, request, source: source?.() ?? { kind: "node" } }), signal: callSignal,
    }));
    await taskOptions?.onStatus?.({ taskId: id, state: "running", nodeId: taskOptions?.nodeId, canvasPath: taskOptions?.canvasPath });
    const task = await waitForMediaTask(directory, id, initial, callSignal);
    if (!task) throw new Error(`找不到任务 ${id}，请在任务中心核对提交记录。`);
    if (!task.results.length) throw new Error(`任务 ${id}：${task.error || "生成未完成"}；请在任务中心查看，勿重复提交。`);
    await taskOptions?.onStatus?.({ taskId: id, state: task.status === "failed" ? "failed" : "succeeded", nodeId: taskOptions?.nodeId, canvasPath: taskOptions?.canvasPath });
    return task.results.map(item => ({ ...item, ...(task.error ? { warning: task.error } : {}) })) as { taskId?: string; path: string; mimeType: string; mediaType: T; warning?: string }[];
  }

  function generateImage(input: NodeImageRequest, signal?: AbortSignal, taskOptions?: NodeMediaTaskOptions) {
    return generateMedia("image", input, signal, taskOptions);
  }

  function generateVideo(input: NodeVideoRequest, signal?: AbortSignal, taskOptions?: NodeMediaTaskOptions) {
    return generateMedia("video", input, signal, taskOptions);
  }

  function generateAudio(input: NodeAudioRequest, signal?: AbortSignal, taskOptions?: NodeMediaTaskOptions) {
    return generateMedia("audio", input, signal, taskOptions);
  }

  async function generate(input: NodeAiRequest): Promise<NodeAiResult> {
    if (!canGenerate) throw new Error("当前节点环境已关闭生成");
    const signal = requestSignal(input.signal);
    const callSignal = input.tools?.length ? AbortSignal.any([signal, AbortSignal.timeout(600000)]) : signal;
    const { providerId, modelId, prompt, systemPrompt, onEvent } = input;
    if (!prompt.trim()) throw new Error("请输入提示词");
    const definitions = input.tools ?? [];
    if (new Set(definitions.map(tool => tool.name)).size !== definitions.length) throw new Error("工具名称不能重复");
    const selected = (await getModels(callSignal)).find(model => model.providerId === providerId && model.modelId === modelId);
    if (!selected) throw new Error("所选模型不存在，请重新选择");
    const model: Model<NodeAiModel["protocol"]> = {
      id: modelId, name: selected.label, provider: providerId, api: selected.protocol, baseUrl: "",
      reasoning: false, input: ["text", "image"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: selected.contextWindow ?? 262144, maxTokens: selected.maxOutputTokens ?? 32768,
    };
    const tools: AgentTool[] = definitions.map(tool => ({
      name: tool.name, label: tool.name, description: tool.description, parameters: tool.parameters,
      async execute(_id, args, toolSignal) {
        callSignal.throwIfAborted();
        if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("工具参数必须是对象");
        const result = await tool.execute(args as Record<string, unknown>, toolSignal) ?? null;
        callSignal.throwIfAborted();
        return { content: tool.formatResult?.(result) ?? [{ type: "text", text: JSON.stringify(result) ?? "null" }], details: tool.formatResult ? result : undefined };
      },
    }));
    let turns = 0;
    const content = input.images?.length ? [{ type: "text" as const, text: prompt }, ...input.images] : prompt;
    const messages = await runAgentLoop([{ role: "user", content, timestamp: Date.now() }], {
      systemPrompt: systemPrompt ?? "", messages: [], tools,
    }, {
      model, convertToLlm: messages => (messages as Message[]).map(message =>
        message.role === "toolResult" ? { role: message.role, toolCallId: message.toolCallId, toolName: message.toolName, content: message.content, isError: message.isError, timestamp: message.timestamp } : message),
      toolExecution: "sequential",
      shouldStopAfterTurn: ({ message }) => ++turns >= 40 || message.stopReason === "length",
    }, event => {
      callSignal.throwIfAborted();
      if (event.type === "tool_execution_start") onEvent?.({ type: "toolStart", id: event.toolCallId, name: event.toolName, args: event.args });
      if (event.type === "tool_execution_end" && onEvent) {
        const result = event.result as AgentToolResult<unknown>;
        const text = result.content.filter(part => part.type === "text").map(part => part.text).join("\n");
        onEvent({ type: "toolEnd", id: event.toolCallId, name: event.toolName, result: event.isError ? text : result.details ?? JSON.parse(text), isError: event.isError });
      }
    }, callSignal, (_model, context) => requestModel(input, context, model, callSignal));
    callSignal.throwIfAborted();
    const message = messages.findLast((message): message is AssistantMessage => message.role === "assistant");
    if (!message) throw new Error("AI 未返回结果");
    const reachedLength = message.stopReason === "length" || (input.returnContinuation && /output token limit|长度限制被截断/i.test(message.errorMessage ?? ""));
    if (message.stopReason === "aborted" || (message.stopReason === "error" && !reachedLength)) throw new Error(message.errorMessage || "AI 请求失败");
    const continuation = definitions.length && reachedLength ? "length" : message.content.some(part => part.type === "toolCall") ? "turns" : undefined;
    if (continuation && !input.returnContinuation) throw new Error(continuation === "length" ? "模型输出达到上限，请精简任务后重试" : "AI 已达到 40 轮调用上限，请缩小任务后重试");
    const text = message.content.filter(part => part.type === "text").map(part => part.text).join("");
    const reasoning = message.content.filter(part => part.type === "thinking").map(part => part.thinking).join("");
    return { text, ...(reasoning ? { reasoning } : {}), ...(continuation ? { continuation } : {}) };
  }

  return { canGenerate, getModels, getMediaModels, getMediaPrice, cancelMedia, resumeMedia, generateImage, generateVideo, generateAudio, resumeMediaTask, generate };
}
