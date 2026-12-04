<template>
  <img v-if="icon" class="modelIcon" :class="{ monochrome: icon.monochrome }" :src="icon.src" :width="size" :height="size" :alt="name" />
  <svg v-else class="modelIcon fallback" :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" role="img" :aria-label="name" focusable="false">
    <rect x="6" y="6" width="12" height="12" rx="2" />
    <path d="M10 10h4v4h-4z M9 3v3m6-3v3m-6 12v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3" />
  </svg>
</template>

<script setup lang="ts">
import { computed, inject } from "vue";
import { modelIconSource } from "./modelIconSource";

const props = withDefaults(defineProps<{ model: string; label?: string; size?: number }>(), { size: 16 });
const getModelIcon = inject(modelIconSource);
const name = computed(() => props.label?.trim() || props.model || "未知模型");
const icon = computed(() => getModelIcon?.(props.model, props.label));
</script>

<style scoped>
.modelIcon {
  display: inline-block;
  flex-shrink: 0;
  vertical-align: middle;
  object-fit: contain;

  &.monochrome {
    .dark & {
      filter: invert(1);
    }
  }

  &.fallback { color: var(--el-text-color-secondary, #666); }
  &.optionIcon { margin-inline-end: 8px; }
}
</style>
