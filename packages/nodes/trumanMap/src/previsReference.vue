<template>
  <el-dialog :modelValue="true" :title="`${name} · 只读快照`" width="min(980px, 92vw)" appendToBody :closeOnClickModal="false" @close="emit('close')">
    <section class="previsReference" aria-label="固定镜头回看">
      <header>
        <span>{{ snapshot.aspect }} · {{ formatTime(snapshot.start) }}–{{ formatTime(snapshot.end) }}</span>
        <el-button size="small" :aria-pressed="showScene" @click="toggleScene">{{ showScene ? '查看固定参考' : '回看三维快照' }}</el-button>
      </header>
      <div v-if="showScene" class="referenceScene">
        <canvas ref="canvas" aria-label="冻结场景的机位画面" />
        <label>快照时间 <input v-model.number="time" type="range" :min="snapshot.start" :max="snapshot.end" :step="1 / 24" :disabled="sceneLoading" @change="void drawFrame()" /> <output>{{ formatTime(time) }}</output></label>
      </div>
      <template v-else-if="mediaUrl">
        <video v-if="mediaType === 'video'" :src="mediaUrl" controls preload="metadata" aria-label="固定镜头视频" @error="mediaError = '无法播放固定镜头视频'" />
        <img v-else :src="mediaUrl" alt="固定机位截图" @error="mediaError = '无法显示固定机位截图'" />
      </template>
      <p v-if="showScene ? sceneLoading : mediaLoading" role="status">{{ showScene ? '正在读取冻结场景…' : '正在读取固定参考…' }}</p>
      <p v-if="showScene ? sceneError : mediaError" class="referenceError" role="alert">{{ showScene ? sceneError : mediaError }}</p>
    </section>
  </el-dialog>
</template>

<script setup lang="ts">
import { nextTick, onScopeDispose, ref } from "vue";
import { ElButton, ElDialog } from "element-plus";
import type { SceneAsset } from "./sceneDocument";
import { createPrevisCapture, type FrozenPrevis } from "./previsCapture";

const props = defineProps<{
  name: string;
  snapshot: FrozenPrevis;
  mediaType: "image" | "video";
  loadMedia: () => Promise<string>;
  loadModel: (asset: SceneAsset, signal: AbortSignal) => Promise<ArrayBuffer>;
}>();
const emit = defineEmits<{ close: [] }>();
const canvas = ref<HTMLCanvasElement>();
const mediaLoading = ref(true);
const mediaError = ref("");
const mediaUrl = ref("");
const showScene = ref(false);
const sceneError = ref("");
const sceneLoading = ref(false);
const time = ref(props.snapshot.time);
let disposed = false;
let controller: AbortController | undefined;
let capture: ReturnType<typeof createPrevisCapture> | undefined;

function formatTime(value: number) { return `${Number(value.toFixed(3))} 秒`; }
function releaseMedia(url: string) { if (url.startsWith("blob:")) URL.revokeObjectURL(url); }
async function loadMedia() {
  try {
    const url = await props.loadMedia();
    if (disposed) releaseMedia(url); else mediaUrl.value = url;
  } catch (cause) { if (!disposed) mediaError.value = cause instanceof Error ? cause.message : String(cause); }
  finally { mediaLoading.value = false; }
}
async function drawFrame() {
  if (!showScene.value || !canvas.value || sceneLoading.value || !capture || !controller) return;
  const signal = controller.signal;
  sceneLoading.value = true;
  sceneError.value = "";
  try { await capture.frame(time.value, canvas.value); }
  catch (cause) { if (!signal.aborted) sceneError.value = cause instanceof Error ? cause.message : String(cause); }
  finally { if (!signal.aborted) sceneLoading.value = false; }
}
function releaseScene() {
  controller?.abort();
  capture?.dispose();
  controller = undefined;
  capture = undefined;
  sceneLoading.value = false;
}
async function toggleScene() {
  if (showScene.value) { showScene.value = false; releaseScene(); return; }
  const next = new AbortController();
  controller = next;
  capture = createPrevisCapture(props.snapshot, asset => props.loadModel(asset, next.signal), next.signal);
  showScene.value = true;
  await nextTick();
  await drawFrame();
}
void loadMedia();
onScopeDispose(() => { disposed = true; releaseMedia(mediaUrl.value); releaseScene(); });
</script>

<style scoped lang="scss">
.previsReference {
  display: grid; gap: 12px;
  header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; color: var(--el-text-color-secondary); }
  video, img, canvas { display: block; max-width: 100%; max-height: 65vh; margin-inline: auto; object-fit: contain; background: #0b0e13; }
  .referenceScene { display: grid; gap: 8px;
    label { display: grid; grid-template-columns: auto minmax(80px, 1fr) auto; align-items: center; gap: 8px; }
  }
  p { margin: 0; }
  .referenceError { color: var(--el-color-danger); overflow-wrap: anywhere; }
}
</style>
