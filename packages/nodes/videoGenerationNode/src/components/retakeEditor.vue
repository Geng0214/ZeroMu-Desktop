<template>
  <section class="retakeEditor nodrag nopan nowheel" aria-label="片段重拍" @pointerdown.stop @mousedown.stop @dblclick.stop @keydown.stop @wheel.stop>
    <div v-if="src" class="retakePreview">
      <videoPlayer :key="src" ref="player" :src="src" :playRange="playRange" label="原视频预览" readOnly @loadedmetadata="readMetadata" />
    </div>
    <p v-if="!hasSource" class="retakeHint">请连接一段原视频。</p>
    <p v-else-if="!duration" class="retakeHint">等待原视频加载后选择片段。</p>
    <template v-else>
      <div class="retakeTimeline">
        <div class="filmstrip">
          <videoFilmstrip :src="player?.previewSrc || ''" :duration="duration" />
          <button v-for="mark in marks" :key="mark.id" type="button" class="clipMark" :class="{ active: mark.id === currentClip?.id }"
            :style="{ left: mark.start / duration * 100 + '%', width: (mark.end - mark.start) / duration * 100 + '%' }"
            :aria-label="`选择第 ${mark.index + 1} 段`" :aria-pressed="mark.id === currentClip?.id" @click="activate(mark.id)" />
        </div>
        <div class="timelineTimes"><span>0 秒</span><span>{{ duration }} 秒</span></div>
        <el-slider v-if="currentRange && currentClip" range :modelValue="[currentRange.start, currentRange.end]" :min="0" :max="duration" :step="0.01"
          :disabled="disabled" aria-label="当前重拍区间" @input="updateRange" />
      </div>
      <div class="retakeClips">
        <fieldset v-for="(clip, index) in clips" :key="clip.id" class="retakeClip" :class="{ active: clip.id === currentClip?.id }"
          @focusin="activate(clip.id)">
          <legend>片段 {{ index + 1 }}</legend>
          <div class="clipTimes">
            <label>开始（秒）<input v-model.number="clip.start" type="number" min="0" :max="duration" step="0.01" :disabled="disabled" :aria-label="`片段 ${index + 1} 开始时间`" /></label>
            <label>结束（秒）<input v-model.number="clip.end" type="number" min="0" :max="duration" step="0.01" :disabled="disabled" :aria-label="`片段 ${index + 1} 结束时间`" /></label>
            <el-button text :disabled="!getRetakeRange(clip, duration) || !player?.ready" :aria-label="`预览片段 ${index + 1}`" @click="previewClip(clip)">预览</el-button>
            <el-button text :disabled="disabled" :aria-label="`移除片段 ${index + 1}`" @click="clips = clips.filter(item => item.id !== clip.id)">移除</el-button>
          </div>
          <el-input v-model="clip.prompt" type="textarea" :autosize="{ minRows: 2, maxRows: 5 }" :disabled="disabled"
            :aria-label="`片段 ${index + 1} 提示词`" placeholder="填写这个区间的新画面、动作和镜头" />
        </fieldset>
      </div>
      <el-button size="small" :disabled="disabled || !nextRange || clips.length >= maxRetakeClips" @click="addClip">添加片段</el-button>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { ElButton, ElInput, ElSlider } from "element-plus";
import videoPlayer from "@toonflow/node-video/videoPlayer";
import videoFilmstrip from "@toonflow/node-video/videoFilmstrip";
import { getRetakeRange, maxRetakeClips, type RetakeClip } from "../videoRetake";

const props = defineProps<{ src: string; hasSource: boolean; duration: number; disabled?: boolean }>();
const clips = defineModel<RetakeClip[]>({ required: true });
const emit = defineEmits<{ metadata: [duration: number, aspect: number] }>();
const player = ref<InstanceType<typeof videoPlayer>>();
const selectedId = ref("");
const playingId = ref("");
const currentClip = computed(() => clips.value.find(clip => clip.id === selectedId.value) ?? clips.value[0]);
const currentRange = computed(() => currentClip.value && getRetakeRange(currentClip.value, props.duration));
const playRange = computed(() => {
  const item = clips.value.find(clip => clip.id === playingId.value);
  return item && getRetakeRange(item, props.duration);
});
const marks = computed(() => clips.value.flatMap((clip, index) => {
  const range = getRetakeRange(clip, props.duration);
  return range ? [{ id: clip.id, index, ...range }] : [];
}));
const nextRange = computed(() => {
  let start = 0;
  for (const range of [...marks.value].sort((a, b) => a.start - b.start)) {
    if (start + 0.01 < range.start) return { start, end: Math.min(start + 4, range.start) };
    start = Math.max(start, range.end);
  }
  if (start + 0.01 < props.duration) return { start, end: Math.min(start + 4, props.duration) };
});

watch(() => props.src, () => { playingId.value = ""; });
function readMetadata(event: Event) {
  const video = event.target as HTMLVideoElement;
  if (Number.isFinite(video.duration) && video.duration > 0 && video.videoHeight) {
    emit("metadata", Math.floor(video.duration * 100 + 0.000001) / 100, video.videoWidth / video.videoHeight);
  }
}

function activate(id: string) {
  selectedId.value = id;
  if (playingId.value !== id) playingId.value = "";
}

function addClip() {
  const range = nextRange.value;
  if (!range || props.disabled || clips.value.length >= maxRetakeClips) return;
  const id = crypto.randomUUID();
  clips.value = [...clips.value, { id, start: range.start, end: Number(range.end.toFixed(2)), prompt: "" }];
  activate(id);
}

function updateRange(value: number | number[]) {
  if (!currentClip.value || !Array.isArray(value) || value.length !== 2 || props.disabled) return;
  currentClip.value.start = value[0]!;
  currentClip.value.end = value[1]!;
}

async function previewClip(clip: RetakeClip) {
  const range = getRetakeRange(clip, props.duration);
  if (!range || !player.value?.ready) return;
  selectedId.value = playingId.value = clip.id;
  await nextTick();
  player.value?.seek(range.start);
  void player.value?.playVideo();
}
</script>

<style scoped lang="scss">
.retakeEditor {
  display: grid;
  justify-items: start;
  gap: 10px;
  max-height: min(480px, 57vh);
  overflow: auto;
  .retakePreview { width: 100%; height: min(210px, 23vh); background: #08090a; border-radius: 6px; overflow: hidden; }
  .retakeHint { margin: 0; color: var(--el-text-color-secondary); }
  .retakeTimeline {
    width: 100%;
    .filmstrip {
      position: relative;
      height: 45px;
      .clipMark {
        position: absolute; top: 0; bottom: 0; min-width: 3px; padding: 0; cursor: pointer;
        border: 1px solid var(--el-color-primary); border-radius: 4px; background: var(--el-color-primary-light-7);
        opacity: 0.6;
        &.active { opacity: 0.95; border-width: 2px; }
        &:focus-visible { z-index: 1; outline: 2px solid var(--el-text-color-primary); }
      }
    }
    .timelineTimes { display: flex; justify-content: space-between; margin-top: 4px; color: var(--el-text-color-secondary); font-size: 12px; }
  }
  .retakeClips {
    display: grid; gap: 8px; width: 100%;
    .retakeClip {
      margin: 0; min-width: 0; padding: 6px 8px 8px; border: 1px solid var(--el-border-color); border-radius: 6px;
      &.active { border-color: var(--el-color-primary); }
      .clipTimes {
        display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; margin-bottom: 6px;
        label { display: flex; align-items: center; gap: 4px; }
        input { width: 76px; padding: 4px; border: 1px solid var(--el-border-color); border-radius: 4px; background: var(--el-bg-color); color: var(--el-text-color-primary); }
      }
    }
  }
}
</style>
