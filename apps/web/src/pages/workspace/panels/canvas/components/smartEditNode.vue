<template>
  <section class="smartEditNode" :class="{ selected }">
    <div class="nodeCard">
      <header class="nodeHeader">
        <icon-player-play :size="13" aria-hidden="true" />
        <span class="nodeTitle">{{ data.label || "剪辑器" }}</span>
      </header>
      <div class="nodeBody">
        <div class="previewFrame">
          <video
            v-if="activeSource && sourceUrls[activeSource.id]"
            :key="activeSource.id"
            :src="sourceUrls[activeSource.id]"
            muted
            playsinline
            draggable="false"
            preload="metadata"
            aria-label="剪辑器预览"
            @loadedmetadata="setDuration(activeSource.id, $event)" />
          <span v-else class="emptyPreview">{{ activeSource ? "正在载入视频…" : sourceIssues.length ? "已连接的视频暂不可剪辑" : "连接视频节点以开始剪辑" }}</span>
          <button class="openEditor" type="button" :disabled="importing" @pointerdown.stop @mousedown.stop @click.stop="openEditor">
            <icon-scissors :size="24" aria-hidden="true" />
            <span>{{ importing ? "正在导入视频…" : "打开剪辑器" }}</span>
          </button>
        </div>
        <p v-if="importError || (!videoSources.length && sourceIssues.length)" class="importError" role="alert">{{ importError || sourceIssues.join("；") }}</p>
        <div class="timelinePreview" aria-label="时间轴预览">
          <div class="timeRuler" aria-hidden="true">
            <span v-for="tick in timelineTicks" :key="tick">{{ formatTime(tick) }}</span>
          </div>
          <div v-for="source in videoSources.slice(0, 64)" :key="source.id" class="trackRow" :title="source.label">
            <span class="trackName">{{ source.label }}</span>
            <button class="clipStrip" type="button" :aria-label="`预览 ${source.label}`" :aria-pressed="activeSource?.id === source.id" @click.stop="activeSourceId = source.id">
              <video v-if="sourceUrls[source.id]" :src="sourceUrls[source.id]" muted playsinline draggable="false" preload="metadata" tabindex="-1" />
              <span v-else class="emptyTrack" />
            </button>
          </div>
        </div>
      </div>
    </div>
    <handle id="video" type="target" :position="Position.Left" :isValidConnection="validateConnection" aria-label="视频输入">
      <icon-circle-dashed class="dashedHandleIcon" :size="16" aria-hidden="true" />
      <icon-circle class="solidHandleIcon" :size="16" aria-hidden="true" />
    </handle>
  </section>
</template>

<script setup lang="ts">
import { computed, inject, onScopeDispose, ref, watch } from "vue";
import { Handle, Position, useVueFlow, type NodeProps } from "@vue-flow/core";
import { IconCircle, IconCircleDashed, IconPlayerPlay, IconScissors } from "@tabler/icons-vue";
import { useNodeInputs } from "@toonflow/nodes-scaffold/nodeInputs";
import { validateConnection, type NodeHandle } from "@toonflow/nodes-scaffold/connection";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { productionError, useProductionStore } from "@/stores/production";
import { useWorkspaceStore } from "@/stores/workspace";
import { nodeTools, z } from "@toonflow/nodes-scaffold/nodeTools";

type VideoSource = { id: string; source: string; sourceHandle: string; label: string; prompt: string; url: string; mimeType: string };

const props = defineProps<NodeProps>();
const { findNode } = useVueFlow();
const getCanvasContext = inject<() => { id: string } | undefined>("canvas");
const inputs = useNodeInputs();
const workspace = useWorkspaceStore();
const files = useWorkspaceFiles(() => workspace.activeDirectory);
const production = useProductionStore();
const importing = ref(false);
const importError = ref("");
let disposed = false;
const id = props.id;
const data = props.data as typeof props.data & { label?: string; handles?: NodeHandle[] };
const connectedInputs = computed(() => inputs.getTargetValues(id, "video"));
const videoSources = computed<VideoSource[]>(() => connectedInputs.value.flatMap(input => {
  const value = input.value;
  if (!value || typeof value !== "object" || !("url" in value) || typeof value.url !== "string" || !value.url.trim()
    || !("mimeType" in value) || typeof value.mimeType !== "string" || !value.mimeType.startsWith("video/")) return [];
  const sourceNode = findNode(input.source);
  return [{
    id: `${input.source}:${input.sourceHandle}`,
    source: input.source,
    sourceHandle: input.sourceHandle,
    label: String(sourceNode?.data.label || "视频"),
    prompt: typeof sourceNode?.data.prompt === "string" ? sourceNode.data.prompt.slice(0, 100000) : "",
    url: value.url,
    mimeType: value.mimeType,
  }];
}));
const sourceUrls = ref<Record<string, string>>({});
const sourceDurations = ref<Record<string, number>>({});
const activeSourceId = ref("");
const activeSource = computed(() => videoSources.value.find(source => source.id === activeSourceId.value) ?? videoSources.value[0]);
const selected = computed(() => props.selected === true);
// 连接存在但输出不可剪时给出具体原因，避免按钮静默失效让用户以为功能坏了。
const sourceIssues = computed(() => connectedInputs.value.flatMap(input => {
  const label = String(findNode(input.source)?.data.label || "视频");
  const value = input.value;
  if (!value || typeof value !== "object") return [`${label}：尚未输出视频，请先生成或上传视频`];
  if (!("url" in value) || typeof value.url !== "string" || !value.url.trim()) return [`${label}：输出视频地址无效，请重新生成`];
  if (!("mimeType" in value) || typeof value.mimeType !== "string" || !value.mimeType.startsWith("video/")) return [`${label}：输出的不是视频文件`];
  if (/^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(value.url)) return [`${label}：视频还未保存到当前工作区，请先保存到工作区再剪辑`];
  return [];
}));
const totalDuration = computed(() => videoSources.value.reduce((sum, source) => sum + (sourceDurations.value[source.id] || 0), 0));
const timelineTicks = computed(() => {
  const duration = totalDuration.value || 8;
  return Array.from({ length: 7 }, (_, index) => duration * index / 6);
});

async function openEditor() {
  if (importing.value) return;
  const directory = production.directory;
  // 没有可导入的视频也直接打开编辑器，避免按钮看起来像坏的；连接了视频才走导入。
  if (!videoSources.value.length) {
    importError.value = connectedInputs.value.length ? sourceIssues.value.join("；") : "";
    production.openSmartEdit(String(data.sequenceId ?? ""));
    return;
  }
  importing.value = true;
  importError.value = "";
  try {
    production.requireDirectory(directory);
    if (videoSources.value.length > 64) throw new Error("每次剪辑最多导入 64 个视频，请减少连接后重试。所有视频连接均已保留。");
    const canvasId = getCanvasContext?.()?.id;
    if (!canvasId) throw new Error("画布尚未就绪，请稍后重试。");
    const sources = videoSources.value.map(source => {
      if (/^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(source.url)) throw new Error("请先把连接的视频保存到当前工作区，再导入剪辑。");
      return { path: source.url, mimeType: source.mimeType, title: source.label.slice(0, 200) || "视频", prompt: source.prompt };
    });
    const sequenceId = await production.importEditSources({ type: "importEditSources", sourceKey: JSON.stringify([canvasId, id]), name: String(data.label || "剪辑器").slice(0, 200), sources });
    data.sequenceId = sequenceId;
    if (!disposed && directory === production.directory && getCanvasContext?.()?.id === canvasId) production.openSmartEdit(sequenceId);
  } catch (cause) {
    if (directory === production.directory) importError.value = productionError(cause);
  } finally { importing.value = false; }
}

nodeTools.register({ name: "getSmartEdit", description: "读取剪辑器节点的视频输入、时间轴序列和导入状态。", parameters: z.strictObject({}), execute: () => ({ sources: videoSources.value, sequenceId: data.sequenceId, importing: importing.value, error: importError.value }) });
nodeTools.register({ name: "openSmartEdit", description: "将连接的视频导入现有剪辑时间轴并打开编辑器。", parameters: z.strictObject({}), async execute() {
  if (importing.value) throw new Error("正在导入视频");
  if (!videoSources.value.length) throw new Error("请先连接视频节点");
  await openEditor();
  if (importError.value) throw new Error(importError.value);
  return { sequenceId: data.sequenceId };
} });

watch(videoSources, (sources, _previous, onCleanup) => {
  let cancelled = false;
  onCleanup(() => { cancelled = true; });
  if (!sources.some(source => source.id === activeSourceId.value)) activeSourceId.value = sources[0]?.id ?? "";
  sourceUrls.value = {};
  sourceDurations.value = {};
  void Promise.all(sources.slice(0, 64).map(async source => {
    try {
      const url = /^(https?:|blob:|data:|\/)/i.test(source.url) ? source.url : await files.previewUrl(source.url, source.mimeType);
      if (!cancelled) sourceUrls.value[source.id] = url;
    } catch { /* 媒体预览失败时保留可连接的时间轴入口。 */ }
  }));
}, { immediate: true });

function setDuration(sourceId: string, event: Event) {
  const duration = (event.target as HTMLVideoElement).duration;
  if (Number.isFinite(duration) && duration > 0) sourceDurations.value[sourceId] = duration;
}
function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}
onScopeDispose(() => { disposed = true; sourceUrls.value = {}; });
</script>

<style scoped lang="scss">
.smartEditNode {
  position: relative;
  width: 510px;
  color: var(--el-text-color-primary);
  // 整卡可拖：普通表面显示抓取光标，媒体元素已禁用原生拖拽，交互控件单独回到 pointer。
  cursor: grab;
  user-select: none;

  &:active,
  :global(.vue-flow__node-dragging) & {
    cursor: grabbing;
  }

  .nodeCard {
    overflow: hidden;
    border: 1px solid var(--ui-canvas-node-border, var(--el-border-color));
    border-radius: 8px;
    background: var(--ui-canvas-node-surface, var(--el-bg-color-overlay));
    box-shadow: 0 2px 8px rgb(0 0 0 / 22%);
  }

  &.selected .nodeCard {
    border-color: var(--ui-canvas-node-active, var(--el-border-color));
  }

  .nodeHeader {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 10px;
    border-bottom: 1px solid var(--el-border-color);
    background: var(--el-fill-color-light);
    color: var(--ui-canvas-node-heading, var(--el-text-color-secondary));
    font-size: 12px;
    font-weight: var(--ui-canvas-node-title-weight, inherit);
  }

  .nodeTitle {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .nodeBody {
    padding: 7px;
  }

  .previewFrame {
    position: relative;
    display: grid;
    aspect-ratio: 16 / 9;
    place-items: center;
    overflow: hidden;
    border-radius: 6px;
    background: #080b0e;

    > video {
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
  }

  .emptyPreview {
    color: var(--el-text-color-secondary);
    font-size: 12px;
  }

  html:not(.dark) & .emptyPreview {
    color: #d5e0d3;
  }

  .openEditor {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    gap: 8px;
    border: 0;
    background: rgb(0 0 0 / 16%);
    color: #fff;
    cursor: pointer;
    font: inherit;
    font-size: 13px;

    span {
      padding: 6px 10px;
      border-radius: 5px;
      background: var(--el-color-primary);
      color: var(--el-color-primary-contrast, #fff);
    }

    &:hover span { filter: brightness(1.08); }
    &:disabled { cursor: default; opacity: .7; }
    &:focus-visible { outline: 2px solid var(--el-color-primary-light-3); outline-offset: -3px; }
  }

  .importError { margin: 8px 4px; color: var(--el-color-danger); font-size: 12px; }

  .timelinePreview {
    padding: 6px 4px 0;
  }

  .timeRuler {
    display: flex;
    justify-content: space-between;
    margin-left: 74px;
    color: var(--el-text-color-secondary);
    font-size: 9px;
  }

  .trackRow {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 21px;
    margin-top: 4px;
  }

  .trackName {
    width: 66px;
    overflow: hidden;
    color: var(--el-text-color-secondary);
    font-size: 10px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .clipStrip {
    height: 17px;
    flex: 1;
    overflow: hidden;
    padding: 0;
    border: 0;
    border-radius: 3px;
    background: #333;
    cursor: pointer;

    video {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: cover;
      opacity: .72;
    }

    &[aria-pressed="true"] { outline: 1px solid var(--el-color-primary); }
    &:focus-visible { outline: 2px solid var(--el-color-primary-light-3); }
  }

  .emptyTrack { display: block; width: 100%; height: 100%; background: #292929; }

  :deep(.vue-flow__handle) {
    left: -8px;
    width: 16px;
    height: 16px;
    border: 0;
    background: transparent;
    color: var(--ui-canvas-port-color, inherit);

    &:hover, &.connecting {
      color: var(--ui-canvas-node-active, inherit);
    }

    .dashedHandleIcon { display: var(--ui-canvas-port-dashed-display, block); }
    .solidHandleIcon { display: var(--ui-canvas-port-solid-display, none); }
  }
}
</style>
