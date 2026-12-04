import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { clampThinkingLevel } from "@earendil-works/pi-ai/compat";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { getBuiltinModelCandidates, getConfiguredModel, streamWithCredentials } from "@/utils/ai";
import type { AgentThinkingLevel } from "@/agent/runtime/types";
import conf from "@/utils/conf";

export async function createAgentModel(providerId: string, modelId: string, thinkingLevel: AgentThinkingLevel = "off") {
  const configured = getConfiguredModel(providerId, modelId);
  const preferences = conf.get("settings", {}).agentPreferences as { textProtocol?: string } | undefined;
  const protocol = preferences?.textProtocol;
  const provider = { ...configured.provider };
  if (provider.protocol !== "anthropic-messages" && (protocol === "openai-completions" || protocol === "openai-responses")) provider.protocol = protocol;
  const { model, baseUrl } = configured;
  const origin = new URL(baseUrl).origin;
  const candidates = thinkingLevel === "xhigh" ? getBuiltinModelCandidates(modelId).filter(candidate => candidate.api === provider.protocol) : [];
  const declared = candidates.find(candidate => candidate.provider === providerId)
    ?? candidates.find(candidate => URL.canParse(candidate.baseUrl) && new URL(candidate.baseUrl).origin === origin);
  const matchingModels = declared ? [declared] : candidates;
  const adaptiveThinking = provider.protocol === "anthropic-messages" && matchingModels.length > 0
    && matchingModels.every(({ compat }) => compat && "forceAdaptiveThinking" in compat && compat.forceAdaptiveThinking === true);
  const compat = declared?.compat ?? (adaptiveThinking ? { forceAdaptiveThinking: true } : undefined);
  const effortAvailable = !compat || !("supportsReasoningEffort" in compat) || compat.supportsReasoningEffort !== false
    || ("thinkingFormat" in compat && ["ant-ling", "chat-template", "openrouter", "string-thinking"].includes(String(compat.thinkingFormat)));
  // 自定义渠道缺少模型能力声明时，只采用同协议目录中一致声明的额外档位。
  function sharedEffort(level: "xhigh" | "max") {
    if (!effortAvailable || provider.protocol === "anthropic-messages" && !adaptiveThinking) return;
    const value = matchingModels[0]?.thinkingLevelMap?.[level];
    return typeof value === "string" && matchingModels.every(candidate => candidate.reasoning && candidate.thinkingLevelMap?.[level] === value) ? value : undefined;
  }
  const reasoning = thinkingLevel !== "off" && effortAvailable && (!matchingModels.length || matchingModels.some(candidate => candidate.reasoning));
  const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false });
  runtime.registerProvider(providerId, {
    api: provider.protocol,
    baseUrl,
    streamSimple: (model, context, options) => streamWithCredentials(provider, model, context, options),
    models: [{
      id: model.id, name: model.label, reasoning,
      thinkingLevelMap: { ...declared?.thinkingLevelMap, xhigh: sharedEffort("xhigh"), max: sharedEffort("max") },
      compat,
      // ACT: 保留图片输入，由实际供应方判断该模型是否支持。
      input: ["text", "image"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: model.contextWindow, maxTokens: model.maxOutputTokens,
    }],
  });
  await runtime.setRuntimeApiKey(providerId, provider.apiKey);
  const selectedModel = runtime.getModel(providerId, modelId);
  const effectiveThinkingLevel = selectedModel ? clampThinkingLevel(selectedModel, thinkingLevel) : "off";
  return { ...configured, provider, runtime, effectiveThinkingLevel };
}
