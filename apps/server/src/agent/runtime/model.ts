import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import { clampThinkingLevel } from "@earendil-works/pi-ai/compat";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { getAgentProtocol, getConfiguredModel, getModelReasoning, streamWithCredentials } from "@/utils/ai";
import type { AgentThinkingLevel } from "@/agent/runtime/types";

export async function createAgentModel(providerId: string, modelId: string, thinkingLevel?: AgentThinkingLevel) {
  const configured = getConfiguredModel(providerId, modelId);
  const protocol = getAgentProtocol(configured.provider.protocol);
  const provider = { ...configured.provider, protocol };
  const { model, baseUrl } = configured;
  const { reasoningLevels, thinkingLevelMap, compat } = protocol === configured.provider.protocol
    ? configured : getModelReasoning(providerId, modelId, protocol, baseUrl);
  const reasoning = thinkingLevel !== undefined && (thinkingLevel === "off" ? reasoningLevels.includes("off") : reasoningLevels.length > 0);
  const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null, refreshOnCreate: false });
  runtime.registerProvider(providerId, {
    api: provider.protocol,
    baseUrl,
    streamSimple: (model, context, options) => streamWithCredentials(provider, model, context, options),
    models: [{
      id: model.id, name: model.label, reasoning,
      ...(reasoning ? { thinkingLevelMap, compat } : {}),
      // ACT: 保留图片输入，由实际供应方判断该模型是否支持。
      input: ["text", "image"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: model.contextWindow, maxTokens: model.maxOutputTokens,
    }],
  });
  await runtime.setRuntimeApiKey(providerId, provider.apiKey);
  const selectedModel = runtime.getModel(providerId, modelId);
  const effectiveThinkingLevel = selectedModel && thinkingLevel && thinkingLevel !== "off" ? clampThinkingLevel(selectedModel, thinkingLevel) : "off";
  return { ...configured, provider, runtime, effectiveThinkingLevel };
}
