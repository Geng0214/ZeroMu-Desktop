<template>
  <nodeSkeleton class="mediaNode"
    v-bind="nodeProps"
    v-model:bottomVisible="node.selected"
    :bottomWidth="720">
    <input ref="fileInput" type="file" accept="video/*" hidden aria-label="选择视频" :disabled="generating || deleting || exporting || uploading || mediaProcessing" @change="replaceOutput" />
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
      <div v-else class="mediaEmpty">
        <el-button class="uploadButton nodrag" text :disabled="generating || deleting || exporting || uploading || mediaProcessing" aria-label="上传视频" @dblclick.stop @click.stop="fileInput?.click()">
          <span class="uploadPrompt"><icon-upload :size="32" stroke="1.5" aria-hidden="true" /><span>上传视频</span></span>
        </el-button>
        <span class="emptyHint">或连接输入生成</span>
      </div>
    </div>
    <template #bottom>
      <nodeComposer title="视频创作" :referenceCount="refList.length">
        <template #references>
          <referenceItem
            v-if="refList.length"
            v-model="refList"
            @preview="setReferencePreview"
            @remove="removeReference" />
        </template>
        <template #hint><p v-if="capabilityError">{{ capabilityError }}</p><p v-else-if="frameMode">
          {{ selectedMode === "startFrameOptional" ? "仅一张图片时作为尾帧；两张图片按顺序作为首帧、尾帧" : "图片引用按顺序作为首帧、尾帧" }}
        </p></template>
        <template #default="{ expanded }">
          <promptInput v-model="data.promptModel" v-model:text="data.prompt" :references="referenceMentions" :minHeight="160" placeholder="描述画面、动作与镜头，输入 @ 引用参考" :expandedLayout="expanded" />
        </template>
        <template #footer>
          <el-select
            v-model="data.model"
            class="modelSelect"
            filterable
            :loading="modelsLoading"
            :disabled="generating || deleting || exporting"
            placeholder="选择模型"
            aria-label="生成模型"
            noDataText="请先在设置中添加视频模型"
            placement="top-start"
            @visible-change="(visible) => visible && loadModels().catch((error) => showNodeError(error, '模型读取失败'))">
            <template v-if="selectedModel" #prefix><modelIcon :model="selectedModel.modelId" :label="selectedModel.label" aria-hidden="true" /></template>
            <el-option-group v-for="provider in modelGroups" :key="provider.id" :label="provider.label">
              <el-option
                v-for="item in provider.models"
                :key="item.modelId"
                :label="item.label"
                :value="JSON.stringify([item.providerId, item.modelId])">
                <modelIcon class="optionIcon" :model="item.modelId" :label="item.label" aria-hidden="true" /><span>{{ item.label }}</span>
              </el-option>
            </el-option-group>
          </el-select>
          <videoModeSelect v-model="data.mode" :modes="modeOptions" :disabled="generating || deleting || exporting || !selectedModel" />
          <span class="footerDivider" aria-hidden="true" />
          <generationSettings
            v-model:duration="data.duration"
            v-model:resolution="data.resolution"
            v-model:ratio="data.ratio"
            v-model:generateAudio="data.generateAudio"
            :ratios="ratioOptions"
            :model="selectedModel"
            :disabled="generating || deleting || exporting || !selectedModel" />
          <div class="footerActions">
            <cameraControl v-model="data.camera" video :disabled="generating || deleting || uploading || exporting" />
            <el-button
              class="sendButton"
              :icon="generating ? IconPlayerStop : IconArrowUp"
              :disabled="deleting || uploading || exporting || mediaProcessing || (!generating && (!ai.canGenerate || !generationPrompt || !selectedModel || !!capabilityError))"
              :title="generating ? '停止生成' : ai.canGenerate ? '生成视频' : '隔离试运行暂未开放生成'"
              :aria-label="generating ? '停止生成' : '生成视频'"
              @click="generating ? generationController?.abort() : startGeneration().catch((error) => showNodeError(error, '视频生成失败'))" />
          </div>
          <p v-if="!ai.canGenerate" class="generationUnavailable" role="status">隔离试运行暂未开放生成。</p>
        </template>
      </nodeComposer>
    </template>
  </nodeSkeleton>
  <mediaActions v-model:processing="mediaProcessing" kind="video" :file="outputFile" :src="previewUrl" :active="node.selected" :disabled="generating || deleting || uploading || exporting" />
</template>

<script setup lang="ts">
import { modelIcon } from "@toonflow/nodes-scaffold/modelIcon";
import { videoNodeIcon } from "@toonflow/nodes-scaffold/nodeIcons";
import { computed, nextTick, onMounted, onScopeDispose, ref, watch } from "vue";
import { useVueFlow } from "@vue-flow/core";
import { ElButton, ElSelect, ElOption, ElOptionGroup, ElLoading, ElProgress } from "element-plus";
import { IconUpload, IconArrowUp, IconPlayerStop } from "@tabler/icons-vue";
import { appendCameraPrompt, cameraControl, cameraSettingsSchema, readCameraSettings, getMediaCapabilityError, groupNodeModels, nodeSkeleton, nodeComposer, nodeTools, showNodeError, useNode, useNodeGeneration, useNodeReferences, z, type CameraSettings, type NodeMediaModel, type NodeVideoRequest, type NodeHandle } from "@toonflow/nodes-scaffold/runtime";
import promptInput from "@toonflow/nodes-scaffold/promptInput";
import videoPlayer from "@toonflow/nodes-scaffold/videoPlayer";
import mediaActions from "@toonflow/nodes-scaffold/mediaActions";
import referenceItem from "@toonflow/nodes-scaffold/referenceItem";
import generationSettings from "./components/generationSettings.vue";
import videoModeSelect from "./components/videoModeSelect.vue";

defineOptions({
  inheritAttrs: false,
  icon: videoNodeIcon,
  handles: [
    { id: "in", type: "target", dataType: ["STRING", "IMAGE", "VIDEO", "AUDIO"], label: "参考输入" },
    { id: "video", type: "source", dataType: "VIDEO", label: "视频输出" },
  ] satisfies NodeHandle[],
});
const vLoading = ElLoading.directive;
const { id, node, nodeProps, nodeEvent, outputs, files, ai, updateNodeInternals } = useNode({
  label: "视频",
  restoreMediaTask: "video",
});
const flow = useVueFlow();
// ACT: 保留旧类型、节点 ID 和文件引用，只统一内置默认标题。
if (["视频素材", "视频生成"].includes(String(node.data.label))) node.data.label = "视频";
type PromptModel = NonNullable<InstanceType<typeof promptInput>["$props"]["modelValue"]>;
const data = computed(() => node.data as { prompt: string; promptModel: PromptModel; model: string; duration?: number; resolution: string; ratio: string; mode: string; generateAudio: boolean; camera?: CameraSettings });
data.value.prompt ??= "";
data.value.promptModel ??= [];
data.value.model ??= "";
data.value.resolution ??= "";
data.value.mode ??= "";
data.value.generateAudio ??= true;
data.value.ratio ??= "9:16";
const { refList, referenceMentions, setReferencePreview, removeReference } = useNodeReferences();
const models = ref<NodeMediaModel[]>([]);
const modelsLoading = ref(false);
const uploading = ref(false);
const mediaProcessing = ref(false);
const fileInput = ref<HTMLInputElement>();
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
const selectedModel = computed(() => models.value.find((item) => JSON.stringify([item.providerId, item.modelId]) === data.value.model));
const selectedMode = computed(() => selectedModel.value?.mode?.find((item) => JSON.stringify(item) === data.value.mode) as NodeVideoRequest["mode"]);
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
// ACT: 引用改变时只替换不适用的模式；普通媒体优先作为参考，避免自动变成首尾帧。
watch([selectedModel, matchingModes, () => data.value.mode], ([choice, matches]) => {
  if (modelsLoading.value || !choice || matches.some((item) => JSON.stringify(item) === data.value.mode)) return;
  const modes = choice.mode ?? [];
  const mode = matches.find(Array.isArray) ?? matches.find((item) => item === "singleImage")
    ?? matches.find((item) => item === "endFrameOptional") ?? matches[0]
    ?? modes.find((item) => JSON.stringify(item) === data.value.mode) ?? modes.find(Array.isArray) ?? modes[0];
  data.value.mode = mode === undefined ? "" : JSON.stringify(mode);
}, { flush: "sync" });
// ACT: 参数在节点内归一化，未选中、未挂载底部设置时也可由 Agent 直接生成。
watch([selectedModel, () => data.value.duration], ([choice]) => {
  if (modelsLoading.value || !choice) return;
  const durations = getDurations(choice);
  if (data.value.duration !== undefined && !durations.includes(data.value.duration)) data.value.duration = undefined;
  const resolutions = getResolutions(choice, data.value.duration);
  if (!resolutions.includes(data.value.resolution)) data.value.resolution = "";
  if (!ratioOptions.value.includes(data.value.ratio)) data.value.ratio = "";
  if (choice.audio !== "optional") data.value.generateAudio = choice.audio === true;
}, { flush: "sync" });
const modelGroups = computed(() => groupNodeModels(models.value));
const generationPrompt = computed(() =>
  [
    data.value.prompt.trim(),
    ...refList.value.flatMap((item, index) => (item.dataType === "STRING" && item.value?.trim() ? [`参考 ${index + 1}：\n${item.value.trim()}`] : [])),
  ]
    .filter(Boolean)
    .join("\n\n")
);
const outputFile = computed(() => outputs.value.video?.dataType === "VIDEO" ? outputs.value.video.value : undefined);
const previewInfo = files.useMediaPreview(outputFile);
const previewUrl = computed(() => previewInfo.value?.originalUrl || "");

onMounted(() => loadModels().catch((error) => showNodeError(error, "模型读取失败")));
onScopeDispose(() => {
  disposed = true;
  generationController?.abort();
});

async function replaceOutput(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || generating.value || deleting.value || exporting.value || uploading.value || mediaProcessing.value || disposed) return;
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
    duration: data.value.duration,
    resolution: data.value.resolution || undefined,
    ratio: data.value.ratio || undefined,
    generateAudio: choice?.audio === "optional" ? data.value.generateAudio : choice?.audio,
    outputDirectory: files.nodeDirectory(id),
    images: frameMode.value ? undefined : images,
    firstFrame: frameMode.value && (selectedMode.value !== "startFrameOptional" || images.length > 1) ? images[0] : undefined,
    lastFrame: frameMode.value ? images[selectedMode.value === "startFrameOptional" && images.length === 1 ? 0 : 1] : undefined,
    videos: refList.value.flatMap((item) => item.dataType === "VIDEO" && item.value ? [{ path: item.value.url, mimeType: item.value.mimeType }] : []),
    audios: refList.value.flatMap((item) => item.dataType === "AUDIO" && item.value ? [{ path: item.value.url, mimeType: item.value.mimeType }] : []),
  };
});
const capabilityError = computed(() => selectedModel.value ? getMediaCapabilityError(selectedModel.value, "video", generationInput.value) : undefined);

async function startGeneration() {
  const choice = selectedModel.value;
  if (generating.value) throw new Error("视频正在生成，请等待完成");
  if (uploading.value || exporting.value || mediaProcessing.value) throw new Error("视频处理中，请等待完成");
  if (deleting.value) throw new Error("节点正在删除");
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
      duration: data.value.duration,
      resolution: data.value.resolution,
      ratio: data.value.ratio,
      mode: selectedMode.value,
      generateAudio: data.value.generateAudio,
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
  description: "修改此视频生成节点的模型、时长、分辨率、比例、模式或声音；先用 getConfig 查询能力，providerId 与 modelId 必须同时提供；mode 使用返回的原始字符串或数组，须匹配当前引用；不修改提示词、不启动生成",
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
    const duration = args.duration ?? (durations.includes(data.value.duration!) ? data.value.duration : undefined);
    const resolutions = getResolutions(choice, duration);
    if (args.resolution && !resolutions.includes(args.resolution)) throw new Error(`当前时长不支持分辨率 ${args.resolution}，可选：${resolutions.join("、")}`);
    const resolution = args.resolution ?? (resolutions.includes(data.value.resolution) ? data.value.resolution : "");
    if (args.ratio && !choice.videoRatios?.includes(args.ratio)) throw new Error(`当前模型未声明支持比例 ${args.ratio}`);
    if (args.mode !== undefined && !getMatchingModes(choice).some((item) => JSON.stringify(item) === JSON.stringify(args.mode))) throw new Error("所选模式不受当前模型支持或不适用于当前引用，请根据模型能力及已连接素材选择");
    if (args.generateAudio !== undefined && choice.audio !== "optional" && args.generateAudio !== (choice.audio === true)) throw new Error("当前模型不支持切换声音，请查看 getConfig 返回的 audio 能力");
    data.value.model = JSON.stringify([choice.providerId, choice.modelId]);
    data.value.duration = duration;
    data.value.resolution = resolution;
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
  .uploadButton {
    height: auto;
    min-height: 76px;
    padding: 12px 24px;
    color: var(--el-text-color-regular);
    &:hover { color: var(--el-color-primary); }
    .uploadPrompt { display: grid; justify-items: center; gap: 10px; font-size: 13px; }
  }
  .emptyHint { color: var(--el-text-color-secondary); font-size: 12px; }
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

</style>
