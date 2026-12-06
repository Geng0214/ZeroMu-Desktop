<template>
  <section class="filmPanel" aria-label="剪辑与导出">
    <div class="filmHeader"><div><h3>剪辑与导出</h3><p>排列已采用视频，裁切片段并设置声音。预览与 MP4 使用同一份保存的剪辑决定。</p></div><span class="saveState" role="status">{{ loading ? '正在载入剪辑' : error && !draft ? '剪辑暂未载入' : dirty ? '有未保存修改' : context?.edit ? '剪辑已保存' : '尚未建立剪辑' }}</span></div>
    <label v-if="sequences.length">制作单元<select :value="sequenceId" :disabled="loading || saving || rendering" @change="changeSequence(($event.target as HTMLSelectElement).value, $event.target as HTMLSelectElement)"><option value="">选择制作单元</option><option v-for="sequence in sequences" :key="sequence.sequenceId" :value="sequence.sequenceId">{{ sequence.name }}</option></select></label>
    <section v-else-if="store.project" class="filmSetup"><h4>剪辑器已就绪</h4><p class="filmHint">先创建制作单元，再把已采用的视频载入片段，即可开始粗剪。</p><el-button type="primary" :disabled="store.busy" @click="addSequence">新建制作单元</el-button></section>
    <p v-if="error" class="filmError" role="alert">{{ error }}</p>
    <el-button v-if="error && !draft" :loading="loading" @click="load">重新读取剪辑</el-button>
    <p v-if="loading" role="status">正在读取固定视频与实际时长…</p>
    <template v-if="context && draft">
      <section class="editMonitor" aria-label="剪辑预览">
        <div class="timelinePreviewFrame">
          <video v-if="selectedPreviewUrl" ref="previewPlayer" :key="selectedClip?.candidateId" :src="selectedPreviewUrl" controls playsinline preload="metadata" aria-label="当前剪辑预览" @loadedmetadata="seekPreview" @timeupdate="updatePlayhead" @play="playing = true" @pause="playing = false" />
          <span v-else>选择一个视频片段预览</span>
        </div>
        <div class="monitorBar">
          <span class="playheadReadout" role="status">播放头 {{ formatPlayhead(playheadTime) }} / {{ formatTime(timelineDuration) }}</span>
          <span class="monitorHint">拖动片段可排序，拖动边缘可裁切，分割按钮在播放头处切开片段</span>
        </div>
      </section>
      <div class="filmToolbar"><el-button :disabled="loading || saving || rendering" @click="loadAdopted">从当前采用载入片段</el-button><el-button :disabled="!draft.clips.length || loading" @click="playFromStart">从头播放</el-button><el-button type="primary" :loading="saving" :disabled="!draft.clips.length || rendering" @click="save">保存剪辑</el-button><el-button :loading="starting" :disabled="dirty || !draft.clips.length || saving || rendering" @click="start">生成预览与 MP4</el-button></div>
      <p v-if="exportStatusLine" class="exportStatusLine" :class="{ filmError: exportFailed }" role="status">{{ exportStatusLine }}<el-button v-if="activeExport" link size="small" @click="cancel(activeExport.exportId)">停止</el-button><el-button v-if="finishedExport?.status === 'completed' && finishedExport.path" link size="small" type="primary" @click="downloadMp4">下载 MP4</el-button></p>
      <section class="editTimeline" aria-label="剪辑时间轴">
        <div class="timelineToolbar">
          <strong>时间轴</strong>
          <span class="timelineLength">{{ formatTime(timelineDuration) }}</span>
          <span class="toolbarSpacer" />
          <span class="zoomButtons" role="group" aria-label="时间轴缩放">
            <button type="button" aria-label="缩小时间轴" :disabled="pps <= minPps" @click="zoomOut">−</button>
            <button type="button" aria-label="时间轴适应窗口" @click="fitTimeline">适应</button>
            <button type="button" aria-label="放大时间轴" :disabled="pps >= maxPps" @click="zoomIn">＋</button>
          </span>
        </div>
        <div ref="timelineScroll" class="timelineScroll">
          <div class="timelineContent" :style="{ width: `${trackLabelWidth + Math.max(200, timelineWidth)}px` }" @pointermove="scrubMove" @pointerup="endDrag" @pointercancel="endDrag">
            <div class="timelineRuler" aria-hidden="true" @pointerdown="startScrub">
              <span class="rulerCorner" />
              <span v-for="tick in rulerTicks" :key="tick" :style="{ left: `${trackLabelWidth + tick * pps}px` }">{{ formatPlayhead(tick) }}</span>
            </div>
            <div class="timelineTrack">
              <span class="trackLabel">视频</span>
              <div ref="trackSurface" class="trackContent" :style="{ width: `${Math.max(200, timelineWidth)}px` }" @pointerdown.self="startScrub">
                <div v-for="(clip, index) in draft.clips" :key="`${clip.candidateId}:${index}`" class="timelineClip" :class="{ active: selectedClipIndex === index, dragging: dragState?.kind === 'move' && dragState.index === index }" :style="{ left: `${clipOffsetPx(index)}px`, width: `${clipWidthPx(clip)}px`, transform: dragState?.kind === 'move' && dragState.index === index ? `translateX(${dragState.dx}px)` : undefined }" :title="clipTitle(clip.candidateId)" @pointerdown="startClipMove(index, $event)" @pointermove="onClipPointerMove" @click.stop="selectTimelineClip(index)">
                  <video v-if="timelineUrls[clip.candidateId]" :src="timelineUrls[clip.candidateId]" muted playsinline preload="metadata" tabindex="-1" draggable="false" />
                  <span class="clipLabel">{{ index + 1 }} · {{ clipTitle(clip.candidateId) }}</span>
                  <span class="clipDuration">{{ formatPlayhead(clip.outSeconds - clip.inSeconds) }}</span>
                  <span class="trimHandle trimIn" aria-hidden="true" title="拖动调整入点" @pointerdown.stop.prevent="startTrim('trimIn', index, $event)" @pointermove="onTrimPointerMove" />
                  <span class="trimHandle trimOut" aria-hidden="true" title="拖动调整出点" @pointerdown.stop.prevent="startTrim('trimOut', index, $event)" @pointermove="onTrimPointerMove" />
                </div>
                <div v-if="!draft.clips.length" class="emptyTrack">从当前采用载入片段，或直接调整已有片段</div>
              </div>
            </div>
            <div class="timelineTrack audioTimelineTrack">
              <span class="trackLabel">音频</span>
              <div class="trackContent" :style="{ width: `${Math.max(200, timelineWidth)}px` }" @pointerdown.self="startScrub">
                <span v-for="(audio, index) in draft.audio" :key="`${audio.versionId}:${audio.fileIndex}:${index}`" class="timelineAudio" :style="{ left: `${audioLeftPx(audio)}px`, width: `${audioWidthPx(audio)}px`, transform: dragState?.kind === 'audio' && dragState.index === index ? `translateX(${dragState.dx}px)` : undefined }" :title="`开始于 ${formatPlayhead(audio.offsetSeconds)}`" @pointerdown="startAudioMove(index, $event)" @pointermove="onAudioPointerMove">{{ audio.role === 'music' ? '背景音乐' : '旁白' }}</span>
                <span v-if="!draft.audio.length" class="emptyTrack">登记音频后可作为旁白或背景音乐</span>
              </div>
            </div>
            <div class="timelinePlayhead" :style="{ left: `${trackLabelWidth + playheadTime * pps}px` }" aria-hidden="true" />
          </div>
        </div>
      </section>
      <section v-if="selectedClip" class="selectedClipBar" aria-label="选中片段参数">
        <strong>{{ selectedClipIndex + 1 }} · {{ clipTitle(selectedClip.candidateId) }}</strong>
        <span class="clipSourceInfo">{{ sourceDuration(selectedClip.candidateId) }} 秒素材</span>
        <label>入点（秒）<input v-model.number="selectedClip.inSeconds" type="number" min="0" step="0.01" :aria-label="`片段 ${selectedClipIndex + 1} 入点`" :disabled="saving || rendering" /></label>
        <label>出点（秒）<input v-model.number="selectedClip.outSeconds" type="number" min="0" step="0.01" :aria-label="`片段 ${selectedClipIndex + 1} 出点`" :disabled="saving || rendering" /></label>
        <label>原声音量<input v-model.number="selectedClip.originalVolume" type="number" min="0" max="4" step="0.05" :aria-label="`片段 ${selectedClipIndex + 1} 原声音量`" :disabled="saving || rendering" /></label>
        <label class="originalToggle"><input type="checkbox" :checked="(selectedClip.originalVolume ?? 1) > 0" :aria-label="`片段 ${selectedClipIndex + 1} 原声`" :disabled="saving || rendering" @change="selectedClip.originalVolume = ($event.target as HTMLInputElement).checked ? 1 : 0" />保留原声</label>
        <div class="clipActions">
          <el-button size="small" :disabled="saving || rendering" aria-label="在播放头处分割片段" @click="splitSelectedClip">分割</el-button>
          <el-button size="small" :disabled="selectedClipIndex === 0 || saving || rendering" :aria-label="`上移片段 ${selectedClipIndex + 1}`" @click="moveClip(selectedClipIndex, -1)">上移</el-button>
          <el-button size="small" :disabled="selectedClipIndex === draft.clips.length - 1 || saving || rendering" :aria-label="`下移片段 ${selectedClipIndex + 1}`" @click="moveClip(selectedClipIndex, 1)">下移</el-button>
          <el-button size="small" :disabled="saving || rendering" :aria-label="`移除片段 ${selectedClipIndex + 1}`" @click="draft.clips.splice(selectedClipIndex, 1)">移除</el-button>
        </div>
      </section>
      <p v-if="context.warnings.length" class="filmHint">{{ context.warnings.join('；') }}</p>
      <p v-if="!draft.clips.length" class="filmHint">先在画布中采用视频，再载入片段。图片候选不会自动转换为视频。</p>
      <div class="filmSectionHeader"><h4>旁白与背景音乐</h4><el-button :disabled="!context.audio.length || saving || rendering || draft.audio.length >= 16" @click="addAudio">添加音轨</el-button></div><p v-if="!context.audio.length" class="filmHint">在素材版本中登记音频后，可以作为旁白或背景音乐。</p>
      <div v-for="(audio, index) in draft.audio" :key="index" class="audioRow"><label>固定音频<select :value="`${audio.versionId}:${audio.fileIndex || 0}`" :aria-label="`音轨 ${index + 1} 素材`" :disabled="saving || rendering" @change="changeAudio(audio, ($event.target as HTMLSelectElement).value)"><option v-for="file in context.audio" :key="`${file.versionId}:${file.fileIndex}`" :value="`${file.versionId}:${file.fileIndex}`">{{ file.name }} · {{ file.versionId.slice(0, 8) }}</option></select></label><label>用途<select v-model="audio.role" :aria-label="`音轨 ${index + 1} 用途`" :disabled="saving || rendering"><option value="narration">旁白</option><option value="music">背景音乐</option></select></label><label>开始（秒）<input v-model.number="audio.offsetSeconds" type="number" min="0" step="0.01" :aria-label="`音轨 ${index + 1} 开始时间`" :disabled="saving || rendering" /></label><label>音量<input v-model.number="audio.volume" type="number" min="0" max="4" step="0.05" :aria-label="`音轨 ${index + 1} 音量`" :disabled="saving || rendering" /></label><el-button :disabled="saving || rendering" :aria-label="`移除音轨 ${index + 1}`" @click="draft.audio.splice(index, 1)">移除</el-button></div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, watch } from "vue";
import axios from "axios";
import { ElMessage, ElMessageBox } from "element-plus";
import type { EditRecord, ExportRecord } from "@toonflow/server/production";
import { productionError, useProductionStore } from "@/stores/production";
import useWorkspaceFiles from "@/lib/workspaceFiles";
type ClipSource = { shotId: string; candidateId: string; title: string; path: string; mimeType: string; info: { duration: number } };
type EditContext = { revision: number; sequence: { output: EditRecord["output"] }; edit: EditRecord | null; clips: ClipSource[]; audio: { versionId: string; fileIndex: number; name: string }[]; warnings: string[] };
type DragKind = "move" | "trimIn" | "trimOut" | "audio";
type DragSession = { kind: DragKind; index: number; startX: number; baseline: number };
const store = useProductionStore(); const headers = { "x-toonflow-workspace": "1" };
const sequences = computed(() => store.project?.sequences.filter(sequence => !sequence.archived) || []);
const sequenceId = ref(""); const context = ref<EditContext>(); const draft = ref<EditRecord>(); const saved = ref("");
const loading = ref(false); const saving = ref(false); const starting = ref(false); const error = ref("");
const exports = ref<(ExportRecord & { progress: number; phase: string })[]>([]);
const previewPlayer = ref<HTMLVideoElement>(); const timelineUrls = ref<Record<string, string>>({}); const selectedClipIndex = ref(0); const playheadTime = ref(0); const pendingPreviewTime = ref<number>();
let timer: ReturnType<typeof setTimeout> | undefined; let epoch = 0; let reader: AbortController | undefined;
// 时间轴缩放与交互：pps 为每秒像素，拖拽会话记录起始指针与数值基线。
const trackLabelWidth = 56; const minPps = 12; const maxPps = 600;
const pps = ref(60); const autoFit = ref(true);
const timelineScroll = ref<HTMLElement>(); const trackSurface = ref<HTMLElement>();
const playing = ref(false); const autoResume = ref(false);
const dragState = ref<{ kind: DragKind; index: number; dx: number }>(); let dragSession: DragSession | undefined; let scrubbing = false;
const active = computed(() => store.visible);
const rendering = computed(() => exports.value.some(record => record.status === "pending"));
const dirty = computed(() => !!draft.value && JSON.stringify(draft.value) !== saved.value);
const sequenceExports = computed(() => exports.value.filter(record => record.edit.sequenceId === sequenceId.value).toReversed());
const activeExport = computed(() => sequenceExports.value.find(record => record.status === "pending"));
const finishedExport = computed(() => sequenceExports.value.find(record => record.status !== "pending"));
const exportFailed = computed(() => finishedExport.value?.status === "failed");
const exportStatusLine = computed(() => {
  if (activeExport.value) return `${activeExport.value.phase} · ${activeExport.value.progress}%`;
  const record = finishedExport.value;
  if (!record) return "";
  if (record.status === "failed") return `导出未完成：${(record.error || "未知原因").slice(0, 160)}`;
  if (record.status === "completed") return `成片已生成 · ${record.actualDuration?.toFixed(1) ?? "?"} 秒`;
  return "";
});
const totalFrames = computed(() => draft.value?.clips.reduce((sum, clip) => sum + Math.max(0, Math.round(clip.outSeconds * draft.value!.output.frameRate) - Math.round(clip.inSeconds * draft.value!.output.frameRate)), 0) || 0);
const timelineDuration = computed(() => totalFrames.value / (draft.value?.output.frameRate || 1));
const selectedClip = computed(() => draft.value?.clips[selectedClipIndex.value]);
const selectedPreviewUrl = computed(() => selectedClip.value ? timelineUrls.value[selectedClip.value.candidateId] || "" : "");
const timelineWidth = computed(() => Math.max(0, timelineDuration.value * pps.value));
const rulerTicks = computed(() => {
  const step = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find(value => value * pps.value >= 72) ?? 900;
  const ticks = []; for (let index = 0; index * step <= timelineDuration.value + 1e-6; index++) ticks.push(Number((index * step).toFixed(3)));
  return ticks;
});
watch(() => context.value?.clips, (clips, _previous, onCleanup) => {
  let current = true;
  onCleanup(() => { current = false; });
  timelineUrls.value = {};
  if (!clips?.length || !store.directory) return;
  const files = useWorkspaceFiles(store.directory);
  void Promise.all(clips.map(async clip => {
    try {
      const url = /^(https?:|blob:|data:|\/)/i.test(clip.path) ? clip.path : await files.previewUrl(clip.path, clip.mimeType);
      if (current && store.directory) timelineUrls.value[clip.candidateId] = url;
    } catch { /* 保留剪辑参数，单个素材预览失败不影响时间轴编辑。 */ }
  }));
}, { immediate: true });
watch(() => draft.value?.clips.length, length => {
  selectedClipIndex.value = length ? Math.min(selectedClipIndex.value, length - 1) : 0;
  playheadTime.value = 0;
});
function clipTitle(id: string) { return context.value?.clips.find(item => item.candidateId === id)?.title || "固定候选不可读取"; }
function sourceDuration(id: string) { return context.value?.clips.find(item => item.candidateId === id)?.info.duration.toFixed(3) || "未知"; }
function clipSeconds(clip: EditRecord["clips"][number]) { return Math.max(0, clip.outSeconds - clip.inSeconds); }
function timelineOffset(index: number) { return draft.value?.clips.slice(0, index).reduce((sum, clip) => sum + clipSeconds(clip), 0) || 0; }
function clipOffsetPx(index: number) { return timelineOffset(index) * pps.value; }
function clipWidthPx(clip: EditRecord["clips"][number]) { return Math.max(2, clipSeconds(clip) * pps.value); }
function audioLeftPx(audio: EditRecord["audio"][number]) { return Math.max(0, audio.offsetSeconds) * pps.value; }
// 音频在编辑上下文中拿不到真实时长，块宽从起点延伸到时间轴末尾。
function audioWidthPx(audio: EditRecord["audio"][number]) { return Math.max(24, Math.max(0, timelineDuration.value - Math.max(0, audio.offsetSeconds)) * pps.value); }
function formatTime(seconds: number) { const value = Math.max(0, Math.floor(seconds)); return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`; }
function formatPlayhead(seconds: number) { const value = Math.max(0, seconds); const minutes = Math.floor(value / 60); return `${String(minutes).padStart(2, "0")}:${(value - minutes * 60).toFixed(1).padStart(4, "0")}`; }
function setPreviewPosition(index: number, sourceTime: number, resume = false) {
  selectedClipIndex.value = index;
  const clip = draft.value?.clips[index];
  if (!clip) return;
  const position = Math.max(clip.inSeconds, Math.min(sourceTime, clip.outSeconds));
  playheadTime.value = timelineOffset(index) + position - clip.inSeconds;
  pendingPreviewTime.value = position;
  autoResume.value = resume;
  void nextTick(() => {
    const player = previewPlayer.value;
    if (!player?.readyState || !Number.isFinite(player.duration)) return;
    player.currentTime = position;
    pendingPreviewTime.value = undefined;
    if (resume && autoResume.value) { autoResume.value = false; void player.play().catch(() => { /* 预览被切换时播放中断可忽略 */ }); }
  });
}
function selectTimelineClip(index: number) { const clip = draft.value?.clips[index]; if (clip) setPreviewPosition(index, clip.inSeconds); }
function playFromStart() { if (!draft.value?.clips.length) return; setPreviewPosition(0, draft.value.clips[0]!.inSeconds, true); }
function seekPreview() {
  const clip = selectedClip.value;
  const player = previewPlayer.value;
  if (!clip || !player) return;
  player.currentTime = pendingPreviewTime.value ?? clip.inSeconds;
  pendingPreviewTime.value = undefined;
  if (autoResume.value) { autoResume.value = false; void player.play().catch(() => { /* 预览被切换时播放中断可忽略 */ }); }
  updatePlayhead();
}
function updatePlayhead() {
  const clip = selectedClip.value;
  const player = previewPlayer.value;
  if (!clip || !player) return;
  const index = selectedClipIndex.value;
  // 连续播放：当前片段播完自动跳到下一个片段的入点，模拟成片顺序。
  if (playing.value && player.currentTime >= clip.outSeconds - 0.02) {
    const clips = draft.value?.clips;
    if (clips && index + 1 < clips.length) { setPreviewPosition(index + 1, clips[index + 1]!.inSeconds, true); return; }
    if (player.currentTime > clip.outSeconds + 0.5) player.pause();
    playheadTime.value = timelineOffset(index) + clipSeconds(clip);
    return;
  }
  playheadTime.value = timelineOffset(index) + Math.min(clip.outSeconds, Math.max(clip.inSeconds, player.currentTime)) - clip.inSeconds;
}
function fitTimeline() {
  const element = timelineScroll.value;
  if (!element) return;
  pps.value = Math.min(maxPps, Math.max(minPps, (element.clientWidth - trackLabelWidth - 24) / Math.max(timelineDuration.value, 0.5)));
}
function zoomIn() { autoFit.value = false; pps.value = Math.min(maxPps, Math.round(pps.value * 1.5)); }
function zoomOut() { autoFit.value = false; pps.value = Math.max(minPps, Math.round(pps.value / 1.5)); }
function scrubTo(event: PointerEvent) {
  const surface = trackSurface.value;
  const clips = draft.value?.clips;
  if (!surface || !clips?.length || timelineDuration.value <= 0) return;
  const time = Math.min(timelineDuration.value, Math.max(0, (event.clientX - surface.getBoundingClientRect().left) / pps.value));
  let start = 0;
  for (const [index, clip] of clips.entries()) {
    const end = start + clipSeconds(clip);
    if (time <= end || index === clips.length - 1) { setPreviewPosition(index, clip.inSeconds + time - start); return; }
    start = end;
  }
}
function startScrub(event: PointerEvent) {
  if (event.button !== 0 || !timelineDuration.value) return;
  scrubbing = true;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  scrubTo(event);
}
function scrubMove(event: PointerEvent) { if (scrubbing) scrubTo(event); }
function endDrag() { scrubbing = false; dragSession = undefined; dragState.value = undefined; }
function startClipMove(index: number, event: PointerEvent) {
  if (event.button !== 0 || saving.value || rendering.value) return;
  event.preventDefault();
  selectTimelineClip(index);
  dragSession = { kind: "move", index, startX: event.clientX, baseline: 0 };
  dragState.value = { kind: "move", index, dx: 0 };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
function onClipPointerMove(event: PointerEvent) {
  const session = dragSession;
  if (!session || session.kind !== "move" || !draft.value) return;
  const clips = draft.value.clips; const index = session.index;
  const width = clipSeconds(clips[index]!) * pps.value;
  const dx = event.clientX - session.startX;
  const next = clips[index + 1]; const prev = clips[index - 1];
  // 拖过相邻片段中点即交换顺序，交换后重新校准基线，可连续跨多个片段。
  if (next && dx > (width + clipSeconds(next) * pps.value) / 2) {
    moveClip(index, 1);
    dragState.value = { kind: "move", index: index + 1, dx: dx - width - clipSeconds(next) * pps.value };
    selectedClipIndex.value = index + 1;
    session.index = index + 1; session.startX += width + clipSeconds(next) * pps.value;
  } else if (prev && dx < -(width + clipSeconds(prev) * pps.value) / 2) {
    moveClip(index, -1);
    dragState.value = { kind: "move", index: index - 1, dx: dx + width + clipSeconds(prev) * pps.value };
    selectedClipIndex.value = index - 1;
    session.index = index - 1; session.startX -= width + clipSeconds(prev) * pps.value;
  } else dragState.value = { kind: "move", index, dx };
}
function startTrim(kind: "trimIn" | "trimOut", index: number, event: PointerEvent) {
  if (event.button !== 0 || saving.value || rendering.value) return;
  const clip = draft.value?.clips[index];
  if (!clip) return;
  selectTimelineClip(index);
  // 记录拖拽起点的帧数基线；位移按基线累计，避免逐次叠加。
  dragSession = { kind, index, startX: event.clientX, baseline: Math.round((kind === "trimIn" ? clip.inSeconds : clip.outSeconds) * draft.value!.output.frameRate) };
  dragState.value = { kind, index, dx: 0 };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
function onTrimPointerMove(event: PointerEvent) {
  const session = dragSession;
  if (!session || (session.kind !== "trimIn" && session.kind !== "trimOut") || !draft.value) return;
  const clip = draft.value.clips[session.index]; const fps = draft.value.output.frameRate;
  if (!clip) return;
  const deltaFrames = Math.round((event.clientX - session.startX) / pps.value * fps);
  const inFrame = Math.round(clip.inSeconds * fps); const outFrame = Math.round(clip.outSeconds * fps);
  if (session.kind === "trimIn") {
    const frame = Math.min(outFrame - 1, Math.max(0, session.baseline + deltaFrames));
    clip.inSeconds = frame / fps;
  } else {
    const source = context.value?.clips.find(item => item.candidateId === clip.candidateId);
    const maxFrame = Math.round((source?.info.duration ?? clip.outSeconds) * fps);
    clip.outSeconds = Math.min(maxFrame, Math.max(inFrame + 1, session.baseline + deltaFrames)) / fps;
  }
  dragState.value = { kind: session.kind, index: session.index, dx: event.clientX - session.startX };
}
function startAudioMove(index: number, event: PointerEvent) {
  if (event.button !== 0 || saving.value || rendering.value) return;
  event.preventDefault();
  const audio = draft.value?.audio[index];
  if (!audio) return;
  dragSession = { kind: "audio", index, startX: event.clientX, baseline: audio.offsetSeconds };
  dragState.value = { kind: "audio", index, dx: 0 };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}
function onAudioPointerMove(event: PointerEvent) {
  const session = dragSession;
  const audio = draft.value?.audio[session?.index ?? -1];
  if (!session || session.kind !== "audio" || !audio) return;
  audio.offsetSeconds = Math.min(Math.max(0, timelineDuration.value - 1), Math.max(0, session.baseline + (event.clientX - session.startX) / pps.value));
  dragState.value = { kind: "audio", index: session.index, dx: event.clientX - session.startX };
}
async function addSequence() {
  const path = store.directory;
  const answer = await ElMessageBox.prompt("为这组镜头命名", "新建制作单元", { inputValidator: value => !!value?.trim() && value.length <= 200, inputErrorMessage: "请输入 1–200 字的名称" }).catch(() => null);
  if (!answer) return;
  try { const result = await store.update({ type: "addSequence", name: answer.value }, path); if (result.resultId && path === store.directory) sequenceId.value = result.resultId; }
  catch (cause) { if (path === store.directory) error.value = productionError(cause); }
}
async function load() {
  reader?.abort(); const current = reader = new AbortController(); const token = ++epoch; const directory = store.directory; const id = sequenceId.value;
  context.value = undefined; draft.value = undefined; error.value = ""; loading.value = false;
  if (!active.value || !directory || !id) return; loading.value = true;
  try { const { data } = await axios.get<{ data: EditContext }>("/api/production/edit/context", { params: { directory, sequenceId: id }, headers, signal: current.signal }); if (token !== epoch || directory !== store.directory) return; context.value = data.data; draft.value = structuredClone(data.data.edit ?? { sequenceId: id, clips: [], audio: [], subtitles: [], output: data.data.sequence.output }); draft.value.clips.forEach(clip => clip.originalVolume ??= 1); draft.value.audio.forEach(audio => { audio.fileIndex ??= 0; audio.role ??= "narration"; }); saved.value = JSON.stringify(draft.value); autoFit.value = true; void nextTick(fitTimeline); }
  catch (cause) { if (!current.signal.aborted && token === epoch) error.value = productionError(cause); }
  finally { if (token === epoch) { loading.value = false; if (directory === store.directory && active.value) void poll(); } }
}
async function changeSequence(value: string, select?: HTMLSelectElement) {
  const directory = store.directory;
  if (dirty.value && !await ElMessageBox.confirm("当前剪辑有未保存修改。切换单元前可取消并保存。", "切换制作单元", { confirmButtonText: "放弃修改并切换", cancelButtonText: "返回保存" }).then(() => true, () => false)) { if (select) select.value = sequenceId.value; return; }
  if (directory === store.directory) sequenceId.value = value;
}
async function loadAdopted() {
  if (!context.value || !draft.value) return;
  if (draft.value.clips.length && !await ElMessageBox.confirm("片段列表将替换为当前采用的视频，原剪辑在保存前保持不变。", "重新载入片段", { confirmButtonText: "载入", cancelButtonText: "取消" }).then(() => true, () => false)) return;
  const directory = store.directory; const id = sequenceId.value; loading.value = true; error.value = "";
  try { await store.load(); const { data } = await axios.get<{ data: EditContext }>("/api/production/edit/context", { params: { directory, sequenceId: id }, headers }); if (directory !== store.directory || id !== sequenceId.value || !draft.value) return; context.value = data.data; const project = store.project; draft.value.clips = data.data.clips.filter(item => project?.shots.find(shot => shot.shotId === item.shotId)?.adoptedCandidateId === item.candidateId).map(item => ({ shotId: item.shotId, candidateId: item.candidateId, inSeconds: 0, outSeconds: item.info.duration, originalVolume: 1 })); autoFit.value = true; void nextTick(fitTimeline); }
  catch (cause) { if (directory === store.directory) error.value = productionError(cause); } finally { loading.value = false; }
}
function moveClip(index: number, direction: number) { const clips = draft.value!.clips; const [clip] = clips.splice(index, 1); clips.splice(index + direction, 0, clip!); }
// 粗剪分割：在播放头处把选中片段切成两段，两段引用同一固定素材。
function splitSelectedClip() {
  const draftValue = draft.value; const clip = selectedClip.value;
  if (!draftValue || !clip || saving.value || rendering.value) return;
  const index = selectedClipIndex.value;
  const fps = draftValue.output.frameRate;
  const frame = Math.round((playheadTime.value - timelineOffset(index) + clip.inSeconds) * fps);
  const inFrame = Math.round(clip.inSeconds * fps); const outFrame = Math.round(clip.outSeconds * fps);
  if (frame <= inFrame || frame >= outFrame) { error.value = "请先把播放头移到片段中间，再点击分割"; return; }
  draftValue.clips.splice(index, 1, { ...clip, outSeconds: frame / fps }, { ...clip, inSeconds: frame / fps });
  error.value = "";
}
function addAudio() { const file = context.value?.audio[0]; if (file) draft.value?.audio.push({ versionId: file.versionId, fileIndex: file.fileIndex, offsetSeconds: 0, volume: 1, role: "narration" }); }
function changeAudio(audio: EditRecord["audio"][number], value: string) { const [id, index] = value.split(":"); audio.versionId = id!; audio.fileIndex = Number(index); }
async function restoreKeyboardFocus(trigger: HTMLElement | undefined, directory: string) {
  await nextTick();
  if (!trigger?.isConnected || !active.value || directory !== store.directory || document.activeElement !== document.body) return;
  trigger.focus({ preventScroll: true });
}
async function save(event?: MouseEvent) {
  const trigger = event?.detail === 0 && event.currentTarget instanceof HTMLElement && document.activeElement === event.currentTarget ? event.currentTarget : undefined;
  if (!draft.value || saving.value) return; const directory = store.directory; saving.value = true; error.value = "";
    try { const edit = JSON.parse(JSON.stringify(draft.value)) as EditRecord; await store.update({ type: "saveEdit", edit }, directory); if (directory !== store.directory) return; draft.value = edit; if (context.value) context.value.edit = edit; saved.value = JSON.stringify(edit); ElMessage.success("剪辑已保存"); }
  catch (cause) { if (directory === store.directory) error.value = productionError(cause); }
  finally {
    saving.value = false;
    await restoreKeyboardFocus(trigger, directory);
  }
}
async function start(event?: MouseEvent) {
  const trigger = event?.detail === 0 && event.currentTarget instanceof HTMLElement && document.activeElement === event.currentTarget ? event.currentTarget : undefined;
  if (dirty.value || !draft.value || !store.project) return; const directory = store.directory; starting.value = true; error.value = "";
  try { await axios.post("/api/production/exports/start", { directory, sequenceId: draft.value.sequenceId, expectedRevision: store.project.revision, exportId: crypto.randomUUID() }, { headers }); if (directory === store.directory) { await store.load(); await poll(); } }
  catch (cause) { if (directory === store.directory) error.value = productionError(cause); }
  finally { starting.value = false; await restoreKeyboardFocus(trigger, directory); }
}
async function poll() {
  clearTimeout(timer); const directory = store.directory; if (!active.value || !directory) return;
  try { const { data } = await axios.get<{ data: typeof exports.value }>("/api/production/exports/list", { params: { directory }, headers }); if (directory !== store.directory || !active.value) return; const changed = JSON.stringify(exports.value.map(record => [record.exportId, record.status])) !== JSON.stringify(data.data.map(record => [record.exportId, record.status])); exports.value = data.data; if (changed) await store.load(); }
  catch (cause) { if (directory === store.directory && active.value) error.value = productionError(cause); }
  finally { if (directory === store.directory && active.value) timer = setTimeout(poll, 2000); }
}
async function cancel(exportId: string) { try { await axios.post("/api/production/exports/cancel", { directory: store.directory, exportId }, { headers }); await poll(); } catch (cause) { error.value = productionError(cause); } }
async function downloadMp4() {
  const record = finishedExport.value;
  if (record?.status !== "completed" || !record.path) return;
  try { const url = await useWorkspaceFiles(store.directory).previewUrl(record.path); const link = document.createElement("a"); link.href = url; link.download = "成片.mp4"; // 桌面端下载在 document 捕获阶段接管，游离元素的 click 到不了 document，必须先挂进文档。
    document.body.append(link); link.click(); link.remove(); } catch (cause) { error.value = productionError(cause); }
}
watch([() => store.directory, sequenceId], () => { exports.value = []; void load(); });
watch(() => store.editSequenceId, value => { if (value && value !== sequenceId.value && sequences.value.some(sequence => sequence.sequenceId === value)) void changeSequence(value); });
watch(active, value => { if (value) { if (store.editSequenceId && !dirty.value && sequences.value.some(sequence => sequence.sequenceId === store.editSequenceId)) sequenceId.value = store.editSequenceId; if (!sequences.value.some(sequence => sequence.sequenceId === sequenceId.value)) sequenceId.value = sequences.value[0]?.sequenceId || ""; else if (!context.value) void load(); else void poll(); } else { clearTimeout(timer); endDrag(); } }, { immediate: true });
watch(sequences, () => { if (active.value && !sequenceId.value) sequenceId.value = sequences.value[0]?.sequenceId || ""; });
onScopeDispose(() => { ++epoch; reader?.abort(); clearTimeout(timer); endDrag(); });
</script>

<style scoped lang="scss">
.filmPanel { font-variant-numeric: tabular-nums; h3 { margin: 0; font-size: 18px; } h4 { margin: 28px 0 12px; font-size: 14px; } p { line-height: 1.7; } .filmHeader { display: flex; align-items: start; gap: 16px; justify-content: space-between; margin-bottom: 20px; p { max-width: 52ch; font-size: 12px; color: var(--el-text-color-secondary); margin-bottom: 0; } .saveState { flex-shrink: 0; font-size: 12px; color: var(--el-text-color-secondary); } } .filmToolbar { display: flex; gap: 8px; flex-wrap: wrap; margin: 16px 0; :deep(.el-button + .el-button) { margin-left: 0; } } .exportStatusLine { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: -6px 0 16px; font-size: 12px; color: var(--el-text-color-secondary); } .filmHint { font-size: 12px; color: var(--el-text-color-secondary); } .filmError { color: var(--el-color-danger); font-size: 13px; overflow-wrap: anywhere; } .filmSectionHeader { display: flex; justify-content: space-between; align-items: center; margin-top: 28px; h4 { margin: 0; } } .audioRow { display: grid; grid-template-columns: minmax(140px, 2fr) 1fr 1fr 1fr auto; gap: 8px; align-items: end; margin: 12px 0; } textarea { margin-top: 4px; resize: vertical; } }
.selectedClipBar { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; margin: 14px 0; padding: 12px; border: 1px solid var(--el-border-color-light); border-radius: 7px; background: var(--el-bg-color-overlay); strong { font-size: 14px; overflow-wrap: anywhere; } .clipSourceInfo { font-size: 12px; color: var(--el-text-color-secondary); } label { display: grid; gap: 6px; font-size: 12px; } input:not([type='checkbox']) { width: 110px; box-sizing: border-box; border: 1px solid var(--el-border-color); border-radius: 5px; padding: 6px 8px; background: var(--el-bg-color); color: var(--el-text-color-primary); font: inherit; } .originalToggle { display: flex; align-items: center; gap: 6px; padding-bottom: 8px; } .clipActions { display: flex; gap: 6px; margin-left: auto; :deep(.el-button + .el-button) { margin-left: 0; } } }
.editMonitor {
  display: grid;
  gap: 8px;
  margin: 18px 0 0;

  .timelinePreviewFrame {
    display: grid;
    width: min(100%, 1050px);
    max-height: 50dvh;
    aspect-ratio: 16 / 9;
    place-items: center;
    overflow: hidden;
    margin: 0 auto;
    border-radius: 6px;
    background: #090b0e;
    color: var(--el-text-color-secondary);
    font-size: 12px;

    video { width: 100%; height: 100%; object-fit: contain; }
  }

  .monitorBar { display: flex; flex-wrap: wrap; gap: 4px 16px; justify-content: center; font-size: 12px; color: var(--el-text-color-secondary); .playheadReadout { color: var(--el-text-color-primary); font-variant-numeric: tabular-nums; } }
}
.editTimeline {
  margin: 14px 0 4px;
  padding: 12px;
  border: 1px solid var(--el-border-color-light);
  border-radius: 7px;
  background: var(--el-bg-color-overlay);

  .timelineToolbar { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; font-size: 12px; color: var(--el-text-color-secondary); strong { color: var(--el-text-color-primary); font-size: 13px; } .timelineLength { font-variant-numeric: tabular-nums; } .toolbarSpacer { flex: 1; } }

  .zoomButtons {
    display: inline-flex;
    gap: 4px;

    button {
      min-width: 30px;
      padding: 3px 8px;
      border: 1px solid var(--el-border-color);
      border-radius: 5px;
      background: var(--el-bg-color);
      color: var(--el-text-color-primary);
      font: inherit;
      font-size: 12px;
      cursor: pointer;

      &:disabled { cursor: default; opacity: .5; }
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
    }
  }

  .timelineScroll { overflow-x: auto; overflow-y: hidden; padding-bottom: 6px; touch-action: pan-y; }

  .timelineContent {
    position: relative;
    user-select: none;
    touch-action: none;
  }

  .timelineRuler {
    position: relative;
    height: 22px;
    margin-bottom: 4px;
    border-bottom: 1px solid var(--el-border-color-lighter);
    color: var(--el-text-color-secondary);
    font-size: 10px;
    cursor: crosshair;

    span { position: absolute; top: 4px; white-space: nowrap; }
    .rulerCorner { position: sticky; left: 0; z-index: 3; display: inline-block; width: 56px; }
  }

  .timelineTrack { display: flex; align-items: stretch; min-height: 40px; margin-top: 6px; }

  .trackLabel {
    position: sticky;
    left: 0;
    z-index: 3;
    flex: 0 0 56px;
    align-self: center;
    color: var(--el-text-color-secondary);
    font-size: 11px;
  }

  .trackContent {
    position: relative;
    min-height: 40px;
    overflow: hidden;
    border-radius: 4px;
    background: #292929;
    cursor: crosshair;

    .emptyTrack { display: block; padding: 9px 10px; color: var(--el-text-color-secondary); font-size: 11px; pointer-events: none; }
  }

  .timelineClip {
    position: absolute;
    top: 3px;
    bottom: 3px;
    overflow: hidden;
    border: 1px solid #4a4a4a;
    border-radius: 4px;
    background: #3a3a3a;
    color: #fff;
    cursor: grab;
    touch-action: none;

    video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: .45; pointer-events: none; }

    .clipLabel { position: absolute; z-index: 1; top: 2px; left: 9px; right: 9px; overflow: hidden; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
    .clipDuration { position: absolute; z-index: 1; bottom: 2px; left: 9px; font-size: 9px; opacity: .8; font-variant-numeric: tabular-nums; }

    .trimHandle {
      position: absolute;
      z-index: 2;
      top: 0;
      bottom: 0;
      width: 9px;
      background: rgb(255 255 255 / 12%);
      cursor: ew-resize;

      &:hover, &:active { background: rgb(255 255 255 / 30%); }
    }
    .trimIn { left: 0; border-radius: 3px 0 0 3px; }
    .trimOut { right: 0; border-radius: 0 3px 3px 0; }

    &.active { border-color: var(--el-color-primary); outline: 1px solid var(--el-color-primary); outline-offset: -1px; }
    &.dragging { z-index: 4; cursor: grabbing; opacity: .92; box-shadow: 0 4px 14px rgb(0 0 0 / 45%); }
  }

  .audioTimelineTrack .trackContent { min-height: 32px; }

  .timelineAudio {
    position: absolute;
    top: 4px;
    bottom: 4px;
    overflow: hidden;
    padding: 3px 8px 0;
    border-radius: 3px;
    background: #176d68;
    color: #e6fffc;
    font-size: 10px;
    cursor: grab;
    touch-action: none;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .timelinePlayhead {
    position: absolute;
    z-index: 5;
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
    background: #f5f5f5;
    pointer-events: none;

    &::before { content: ""; position: absolute; top: 0; left: -4px; border: 5px solid transparent; border-top-color: #f5f5f5; }
  }
}
@media (max-width: 700px) { .filmPanel { .filmHeader { flex-wrap: wrap; } .selectedClipBar { .clipActions { margin-left: 0; } input:not([type='checkbox']) { width: 90px; } } .audioRow { grid-template-columns: repeat(2, minmax(0, 1fr)); > label:first-child { grid-column: 1 / -1; } } } }
</style>
