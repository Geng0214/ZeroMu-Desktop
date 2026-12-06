<template>
  <modelPicker
    :modelValue="selectedModel"
    :reasoningEffort="reasoningEffort"
    class="modelPopover"
    :class="{ agentModelLayout: agentLayout }"
    :models="models"
    :reasoningLevels="reasoningLevels"
    :active="active"
    :disabled="disabled"
    @open="retryModelList"
    @update:modelValue="selectModel"
    @update:reasoningEffort="saveReasoningEffort">
    <template #empty="{ close }">
      <p>当前没有可用的文本模型。</p>
      <el-button type="primary" @click="close(); emit('openSettings')">打开模型配置</el-button>
    </template>
  </modelPicker>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import modelPicker from "@toonflow/nodes-scaffold/modelPicker";
import { resolveReasoningLevel, useModelReasoningPreferences, useNodeAi, type NodeAiModel } from "@toonflow/nodes-scaffold/nodeAi";
import { customProviders, languageModelRevision, modelChoices } from "@/stores/settings";

type SelectedModel = Pick<NodeAiModel, "providerId" | "modelId"> & { value: string };

const selectedModel = defineModel<string>({ default: "" });
const initialModel = selectedModel.value;
const props = withDefaults(defineProps<{
  active?: boolean;
  disabled?: boolean;
  agentLayout?: boolean;
  modelOnly?: boolean;
  syncModelSelection?: boolean;
  legacySelection?: { model: string; reasoningEffort?: string };
}>(), { active: true, disabled: false });
const emit = defineEmits<{ openSettings: [] }>();

const models = computed(() => customProviders.value.filter(provider => provider.hasApiKey && !provider.apiKeyUnavailable)
  .flatMap(provider => provider.models.map(model => ({
    providerId: provider.id,
    providerLabel: provider.label,
    modelId: model.id,
    label: model.label,
  }))));
const { getModels } = useNodeAi();
const reasoningPreferences = useModelReasoningPreferences();
const availableModels = shallowRef<NodeAiModel[]>();
const modelListFailed = ref(false);
const retryCount = ref(0);
const modelChoice = computed(() => modelChoices.value.find(model => model.value === selectedModel.value));
const preferredModel = computed(() => props.syncModelSelection ? reasoningPreferences?.getSelectedModel() : undefined);

function findModel(list: NodeAiModel[] | undefined, selected: SelectedModel) {
  return list?.find(model => model.providerId === selected.providerId && model.modelId === selected.modelId);
}

const modelCapabilities = computed(() => {
  const selected = modelChoice.value;
  return selected ? findModel(availableModels.value, selected) : undefined;
});
const reasoningLevels = computed(() => props.modelOnly ? undefined : modelCapabilities.value?.reasoningLevels ?? []);
const reasoningEffort = computed(() => modelChoice.value ? readReasoningEffort(modelChoice.value) ?? "" : "");

watch([languageModelRevision, () => !props.modelOnly && !!models.value.length, retryCount], async ([, available], _previous, onCleanup) => {
  availableModels.value = undefined;
  modelListFailed.value = false;
  if (!available) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  try {
    const list = await getModels(controller.signal);
    if (!controller.signal.aborted) availableModels.value = list;
  } catch (error) {
    if (controller.signal.aborted) return;
    modelListFailed.value = true;
    console.warn("无法读取模型思考档位", error);
  }
}, { immediate: true });
watch([modelChoices, preferredModel, () => props.syncModelSelection], ([items, preferred, syncSelection]) => {
  if (!syncSelection || !reasoningPreferences) {
    if (!selectedModel.value) selectedModel.value = items[0]?.value ?? "";
    return;
  }
  const available = preferred
    ? items.find(model => model.providerId === preferred.providerId && model.modelId === preferred.modelId)
    : items.find(model => model.value === initialModel) ?? items.find(model => model.value === props.legacySelection?.model);
  const value = available?.value ?? items[0]?.value ?? "";
  if (value !== selectedModel.value) selectedModel.value = value;
}, { immediate: true });

function retryModelList() {
  if (modelListFailed.value) retryCount.value += 1;
}

function selectModel(value: string) {
  if (!props.syncModelSelection || !reasoningPreferences) {
    selectedModel.value = value;
    return;
  }
  const model = modelChoices.value.find(model => model.value === value);
  if (model) reasoningPreferences.setSelectedModel(model);
}

function readReasoningEffort(model: SelectedModel) {
  const legacy = props.legacySelection;
  return reasoningPreferences?.get(model) ?? (legacy?.model === model.value ? legacy.reasoningEffort : undefined);
}

function saveReasoningEffort(value: string) {
  const model = modelChoice.value;
  const level = reasoningLevels.value?.find(level => level === value);
  if (model && level) reasoningPreferences?.set(model, level);
}

async function getThinkingLevel(model: SelectedModel, signal?: AbortSignal) {
  if (props.modelOnly) return;
  const selected = readReasoningEffort(model);
  const list = await getModels(signal).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new Error("无法读取模型思考档位，请重试", { cause: error });
  });
  availableModels.value = list;
  modelListFailed.value = false;
  const current = findModel(list, model);
  if (!current) throw new Error("所选模型已不可用，请重新选择");
  return resolveReasoningLevel(current.reasoningLevels, selected);
}

defineExpose({ getThinkingLevel });
</script>

<style lang="scss">
.senderActions .modelPopover.agentModelLayout {
  min-width: 58px;
  container: agentModelTrigger / inline-size;
}

@container agentModelTrigger (max-width: 145px) {
  .modelPopover.agentModelLayout .reasoningLabel { display: none; }
}

@container agentModelTrigger (max-width: 94px) {
  .modelPopover.agentModelLayout .modelButton.hasModel .modelName { display: none; }
}
</style>
