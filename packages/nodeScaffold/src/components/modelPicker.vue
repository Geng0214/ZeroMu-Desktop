<template>
  <div class="modelPicker">
    <el-popover
      v-model:visible="visible"
      trigger="click"
      placement="top-start"
      :width="340"
      :offset="10"
      :showArrow="false"
      popperClass="modelPickerPopover">
      <template #reference>
        <el-button class="modelButton" :class="{ hasModel: selected }" text :disabled="disabled || !active"
          :aria-label="triggerLabel" :aria-expanded="visible" :title="triggerLabel">
          <modelIcon v-if="selected" :model="selected.modelId" :label="selected.iconLabel || selected.label" :size="14" aria-hidden="true" />
          <span class="modelName">{{ selected?.label || (loading ? '读取模型…' : placeholder) }}</span>
          <span v-if="currentReasoning" class="reasoningLabel" aria-hidden="true">· {{ currentReasoning.label }}</span>
          <icon-chevron-down :size="12" aria-hidden="true" />
        </el-button>
      </template>
      <el-form v-if="models.length" class="modelOptions" labelPosition="top" @submit.prevent>
        <el-form-item label="模型">
          <el-select v-model="selectedModel" filterable :clearable="clearable" :valueOnClear="''"
            :loading="loading" :disabled="disabled" :teleported="false" :placeholder="placeholder" :aria-label="ariaLabel || '选择模型'"
            @change="finishSelection">
            <template v-if="selected" #prefix>
              <modelIcon :model="selected.modelId" :label="selected.iconLabel || selected.label" aria-hidden="true" />
            </template>
            <el-option-group v-for="provider in modelGroups" :key="provider.id" :label="provider.label">
              <el-option v-for="model in provider.models" :key="model.value" :value="model.value" :label="model.label" :disabled="model.disabled">
                <span class="modelOption"><modelIcon :model="model.modelId" :label="model.iconLabel || model.label" aria-hidden="true" />{{ model.label }}</span>
              </el-option>
            </el-option-group>
          </el-select>
        </el-form-item>
        <fieldset v-if="currentReasoning" class="reasoningField">
          <legend>思考等级</legend>
          <div class="reasoningSlider" :style="{ '--reasoningProgress': reasoningIndex / Math.max(1, reasoningOptions.length - 1) }">
            <div class="reasoningTrack" aria-hidden="true"><div class="reasoningFill" /></div>
            <span class="reasoningThumb" aria-hidden="true" />
            <input v-model.number="reasoningIndex" class="reasoningRange" type="range" min="0" :max="reasoningOptions.length - 1"
              step="1" :disabled="disabled || reasoningOptions.length < 2" aria-label="思考等级" :aria-valuetext="currentReasoning.label" />
            <div class="reasoningStops" aria-hidden="true">
              <span v-for="(level, index) in reasoningOptions" :key="level.value" :class="{ currentStop: index === reasoningIndex }">{{ level.label }}</span>
            </div>
          </div>
        </fieldset>
      </el-form>
      <div v-else class="modelEmpty">
        <slot name="empty" :close="close">
          <p>{{ loading ? '正在读取模型…' : '当前没有可用的模型。' }}</p>
        </slot>
      </div>
    </el-popover>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { ElButton, ElForm, ElFormItem, ElOption, ElOptionGroup, ElPopover, ElSelect } from "element-plus";
import { IconChevronDown } from "@tabler/icons-vue";
import { modelIcon } from "@toonflow/model-icons";
import { groupNodeModels, resolveReasoningLevel, type NodeAiModel } from "../nodeAi";

type ModelOption = {
  modelId: string;
  label: string;
  iconLabel?: string;
  providerId?: string;
  providerLabel?: string;
  value?: string;
  disabled?: boolean;
};

const props = withDefaults(defineProps<{
  models: readonly ModelOption[];
  reasoningLevels?: NodeAiModel["reasoningLevels"];
  active?: boolean;
  disabled?: boolean;
  loading?: boolean;
  clearable?: boolean;
  placeholder?: string;
  ariaLabel?: string;
}>(), { active: true, placeholder: "选择模型" });

const selectedModel = defineModel<string>({ required: true });
const reasoningEffort = defineModel<string>("reasoningEffort", { default: "" });
const emit = defineEmits<{ open: [] }>();
const visible = ref(false);
const options = computed(() => props.models.map(model => ({
  ...model,
  providerId: model.providerId ?? "",
  providerLabel: model.providerLabel || model.providerId || "模型",
  value: model.value ?? JSON.stringify([model.providerId, model.modelId]),
})));
const modelGroups = computed(() => groupNodeModels(options.value));
const selected = computed(() => options.value.find(model => model.value === selectedModel.value));
const reasoningLabels = { off: "关闭", minimal: "最小", low: "低", medium: "中", high: "高", xhigh: "Ultra", max: "最高" };
const availableLevels = computed(() => selected.value ? props.reasoningLevels ?? [] : []);
const reasoningOptions = computed(() => availableLevels.value.map(value => ({ value, label: reasoningLabels[value] })));
const reasoningIndex = computed({
  get: () => reasoningOptions.value.findIndex(level => level.value === resolveReasoningLevel(availableLevels.value, reasoningEffort.value)),
  set: (index: number) => {
    const level = reasoningOptions.value[index];
    if (level) reasoningEffort.value = level.value;
  },
});
const currentReasoning = computed(() => reasoningOptions.value[reasoningIndex.value]);
const triggerLabel = computed(() => {
  const label = props.ariaLabel || (currentReasoning.value ? "模型与思考设置" : props.placeholder);
  if (!selected.value) return label;
  return [label, selected.value.label, currentReasoning.value && "思考等级" + currentReasoning.value.label].filter(Boolean).join("，");
});

function open() {
  if (props.active && !props.disabled) visible.value = true;
}
function close() { visible.value = false; }
async function finishSelection() {
  await nextTick();
  if (props.reasoningLevels === undefined) close();
}
defineExpose({ open, close });
watch(visible, value => { if (value) emit("open"); });
watch(() => !props.active || props.disabled, blocked => { if (blocked) close(); });
</script>

<style lang="scss">
.modelPicker {
  display: inline-flex;
  min-width: 0;
  max-width: 100%;

  .modelButton {
    max-width: 100%;
    min-width: 0;
    height: 28px;
    padding: 0 8px;
    color: var(--el-text-color-regular);

    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
    &[aria-expanded="true"] { background: var(--el-fill-color); }
    > span { display: flex; gap: 6px; min-width: 0; }
    svg { flex-shrink: 0; }
    .modelName { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .reasoningLabel { flex-shrink: 0; color: var(--el-text-color-secondary); font-size: 12px; }
  }
}

.modelPickerPopover.el-popover {
  max-width: calc(100vw - 24px);
  padding: 20px;

  .modelOption { display: inline-flex; gap: 8px; align-items: center; }
}

.modelPickerPopover {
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
</style>
