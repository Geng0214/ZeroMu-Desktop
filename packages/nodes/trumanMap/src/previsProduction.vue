<template>
  <section class="previsProduction" aria-label="白模镜头制作">
    <header><h3>镜头制作</h3><el-button size="small" :loading="loading" :disabled="busy" @click="load">刷新</el-button></header>
    <template v-if="context">
      <p v-if="!targets.length">请先在时间轴添加镜头段。</p>
      <template v-else>
        <label>白模镜头段<select v-model="anchorId" :disabled="busy"><option v-for="item in targets" :key="item.anchorId" :value="item.anchorId">{{ targetLabel(item) }}</option></select></label>
        <label>制作镜头<select v-model="shotId" :disabled="busy"><option value="">未绑定</option><option v-for="shot in context.shots" :key="shot.shotId" :value="shot.shotId">{{ shot.title }}</option></select></label>
        <div class="captureActions">
          <el-button size="small" :disabled="busy || !anchorId || shotId === boundShot" @click="bind">{{ shotId ? '保存镜头绑定' : '解除镜头绑定' }}</el-button>
          <el-button v-if="createAndBind" size="small" :disabled="busy || !anchorId" @click="create">新建并绑定制作镜头</el-button>
        </div>
        <label v-if="target?.intervals.length">成片区间
          <select v-model="intervalIndex" :disabled="busy">
            <option v-for="(range, index) in target.intervals" :key="range.stateHash" :value="index">{{ formatTime(range.start) }}–{{ formatTime(range.end) }}</option>
          </select>
        </label>
        <p v-else>这段镜头当前未出现在成片中。切入成片后可保存参考。</p>
        <div class="captureActions">
          <el-button size="small" type="primary" :disabled="!canCapture" @click="capture('image')">保存截图参考</el-button>
          <el-button size="small" :disabled="!canCapture" @click="capture('video')">保存视频参考</el-button>
        </div>
      </template>
      <ul v-if="references.length" class="referenceRecords">
        <li v-for="item in references" :key="item.directorShotId">
          <strong>{{ item.name }} · {{ item.mediaType === 'video' ? '视频' : '截图' }}</strong>
          <span>{{ context.shots.find(shot => shot.shotId === item.shotId)?.title || '原制作镜头' }} · {{ item.status === 'pending' ? '待完成' : item.stale ? '原镜头或场景已变化' : '固定版本' }}</span>
          <div v-if="item.status === 'completed'" class="referenceActions">
            <el-button size="small" :disabled="busy" @click="run(() => viewReference(item.directorShotId), false)">只读回看</el-button>
            <el-button v-if="item.mediaType === 'image'" size="small" :disabled="busy" @click="run(() => prepareReference(item.directorShotId, 'image'), false)">准备图片节点</el-button>
            <el-button size="small" :disabled="busy" @click="run(() => prepareReference(item.directorShotId, 'video'), false)">准备视频节点</el-button>
          </div>
          <el-button v-else size="small" :disabled="busy" @click="run(() => resumeReference(item.directorShotId))">继续保存参考</el-button>
        </li>
      </ul>
    </template>
    <p v-if="working" role="status">{{ working }}</p>
    <p v-if="error" class="productionError" role="alert">{{ error }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from "vue";
import { ElButton } from "element-plus";
import type { DirectorProductionContext, PrevisDirectorTarget } from "@toonflow/nodes-scaffold/runtime";

type Interval = { start: number; end: number };
type MediaType = "image" | "video";
const props = defineProps<{
  blocked: boolean;
  cameraId?: string;
  segmentId?: string;
  getContext: () => Promise<DirectorProductionContext>;
  bindShot: (anchorId: string, shotId?: string) => Promise<unknown>;
  createAndBind?: (anchorId: string, interval?: Interval) => Promise<unknown>;
  saveReference: (anchorId: string, mediaType: MediaType, interval: Interval) => Promise<unknown>;
  resumeReference: (captureId: string) => Promise<unknown>;
  viewReference: (captureId: string) => Promise<unknown>;
  prepareReference: (captureId: string, mediaType: MediaType) => Promise<unknown>;
}>();
const context = ref<DirectorProductionContext>();
const anchorId = ref("");
const shotId = ref("");
const intervalIndex = ref(0);
const loading = ref(false);
const working = ref("");
const error = ref("");
const busy = computed(() => props.blocked || loading.value || !!working.value);
const targets = computed(() => context.value?.previsTargets ?? []);
const target = computed(() => targets.value.find(item => item.anchorId === anchorId.value));
const boundShot = computed(() => context.value?.bindings.find(item => item.anchorId === anchorId.value)?.shotId ?? "");
const interval = computed(() => target.value?.intervals[intervalIndex.value]);
const canCapture = computed(() => !busy.value && !!interval.value && !!shotId.value && shotId.value === boundShot.value);
const references = computed(() => [...(context.value?.references ?? [])].reverse());
let disposed = false;

function formatTime(value: number) { return `${Number(value.toFixed(3))} 秒`; }
function targetLabel(item: PrevisDirectorTarget) {
  const segments = targets.value.filter(other => other.cameraId === item.cameraId);
  const index = segments.findIndex(other => other.segmentId === item.segmentId);
  const range = item.intervals[0];
  return [item.name, segments.length > 1 ? `镜头段 ${index + 1}` : "", range ? `${formatTime(range.start)}–${formatTime(range.end)}${item.intervals.length > 1 ? '…' : ''}` : "未上画"].filter(Boolean).join(" · ");
}
function report(cause: unknown) { error.value = cause instanceof Error ? cause.message : String(cause); }
function pickTarget(useTimeline: boolean) {
  const selected = useTimeline ? targets.value.find(item => item.cameraId === props.cameraId && item.segmentId === props.segmentId) : undefined;
  const current = target.value;
  anchorId.value = (selected ?? current ?? targets.value[0])?.anchorId ?? "";
  shotId.value = boundShot.value;
  if (!interval.value) intervalIndex.value = 0;
}
watch(anchorId, () => { shotId.value = boundShot.value; intervalIndex.value = 0; }, { flush: "sync" });
watch(() => [props.cameraId, props.segmentId], () => { if (!busy.value) pickTarget(true); });
async function load() {
  if (loading.value || disposed) return;
  loading.value = true;
  error.value = "";
  try {
    const value = await props.getContext();
    if (disposed) return;
    const first = !context.value;
    context.value = value;
    pickTarget(first);
  } catch (cause) { if (!disposed) report(cause); }
  finally { loading.value = false; }
}
async function run(action: () => Promise<unknown>, reload = true, status = "正在处理镜头制作…") {
  if (busy.value) return;
  working.value = status;
  error.value = "";
  try { await action(); if (reload) await load(); }
  catch (cause) { if (!disposed) { if (reload) await load(); report(cause); } }
  finally { working.value = ""; }
}
function bind() { return run(() => props.bindShot(anchorId.value, shotId.value || undefined)); }
function create() {
  const range = interval.value;
  return run(() => props.createAndBind?.(anchorId.value, range ? { start: range.start, end: range.end } : undefined) ?? Promise.resolve());
}
function capture(mediaType: MediaType) {
  const range = interval.value;
  if (!canCapture.value || !range) return;
  return run(() => props.saveReference(anchorId.value, mediaType, { start: range.start, end: range.end }), true,
    mediaType === "video" ? "正在逐帧渲染固定视频参考…" : "正在保存固定截图参考…");
}
void load();
onScopeDispose(() => { disposed = true; });
</script>

<style scoped lang="scss">
.previsProduction {
  display: grid; gap: 9px; max-height: min(70vh, 640px); padding: 2px; overflow: auto;
  header { display: flex; align-items: center; justify-content: space-between; gap: 8px; h3 { margin: 0; font-size: 14px; } }
  label { display: grid; gap: 5px; font-size: 12px;
    select { width: 100%; min-width: 0; padding: 6px; border: 1px solid var(--el-border-color); border-radius: var(--el-border-radius-base); background: var(--el-bg-color); color: var(--el-text-color-primary); font: inherit; }
  }
  .captureActions, .referenceActions { display: flex; flex-wrap: wrap; gap: 5px; .el-button { margin: 0; } }
  .referenceRecords { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none;
    li { display: grid; justify-items: start; gap: 5px; padding: 8px 0 0; border-top: 1px solid var(--el-border-color-light);
      strong, span { font-size: 12px; overflow-wrap: anywhere; }
      span { color: var(--el-text-color-secondary); }
    }
  }
  p { margin: 0; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
  .productionError { color: var(--el-color-danger); }
}
</style>
