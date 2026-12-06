<template>
  <span ref="root" class="assetCover" :class="{ sceneCover: kind === 'scene' }">
    <img v-if="source" :src="source" alt="" draggable="false" decoding="async" @error="clearSource" />
    <slot v-else />
  </span>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { loadModelCover, loadSceneCover } from "./libraryAssetPreview";

const props = defineProps<{ directory: string; path: string; kind: "scene" | "model"; revision?: string }>();
const root = ref<HTMLElement>();
const visible = ref(false);
const source = ref("");
let observer: IntersectionObserver | undefined;
let objectUrl = "";

function clearSource() {
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = "";
  source.value = "";
}

watch(() => [props.directory, props.path, props.kind, props.revision] as const, clearSource);
watch(() => [visible.value, props.directory, props.path, props.kind, props.revision] as const,
  async ([show, directory, path, kind, revision], _, onCleanup) => {
    if (!show || source.value) return;
    const controller = new AbortController();
    const { signal } = controller;
    onCleanup(() => controller.abort());
    try {
      if (kind === "model") {
        const thumbnail = await loadModelCover(directory, path, revision, signal);
        if (!signal.aborted) source.value = thumbnail;
      } else {
        const thumbnail = await loadSceneCover(directory, path, signal);
        if (thumbnail && !signal.aborted) source.value = objectUrl = URL.createObjectURL(thumbnail);
      }
    } catch { /* 缩略图不可用时保留类型图标，详细错误由预览弹窗显示。 */ }
  });

onMounted(() => {
  if (!root.value || typeof IntersectionObserver === "undefined") { visible.value = true; return; }
  observer = new IntersectionObserver(([entry]) => { visible.value = !!entry?.isIntersecting; });
  observer.observe(root.value);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  clearSource();
});
</script>

<style scoped lang="scss">
.assetCover {
  display: grid;
  position: absolute;
  inset: 0;
  place-items: center;

  img { display: block; width: 100%; height: 100%; min-height: 0; object-fit: contain; }
  &.sceneCover img { object-fit: cover; }
}
</style>
