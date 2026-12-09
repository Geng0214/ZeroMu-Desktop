<template>
  <nodeSkeleton class="mediaNode"
    v-bind="nodeProps"
    :topVisible="node.selected"
    v-model:bottomVisible="node.selected"
    :bottomWidth="720">
    <div v-loading="generating || uploading" class="videoContent nopan" :aria-busy="generating || uploading">
      <div v-if="exporting" class="exportLoading" role="status" aria-label="视频导出中">
        <el-progress type="circle" :percentage="exportProgress" :width="64" :strokeWidth="3" />
        <span>正在导出视频</span>
      </div>
      <videoPlayer
        v-else-if="previewUrl"
        :src="previewUrl"
        :poster="previewInfo?.thumbnailUrl"
        :initialDuration="previewInfo?.duration"
        lazy
        label="视频"
        @loadedmetadata="resizeVideo" />
      <div v-else-if="outputFile" class="mediaEmpty" role="status"><span class="emptyHint">{{ previewInfo ? '视频文件无法读取，请重新上传' : '正在加载视频…' }}</span></div>
      <div v-else-if="data.retake" class="mediaEmpty"><span class="emptyHint">重拍后的成片将在这里显示</span></div>
      <mediaInputActions v-else kind="video" :disabled="generating || deleting || exporting || uploading || mediaProcessing" @file="replaceOutput" />
    </div>
    <template #top>
      <el-card class="mediaToolbar" shadow="never" :bodyStyle="{ padding: '6px', display: 'flex', alignItems: 'center' }">
        <el-button v-if="outputFile" :icon="IconMovie" text :disabled="generating || uploading || exporting || mediaProcessing || subtitling || videoTools?.creatingAnalysis"
          @click.stop="videoTools?.createRetake()">片段重拍</el-button>
        <el-dropdown class="nodrag" trigger="click" :disabled="!outputFile || generating || uploading || exporting || subtitling"
          @command="handleSubtitleCommand">
          <el-button :icon="IconSubtitles" text :loading="subtitling" :disabled="!outputFile || generating || uploading || exporting"
            title="字幕" aria-label="字幕">字幕</el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="extract" :icon="IconDownload">提取内嵌字幕</el-dropdown-item>
              <el-dropdown-item command="burn" :icon="IconFileText">烧录字幕文件…</el-dropdown-item>
              <el-dropdown-item command="interpolate" :icon="IconArrowsUpDown" divided>补帧到 2× 帧率</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <input ref="subtitleInput" class="subtitleInput" type="file" accept=".srt,.vtt" aria-hidden="true" @change="pickSubtitleFile" />
      </el-card>
    </template>
    <template #bottom>
      <nodeComposer :title="data.retake ? '片段重拍' : '视频创作'" :referenceCount="refList.length">
        <template #references>
          <referenceItem
            v-if="refList.length"
            v-model="refList"
            @preview="setReferencePreview"
            @remove="removeReference" />
        </template>
        <template #hint><p v-if="retakeStage" role="status">{{ retakeStage }}</p><p v-else-if="data.retake">
          {{ data.retakeJob ? '本轮区间和任务已保存，可继续处理。' : retakePlan.error }}
        </p><p v-else-if="capabilityError">{{ capabilityError }}</p><p v-else-if="frameMode">
          {{ selectedMode === "startFrameOptional" ? "仅一张图片时作为尾帧；两张图片按顺序作为首帧、尾帧" : "图片引用按顺序作为首帧、尾帧" }}
        </p></template>
        <template #default="{ expanded }">
          <retakeEditor v-if="data.retake" v-model="retakeClips" :src="retakeSourceUrl" :hasSource="!!retakeSource" :duration="sourceDuration"
            :disabled="retakeLocked" @metadata="readRetakeMetadata" />
          <promptInput v-else v-model="data.promptModel" v-model:text="data.prompt" :references="referenceMentions" :minHeight="160" placeholder="描述画面、动作与镜头，输入 @ 引用参考" :expandedLayout="expanded" />
        </template>
        <template #footer>
          <modelPicker v-model="model" class="modelSelect" :models="models" :loading="modelsLoading" :disabled="retakeLocked"
            @open="loadModels().catch(error => showNodeError(error, '模型读取失败'))">
            <template #empty>请先在设置中添加视频模型</template>
          </modelPicker>
          <videoModeSelect :modelValue="mode" :modes="modeOptions" :disabled="retakeLocked || !selectedModel" @update:modelValue="data.mode = $event" />
          <span class="footerDivider" aria-hidden="true" />
          <generationSettings
            :duration="data.retake ? undefined : duration"
            :resolution="resolution"
            :ratio="data.retake ? retakeRatio : ratio"
            v-model:generateAudio="data.generateAudio"
            @update:duration="data.duration = $event"
            @update:resolution="data.resolution = $event"
            @update:ratio="data.ratio = $event"
            :ratios="data.retake ? [] : ratioOptions"
            :retake="data.retake"
            :model="selectedModel"
            :disabled="retakeLocked || !selectedModel" />
          <div class="footerActions">
            <cameraControl v-if="!data.retake" v-model="data.camera" video :disabled="generating || deleting || uploading || exporting" />
            <el-button v-if="data.retakeJob && !generating" text @click="delete data.retakeJob">放弃本轮</el-button>
            <el-button
              class="sendButton"
              :icon="generating ? IconPlayerStop : IconArrowUp"
              :disabled="deleting || uploading || exporting || mediaProcessing || (!generating && (!ai.canGenerate || !canStartGeneration))"
              :title="ai.canGenerate ? generationLabel : '隔离试运行暂未开放生成'"
              :aria-label="generationLabel"
              @click="generating ? generationController?.abort() : startGeneration().catch((error) => showNodeError(error, '视频生成失败'))" />
          </div>
          <p v-if="!ai.canGenerate" class="generationUnavailable" role="status">隔离试运行暂未开放生成。</p>
        </template>
      </nodeComposer>
    </template>
  </nodeSkeleton>
  <videoActions v-if="outputFile" ref="videoTools" :file="outputFile" :src="previewUrl" :disabled="generating || deleting || uploading || exporting || mediaProcessing" />
  <mediaActions v-model:processing="mediaProcessing" kind="video" :file="outputFile" :src="previewUrl" :active="node.selected" :disabled="generating || deleting || uploading || exporting" />
</template>

<script setup lang="ts">
import { runMediaModelJob } from "@toonflow/node-shared/mediaModelJob";
import modelPicker from "@toonflow/nodes-scaffold/modelPicker";
import { useNodePersistence } from "@toonflow/nodes-scaffold/nodeDocument";
import { useMediaModelSelection } from "@toonflow/nodes-scaffold/nodeAi";
import { videoNodeIcon } from "@toonflow/nodes-scaffold/nodeIcons";
import { computed, nextTick, onMounted, onScopeDispose, ref, watch } from "vue";
import { useVueFlow } from "@vue-flow/core";
import { ElButton, ElDropdown, ElDropdownItem, ElDropdownMenu, ElLoading, ElMessage, ElProgress } from "element-plus";
import { IconArrowUp, IconArrowsUpDown, IconDownload, IconFileText, IconMovie, IconPlayerStop, IconSubtitles } from "@tabler/icons-vue";
import { appendCameraPrompt, cameraControl, cameraSettingsSchema, readCameraSettings, getMediaCapabilityError, nodeSkeleton, nodeComposer, mediaInputActions, nodeTools, showNodeError, useNode, useNodeGeneration, useNodeReferences, z, type CameraSettings, type NodeMediaModel, type NodeVideoRequest, type NodeHandle } from "@toonflow/nodes-scaffold/runtime";
import promptInput from "@toonflow/nodes-scaffold/promptInput";
import videoPlayer from "@toonflow/nodes-scaffold/videoPlayer";
import mediaActions from "@toonflow/nodes-scaffold/mediaActions";
import referenceItem from "@toonflow/nodes-scaffold/referenceItem";
import videoActions from "@toonflow/node-video/videoActions";
import generationSettings from "./components/generationSettings.vue";
import retakeEditor from "./components/retakeEditor.vue";
import videoModeSelect from "./components/videoModeSelect.vue";
import { finishVideoRetake, getRetakeRange, maxRetakeClips, prepareRetakeClips, readRetakeJob, type RetakeClip, type RetakeJob } from "./videoRetake";

defineOptions({
  inheritAttrs: false,
  icon: videoNodeIcon,
  handles: [
    { id: "in", type: "target", dataType: ["STRING", "IMAGE", "VIDEO", "AUDIO"], label: "参考输入" },
    { id: "video", type: "source", dataType: "VIDEO", label: "视频输出" },
  ] satisfies NodeHandle[],
});
const vLoading = ElLoading.directive;
const { id, node, nodeProps, nodeEvent, outputs, files, ai, ffmpeg, updateNodeInternals } = useNode({
  label: "视频生成",
  restoreMediaTask: "video",
});
const flow = useVueFlow();
// ACT: 保留旧节点 ID 和文件引用。
if (node.data.label === "视频素材") node.data.label = "视频";
type PromptModel = NonNullable<InstanceType<typeof promptInput>["$props"]["modelValue"]>;
const data = computed(() => node.data as {
  prompt: string; promptModel: PromptModel; model: string; duration?: number; resolution: string; ratio: string; mode: string; generateAudio: boolean; camera?: CameraSettings;
  retake?: boolean; retakeClips?: RetakeClip[]; retakeJob?: RetakeJob;
  clipStart?: number; clipLength?: number; otherClips?: { start: number; length: number; prompt: string }[]; noRetakeClips?: boolean;
});
data.value.prompt ??= "";
data.value.promptModel ??= [];
data.value.model ??= "";
data.value.resolution ??= "";
data.value.mode ??= "";
data.value.generateAudio ??= true;
data.value.ratio ??= "9:16";
const { refList, referenceMentions, setReferencePreview, removeReference } = useNodeReferences();
const getPersistence = useNodePersistence();
const videoTools = ref<InstanceType<typeof videoActions>>();
const retakeStage = ref("");
const sourceDuration = ref(0);
const sourceAspect = ref(0);
const retakeSource = computed(() => {
  const value = data.value.retake && refList.value.find(item => item.dataType === "VIDEO")?.value;
  return value && typeof value === "object" ? value : undefined;
});
const retakeSourceUrl = files.useFileUrl(retakeSource, error => showNodeError(error, "原视频读取失败"));
watch(retakeSourceUrl, () => { sourceDuration.value = sourceAspect.value = 0; }, { flush: "sync" });
const retakeClips = computed({ get: () => data.value.retakeClips ?? [], set: value => { data.value.retakeClips = value; } });

function readRetakeMetadata(length: number, aspect: number) {
  sourceDuration.value = length;
  sourceAspect.value = aspect;
  if (data.value.retakeClips) return;
  const first = { start: data.value.clipStart ?? 0, length: data.value.clipLength ?? 4, prompt: data.value.prompt };
  retakeClips.value = data.value.noRetakeClips ? [] : [first, ...(data.value.otherClips ?? [])].slice(0, maxRetakeClips).flatMap(clip => {
    const range = { id: crypto.randomUUID(), start: clip.start, end: Number(Math.min(clip.start + clip.length, length).toFixed(2)), prompt: clip.prompt };
    return getRetakeRange(range, length) ? [range] : [];
  });
}
const models = ref<NodeMediaModel[]>([]);
const modelsLoading = ref(false);
const uploading = ref(false);
const mediaProcessing = ref(false);
let disposed = false;
const deleting = ref(false);
const exportProgress = computed(() => (node.data as typeof node.data & { exportProgress?: number }).exportProgress);
const exporting = computed(() => typeof exportProgress.value === "number");
let generationController: AbortController | undefined;
const generationState = useNodeGeneration(outputs, () => generationController?.abort());
const { generating } = generationState;
let generation: Promise<void> | undefined;
let modelsRequest: Promise<void> | undefined;
// ACT: 供应商未声明视频比例范围，沿用界面的通用比例，具体支持范围由供应商校验。
const ratioOptions = computed(() => selectedModel.value?.videoRatios ?? []);
const legacyModel = computed({ get: () => data.value.model, set: (value: string) => { data.value.model = value; } });
const model = useMediaModelSelection("video", models, legacyModel, () => void loadModels().catch(error => showNodeError(error, "模型读取失败")));
const selectedModel = computed(() => models.value.find(item => JSON.stringify([item.providerId, item.modelId]) === model.value));
const selectedMode = computed(() => selectedModel.value?.mode?.find(item => JSON.stringify(item) === mode.value) as NodeVideoRequest["mode"]);
const frameMode = computed(() => ["startEndRequired", "endFrameOptional", "startFrameOptional"].includes(String(selectedMode.value)));
const mediaCounts = computed(() => ({
  image: refList.value.filter((item) => item.dataType === "IMAGE").length,
  video: refList.value.filter((item) => item.dataType === "VIDEO").length,
  audio: refList.value.filter((item) => item.dataType === "AUDIO").length,
}));
const matchingModes = computed(() => getMatchingModes(selectedModel.value));

function getMatchingModes(choice?: NodeMediaModel) {
  return (choice?.mode ?? []).filter((mode) => {
    const { image, video, audio } = mediaCounts.value;
    if (Array.isArray(mode)) return image + video + audio > 0 && Object.entries(mediaCounts.value).every(([type, count]) =>
      count <= Number(mode.find((item) => item.startsWith(`${type}Reference:`))?.split(":")[1] ?? 0)
    );
    if (mode === "text") return image + video + audio === 0;
    if (video || audio) return false;
    if (mode === "singleImage") return image === 1;
    if (mode === "startEndRequired") return image === 2;
    return ["endFrameOptional", "startFrameOptional"].includes(mode) && image >= 1 && image <= 2;
  });
}

const modeLabels: Record<string, string> = {
  text: "文生视频", singleImage: "单图参考", startEndRequired: "首尾帧必填", endFrameOptional: "尾帧可选", startFrameOptional: "首帧可选",
};
// 模式菜单展示模型声明的全部模式；当前引用不满足条件的置灰而不是隐藏，方便看出缺什么素材。
const modeOptions = computed(() => (selectedModel.value?.mode ?? []).map(item => {
  const value = JSON.stringify(item);
  return {
    value,
    label: Array.isArray(item) ? "混合参考" : modeLabels[item] ?? item,
    disabled: !matchingModes.value.some(match => JSON.stringify(match) === value),
  };
}));

function getDurations(choice: NodeMediaModel) {
  return [...new Set((choice.durationResolutionMap ?? []).flatMap((item) => item.duration))].sort((a, b) => a - b);
}

function getResolutions(choice: NodeMediaModel, duration?: number) {
  // ACT: 当前视频分辨率使用 p 单位；出现其他单位时再统一换算。
  return [...new Set((choice.durationResolutionMap ?? []).filter((item) => duration === undefined || item.duration.includes(duration)).flatMap((item) => item.resolution))]
    .sort((left, right) => (Number.parseFloat(left) || Infinity) - (Number.parseFloat(right) || Infinity));
}
// 普通媒体优先作为参考。共享模型变化时计算当前可用配置，保留节点原来选择的参数。
const mode = computed(() => {
  const matches = matchingModes.value;
  if (matches.some(item => JSON.stringify(item) === data.value.mode)) return data.value.mode;
  const modes = selectedModel.value?.mode ?? [];
  const fallback = matches.find(Array.isArray) ?? matches.find((item) => item === "singleImage")
    ?? matches.find((item) => item === "endFrameOptional") ?? matches[0]
    ?? modes.find((item) => JSON.stringify(item) === data.value.mode) ?? modes.find(Array.isArray) ?? modes[0];
  return fallback === undefined ? "" : JSON.stringify(fallback);
});
const duration = computed(() => {
  const value = data.value.duration;
  return value !== undefined && selectedModel.value && getDurations(selectedModel.value).includes(value) ? value : undefined;
});
const resolution = computed(() => selectedModel.value && getResolutions(selectedModel.value, duration.value).includes(data.value.resolution) ? data.value.resolution : "");
const ratio = computed(() => ratioOptions.value.includes(data.value.ratio) ? data.value.ratio : "");
const generateAudio = computed(() => selectedModel.value?.audio === "optional" ? data.value.generateAudio : selectedModel.value?.audio);
const generationPrompt = computed(() => promptWithReferences(data.value.prompt));
function promptWithReferences(prompt: string) {
  return [
    prompt.trim(),
    ...refList.value.flatMap((item, index) => (item.dataType === "STRING" && item.value?.trim() ? [`参考 ${index + 1}：\n${item.value.trim()}`] : [])),
  ].filter(Boolean).join("\n\n");
}
const outputFile = computed(() => outputs.value.video?.dataType === "VIDEO" ? outputs.value.video.value : undefined);
const subtitling = ref(false);
const subtitleInput = ref<HTMLInputElement>();

async function workspaceDirectory() {
  return (await files.getWorkspaceFiles().list()).directory;
}

async function callSubtitleApi<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const payload = await response.json().catch(() => undefined) as { code?: number; data?: T; message?: string } | undefined;
  if (!response.ok || !payload || payload.code !== 200 || payload.data === undefined) throw new Error(payload?.message || "字幕处理失败，请稍后重试");
  return payload.data;
}

async function extractSubtitles() {
  const source = outputFile.value;
  if (!source || subtitling.value) return;
  subtitling.value = true;
  try {
    const directory = await workspaceDirectory();
    const data = await callSubtitleApi<{ text: string }>("/api/mediaSubtitles/extract", { directory, path: source.url });
    const name = `subtitles-${Date.now()}.srt`;
    await files.getWorkspaceFiles().write(`${files.nodeDirectory(id)}/${name}`, data.text);
    const url = URL.createObjectURL(new Blob([data.text], { type: "application/x-subrip" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    ElMessage.success("已提取字幕并保存到工作区");
  } catch (error) {
    showNodeError(error, "提取字幕失败");
  } finally {
    subtitling.value = false;
  }
}

function handleSubtitleCommand(command: string) {
  if (command === "extract") void extractSubtitles();
  else if (command === "burn") subtitleInput.value?.click();
  else if (command === "interpolate") void interpolateOutput();
}

async function interpolateOutput() {
  const source = outputFile.value;
  if (!source || subtitling.value) return;
  subtitling.value = true;
  const controller = new AbortController();
  try {
    const directory = await workspaceDirectory();
    const output = `${files.nodeDirectory(id)}/interpolated-${Date.now()}.mp4`;
    await runMediaModelJob("video", { directory, source: source.url, output, options: { operation: "interpolate", factor: 2 } }, controller.signal);
    outputs.value.video = { dataType: "VIDEO", value: { url: output, mimeType: "video/mp4" } };
    ElMessage.success("已补帧到 2 倍帧率");
  } catch (error) {
    showNodeError(error, "补帧失败");
  } finally {
    subtitling.value = false;
  }
}

async function pickSubtitleFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  const source = outputFile.value;
  if (!file || !source || subtitling.value) return;
  if (file.size > 4 * 1024 * 1024) return void showNodeError("字幕文件不能超过 4 MB", "烧录字幕失败");
  subtitling.value = true;
  try {
    const directory = await workspaceDirectory();
    const base = files.nodeDirectory(id);
    const stamp = Date.now();
    const subtitlePath = `${base}/subtitle-${stamp}.srt`;
    const outputPath = `${base}/subtitled-${stamp}.mp4`;
    await files.getWorkspaceFiles().write(subtitlePath, file);
    const data = await callSubtitleApi<{ path: string }>("/api/mediaSubtitles/burn", { directory, path: source.url, subtitlePath, outputPath });
    outputs.value.video = { dataType: "VIDEO", value: { url: data.path, mimeType: "video/mp4" } };
    ElMessage.success("字幕已烧录，当前视频已替换为烧录结果");
  } catch (error) {
    showNodeError(error, "烧录字幕失败");
  } finally {
    subtitling.value = false;
  }
}
const previewInfo = files.useMediaPreview(outputFile);
const previewUrl = computed(() => previewInfo.value?.originalUrl || "");

onMounted(() => loadModels().catch((error) => showNodeError(error, "模型读取失败")));
onScopeDispose(() => {
  disposed = true;
  generationController?.abort();
});

async function replaceOutput(file: File) {
  if (outputFile.value || generating.value || deleting.value || exporting.value || uploading.value || mediaProcessing.value || disposed) return;
  if (!file.type.startsWith("video/")) return void showNodeError("请选择视频文件", "视频替换失败");
  if (!file.size || file.size > 100 * 1024 * 1024) return void showNodeError("视频不能为空且不能超过 100 MB", "视频替换失败");
  uploading.value = true;
  try {
    const workspace = files.getWorkspaceFiles();
    const url = await files.uploadFile(file);
    if (disposed) {
      await workspace.remove(url);
      return;
    }
    // ACT: 保留历史输出文件，避免破坏撤销记录和复制节点的引用。
    outputs.value.video = { dataType: "VIDEO", value: { url, mimeType: file.type } };
  } catch (error) {
    showNodeError(error, "视频替换失败");
  } finally {
    uploading.value = false;
  }
}

function loadModels() {
  if (modelsRequest) return modelsRequest;
  modelsLoading.value = true;
  modelsRequest = ai.getMediaModels().then((items) => {
    if (generating.value || deleting.value || exporting.value) return;
    models.value = items.filter((item) => item.type === "video");
  }).finally(() => {
    modelsLoading.value = false;
    modelsRequest = undefined;
  });
  return modelsRequest;
}

const generationInput = computed<Omit<NodeVideoRequest, "directory">>(() => {
  const choice = selectedModel.value;
  const images = refList.value.flatMap(item => item.dataType === "IMAGE" && item.value ? [{ path: item.value.url, mimeType: item.value.mimeType }] : []);
  return {
    providerId: choice?.providerId ?? "",
    modelId: choice?.modelId ?? "",
    prompt: appendCameraPrompt(generationPrompt.value, data.value.camera, true),
    mode: selectedMode.value,
    duration: duration.value,
    resolution: resolution.value || undefined,
    ratio: ratio.value || undefined,
    generateAudio: generateAudio.value,
    outputDirectory: files.nodeDirectory(id),
    images: frameMode.value ? undefined : images,
    firstFrame: frameMode.value && (selectedMode.value !== "startFrameOptional" || images.length > 1) ? images[0] : undefined,
    lastFrame: frameMode.value ? images[selectedMode.value === "startFrameOptional" && images.length === 1 ? 0 : 1] : undefined,
    videos: refList.value.flatMap((item) => item.dataType === "VIDEO" && item.value ? [{ path: item.value.url, mimeType: item.value.mimeType }] : []),
    audios: refList.value.flatMap((item) => item.dataType === "AUDIO" && item.value ? [{ path: item.value.url, mimeType: item.value.mimeType }] : []),
  };
});
const capabilityError = computed(() => selectedModel.value ? getMediaCapabilityError(selectedModel.value, "video", generationInput.value) : undefined);

const retakeLocked = computed(() => generating.value || deleting.value || exporting.value || !!data.value.retakeJob);
const retakeRatio = computed(() => {
  if (!sourceAspect.value) return "";
  const distance = (value: string) => {
    const [width, height] = value.split(":").map(Number);
    return Math.abs(Math.log(width! / height! / sourceAspect.value));
  };
  return [...ratioOptions.value].sort((a, b) => distance(a) - distance(b))[0] ?? "";
});

const retakePlan = computed<{ parts?: Omit<RetakeJob["parts"][number], "taskId">[]; error?: string }>(() => {
  if (!data.value.retake || !retakeSource.value || !sourceDuration.value) return {};
  if (mediaCounts.value.video !== 1) return { error: "请只连接一段原视频。" };
  if (!retakeClips.value.length || retakeClips.value.length > maxRetakeClips) return { error: `请选择 1–${maxRetakeClips} 个重拍区间。` };
  const clips = retakeClips.value.map(clip => ({ range: getRetakeRange(clip, sourceDuration.value), prompt: clip.prompt.trim() }));
  if (clips.some(clip => !clip.range)) return { error: "请调整片段的起止时间，使其位于原片内。" };
  clips.sort((left, right) => left.range!.start - right.range!.start);
  if (clips.some((clip, index) => clip.range!.start < (clips[index - 1]?.range?.end ?? 0))) return { error: "重拍区间不能重叠。" };
  if (clips.some(clip => !clip.prompt)) return { error: "请为每个重拍片段填写提示词。" };
  const choice = selectedModel.value;
  if (!choice || !matchingModes.value.length) return { error: "请选择支持这些参考素材的视频模型。" };
  if (refList.value.some(item => item.value === undefined)) return { error: "引用节点暂无内容，请先补充引用内容。" };
  const { outputDirectory, videos, ...common } = generationInput.value;
  const selectedResolution = getResolutions(choice).includes(data.value.resolution) ? data.value.resolution : undefined;
  const durations = getDurations(choice).filter(value => !selectedResolution || getResolutions(choice, value).includes(selectedResolution));
  const parts = [];
  for (const clip of clips) {
    const { start, end } = clip.range!;
    const length = end - start;
    const requestedDuration = durations.reduce<number | undefined>((nearest, value) =>
      nearest === undefined || Math.abs(value - length) < Math.abs(nearest - length) ? value : nearest, undefined);
    const request = { ...common, prompt: appendCameraPrompt(promptWithReferences(clip.prompt), data.value.camera, true),
      duration: requestedDuration, resolution: selectedResolution, ratio: retakeRatio.value || undefined };
    const error = getMediaCapabilityError(choice, "video", { ...request, videos });
    if (error) return { error };
    parts.push({ start, end, request });
  }
  return { parts };
});
const canStartGeneration = computed(() => data.value.retake ? !!(data.value.retakeJob || retakePlan.value.parts)
  : !!generationPrompt.value && !!selectedModel.value && !capabilityError.value);
const generationLabel = computed(() => generating.value ? "停止生成" : data.value.retakeJob ? "继续重拍"
  : data.value.retake ? "重拍所选片段" : "生成视频");

async function runRetake(signal: AbortSignal) {
  const context = getPersistence?.();
  const workspace = files.getWorkspaceFiles();
  const canvasId = workspace.independentCanvasId ?? files.nodeCanvasId();
  if (!context || !canvasId) throw new Error("请先打开画布再重拍");
  const continuing = !!data.value.retakeJob;
  const plan = retakePlan.value;
  const sourcePath = retakeSource.value?.url;
  if (!continuing && (!sourcePath || !plan.parts)) throw new Error(plan.error || "请先连接原视频并选择片段");
  const job = continuing ? readRetakeJob(data.value.retakeJob, id, canvasId) : {
    id: crypto.randomUUID(), nodeId: id, canvasId, sourcePath: sourcePath!,
    parts: plan.parts!.map(part => ({ ...part, taskId: crypto.randomUUID() })),
  };
  const folder = files.nodeDirectory(id);
  const root = `${folder}/retake${job.id.replaceAll("-", "")}`;
  const engine = await ffmpeg(signal);
  if (!continuing) {
    retakeStage.value = `正在截取 ${job.parts.length} 个片段…`;
    const parts = folder.split("/");
    for (const [index] of parts.entries()) {
      await workspace.mkdir(parts.slice(0, index + 1).join("/")).catch(error => {
        if (error?.response?.data?.data?.code !== "EEXIST") throw error;
      });
    }
    signal.throwIfAborted();
    await workspace.mkdir(root);
    try { await prepareRetakeClips(engine, root, job, signal); signal.throwIfAborted(); }
    catch (error) {
      await workspace.remove(root, true).catch(cleanup => showNodeError(cleanup, "重拍临时文件清理失败"));
      throw error;
    }
    data.value.retakeJob = job;
  }
  // 先保存本轮任务编号，再提交生成，停止等待或重开时可以按原编号继续。
  await context.save();
  signal.throwIfAborted();
  retakeStage.value = continuing ? "正在核对原重拍任务…" : `正在逐段重拍，共 ${job.parts.length} 段…`;
  const output = await finishVideoRetake({
    ffmpeg: engine, workspace, root, outputPath: `${folder}/retakeResult${crypto.randomUUID().replaceAll("-", "")}.mp4`,
    job, ai, continuing, signal, onSplice: () => { retakeStage.value = "正在拼回原视频…"; },
  });
  signal.throwIfAborted();
  const previous = outputs.value.video;
  outputs.value.video = output;
  delete data.value.retakeJob;
  try { await context.save(); }
  catch (error) {
    outputs.value.video = previous;
    data.value.retakeJob = job;
    throw error;
  }
}

async function startGeneration() {
  const choice = selectedModel.value;
  if (generating.value) throw new Error("视频正在生成，请等待完成");
  if (uploading.value || exporting.value || mediaProcessing.value) throw new Error("视频处理中，请等待完成");
  if (deleting.value) throw new Error("节点正在删除");
  if (!ai.canGenerate) throw new Error("当前节点环境已关闭生成");
  if (data.value.retake) {
    const controller = generationController = new AbortController();
    generation = generationState.run(() => runRetake(controller.signal))
      .catch(error => { if (!controller.signal.aborted) showNodeError(error, "片段重拍失败"); })
      .finally(() => { generationController = undefined; retakeStage.value = ""; });
    return { status: "generating" };
  }
  if (!choice) throw new Error("请先选择视频模型");
  if (capabilityError.value) throw new Error(capabilityError.value);
  if (!generationPrompt.value) throw new Error("请输入生成提示词");
  if (refList.value.some(item => item.value === undefined)) throw new Error("引用节点暂无内容，请先补充引用内容");
  if (choice.mode?.length && !matchingModes.value.length) throw new Error("当前模型没有适合这些参考素材的生成模式，请更换模型或调整引用");
  const workspace = files.getWorkspaceFiles();
  const controller = new AbortController();
  const input = { ...generationInput.value };
  generationController = controller;
  // ACT: 工具立即返回，节点卸载时停止轮询，持久任务继续落盘。
  generation = generationState.run(() => workspace
    .list()
    .then(({ directory }) => {
      controller.signal.throwIfAborted();
      return ai.generateVideo({ ...input, directory }, controller.signal);
    })
    .then(([result]) => {
      controller.signal.throwIfAborted();
      if (!result) throw new Error("供应商未返回视频");
      outputs.value.video = { dataType: "VIDEO", value: { url: result.path, mimeType: result.mimeType } };
      delete node.data.generationTaskId;
    }))
    .catch((error) => showNodeError(error, "视频生成失败"))
    .finally(() => {
      generationController = undefined;
    });
  return { status: "generating" };
}

nodeEvent.on("canUnload", () => !generating.value && !uploading.value && !deleting.value && !exporting.value && !mediaProcessing.value);
nodeEvent.on("save", (reason) => {
  if (reason === "reload" && (generating.value || uploading.value || deleting.value || exporting.value || mediaProcessing.value)) throw new Error("视频处理中，请完成或取消后再刷新节点");
});
nodeEvent.on("delete", async () => {
  if (uploading.value || exporting.value || mediaProcessing.value) throw new Error("视频处理中，请完成或取消后再删除节点");
  deleting.value = true;
  generationController?.abort();
  try {
    await generation;
    await files.removeNodeFiles();
  } finally {
    deleting.value = false;
  }
});

async function resizeVideo(event: Event) {
  const video = event.currentTarget as HTMLVideoElement;
  if (!video.videoWidth || !video.videoHeight) return;
  await nextTick();
  updateNodeInternals();
}

nodeTools.register({
  name: "setVideo",
  description: "选择工作区内已有的视频文件作为此节点的输出，path 使用工作区相对路径",
  parameters: z.strictObject({
    path: z.string().min(1).max(4096),
    mimeType: z.string().regex(/^video\/[a-zA-Z0-9.+-]+$/),
  }),
  async execute({ path, mimeType }, { signal }) {
    signal?.throwIfAborted();
    if (disposed || uploading.value || generating.value || deleting.value || exporting.value || mediaProcessing.value) throw new Error("视频处理中，请稍后重试");
    uploading.value = true;
    try {
      const content = await files.getWorkspaceFiles().read(path);
      signal?.throwIfAborted();
      if (!content.byteLength || content.byteLength > 100 * 1024 * 1024) throw new Error("视频不能为空且不能超过 100 MB");
      if (disposed) throw new Error("节点已关闭");
      outputs.value.video = { dataType: "VIDEO", value: { url: path, mimeType } };
      return outputs.value.video;
    } finally {
      uploading.value = false;
    }
  },
});

function getConfig() {
  return {
    config: {
      providerId: selectedModel.value?.providerId ?? "",
      modelId: selectedModel.value?.modelId ?? "",
      duration: duration.value,
      resolution: resolution.value,
      ratio: ratio.value,
      mode: selectedMode.value,
      generateAudio: generateAudio.value === true,
      camera: readCameraSettings(data.value.camera),
    },
    models: models.value,
    ratios: ratioOptions.value,
    matchingModes: matchingModes.value,
  };
}

nodeTools.register({
  name: "getConfig",
  description: "读取此视频生成节点的当前配置、可选视频模型能力、通用比例及适合当前引用的模式，不含密钥；时长与分辨率须符合 durationResolutionMap",
  parameters: z.strictObject({}),
  async execute(_args, { signal }) {
    signal?.throwIfAborted();
    await loadModels();
    signal?.throwIfAborted();
    return getConfig();
  },
});

nodeTools.register({
  name: "setConfig",
  description: "切换视频节点共用的模型，或修改此节点的时长、分辨率、比例、模式或声音；先用 getConfig 查询能力，providerId 与 modelId 必须同时提供；mode 使用返回的原始字符串或数组，须匹配当前引用；不修改提示词、不启动生成",
  parameters: z.strictObject({
    camera: cameraSettingsSchema.optional(),
    providerId: z.string().min(1).optional(),
    modelId: z.string().min(1).optional(),
    duration: z.number().positive().optional(),
    resolution: z.string().max(64).optional(),
    ratio: z.string().max(64).optional(),
    mode: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]).optional(),
    generateAudio: z.boolean().optional(),
  }).refine((args) => (args.providerId === undefined) === (args.modelId === undefined), "providerId 与 modelId 必须同时提供"),
  async execute(args, { signal }) {
    signal?.throwIfAborted();
    if (generating.value || deleting.value || exporting.value) throw new Error("节点正在生成或删除，请稍后修改配置");
    await loadModels();
    signal?.throwIfAborted();
    if (generating.value || deleting.value || exporting.value) throw new Error("节点正在生成或删除，请稍后修改配置");
    const choice = args.modelId === undefined ? selectedModel.value
      : models.value.find((item) => item.providerId === args.providerId && item.modelId === args.modelId);
    if (!choice) throw new Error("请选择 getConfig 返回的有效视频模型");
    const durations = getDurations(choice);
    if (args.duration !== undefined && !durations.includes(args.duration)) throw new Error(`当前模型不支持时长 ${args.duration}，可选：${durations.join("、")}`);
    const requestedDuration = args.duration ?? (durations.includes(data.value.duration!) ? data.value.duration : undefined);
    const resolutions = getResolutions(choice, requestedDuration);
    if (args.resolution && !resolutions.includes(args.resolution)) throw new Error(`当前时长不支持分辨率 ${args.resolution}，可选：${resolutions.join("、")}`);
    if (args.ratio && !choice.videoRatios?.includes(args.ratio)) throw new Error(`当前模型未声明支持比例 ${args.ratio}`);
    if (args.mode !== undefined && !getMatchingModes(choice).some((item) => JSON.stringify(item) === JSON.stringify(args.mode))) throw new Error("所选模式不受当前模型支持或不适用于当前引用，请根据模型能力及已连接素材选择");
    if (args.generateAudio !== undefined && choice.audio !== "optional" && args.generateAudio !== (choice.audio === true)) throw new Error("当前模型不支持切换声音，请查看 getConfig 返回的 audio 能力");
    if (args.modelId !== undefined) model.value = JSON.stringify([choice.providerId, choice.modelId]);
    if (args.duration !== undefined) data.value.duration = args.duration;
    if (args.resolution !== undefined) data.value.resolution = args.resolution;
    if (args.ratio !== undefined) data.value.ratio = args.ratio;
    if (args.mode !== undefined) data.value.mode = JSON.stringify(args.mode);
    if (args.generateAudio !== undefined) data.value.generateAudio = args.generateAudio;
    if (args.camera !== undefined) data.value.camera = args.camera;
    return getConfig();
  },
});

nodeTools.register({
  name: "setPrompt",
  description: "修改此节点的视频生成提示词，支持 {{ref 1}} 等参考标记；只修改提示词，不启动生成",
  parameters: z.strictObject({ prompt: z.string() }),
  execute({ prompt: value }) {
    if (deleting.value) throw new Error("节点正在删除，请稍后修改");
    if (data.value.retake) throw new Error("请在片段重拍编辑器中填写各段提示词");
    data.value.prompt = value;
    data.value.promptModel = value.split("\n").map((text) => [{ type: "Write", text }]);
    return { prompt: value };
  },
});

nodeTools.register({
  name: "generateVideo",
  description: "启动此节点的后台视频生成，使用当前提示词、模型、模式、时长、分辨率、比例和参考素材；立即返回已开始，用 getGenerationStatus 查询完成结果，cancelGeneration 停止生成",
  parameters: z.strictObject({}),
  execute(_args, { signal }) {
    signal?.throwIfAborted();
    return startGeneration();
  },
});
</script>

<style scoped lang="scss">
.mediaNode { --node-handle-opacity: 1; --nodeWidth: 384px; --nodeCardHeight: 216px; }
.generationUnavailable { color: var(--el-text-color-secondary); font-size: 12px; }
.mediaEmpty {
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 4px;
  min-height: 0;
  height: 100%;
  .emptyHint { color: var(--el-text-color-secondary); font-size: var(--ui-canvas-node-copy-size, 12px); }
}

.videoContent {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  border-radius: var(--el-border-radius-base);

  :deep(.videoPlayer) { height: 100%; }
  :deep(.posterButton), :deep(.posterButton img), :deep(.videoPreview:not(:fullscreen)) { height: 100%; min-height: 0; max-height: 100%; }


  .exportLoading { display: grid; justify-items: center; gap: 12px; padding: 20px; color: var(--el-text-color-secondary); }

  :deep(.el-loading-mask) {
    pointer-events: none;
  }

}


.subtitleInput {
  display: none;
}
</style>
