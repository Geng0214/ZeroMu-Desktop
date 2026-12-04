<template>
  <div class="modelPopover" :class="{ agentModelLayout: agentLayout }">
    <el-popover
      v-model:visible="visible"
      trigger="click"
      placement="top-start"
      :width="340"
      :offset="10"
      :showArrow="false"
      :popperClass="agentLayout ? 'agentModelPopover agentModelOptions' : 'agentModelPopover'"
      :popperStyle="{ padding: agentLayout ? '14px' : '20px', maxWidth: 'calc(100vw - 24px)' }">
      <template #reference>
        <el-button
          class="modelButton"
          :class="{ hasModel: selectedModelChoice }"
          text
          :disabled="disabled"
          :aria-label="!showReasoning ? '选择文本模型' : agentLayout ? triggerLabel : '模型与推理设置'"
          :aria-expanded="agentLayout ? visible : undefined"
          :title="agentLayout ? triggerLabel : undefined">
          <modelIcon v-if="selectedModelChoice" :model="selectedModelChoice.modelId" :label="selectedModelChoice.label" :size="14" aria-hidden="true" />
          <span class="modelName">{{ selectedModelChoice?.label ?? "选择模型" }}</span>
          <span v-if="showReasoning && agentLayout && selectedModelChoice" class="reasoningBadge" :data-effort="currentReasoning.value" aria-hidden="true">
            <component :is="currentReasoning.icon" :size="14" :strokeWidth="1.7" />
            <span class="reasoningLabel">{{ currentReasoning.label }}</span>
          </span>
          <template v-else-if="showReasoning && !agentLayout">
            ·
            <span class="reasoningLabel">{{ currentReasoning.label }}</span>
          </template>
          <icon-chevron-down :size="12" aria-hidden="true" />
        </el-button>
      </template>
      <el-form v-if="modelChoices.length" class="modelOptions" labelPosition="top">
        <el-form-item label="模型">
          <el-select v-model="selectedModel" filterable :disabled="disabled" :teleported="false" placeholder="选择模型" aria-label="选择模型">
            <template #prefix>
              <modelIcon v-if="selectedModelChoice" :model="selectedModelChoice.modelId" :label="selectedModelChoice.label" aria-hidden="true" />
            </template>
            <el-option-group v-for="provider in modelGroups" :key="provider.id" :label="provider.label">
              <el-option v-for="model in provider.models" :key="model.id" :label="model.label" :value="JSON.stringify([provider.id, model.id])">
                <el-space :size="8">
                  <modelIcon :model="model.id" :label="model.label" aria-hidden="true" />
                  <span>{{ model.label }}</span>
                </el-space>
              </el-option>
            </el-option-group>
          </el-select>
        </el-form-item>
        <fieldset v-if="showReasoning && (selectedModelChoice || !agentLayout)" class="reasoningField">
          <legend>推理等级</legend>
          <div class="reasoningSlider" :style="{ '--reasoningProgress': reasoningIndex / (reasoningLevels.length - 1) }">
            <div class="reasoningTrack" aria-hidden="true">
              <div class="reasoningFill" />
            </div>
            <span class="reasoningThumb" aria-hidden="true"></span>
            <input v-model.number="reasoningIndex" class="reasoningRange" type="range" min="0" :max="reasoningLevels.length - 1"
              step="1" :disabled="disabled" aria-label="推理等级" :aria-valuetext="currentReasoning.label" />
            <div class="reasoningStops" aria-hidden="true">
              <span v-for="(level, index) in reasoningLevels" :key="level.value" :class="{ currentStop: index === reasoningIndex }">{{ level.label }}</span>
            </div>
          </div>
        </fieldset>
      </el-form>
      <div v-else class="modelEmpty">
        <p>当前没有可用的文本模型。</p>
        <el-button type="primary" @click="openSettings">打开模型配置</el-button>
      </div>
    </el-popover>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { IconAntennaBars1, IconAntennaBars3, IconAntennaBars5, IconBolt, IconChevronDown, IconCircleOff } from "@tabler/icons-vue";
import { modelIcon } from "@toonflow/model-icons";
import type { NodeAiModel } from "@toonflow/nodes-scaffold/nodeAi";
import { agentThinkingLevels } from "@toonflow/server/agent/types";
import { customProviders, modelChoices } from "@/stores/settings";

const selectedModel = defineModel<string>({ default: "" });
const reasoningEffort = defineModel<string>("reasoningEffort", { default: "off" });
const props = withDefaults(defineProps<{
  active?: boolean;
  disabled?: boolean;
  agentLayout?: boolean;
  modelOnly?: boolean;
  supportedReasoningLevels?: NodeAiModel["reasoningLevels"];
}>(), { active: true, disabled: false });
const emit = defineEmits<{ openSettings: [] }>();
const visible = ref(false);
function openSettings() {
  visible.value = false;
  emit("openSettings");
}
const reasoningPresentation = {
  "": { label: "默认", icon: IconCircleOff },
  off: { label: "关闭", icon: IconCircleOff },
  minimal: { label: "最小", icon: IconAntennaBars1 },
  low: { label: "低", icon: IconAntennaBars1 },
  medium: { label: "中", icon: IconAntennaBars3 },
  high: { label: "高", icon: IconAntennaBars5 },
  xhigh: { label: "Ultra", icon: IconBolt },
  max: { label: "最高", icon: IconBolt },
};
const reasoningLevels = computed(() => {
  const supported = props.supportedReasoningLevels;
  const values = supported?.length ? ["", ...supported] as const : agentThinkingLevels;
  return values.map(value => ({ value, ...reasoningPresentation[value] }));
});
const showReasoning = computed(() => !props.modelOnly && (props.supportedReasoningLevels === undefined || !!props.supportedReasoningLevels.length));
const modelGroups = computed(() => customProviders.value.filter(provider => provider.hasApiKey && !provider.apiKeyUnavailable));
const selectedModelChoice = computed(() => modelChoices.value.find(item => item.value === selectedModel.value));
const reasoningIndex = computed({
  get: () => Math.max(0, reasoningLevels.value.findIndex(item => item.value === reasoningEffort.value)),
  set: (index: number) => {
    const level = reasoningLevels.value[index];
    if (level) reasoningEffort.value = level.value;
  },
});
const currentReasoning = computed(() => reasoningLevels.value[reasoningIndex.value]!);
const triggerLabel = computed(() => selectedModelChoice.value && showReasoning.value
  ? `模型与推理设置，${selectedModelChoice.value.label}，推理等级${currentReasoning.value.label}`
  : "选择模型");
watch(selectedModel, () => {
  if (props.supportedReasoningLevels !== undefined) reasoningEffort.value = "";
  else if (!props.agentLayout) reasoningEffort.value = "off";
});
watch(modelChoices, items => {
  if (!selectedModel.value) selectedModel.value = items[0]?.value ?? "";
}, { immediate: true });
watch(() => !props.active || props.disabled, close => { if (close) visible.value = false; });
</script>

<style lang="scss">
.modelPopover {
  display: inline-flex;
  min-width: 0;
  max-width: 100%;

  .modelButton {
    max-width: 100%;
    min-width: 0;
    height: 28px;
    padding: 0 8px;
    color: var(--el-text-color-regular);

    > span {
      display: flex;
      gap: 6px;
      min-width: 0;
    }
    svg {
      flex-shrink: 0;
    }

    .reasoningLabel {
      flex-shrink: 0;
      color: var(--el-text-color-secondary);
      font-size: 12px;
    }

    .modelName {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      text-align: left;
    }
  }
}

.modelPopover.agentModelLayout {
  .modelButton {
    padding-inline: 5px;
    font-size: 12px;

    &[aria-expanded="true"] { background: var(--el-fill-color); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
    > span { gap: 4px; }
    .modelName { font-weight: 500; }

    .reasoningBadge {
      display: inline-flex;
      flex-shrink: 0;
      align-items: center;
      gap: 3px;
      margin-left: 2px;
      padding-left: 5px;
      border-left: 1px solid var(--el-border-color-light);

      .reasoningLabel { font-size: 11px; }
    }
  }
}

.senderActions .modelPopover.agentModelLayout {
  min-width: 58px;
  container: agentModelTrigger / inline-size;
}

@container agentModelTrigger (max-width: 145px) {
  .modelPopover.agentModelLayout .modelButton .reasoningLabel { display: none; }
}

@container agentModelTrigger (max-width: 94px) {
  .modelPopover.agentModelLayout .modelButton.hasModel .modelName { display: none; }
}

.agentModelPopover {
  .modelEmpty p { margin: 0 0 12px; }

  .modelOptions {
    .el-form-item {
      margin-bottom: 24px;

      &:last-child {
        margin-bottom: 0;
      }
      .el-form-item__label {
        margin-bottom: 10px;
        font-weight: 500;
        color: var(--el-text-color-primary);
      }
    }
    .reasoningField {
      min-width: 0;
      margin: 0;
      padding: 0;
      border: 0;

      legend {
        margin-bottom: 10px;
        color: var(--el-text-color-primary);
        font-weight: 500;
      }
      .reasoningSlider {
        --reasoningThumbSize: 30px;
        --reasoningTravelTime: 180ms;
        --reasoningEase: cubic-bezier(.22, .75, .24, 1);
        --reasoningOffset: calc((100% - var(--reasoningThumbSize)) * var(--reasoningProgress));
        position: relative;

        &:has(.reasoningRange:active) {
          --reasoningTravelTime: 75ms;
          .reasoningThumb { transform: scale(.94); }
        }

        .reasoningTrack {
          position: absolute;
          inset: 3px 0 auto;
          height: calc(var(--reasoningThumbSize) - 6px);
          overflow: hidden;
          pointer-events: none;
          border-radius: 999px;
          background: linear-gradient(100deg, light-dark(#dce3fa, #2c385c), light-dark(#ebe2fe, #3b315b));

          .reasoningFill {
            position: absolute;
            inset: 0;
            clip-path: inset(0 calc(100% - var(--reasoningThumbSize) - var(--reasoningOffset)) 0 0);
            transition: clip-path var(--reasoningTravelTime) var(--reasoningEase);
            background:
              radial-gradient(circle at 7% 32%, #fff9 0 1px, transparent 1.8px),
              radial-gradient(circle at 10% 67%, #fffb 0 .8px, transparent 1.6px),
              radial-gradient(circle at 14% 50%, #fff9 0 1.2px, transparent 2.2px),
              radial-gradient(circle at 20% 42%, #fff8 0 .8px, transparent 1.6px),
              radial-gradient(circle at 29% 25%, #fffc 0 1px, transparent 1.8px),
              radial-gradient(circle at 42% 68%, #fffc 0 1.2px, transparent 2px),
              radial-gradient(circle at 47% 34%, #fffb 0 1px, transparent 1.8px),
              radial-gradient(circle at 51% 72%, #fff6 0 .8px, transparent 1.6px),
              radial-gradient(circle at 55% 46%, #fff9 0 .8px, transparent 1.6px),
              radial-gradient(circle at 61% 68%, #fffb 0 1px, transparent 1.8px),
              radial-gradient(circle at 73% 36%, #fff9 0 1.4px, transparent 2.4px),
              radial-gradient(circle at 88% 35%, #fff7 0 1px, transparent 1.8px),
              linear-gradient(105deg, #224ad7, #7860f1 32%, #a47af7 51%, #7850ef 73%, #6253e9);
          }
        }

        .reasoningThumb {
          position: absolute;
          top: 0;
          left: var(--reasoningOffset);
          width: var(--reasoningThumbSize);
          height: var(--reasoningThumbSize);
          pointer-events: none;
          border-radius: 50%;
          background: #fff;
          box-shadow: 0 1px 4px #160d3c45;
          transition: left var(--reasoningTravelTime) var(--reasoningEase), transform 120ms ease-out;
        }

        .reasoningRange {
          position: relative;
          display: block;
          width: 100%;
          height: var(--reasoningThumbSize);
          margin: 0;
          appearance: none;
          border-radius: 999px;
          background: transparent;
          cursor: pointer;

          &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 3px; }
          &:disabled { cursor: default; }
          // ACT: 原生手柄确定实际拖动范围，视觉手柄负责过渡。
          &::-webkit-slider-thumb {
            appearance: none;
            width: var(--reasoningThumbSize);
            height: var(--reasoningThumbSize);
            border: 0;
            opacity: 0;
          }
          &::-moz-range-thumb {
            width: var(--reasoningThumbSize);
            height: var(--reasoningThumbSize);
            border: 0;
            opacity: 0;
          }
          &::-moz-range-track { background: transparent; }
        }

        .reasoningStops {
          display: flex;
          justify-content: space-between;
          margin: 7px calc(var(--reasoningThumbSize) / 2) 0;
          color: var(--el-text-color-secondary);
          font-size: 12px;
          line-height: 1.3;
          pointer-events: none;

          span { display: flex; flex: 0 0 0; justify-content: center; white-space: nowrap; transition: color 140ms ease-out; }
          .currentStop { color: var(--el-text-color-primary); font-weight: 600; }
        }

        @media (prefers-reduced-motion: reduce) {
          .reasoningTrack .reasoningFill, .reasoningThumb, .reasoningStops span { transition: none; }
          &:has(.reasoningRange:active) .reasoningThumb { transform: none; }
        }

        @media (forced-colors: active) {
          .reasoningTrack, .reasoningThumb { forced-color-adjust: none; }
          .reasoningTrack { outline: 1px solid ButtonText; background: Canvas; }
          .reasoningTrack .reasoningFill { background: Highlight; }
          .reasoningThumb { border: 1px solid ButtonText; background: ButtonFace; }
        }
      }
    }
  }
}

.agentModelOptions {
  .modelOptions .el-form-item { margin-bottom: 16px; }
}

.modelPopover.agentModelLayout .reasoningBadge {
  --effortColor: var(--el-text-color-secondary);

  &[data-effort="medium"] { --effortColor: var(--el-color-primary); }
  &[data-effort="off"] { --effortColor: var(--el-text-color-placeholder); }
  &[data-effort="high"],
  &[data-effort="xhigh"] { --effortColor: light-dark(#6443ba, #b7a6ff); }
  svg { color: var(--effortColor); }
}
</style>
