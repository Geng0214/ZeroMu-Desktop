<template>
  <section class="assetPreview" :aria-busy="loading" :aria-label="`${assetLabel}预览`">
    <div ref="viewport" class="previewViewport" role="group" :tabindex="loading || error ? undefined : 0" aria-label="方向键旋转，加减号缩放" @keydown="handleKey"></div>
    <p v-if="loading" class="previewStatus" role="status">正在加载{{ assetLabel }}…</p>
    <p v-else-if="error" class="previewStatus" role="alert">{{ error }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import axios from "axios";
import type { mountModelPreview } from "@toonflow/node-truman-map/modelPreview";
import { readLibraryModel, readLibraryScene } from "./libraryAssetPreview";

const props = defineProps<{ directory: string; path: string; kind: "model" | "scene" }>();
const assetLabel = computed(() => props.kind === "scene" ? "白模场景" : "三维模型");
const viewport = ref<HTMLElement>();
const loading = ref(true);
const error = ref("");
let activePreview: Awaited<ReturnType<typeof mountModelPreview>> | undefined;

function handleKey(event: KeyboardEvent) {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
  if (activePreview?.handleKey(event.key)) event.preventDefault();
}

watch(() => [viewport.value, props.directory, props.path, props.kind] as const, async ([target, directory, path, kind], _previous, onCleanup) => {
  if (!target) return;
  const controller = new AbortController();
  const { signal } = controller;
  let preview: typeof activePreview;
  onCleanup(() => {
    controller.abort();
    preview?.dispose();
    if (activePreview === preview) activePreview = undefined;
  });
  error.value = "";
  loading.value = true;
  const reportError = (message = "三维渲染已中断，请重新打开预览") => {
    if (!signal.aborted) error.value = message;
  };
  try {
    if (kind === "scene") {
      const [{ scene, loadModel }, { mountScenePreview }] = await Promise.all([
        readLibraryScene(directory, path, signal), import("@toonflow/node-truman-map/scenePreview"),
      ]);
      signal.throwIfAborted();
      preview = await mountScenePreview(target, scene, loadModel, signal, reportError);
    } else {
      const [content, { mountModelPreview }] = await Promise.all([
        readLibraryModel(directory, path, signal), import("@toonflow/node-truman-map/modelPreview"),
      ]);
      signal.throwIfAborted();
      preview = await mountModelPreview(target, content, signal, reportError);
    }
    if (signal.aborted) preview.dispose();
    else activePreview = preview;
  } catch (cause) {
    if (!signal.aborted) error.value = axios.isAxiosError(cause) || !(cause instanceof Error) ? `无法读取${assetLabel.value}，请重新打开预览` : cause.message;
  } finally {
    if (!signal.aborted) loading.value = false;
  }
}, { flush: "post", immediate: true });
</script>

<style scoped lang="scss">
.assetPreview {
  position: relative;
  width: 100%;
  height: clamp(240px, 52dvh, 500px);
  overflow: hidden;
  border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-light);
  .previewViewport {
    position: absolute;
    inset: 0;
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
    :deep(canvas) {
      display: block;
      width: 100%;
      height: 100%;
      cursor: grab;
      &:active { cursor: grabbing; }
    }
  }
  .previewStatus {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    margin: 0;
    padding: 20px;
    pointer-events: none;
    text-align: center;
    color: var(--el-text-color-secondary);
  }
}
</style>
