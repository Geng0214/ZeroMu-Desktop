<template>
  <span class="modelLabel"><modelIcon v-if="modelId" :model="modelId" aria-hidden="true" /><span>{{ label }}</span></span>
</template>

<script setup lang="ts">
import { modelIcon } from "@toonflow/model-icons/view";
defineProps<{ label: string; modelId?: string; providerId?: string }>();
</script>

<style scoped lang="scss">
.modelLabel {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  gap: 6px;
  > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
}
</style>
