import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { openAIResponsesApi } from "@earendil-works/pi-ai/api/openai-responses.lazy";
import { anthropicMessagesApi } from "@earendil-works/pi-ai/api/anthropic-messages.lazy";
import { getBuiltinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import { getSupportedThinkingLevels, type Api, type Context, type Model, type SimpleStreamOptions, type ThinkingLevelMap } from "@earendil-works/pi-ai";
import { z } from "zod";
import conf from "@/utils/conf";
import { orderByDefaultModel } from "@/utils/modelDefaults";
import { readReference } from "@/utils/media/generation";
import modelContextLimits from "@/utils/ai/modelContextLimits";
import { assertApiUrl } from "@/utils/conf/credentialSettings";
import { credentialFetch } from "@/utils/conf/credentialFetch";
import type { CredentialTransportFailure } from "@/utils/conf/credentialFetch";
import { agentThinkingLevels } from "@/agent/runtime/types";

export { fetchProviderModels, providerModelCredentials } from "@/utils/ai/models";

export const providerSchema = z.object({
  apiUrl: z.url({ protocol: /^https?$/ }),
  apiKey: z.string(),
  protocol: z.enum(["openai-completions", "openai-responses", "anthropic-messages"]),
  models: z.array(z.object({
    id: z.string(), label: z.string(),
    contextWindow: z.number().int().positive().optional(),
    maxOutputTokens: z.number().int().positive().optional(),
  })),
});

const builtinModels: Model<Api>[] = getBuiltinProviders().flatMap(provider => getBuiltinModels(provider));
// OpenAI 官方模型页明确列出的别名和快照，补充目录缺少的协议条目。
const officialOpenAiXhighModels = new Set([
  "gpt-5.2", "gpt-5.2-2025-12-11",
  "gpt-5.4", "gpt-5.4-2026-03-05",
  "gpt-5.4-mini", "gpt-5.4-mini-2026-03-17",
  "gpt-5.4-nano", "gpt-5.4-nano-2026-03-17",
  "gpt-5.5", "gpt-5.5-2026-04-23",
]);
const officialOpenAiMaxModels = new Set([
  "gpt-5.6", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna",
  "gpt-6-sol", "gpt-6-luna", "gpt-6.1-terra",
]);
const officialOpenAiRequiredReasoningModels = new Set([
  "gpt-6-astra", "gpt-6.1-sol", "gpt-6.2-astra", "gpt-6.2-sol",
]);

export function getBuiltinModelCandidates(modelId: string) {
  return builtinModels.filter(model => model.id === modelId);
}

type TextProtocol = z.infer<typeof providerSchema>["protocol"];

export const nodeThinkingLevels = agentThinkingLevels;
type NodeThinkingLevel = typeof nodeThinkingLevels[number];

export function getAgentProtocol(protocol: TextProtocol): TextProtocol {
  const preferences = conf.get("settings", {}).agentPreferences as { textProtocol?: string } | undefined;
  const preference = preferences?.textProtocol;
  return protocol !== "anthropic-messages" && (preference === "openai-completions" || preference === "openai-responses") ? preference : protocol;
}

export function getModelReasoning(providerId: string, modelId: string, protocol: TextProtocol, baseUrl: string) {
  const builtin = getBuiltinModelCandidates(modelId);
  const matches = builtin.filter(candidate => candidate.api === protocol);
  const url = URL.canParse(baseUrl) ? new URL(baseUrl) : undefined;
  const origin = url?.origin;
  const exact = matches.find(candidate => candidate.provider === providerId)
    ?? matches.find(candidate => origin && URL.canParse(candidate.baseUrl) && new URL(candidate.baseUrl).origin === origin);
  if (!exact && protocol !== "anthropic-messages" && url
    && (url.pathname === "/" || url.pathname.replace(/\/+$/, "") === "/v1")
    && !url.username && !url.password && !url.search && !url.hash) {
    if (origin === "https://api.openai.com") {
      const requiresReasoning = officialOpenAiRequiredReasoningModels.has(modelId);
      const supportsMax = requiresReasoning || officialOpenAiMaxModels.has(modelId);
      if (supportsMax || officialOpenAiXhighModels.has(modelId)) {
        const thinkingLevelMap: ThinkingLevelMap = {
          off: requiresReasoning ? null : "none", minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: supportsMax ? "max" : null,
        };
        return { reasoningLevels: nodeThinkingLevels.filter(level => thinkingLevelMap[level] !== null), thinkingLevelMap, compat: undefined };
      }
      if (protocol === "openai-completions" && builtin.some(candidate => candidate.provider === "openai" && candidate.api === "openai-responses" && !candidate.reasoning)) {
        const reasoningLevels: readonly NodeThinkingLevel[] = [];
        const thinkingLevelMap: ThinkingLevelMap = {};
        return { reasoningLevels, thinkingLevelMap, compat: undefined };
      }
    } else if (origin === "https://ai-gateway.vercel.sh" && (modelId === "openai/gpt-5.4" || modelId === "openai/gpt-5.5-pro")) {
      // Vercel 的 Chat Completions 也可转发 Pro，档位按对应 OpenAI 模型文档限定。
      const supportsOff = modelId === "openai/gpt-5.4";
      const thinkingLevelMap: ThinkingLevelMap = {
        off: supportsOff ? "none" : null, minimal: null, low: supportsOff ? "low" : null, medium: "medium", high: "high", xhigh: "xhigh", max: null,
      };
      return { reasoningLevels: nodeThinkingLevels.filter(level => thinkingLevelMap[level] !== null), thinkingLevelMap, compat: undefined };
    }
  }
  const candidates = exact ? [exact] : matches;
  const adaptiveThinking = protocol === "anthropic-messages" && candidates.length > 0
    && candidates.every(({ compat }) => compat && "forceAdaptiveThinking" in compat && compat.forceAdaptiveThinking === true);
  const compat = exact?.compat ?? (adaptiveThinking ? { forceAdaptiveThinking: true } : undefined);
  const supported = candidates.map(candidate => {
    if (!candidate.reasoning) return [];
    const settings = candidate.compat;
    const levels = getSupportedThinkingLevels(candidate);
    if (protocol !== "openai-completions" || !settings || !("supportsReasoningEffort" in settings) || settings.supportsReasoningEffort !== false) return levels;
    // 这些兼容格式会通过独立于 reasoning_effort 的字段传递档位。
    if (["ant-ling", "chat-template", "openrouter", "string-thinking"].includes(settings.thinkingFormat ?? "")) return levels;
    return levels.filter(level => level === "off");
  });
  // ACT: 未收录型号保留基础档。已收录型号在同协议的档位或映射有分歧时不作猜测。
  const reasoningLevels: readonly NodeThinkingLevel[] = candidates.length ? nodeThinkingLevels.filter(level => {
    if ((level === "xhigh" || level === "max") && protocol === "anthropic-messages" && !adaptiveThinking) return false;
    return candidates.every((candidate, index) => supported[index]?.includes(level) && candidate.thinkingLevelMap?.[level] === candidates[0]?.thinkingLevelMap?.[level]);
  }) : ["off", "low", "medium", "high"];
  const thinkingLevelMap: ThinkingLevelMap = {};
  for (const level of nodeThinkingLevels) {
    thinkingLevelMap[level] = reasoningLevels.includes(level) ? candidates[0]?.thinkingLevelMap?.[level] : null;
  }
  return { reasoningLevels, thinkingLevelMap, compat };
}

export function getModelLimits(providerId: string, model: z.infer<typeof providerSchema>["models"][number]) {
  const limits = modelContextLimits.find(item => item.id === model.id)
    ?? modelContextLimits.find(item => item.id instanceof RegExp && model.id.search(item.id) !== -1);
  if (limits) return { contextWindow: limits.contextWindow, maxTokens: limits.maxTokens };
  if (model.contextWindow != null && model.maxOutputTokens != null) {
    return { contextWindow: model.contextWindow, maxTokens: model.maxOutputTokens };
  }
  const matches = getBuiltinModelCandidates(model.id);
  const exact = matches.find(item => item.provider === providerId);
  const candidates = exact ? [exact] : matches;
  // ACT: 只精确匹配 ID；跨供应商同名参数逐项一致才采用，不猜别名。
  const contextWindow = candidates.every(item => item.contextWindow === candidates[0]?.contextWindow) ? candidates[0]?.contextWindow : undefined;
  const maxTokens = candidates.every(item => item.maxTokens === candidates[0]?.maxTokens) ? candidates[0]?.maxTokens : undefined;
  return {
    contextWindow: model.contextWindow ?? contextWindow ?? 262144,
    maxTokens: model.maxOutputTokens ?? maxTokens ?? 32768,
  };
}

export function getConfiguredModel(providerId: string, modelId: string) {
  const providers = conf.get("settings", {}).customProviders;
  const parsed = providerSchema.safeParse(Array.isArray(providers) ? providers.find(item => item?.id === providerId) : undefined);
  if (!parsed.success) throw Object.assign(new Error("请先在设置中配置模型供应商"), { status: 400 });
  const provider = parsed.data;
  assertApiUrl(provider.apiUrl);
  const model = provider.models.find(item => item.id === modelId);
  if (!model) throw Object.assign(new Error("所选模型不存在，请重新选择"), { status: 400 });
  const baseUrl = new URL(provider.apiUrl);
  if (baseUrl.pathname === "/") baseUrl.pathname = "/v1";
  const limits = getModelLimits(providerId, model);
  return { provider, model: { ...model, contextWindow: limits.contextWindow, maxOutputTokens: limits.maxTokens }, baseUrl: baseUrl.href.replace(/\/+$/, ""),
    ...getModelReasoning(providerId, model.id, provider.protocol, provider.apiUrl) };
}

export function listAiModels() {
  const providers = conf.get("settings", {}).customProviders;
  if (!Array.isArray(providers)) return [];
  return orderByDefaultModel(providers.flatMap(item => {
    const parsed = providerSchema.extend({ id: z.string().min(1), label: z.string() }).safeParse(item);
    if (!parsed.success || !parsed.data.apiKey.trim()) return [];
    const provider = parsed.data;
    const agentProtocol = getAgentProtocol(provider.protocol);
    return provider.models.filter(model => model.id.trim()).map(model => {
      const limits = getModelLimits(provider.id, model);
      const reasoning = getModelReasoning(provider.id, model.id, provider.protocol, provider.apiUrl);
      const agentReasoning = agentProtocol === provider.protocol ? reasoning : getModelReasoning(provider.id, model.id, agentProtocol, provider.apiUrl);
      return {
        providerId: provider.id, providerLabel: provider.label, protocol: provider.protocol, modelId: model.id, label: model.label,
        contextWindow: limits.contextWindow, maxOutputTokens: limits.maxTokens,
        reasoningLevels: reasoning.reasoningLevels.filter(level => agentReasoning.reasoningLevels.includes(level)),
      };
    });
  }), () => "text", model => model);
}

const aiApis = {
  "openai-completions": openAICompletionsApi(),
  "openai-responses": openAIResponsesApi(),
  "anthropic-messages": anthropicMessagesApi(),
};

export function streamWithCredentials(
  provider: z.infer<typeof providerSchema>,
  model: Model<any>,
  context: Context,
  options?: SimpleStreamOptions,
  onTransportFailure?: (failure?: CredentialTransportFailure) => void,
) {
  return aiApis[provider.protocol].streamSimple(model, context, {
    ...options, apiKey: provider.apiKey, fetch: credentialFetch(provider.apiUrl, provider.apiKey, fetch, onTransportFailure), transport: "sse",
  });
}

export const aiReferenceSchema = z.discriminatedUnion("dataType", [
  z.object({ dataType: z.literal("STRING"), value: z.string().max(1000000) }),
  z.object({ dataType: z.literal("IMAGE"), value: z.object({ url: z.string().min(1).max(4096), mimeType: z.string().startsWith("image/") }) }),
  z.object({ dataType: z.literal("VIDEO"), value: z.object({ url: z.string().min(1).max(4096), mimeType: z.string().startsWith("video/") }) }),
]);

export async function readAiReferences(directory: string | undefined, references: z.infer<typeof aiReferenceSchema>[], signal?: AbortSignal) {
  return Promise.all(references.map(async (item) => {
    if (item.dataType === "STRING") return { dataType: item.dataType, value: item.value };
    if (!directory) throw Object.assign(new Error("媒体参考需要工作目录"), { status: 400 });
    const media = await readReference(directory, { path: item.value.url, mimeType: item.value.mimeType }, item.dataType.toLowerCase(), signal);
    return { dataType: item.dataType, value: `data:${media.mimeType};base64,${media.data}` };
  }));
}

export function referenceContent(protocol: string, prompt: string, references: Awaited<ReturnType<typeof readAiReferences>>) {
  const textPart = (text: string) => ({ type: protocol === "openai-responses" ? "input_text" : "text", text });
  const content: object[] = [textPart(prompt)];
  references.forEach((item, index) => {
    content.push(textPart(`{{ref ${index + 1}}}${item.dataType === "STRING" ? `\n${item.value}` : ""}`));
    if (item.dataType === "STRING") return;
    if (protocol === "openai-completions") {
      content.push(item.dataType === "IMAGE"
        ? { type: "image_url", image_url: { url: item.value } }
        : { type: "video_url", video_url: { url: item.value } });
    } else if (protocol === "openai-responses") {
      const extension = item.value.slice(11, item.value.indexOf(";")).replace("quicktime", "mov");
      content.push(item.dataType === "IMAGE"
        ? { type: "input_image", image_url: item.value, detail: "auto" }
        : { type: "input_file", filename: `reference${index + 1}.${extension}`, file_data: item.value });
    } else {
      const separator = item.value.indexOf(",");
      content.push({
        type: item.dataType === "IMAGE" ? "image" : "document",
        source: { type: "base64", media_type: item.value.slice(5, item.value.indexOf(";")), data: item.value.slice(separator + 1) },
      });
    }
  });
  return content;
}

export function streamAi(
  configured: ReturnType<typeof getConfiguredModel>,
  context: Context,
  signal: AbortSignal,
  references: Awaited<ReturnType<typeof readAiReferences>> = [],
  thinkingLevel?: NodeThinkingLevel,
) {
  const { provider, model: configuredModel, baseUrl } = configured;
  if (thinkingLevel && thinkingLevel !== "off" && !configured.reasoningLevels.includes(thinkingLevel)) {
    throw Object.assign(new Error("所选模型不支持此思考强度"), { status: 400 });
  }
  const useReasoning = thinkingLevel !== undefined && configured.reasoningLevels.includes(thinkingLevel);
  const reasoning = useReasoning && thinkingLevel !== "off" ? thinkingLevel : undefined;
  const model: Model<typeof provider.protocol> = {
    id: configuredModel.id, name: configuredModel.label, provider: "toonflow", api: provider.protocol, baseUrl,
    reasoning: useReasoning,
    ...(useReasoning ? { thinkingLevelMap: configured.thinkingLevelMap, compat: configured.compat } : {}), input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: configuredModel.contextWindow,
    maxTokens: configuredModel.maxOutputTokens,
  };
  // ACT: 不按模型名预判附件能力；按供应商协议传递，是否支持由上游接口决定。
  let transportFailure: CredentialTransportFailure | undefined;
  const stream = streamWithCredentials(provider, model, context, {
    signal, reasoning,
    onPayload: references.length ? (payload) => {
      const body = payload as Record<string, unknown>;
      const field = provider.protocol === "openai-responses" ? "input" : "messages";
      const messages = body[field] as { role: string; content: unknown }[];
      // ACT: 后续 Anthropic 工具结果也使用 user 角色，附件只补充到最初的输入。
      const firstUser = messages.findIndex(message => message.role === "user");
      const attachmentContent = referenceContent(provider.protocol, "", references).slice(1);
      return { ...body, [field]: messages.map((message, index) => index === firstUser
        ? { ...message, content: [
          ...(Array.isArray(message.content) ? message.content : referenceContent(provider.protocol, String(message.content ?? ""), [])),
          ...attachmentContent,
        ] }
        : message) };
    } : undefined,
  }, failure => { transportFailure = failure; });
  return {
    stream,
    getConnectionError(message: string) {
      if (!transportFailure || signal.aborted || (message !== "Connection error." && message !== "Request timed out.")) return undefined;
      const { host, detail } = transportFailure;
      return new Error(`模型 API ${host} ${detail ?? (message === "Request timed out." ? "请求超时" : "未返回响应，请检查网络与 API 地址")}`);
    },
  };
}
