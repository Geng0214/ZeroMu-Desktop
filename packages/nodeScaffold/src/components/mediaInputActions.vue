<template>
  <div class="mediaInputActions nodrag nopan" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop>
    <input ref="fileInput" type="file" :accept="`${kind}/*`" hidden :disabled="disabled || !!selection" @change="readUpload" />
    <el-button :icon="IconUpload" :loading="uploading" :disabled="disabled || !!selection" :aria-label="`上传${mediaNames[kind]}`" @click.stop="fileInput?.click()">上传</el-button>
    <el-button :icon="IconFolders" :loading="!!selection" :disabled="disabled || !selectAsset" :aria-label="`从素材库选择${mediaNames[kind]}`" @click.stop="chooseAsset">从素材库选择</el-button>
  </div>
</template>

<script setup lang="ts">
import { inject, onScopeDispose, ref, shallowRef } from "vue";
import { ElButton } from "element-plus";
import { IconFolders, IconUpload } from "@tabler/icons-vue";
import type { NodeAssetKind, SelectNodeAsset } from "../workspaceFiles";
import { showNodeError } from "../showNodeError";

const props = defineProps<{ kind: NodeAssetKind; disabled?: boolean; uploading?: boolean }>();
const emit = defineEmits<{ file: [File] }>();
const selectAsset = inject<SelectNodeAsset | undefined>("selectNodeAsset", undefined);
const fileInput = ref<HTMLInputElement>();
const selection = shallowRef<AbortController>();
const mediaNames = { image: "图片", video: "视频", audio: "音频" };

function readUpload(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (file && !props.disabled && !selection.value) emit("file", file);
}

async function chooseAsset() {
  if (props.disabled || selection.value || !selectAsset) return;
  const controller = new AbortController();
  selection.value = controller;
  try {
    const file = await selectAsset(props.kind, controller.signal);
    if (!controller.signal.aborted && file && !props.disabled) emit("file", file);
  } catch (error) {
    if (!controller.signal.aborted) showNodeError(error, "素材读取失败");
  } finally {
    selection.value = undefined;
  }
}

onScopeDispose(() => selection.value?.abort());
</script>

<style scoped lang="scss">
.mediaInputActions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-width: 0;

  .el-button {
    margin: 0;
    font-size: var(--ui-canvas-node-copy-size, 13px);
  }
}
</style>
