<template>
  <div v-if="active && canvasActive && file && loadNodeTypes" class="mediaActions nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop @wheel.stop>
    <el-button size="small" :disabled="disabled || processing" @click="open('trim')">{{ kind === "video" ? "截取视频" : "截取音频" }}</el-button>
    <template v-if="kind === 'video'">
      <el-button size="small" :disabled="disabled || processing" @click="open('extractAudio')">提取音轨</el-button>
      <el-button size="small" :disabled="disabled || processing" @click="open('separate')">分离音视频</el-button>
    </template>
    <el-button v-else size="small" :disabled="disabled || processing" @click="open('speed')">音频变速</el-button>
  </div>
  <el-dialog :modelValue="visible" :title="title" width="min(600px, calc(100vw - 32px))" appendToBody destroyOnClose :closeOnClickModal="false" :beforeClose="close">
    <div class="mediaEditor nodrag nopan nowheel" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop @wheel.stop>
      <video v-if="kind === 'video' && src" class="mediaPreview" :src="src" controls preload="metadata" aria-label="源视频预览" />
      <audio v-else-if="src" class="mediaPreview" :src="src" controls preload="metadata" aria-label="源音频试听" />
      <p class="mediaHint">{{ hint }}结果另存为新节点，保留原文件。</p>
      <p v-if="loading" class="mediaHint" role="status">正在读取媒体时长…</p>
      <p v-if="info" class="mediaHint">原始时长 {{ info.duration.toFixed(3) }} 秒</p>
      <fieldset v-if="info && action === 'trim'" :disabled="processing" class="mediaFields">
        <label>开始时间（秒）<input v-model.number="start" type="number" min="0" :max="info.duration" step="0.001" /></label>
        <label>结束时间（秒）<input v-model.number="end" type="number" min="0" :max="info.duration" step="0.001" /></label>
      </fieldset>
      <fieldset v-if="info && action === 'speed'" :disabled="processing" class="mediaFields">
        <label>播放速度（倍）<input v-model.number="speed" type="number" min="0.1" max="4" step="0.1" /></label>
        <p class="mediaHint">0.1–4 倍，保留音高。{{ validation ? '' : `结果约 ${(info.duration / speed).toFixed(3)} 秒` }}</p>
      </fieldset>
      <p v-if="validation" class="mediaError" role="alert">{{ validation }}</p>
      <p v-if="error" class="mediaError" role="alert">{{ error }}</p>
      <p v-if="running" class="mediaHint" role="status">{{ cancelling ? "正在取消并清理新文件…" : "正在本地处理媒体…" }}</p>
    </div>
    <template #footer>
      <el-button :disabled="cancelling" @click="close()">{{ processing ? "取消处理" : "关闭" }}</el-button>
      <el-button type="primary" :loading="processing" :disabled="disabled || !info || !!validation || cancelling" @click="save">另存为新节点</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, inject, onScopeDispose, ref, watch, type Ref } from "vue";
import { useNode, useVueFlow, type Node } from "@vue-flow/core";
import { ElButton, ElDialog } from "element-plus";
import { useNodeFiles, type WorkspaceFiles } from "../workspaceFiles";
import { useNodeFfmpeg, type BrowserFfmpegFactory } from "../nodeFfmpeg";
import { processAudio, processVideo, readMediaInfo, type MediaAction, type MediaInfo } from "../mediaProcessing";
import { showNodeError } from "../showNodeError";
import type { NodeMediaValue, NodeOutputs } from "../values";

const props = defineProps<{ kind: "video" | "audio"; file?: NodeMediaValue; src: string; disabled?: boolean; active?: boolean }>();
const processing = defineModel<boolean>("processing", { default: false });
const emit = defineEmits<{ open: [] }>();
const loadNodeTypes = inject<((types: string[]) => Promise<void>) | undefined>("loadNodeTypes", undefined);
const getCanvas = inject<(() => { id: string; signal?: AbortSignal } | undefined) | undefined>("canvas", undefined);
const getDirectory = inject<(() => string) | undefined>("workspaceDirectory", undefined);
const canvasActive = inject<Readonly<Ref<boolean>>>("nodeCanvasActive", ref(true));
const batchHistory = inject<(action: () => Promise<void>) => Promise<void>>("batchCanvasHistory", action => action());
const { node } = useNode();
const flow = useVueFlow();
const files = useNodeFiles();
const loadFfmpeg = useNodeFfmpeg();
const visible = ref(false);
const loading = ref(false);
const running = ref(false);
const cancelling = ref(false);
const info = ref<MediaInfo>();
const error = ref("");
const action = ref<MediaAction>("trim");
const start = ref(0);
const end = ref(0);
const speed = ref(1);
const title = computed(() => action.value === "trim" ? `截取${props.kind === "video" ? "视频" : "音频"}` : action.value === "extractAudio" ? "提取音轨" : action.value === "separate" ? "分离音视频" : "音频变速");
const hint = computed(() => action.value === "separate" ? "生成无声视频和独立音频。" : action.value === "extractAudio" ? "将视频音轨保存为 M4A 音频。" : props.kind === "audio" ? "保存为 M4A 音频。" : "按所选范围保存为 MP4 视频。" );
const validation = computed(() => {
  if (!info.value) return "";
  if ((action.value === "extractAudio" || action.value === "separate") && !info.value.hasAudio) return "该视频没有音轨";
  if (action.value === "trim" && (!Number.isFinite(start.value) || !Number.isFinite(end.value) || start.value < 0 || end.value <= start.value || end.value > info.value.duration)) return "截取范围须满足 0 ≤ 开始时间 < 结束时间 ≤ 媒体时长";
  if (action.value === "speed" && (!Number.isFinite(speed.value) || speed.value < 0.1 || speed.value > 4)) return "播放速度须在 0.1 至 4 倍之间";
  return "";
});
let controller: AbortController | undefined;
let task: Promise<void> | undefined;
let ffmpeg: BrowserFfmpegFactory | undefined;
let source: { file: NodeMediaValue; canvasId: string; canvasSignal?: AbortSignal; directory: string; node: typeof node; workspace: WorkspaceFiles } | undefined;
let disposed = false;

function message(cause: unknown) {
  const detail = (cause as { response?: { data?: { message?: string } } })?.response?.data?.message;
  return detail || (cause instanceof Error ? cause.message : String(cause));
}
function ensureSource() {
  controller?.signal.throwIfAborted();
  source?.canvasSignal?.throwIfAborted();
  if (disposed || !canvasActive.value || !source || props.disabled || getCanvas?.()?.id !== source.canvasId || getDirectory?.() !== source.directory || flow.findNode(source.node.id) !== source.node
    || props.file?.url !== source.file.url || props.file?.mimeType !== source.file.mimeType) throw new Error("源媒体或画布已改变，请重新打开处理面板");
}
function open(nextAction: MediaAction) {
  if (processing.value || !canvasActive.value || props.disabled || !props.file || !loadNodeTypes) return;
  action.value = nextAction;
  visible.value = true;
  info.value = undefined;
  error.value = "";
  speed.value = 1;
  controller = new AbortController();
  loading.value = processing.value = true;
  emit("open");
  task = (async () => {
    try {
      const canvas = getCanvas?.();
      const directory = getDirectory?.();
      if (!canvas?.id || !directory) throw new Error("请先打开项目画布");
      source = { file: { ...props.file! }, canvasId: canvas.id, canvasSignal: canvas.signal, directory, node, workspace: files.getWorkspaceFiles() };
      ensureSource();
      const signal = canvas.signal ? AbortSignal.any([controller!.signal, canvas.signal]) : controller!.signal;
      ffmpeg = await loadFfmpeg(signal);
      ensureSource();
      info.value = await readMediaInfo(ffmpeg, source.file.url, props.kind, signal);
      ensureSource();
      start.value = 0;
      end.value = Math.floor(info.value.duration * 1000) / 1000 || info.value.duration;
    } catch (cause) { if (!controller?.signal.aborted) error.value = message(cause); }
    finally { loading.value = processing.value = false; }
  })();
}

async function save() {
  if (processing.value || props.disabled || !info.value || validation.value || !source || !ffmpeg || !controller || !loadNodeTypes) return;
  processing.value = running.value = true;
  error.value = "";
  const currentSource = source;
  const currentFfmpeg = ffmpeg;
  const signal = currentSource.canvasSignal ? AbortSignal.any([controller.signal, currentSource.canvasSignal]) : controller.signal;
  const workspace = currentSource.workspace;
  const created: string[] = [];
  let inserted = false;
  task = (async () => {
    try {
      ensureSource();
      const kinds: ("video" | "audio")[] = props.kind === "audio" || action.value === "extractAudio" ? ["audio"] : action.value === "separate" ? ["video", "audio"] : ["video"];
      await loadNodeTypes(kinds.map(kind => `remote-${kind}Node`));
      ensureSource();
      const mediaRoot = workspace.independentCanvasId ? "media" : "assets";
      await workspace.mkdir(mediaRoot).catch((cause: { response?: { data?: { data?: { code?: string } } } }) => {
        if (cause.response?.data?.data?.code !== "EEXIST") throw cause;
      });
      ensureSource();
      const results = kinds.map(kind => ({ kind, id: crypto.randomUUID() }));
      for (const result of results) {
        const path = `${mediaRoot}/${result.id}`;
        // 新目录必须由本次操作独占创建；不复用同名目录，避免覆盖任何已有文件。
        await workspace.mkdir(path);
        created.push(path);
        ensureSource();
      }
      const videoResult = results.find(result => result.kind === "video");
      const audioResult = results.find(result => result.kind === "audio");
      const videoPath = videoResult ? `${mediaRoot}/${videoResult.id}/video.mp4` : undefined;
      const audioPath = audioResult ? `${mediaRoot}/${audioResult.id}/audio.m4a` : undefined;
      if (props.kind === "video") await processVideo(currentFfmpeg, currentSource.file.url, { action: action.value as "trim" | "extractAudio" | "separate", videoPath, audioPath, start: start.value, end: end.value }, signal);
      else await processAudio(currentFfmpeg, currentSource.file.url, { action: action.value as "trim" | "speed", outputPath: audioPath!, start: start.value, end: end.value, speed: speed.value }, signal);
      ensureSource();
      const rightEdge = flow.getNodes.value.reduce((right, item) => item.hidden ? right : Math.max(right, item.computedPosition.x + (item.dimensions.width || 360)), currentSource.node.computedPosition.x);
      const nodes: Node[] = results.map((result, index) => {
        const outputs: NodeOutputs = result.kind === "video"
          ? { video: { dataType: "VIDEO", value: { url: videoPath!, mimeType: "video/mp4" } } }
          : { audio: { dataType: "AUDIO", value: { url: audioPath!, mimeType: "audio/mp4" } } };
        return { id: result.id, type: `remote-${result.kind}Node`, position: { x: rightEdge + 80, y: currentSource.node.computedPosition.y + index * 320 },
          data: { label: `${String(currentSource.node.data.label || (props.kind === "video" ? "视频" : "音频"))} · ${action.value === "separate" ? result.kind === "video" ? "无声视频" : "音轨" : title.value}`, outputs } };
      });
      await batchHistory(async () => {
        ensureSource();
        flow.addNodes(nodes);
        inserted = true;
      });
      visible.value = false;
    } catch (cause) {
      const cleanup = inserted ? [] : await Promise.allSettled(created.map(path => workspace.remove(path, true)));
      const remaining = created.filter((_path, index) => cleanup[index]?.status === "rejected");
      error.value = `${signal.aborted ? "处理已取消" : message(cause)}${remaining.length ? `；以下新目录未能清理：${remaining.join("、")}` : ""}`;
      if (remaining.length || (!visible.value && !signal.aborted)) showNodeError(error.value, "媒体处理未完成");
    } finally { processing.value = running.value = false; }
  })();
  await task;
}

async function close(done?: () => void) {
  if (cancelling.value) return;
  if (processing.value) {
    cancelling.value = true;
    controller?.abort();
    await task;
    cancelling.value = false;
    // 取消清理失败时保留错误和目录路径，用户可阅读后再次关闭。
    if (error.value.includes("未能清理")) return;
  }
  visible.value = false;
  done?.();
}
watch([() => props.file?.url, () => props.file?.mimeType, () => getCanvas?.()?.id, () => getDirectory?.(), () => props.disabled, canvasActive], () => {
  if (!visible.value) return;
  controller?.abort();
  error.value = "源媒体或画布已改变，请关闭后重新打开处理面板";
  info.value = undefined;
  if (!canvasActive.value) visible.value = false;
});
onScopeDispose(() => { disposed = true; controller?.abort(); });
</script>

<style scoped lang="scss">
.mediaActions {
  position: absolute; right: 0; bottom: calc(100% + 8px); display: flex; gap: 6px; padding: 6px; border: 1px solid var(--el-border-color-light); border-radius: var(--ui-radius, 6px); background: var(--el-bg-color); white-space: nowrap;
  .el-button { margin: 0; }
}
.mediaEditor {
  .mediaPreview { display: block; width: 100%; max-height: 300px; border-radius: var(--ui-radius, 6px); background: var(--el-fill-color-light); }
  .mediaHint { color: var(--el-text-color-secondary); font-size: 13px; line-height: 1.6; }
  .mediaFields {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr)); gap: 12px; padding: 0; margin: 16px 0; border: 0;
    label { display: grid; gap: 6px; font-size: 13px; color: var(--el-text-color-primary); }
    input { box-sizing: border-box; width: 100%; min-width: 0; padding: 8px; color: var(--el-text-color-primary); background: var(--el-bg-color); border: 1px solid var(--el-border-color); border-radius: var(--ui-radius, 6px); font: inherit; }
  }
  .mediaError { color: var(--el-color-danger); font-size: 13px; overflow-wrap: anywhere; }
  :focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
}
</style>
