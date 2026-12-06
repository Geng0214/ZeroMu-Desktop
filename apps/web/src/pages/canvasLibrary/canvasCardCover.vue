<template>
  <div class="coverFrame" aria-hidden="true">
    <img v-if="imageUrl" :key="imageUrl" :src="imageUrl" alt="" loading="lazy" decoding="async" @error="handleImageError" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { renderCanvasCover } from "@/pages/workspace/panels/canvas/canvasCover";

const props = defineProps<{ coverUrl?: string; graph?: Parameters<typeof renderCanvasCover>[0] }>();
const failedCover = ref<string>();
const generatedCover = ref<string>();
const savedCover = computed(() => props.coverUrl !== failedCover.value ? props.coverUrl : undefined);
const imageUrl = computed(() => savedCover.value || generatedCover.value);

watch([savedCover, () => props.graph], async ([cover, graph], _previous, onCleanup) => {
  generatedCover.value = undefined;
  if (cover || !graph?.nodes.length) return;
  let cancelled = false;
  let objectUrl: string | undefined;
  onCleanup(() => {
    cancelled = true;
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  });
  try {
    const image = await renderCanvasCover(graph);
    if (!cancelled && image?.size) {
      objectUrl = URL.createObjectURL(image);
      generatedCover.value = objectUrl;
    }
  } catch (error) {
    console.warn("画布封面生成失败", error);
  }
}, { immediate: true });

function handleImageError(event: Event) {
  const source = (event.currentTarget as HTMLImageElement).getAttribute("src");
  if (source !== imageUrl.value) return;
  if (savedCover.value) failedCover.value = savedCover.value;
  else generatedCover.value = undefined;
}
</script>

<style scoped lang="scss">
.coverFrame {
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: var(--indexCardRadius) var(--indexCardRadius) 0 0;
  background: var(--homeBg);

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
}
</style>
