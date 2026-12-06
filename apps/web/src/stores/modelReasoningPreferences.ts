import { shallowReactive, shallowRef } from "vue";
import { ElMessage } from "element-plus";
import type { ModelReasoningPreferences, ModelReasoningSelection, NodeMediaType, NodeThinkingLevel } from "@toonflow/nodes-scaffold/nodeAi";

type Snapshot = {
  revision: number;
  selectedModel?: ModelReasoningSelection;
  mediaModels?: Partial<Record<NodeMediaType, ModelReasoningSelection>>;
  levels: Record<string, NodeThinkingLevel>;
};
type Change = ModelReasoningSelection & { thinkingLevel?: NodeThinkingLevel; mediaType?: NodeMediaType };
const snapshot = shallowRef<Snapshot>({ revision: -1, levels: {} });
const selectionKey = Symbol();
const mediaSelectionKeys = { image: Symbol(), video: Symbol(), audio: Symbol() };
const pending = shallowReactive(new Map<string | symbol, Change>());
const endpoint = "/api/settings/modelReasoningPreferences";
let channel: BroadcastChannel | undefined;
let saveQueue = Promise.resolve();

function modelKey(model: ModelReasoningSelection) {
  return JSON.stringify([model.providerId, model.modelId]);
}

function acceptSnapshot(value: Snapshot) {
  if (value && Number.isSafeInteger(value.revision) && value.revision > snapshot.value.revision && value.levels && typeof value.levels === "object") {
    snapshot.value = value;
  }
}

async function requestSnapshot(change?: Change) {
  const response = await fetch(endpoint + (change ? "/save" : "/get"), {
    method: change ? "PUT" : "GET",
    headers: { "x-toonflow-workspace": "1", ...(change && { "Content-Type": "application/json" }) },
    body: change ? JSON.stringify(change) : undefined,
    cache: "no-store",
    keepalive: !!change,
  });
  const result = await response.json();
  if (!response.ok || result.code !== 200) throw new Error(result.message || "无法同步模型偏好");
  return result.data as Snapshot;
}

export async function loadModelReasoningPreferences() {
  acceptSnapshot(await requestSnapshot());
}

export function registerModelReasoningPreferences() {
  if (typeof BroadcastChannel === "function") {
    channel = new BroadcastChannel("zeroMuModelReasoningPreferences");
    channel.onmessage = event => acceptSnapshot(event.data);
  }
  function protectPending(event: BeforeUnloadEvent) {
    if (!pending.size) return;
    event.preventDefault();
    event.returnValue = "";
  }
  window.addEventListener("beforeunload", protectPending);
  return () => {
    channel?.close();
    channel = undefined;
    window.removeEventListener("beforeunload", protectPending);
  };
}

function savePreference(key: string | symbol, change: Change) {
  pending.set(key, change);
  saveQueue = saveQueue.then(async () => {
    if (pending.get(key) !== change) return;
    try {
      const next = await requestSnapshot(change);
      acceptSnapshot(next);
      channel?.postMessage(next);
    } catch (error) {
      if (pending.get(key) === change) ElMessage.error(error instanceof Error ? error.message : "无法保存模型偏好");
    } finally {
      if (pending.get(key) === change) pending.delete(key);
    }
  });
}

export const modelReasoningPreferences: ModelReasoningPreferences = {
  getSelectedModel() {
    return pending.get(selectionKey) ?? snapshot.value.selectedModel;
  },
  setSelectedModel({ providerId, modelId }) {
    const current = modelReasoningPreferences.getSelectedModel();
    if (current?.providerId === providerId && current.modelId === modelId) return;
    savePreference(selectionKey, { providerId, modelId });
  },
  getMediaModel(type) {
    return pending.get(mediaSelectionKeys[type]) ?? snapshot.value.mediaModels?.[type];
  },
  setMediaModel(mediaType, { providerId, modelId }) {
    const current = modelReasoningPreferences.getMediaModel(mediaType);
    if (current?.providerId === providerId && current.modelId === modelId) return;
    savePreference(mediaSelectionKeys[mediaType], { providerId, modelId, mediaType });
  },
  get(model) {
    const key = modelKey(model);
    return pending.get(key)?.thinkingLevel ?? snapshot.value.levels[key];
  },
  set({ providerId, modelId }, thinkingLevel) {
    const model = { providerId, modelId };
    if (modelReasoningPreferences.get(model) === thinkingLevel) return;
    savePreference(modelKey(model), { ...model, thinkingLevel });
  },
};
