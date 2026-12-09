<template>
  <el-popover
    trigger="click"
    placement="top-start"
    :width="PANEL_WIDTH"
    :disabled="disabled"
    :show-arrow="false"
    :popper-style="popperStyle">
    <template #reference>
      <el-button class="settingsButton" text :disabled="disabled" aria-label="视频生成设置">
        <span v-if="ratio" class="ratioShape" :style="ratioStyle(ratio)" aria-hidden="true" />
        <span class="summary">{{ summary }}</span>
        <icon-chevron-down :size="12" aria-hidden="true" />
      </el-button>
    </template>
    <div class="optionPanel nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop @wheel.stop>
      <section v-if="ratios.length" class="optionSection">
        <div class="optionLabel">比例</div>
        <div class="ratioGrid">
          <button
            v-for="item in ratios"
            :key="item"
            type="button"
            class="ratioButton"
            :class="{ isActive: ratio === item }"
            :aria-pressed="ratio === item"
            :aria-label="`比例 ${item}`"
            :disabled="disabled"
            :title="ratio === item ? '再次点击恢复渠道默认' : `比例 ${item}`"
            @click="ratio = ratio === item ? '' : item">
            <span class="ratioShape" :style="ratioStyle(item)" aria-hidden="true" />
            <span>{{ item }}</span>
          </button>
        </div>
      </section>

      <section v-if="resolutions.length" class="optionSection">
        <div class="optionLabel">清晰度</div>
        <div class="optionGrid" :style="gridStyle(resolutions.length)">
          <button
            v-for="item in resolutions"
            :key="item"
            type="button"
            class="optionButton"
            :class="{ isActive: resolution === item }"
            :aria-pressed="resolution === item"
            :disabled="disabled"
            :title="resolution === item ? '再次点击恢复渠道默认' : item"
            @click="resolution = resolution === item ? '' : item">{{ item }}</button>
        </div>
      </section>

      <section v-if="!retake && durations.length" class="optionSection">
        <div class="optionLabel">视频时长</div>
        <div class="durationRow">
          <el-slider
            v-model="sliderValue"
            :min="durationMin"
            :max="durationMax"
            :step="durationStep"
            :show-tooltip="false"
            :disabled="disabled || durationMin === durationMax"
            aria-label="视频时长" />
          <span class="durationValue">{{ duration ?? "默认" }}<small v-if="duration">s</small></span>
        </div>
      </section>

      <section v-if="model?.audio === 'optional'" class="optionSection">
        <div class="switchRow">
          <span class="optionLabel">生成音频</span>
          <el-switch v-model="generateAudio" :disabled="disabled" aria-label="生成音频" />
        </div>
      </section>
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { ElButton, ElPopover, ElSlider, ElSwitch } from "element-plus";
import { IconChevronDown } from "@tabler/icons-vue";
import type { NodeMediaModel } from "@toonflow/nodes-scaffold/runtime";

const props = defineProps<{ model?: NodeMediaModel; disabled?: boolean; ratios: string[]; retake?: boolean }>();
const duration = defineModel<number | undefined>("duration", { required: true });
const resolution = defineModel<string>("resolution", { required: true });
const ratio = defineModel<string>("ratio", { required: true });
const generateAudio = defineModel<boolean>("generateAudio", { required: true });

const PANEL_WIDTH = "min(380px, calc(100vw - 24px))";
const popperStyle = { padding: "16px", borderRadius: "12px", boxShadow: "0 16px 40px rgba(0, 0, 0, 0.45)" };

const mappings = computed(() => props.model?.durationResolutionMap ?? []);
const durations = computed(() => [...new Set(mappings.value.flatMap(item => item.duration))].sort((a, b) => a - b));
const resolutions = computed(() => resolutionsFor(duration.value));
const durationMin = computed(() => durations.value[0] ?? 0);
const durationMax = computed(() => durations.value[durations.value.length - 1] ?? 0);
// 供应商给的时长是离散档位，滑杆步长取相邻档位的最小间隔，松手后再吸附到最近的合法值。
const durationStep = computed(() => {
  const gaps = durations.value.slice(1).map((value, index) => value - durations.value[index]).filter(value => value > 0);
  return gaps.length ? Math.min(...gaps) : 1;
});
const sliderValue = computed({
  get: () => duration.value ?? durationMin.value,
  set: (value: number) => {
    const nearest = durations.value.reduce((closest, item) => Math.abs(item - value) < Math.abs(closest - value) ? item : closest, durationMin.value);
    duration.value = nearest;
  },
});
// 摘要只列已设置的项；一项都没设置时用「默认」占位，避免出现「默认 · 768P」这种自相矛盾的组合。
const details = computed(() => [ratio.value, resolution.value, duration.value ? `${duration.value}s` : ""].filter(Boolean));
const summary = computed(() => (details.value.length ? details.value.join(" · ") : "默认"));

function resolutionsFor(value: number | undefined) {
  return [...new Set(mappings.value.filter(item => value === undefined || item.duration.includes(value)).flatMap(item => item.resolution))];
}

// 分段按钮最多三列，选项不足三列时按实际数量均分，和参考图里两三项撑满一行的效果一致。
function gridStyle(length: number) {
  return { gridTemplateColumns: `repeat(${Math.min(Math.max(length, 1), 3)}, minmax(0, 1fr))` };
}

function ratioStyle(value: string) {
  const [width = 1, height = 1] = value.split(":").map(Number);
  return { width: `${20 * Math.min(width / height, 1)}px`, height: `${20 * Math.min(height / width, 1)}px` };
}
</script>

<style scoped lang="scss">
.ratioShape {
  display: inline-block;
  flex: none;
  border: 1px solid currentColor;
  border-radius: 2px;
  box-sizing: border-box;
}

.settingsButton {
  flex-shrink: 0;
  :deep(> span) { gap: 6px; }
  .summary { font-variant-numeric: tabular-nums; }
}

.optionPanel {
  display: flex;
  flex-direction: column;
  text-align: left;

  .optionSection + .optionSection { margin-top: 14px; }

  .optionLabel {
    margin-bottom: 8px;
    color: var(--el-text-color-secondary);
    font-size: 13px;
    line-height: 18px;
  }

  .optionGrid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  button {
    min-width: 0;
    border: 1px solid var(--el-border-color-light);
    border-radius: 8px;
    background: transparent;
    color: var(--el-text-color-regular);
    font: inherit;
    cursor: pointer;
    transition: border-color 0.15s, background-color 0.15s, color 0.15s;

    &:hover:not(:disabled) {
      border-color: var(--el-border-color-darker);
      color: var(--el-text-color-primary);
    }

    &.isActive {
      border-color: var(--el-text-color-regular);
      background: var(--el-fill-color-light);
      color: var(--el-text-color-primary);
    }

    &:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    &:focus-visible {
      outline: 2px solid var(--el-color-primary);
      outline-offset: 1px;
    }
  }

  .optionButton {
    height: 40px;
    padding: 0 10px;
    overflow: hidden;
    font-size: 14px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ratioGrid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 8px;
  }

  .ratioButton {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    height: 58px;
    padding: 0 4px;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }

  .durationRow {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 2px 0;

    :deep(.el-slider) {
      flex: 1;
      min-width: 0;
      --el-slider-height: 4px;
      --el-slider-button-size: 14px;
      --el-slider-button-wrapper-offset: -16px;
      --el-slider-main-bg-color: var(--el-text-color-regular);
      --el-slider-runway-bg-color: var(--el-border-color-light);
    }

    .durationValue {
      display: inline-flex;
      flex: none;
      gap: 2px;
      align-items: baseline;
      justify-content: center;
      width: 60px;
      height: 34px;
      padding-top: 8px;
      border: 1px solid var(--el-border-color-light);
      border-radius: 8px;
      color: var(--el-text-color-primary);
      font-size: 14px;
      font-variant-numeric: tabular-nums;
      small { color: var(--el-text-color-secondary); font-size: 11px; }
    }
  }

  .switchRow {
    display: flex;
    align-items: center;
    justify-content: space-between;

    .optionLabel { margin: 0; }
  }
}
</style>
