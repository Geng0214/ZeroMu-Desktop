<template>
  <dl class="nodeCounts" aria-label="画布元素">
    <div v-for="item in nodeCounts" :key="item.label" class="nodeCount">
      <dt>{{ item.label }}</dt>
      <dd>{{ item.count }}</dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useVueFlow } from "@vue-flow/core";
import { translate } from "@toonflow/i18n/vue";

const props = defineProps<{ flowId?: string }>();
const { getNodes } = useVueFlow(props.flowId);

const nodeCounts = computed(() => {
  const counts = { text: 0, image: 0, video: 0, audio: 0, group: 0, other: 0 };
  for (const { hidden, type } of getNodes.value) {
    if (hidden) continue;
    const mediaType = /^remote-(text|image|video|audio)(?:Generation)?Node$/.exec(type ?? "")?.[1] as "text" | "image" | "video" | "audio" | undefined;
    counts[mediaType ?? (type === "canvasGroup" ? "group" : "other")]++;
  }
  return [
    { label: translate("文本"), count: counts.text },
    { label: translate("图片"), count: counts.image },
    { label: translate("视频"), count: counts.video },
    { label: translate("音频"), count: counts.audio },
    ...(counts.group ? [{ label: translate("分组"), count: counts.group }] : []),
    ...(counts.other ? [{ label: translate("其他"), count: counts.other }] : []),
  ];
});
</script>

<style scoped lang="scss">
.nodeCounts {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  margin: 0;
  padding: 4px 8px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.5;

  .nodeCount {
    display: flex;
    align-items: baseline;
    gap: 4px;

    dd {
      margin: 0;
      color: var(--el-text-color-primary);
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
  }
}
</style>
