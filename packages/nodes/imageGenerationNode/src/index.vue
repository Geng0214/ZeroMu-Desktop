<template>
  <nodeSkeleton class="mediaNode"
    v-bind="nodeProps"
    :topVisible="node.selected"
    v-model:bottomVisible="node.selected"
    :bottomWidth="720">
    <div v-loading="generating || uploading" class="imageContent nopan" :aria-busy="generating || uploading">
      <img
        v-if="previewUrl"
        class="imagePreview"
        :src="previewUrl"
        draggable="false"
        alt="图片"
        role="button"
        tabindex="0"
        aria-label="放大图片"
        @load="resizeImage"
        @click.stop="previewVisible = true"
        @keydown.enter.stop="previewVisible = true"
        @keydown.space.stop.prevent="previewVisible = true"
        @error="handlePreviewError" />
      <span v-if="previewUrl && imageDimensions" class="imageInfo">{{ imageDimensions }}<template v-if="imageFileSize"> · {{ imageFileSize }}</template></span>
      <div v-else-if="outputFile" class="mediaEmpty">
        <template v-if="previewFailed && originalUrl">
          <el-button class="nodrag" text @click.stop="previewFailed = false">重新加载</el-button>
          <el-button class="nodrag" text :disabled="!originalUrl" @click.stop="previewVisible = true">查看原图</el-button>
        </template>
        <span class="emptyHint">{{ previewFailed ? (originalUrl ? '图片无法加载，请重试' : '原图无法读取，请重新上传图片') : '正在加载图片…' }}</span>
      </div>
      <img v-else-if="inpaintGuideUrl" class="imagePreview" :src="inpaintGuideUrl" alt="局部重绘标注图" draggable="false" />
      <mediaInputActions v-else kind="image" :disabled="generating || deleting || uploading" @file="replaceOutput" />
    </div>
    <template #top>
      <el-card class="mediaToolbar" shadow="never" :bodyStyle="{ padding: '6px', display: 'flex', alignItems: 'center', gap: '4px' }">
        <el-button class="nodrag" :icon="IconZoomIn" text :loading="upscaling"
          :disabled="!outputFile || generating || deleting || uploading || upscaling || removingBackground"
          title="超分放大" aria-label="超分放大" @click.stop="upscaleVisible = true">超分放大</el-button>
        <el-button class="nodrag" :icon="IconCut" text :loading="removingBackground"
          :disabled="!outputFile || generating || deleting || uploading || upscaling || removingBackground"
          title="移除背景" aria-label="移除背景" @click.stop="removeOutputBackground">移除背景</el-button>
      </el-card>
    </template>
    <template #bottom>
      <nodeComposer title="图片创作" :referenceCount="refList.length">
        <template #references>
          <referenceItem
            v-if="refList.length"
            v-model="refList"
            @preview="setReferencePreview"
            @remove="removeReference" />
        </template>
        <template #hint><p v-if="referenceHint || capabilityError">{{ referenceHint || capabilityError }}</p><p v-else-if="selectedModel">参数使用模型已声明的能力；未声明项使用渠道默认。</p></template>
        <template #default="{ expanded }">
          <promptInput v-model="data.promptModel" v-model:text="data.prompt" :references="referenceMentions" :minHeight="160" placeholder="描述想生成的画面，输入 @ 引用参考" :expandedLayout="expanded" />
        </template>
        <template #footer>
          <modelPicker v-model="modelSelection" class="modelSelect" :models="models" :loading="modelsLoading" :disabled="generating || deleting" @open="refreshModels">
            <template #empty>请先在设置中添加图片模型</template>
          </modelPicker>
          <span class="footerDivider" aria-hidden="true" />
          <generationSettings
            :quality="imageSettings.quality"
            :count="imageSettings.n"
            :size="imageSettings.size"
            :ratio="imageSettings.ratio"
            :sizes="sizeOptions"
            :ratios="ratioOptions"
            :model="selectedModel"
            :disabled="generating || deleting || !selectedModel"
            @update:quality="data.quality = $event"
            @update:count="data.n = $event"
            @update:size="updateImageSize"
            @update:ratio="data.ratio = $event" />
          <div class="footerActions">
            <cameraControl v-model="data.camera" :disabled="generating || deleting || uploading" />
            <el-button
              class="sendButton"
              :icon="generating ? IconPlayerStop : IconArrowUp"
              :disabled="deleting || uploading || (!generating && (!ai.canGenerate || !generationPrompt || !selectedModel || !!referenceHint || !!capabilityError))"
              :title="generating ? '停止生成' : ai.canGenerate ? '生成图片' : '隔离试运行暂未开放生成'"
              :aria-label="generating ? '停止生成' : '生成图片'"
              @click="generating ? generationController?.abort() : startGeneration().catch((error) => showNodeError(error, '图片生成失败'))" />
          </div>
          <p v-if="!ai.canGenerate" class="generationUnavailable" role="status">隔离试运行暂未开放生成。</p>
        </template>
      </nodeComposer>
    </template>
  </nodeSkeleton>
  <el-image-viewer
    v-if="previewVisible && originalUrl"
    :urlList="[originalUrl]"
    teleported
    @close="previewVisible = false" />
  <el-dialog v-model="upscaleVisible" class="nodrag" title="超分放大" width="360" append-to-body>
    <p class="upscaleHint">使用本机 Real-ESRGAN 放大当前图片，结果替换此节点输出；首次使用需要下载约 64 MB 模型。</p>
    <el-radio-group v-model="upscaleScale" :disabled="upscaling">
      <el-radio-button :value="2">2×</el-radio-button>
      <el-radio-button :value="3">3×</el-radio-button>
      <el-radio-button :value="4">4×</el-radio-button>
    </el-radio-group>
    <template #footer>
      <el-button :disabled="upscaling" @click="upscaleVisible = false">取消</el-button>
      <el-button type="primary" :loading="upscaling" @click="upscaleOutput">开始放大</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import modelPicker from "@toonflow/nodes-scaffold/modelPicker";
import { useMediaModelSelection } from "@toonflow/nodes-scaffold/nodeAi";
import { imageNodeIcon } from "@toonflow/nodes-scaffold/nodeIcons";
import { computed, nextTick, onMounted, onScopeDispose, ref, watch } from "vue";
import { ElButton, ElCard, ElDialog, ElLoading, ElImageViewer, ElMessage, ElRadioButton, ElRadioGroup } from "element-plus";
import { IconArrowUp, IconCut, IconPlayerStop, IconZoomIn } from "@tabler/icons-vue";
import { appendCameraPrompt, cameraControl, cameraSettingsSchema, readCameraSettings, getMediaCapabilityError, supportsImageSize, nodeSkeleton, nodeComposer, mediaInputActions, nodeTools, showNodeError, useNode, useNodeGeneration, useNodeReferences, z, type CameraSettings, type NodeMediaModel, type NodeHandle } from "@toonflow/nodes-scaffold/runtime";
import promptInput from "@toonflow/nodes-scaffold/promptInput";
import referenceItem from "@toonflow/nodes-scaffold/referenceItem";
import generationSettings from "./components/generationSettings.vue";
import { buildInpaintRequest, useImageInpaint, type ImageInpaint } from "./imageEditing/imageInpaint";

defineOptions({
  inheritAttrs: false,
  icon: imageNodeIcon,
  handles: [
    { id: "in", type: "target", dataType: ["STRING", "IMAGE", "VIDEO", "AUDIO"], label: "参考输入" },
    { id: "image", type: "source", dataType: "IMAGE", label: "图片输出" },
  ] satisfies NodeHandle[],
});
const vLoading = ElLoading.directive;
const { id, node, nodeProps, nodeEvent, outputs, files, ai, updateNodeInternals } = useNode({
  label: "图片",
  restoreMediaTask: "image",
});
// ACT: 保留旧类型、节点 ID 和文件引用，只统一内置默认标题。
if (["图片素材", "图片生成"].includes(String(node.data.label))) node.data.label = "图片";
type PromptModel = NonNullable<InstanceType<typeof promptInput>["$props"]["modelValue"]>;
const data = computed(() => node.data as { prompt: string; promptModel: PromptModel; model: string; size: string; ratio: string; n: number; quality?: string; camera?: CameraSettings; inpaint?: ImageInpaint });
const generateInpaint = useImageInpaint(ai);
data.value.n ??= 1;
data.value.quality ??= "";
data.value.prompt ??= "";
data.value.promptModel ??= [];
data.value.model ??= "";
data.value.size ??= "";
data.value.ratio ??= "16:9";
const { refList, referenceMentions, setReferencePreview, removeReference } = useNodeReferences();
const referenceHint = computed(() => refList.value.some(item => item.dataType === "VIDEO" || item.dataType === "AUDIO")
  ? "参考已连接；当前图片生成接口仅支持文本和图片，请先将视频、音频转为支持的参考或移除此引用。" : "");
const models = ref<NodeMediaModel[]>([]);
const modelsLoading = ref(false);
const uploading = ref(false);
const upscaleVisible = ref(false);
const upscaleScale = ref(4);
const upscaling = ref(false);
const removingBackground = ref(false);

// ACT: 本机超分替换当前节点输出；原文件仍保留在磁盘与撤销历史里，用户可撤销恢复。
async function upscaleOutput() {
  const source = outputFile.value;
  if (!source || upscaling.value) return;
  upscaling.value = true;
  try {
    const original = await fetch(source.url);
    if (!original.ok) throw new Error("原图无法读取，请重新上传图片");
    const result = await fetch(`/api/localModels/upscale?scale=${upscaleScale.value}`, {
      method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: await original.arrayBuffer(),
    });
    if (!result.ok) {
      const payload = await result.json().catch(() => undefined) as { message?: string } | undefined;
      throw new Error(payload?.message || "本机超分失败，请稍后重试");
    }
    const blob = await result.blob();
    if (disposed) return;
    const url = await files.uploadFile(new File([blob], `upscaled-${Date.now()}.png`, { type: "image/png" }));
    if (disposed) return;
    outputs.value.image = { dataType: "IMAGE", value: { url, mimeType: "image/png" } };
    upscaleVisible.value = false;
    ElMessage.success(`已放大到 ${result.headers.get("X-Image-Width")}×${result.headers.get("X-Image-Height")}`);
  } catch (error) {
    showNodeError(error, "超分放大失败");
  } finally {
    upscaling.value = false;
  }
}
// ACT: 本机 BiRefNet 移除背景后替换当前节点输出，保留原文件供撤销。
async function removeOutputBackground() {
  const source = outputFile.value;
  if (!source || removingBackground.value) return;
  removingBackground.value = true;
  try {
    const original = await fetch(source.url);
    if (!original.ok) throw new Error("原图无法读取，请重新上传图片");
    const result = await fetch("/api/localModels/removeBackground", {
      method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: await original.arrayBuffer(),
    });
    if (!result.ok) {
      const payload = await result.json().catch(() => undefined) as { message?: string } | undefined;
      throw new Error(payload?.message || "本机背景移除失败，请稍后重试");
    }
    const blob = await result.blob();
    if (disposed) return;
    const url = await files.uploadFile(new File([blob], `no-background-${Date.now()}.png`, { type: "image/png" }));
    if (disposed) return;
    outputs.value.image = { dataType: "IMAGE", value: { url, mimeType: "image/png" } };
    ElMessage.success("已移除背景，输出为透明 PNG");
  } catch (error) {
    showNodeError(error, "移除背景失败");
  } finally {
    removingBackground.value = false;
  }
}
let disposed = false;
const deleting = ref(false);
const previewVisible = ref(false);
const imageDimensions = ref("");
const imageBytes = ref<number>();
const imageFileSize = computed(() => {
  const size = imageBytes.value;
  if (size === undefined) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
});
let generationController: AbortController | undefined;
const generationState = useNodeGeneration(outputs, () => generationController?.abort());
const { generating } = generationState;
let generation: Promise<void> | undefined;
let modelsRequest: Promise<void> | undefined;
const legacyModel = computed({ get: () => data.value.model, set: model => { data.value.model = model; } });
const modelSelection = useMediaModelSelection("image", models, legacyModel, refreshModels);
const selectedModel = computed(() => models.value.find(item => JSON.stringify([item.providerId, item.modelId]) === modelSelection.value));
const editedSizeModel = ref("");
const sizeOptions = computed(() => selectedModel.value?.imageSizes ?? []);
const ratioOptions = computed(() => selectedModel.value?.imageRatios ?? []);
const imageReferences = computed(() => refList.value.flatMap(item => item.dataType === "IMAGE" && item.value && item.value.url !== data.value.inpaint?.source ? [{ path: item.value.url, mimeType: item.value.mimeType }] : []));
const imageSettings = computed(() => readImageSettings(selectedModel.value, editedSizeModel.value === modelSelection.value));
const capabilityError = computed(() => selectedModel.value ? imageCapabilityError(selectedModel.value, imageSettings.value) : undefined);
const generationPrompt = computed(() =>
  [
    data.value.prompt.trim(),
    ...refList.value.flatMap((item, index) => (item.dataType === "STRING" && item.value?.trim() ? [`参考 ${index + 1}：\n${item.value.trim()}`] : [])),
  ]
    .filter(Boolean)
    .join("\n\n")
);
const outputFile = computed(() => outputs.value.image?.dataType === "IMAGE" ? outputs.value.image.value : undefined);
const inpaintGuideUrl = files.useFileUrl(() => data.value.inpaint?.guide ? { url: data.value.inpaint.guide, mimeType: "image/png" } : undefined, error => showNodeError(error, "重绘标注读取失败"));
const previewInfo = files.useMediaPreview(outputFile);
const thumbnailFailed = ref(false);
const previewFailed = ref(false);
// ACT: 优先使用缩略图；未安装 FFmpeg 或缩略图加载失败时，直接在节点内显示原图。
const previewUrl = computed(() => previewFailed.value ? "" : (!thumbnailFailed.value && previewInfo.value?.thumbnailUrl) || originalUrl.value);
const originalUrl = computed(() => previewInfo.value?.originalUrl || "");
watch(previewInfo, info => {
  thumbnailFailed.value = false;
  previewFailed.value = !!info && !info.thumbnailUrl && !info.originalUrl;
  imageBytes.value = info?.bytes;
  imageDimensions.value = info?.width && info.height ? `${info.width} × ${info.height}` : "";
});

function handlePreviewError() {
  if (!thumbnailFailed.value && previewInfo.value?.thumbnailUrl && previewInfo.value.thumbnailUrl !== originalUrl.value) thumbnailFailed.value = true;
  else previewFailed.value = true;
}

onMounted(refreshModels);
onScopeDispose(() => {
  disposed = true;
  generationController?.abort();
});

async function replaceOutput(file: File) {
  if (outputFile.value || generating.value || deleting.value || uploading.value || disposed) return;
  if (!file.type.startsWith("image/")) return void showNodeError("请选择图片文件", "图片替换失败");
  if (!file.size || file.size > 100 * 1024 * 1024) return void showNodeError("图片不能为空且不能超过 100 MB", "图片替换失败");
  uploading.value = true;
  try {
    const workspace = files.getWorkspaceFiles();
    const url = await files.uploadFile(file);
    if (disposed) {
      await workspace.remove(url);
      return;
    }
    // ACT: 保留历史输出文件，避免破坏撤销记录和复制节点的引用。
    outputs.value.image = { dataType: "IMAGE", value: { url, mimeType: file.type } };
  } catch (error) {
    showNodeError(error, "图片替换失败");
  } finally {
    uploading.value = false;
  }
}

function loadModels() {
  if (modelsRequest) return modelsRequest;
  modelsLoading.value = true;
  modelsRequest = ai.getMediaModels().then((items) => {
    if (generating.value || deleting.value) return;
    models.value = items.filter((item) => item.type === "image");
  }).finally(() => {
    modelsLoading.value = false;
    modelsRequest = undefined;
  });
  return modelsRequest;
}

function refreshModels() {
  void loadModels().catch(error => showNodeError(error, "模型读取失败"));
}

function updateImageSize(value: string) {
  editedSizeModel.value = modelSelection.value;
  data.value.size = value;
}

function readImageSettings(model?: NodeMediaModel, keepEditedSize = false) {
  const { size, ratio, n, quality = "" } = data.value;
  if (!model) return { size, ratio, n, quality };
  return {
    size: keepEditedSize || !size || supportsImageSize(model, size) ? size : "",
    ratio: model.imageRatios?.includes(ratio) ? ratio : "",
    n: Number.isInteger(n) && n >= 1 && n <= (model.maxImageCount ?? 1) ? n : 1,
    quality: model.imageQualities?.some(value => value === quality) ? quality : "",
  };
}

function imageCapabilityError(model: NodeMediaModel, { size, ratio, n, quality }: ReturnType<typeof readImageSettings>) {
  return getMediaCapabilityError(model, "image", {
    size: size || undefined, ratio: ratio || undefined, quality: quality || undefined, n,
    images: data.value.inpaint && Array.isArray(data.value.inpaint.images) ? buildInpaintRequest({ prompt: "", images: imageReferences.value }, data.value.inpaint).images : imageReferences.value,
    videos: refList.value.filter(item => item.dataType === "VIDEO"), audios: refList.value.filter(item => item.dataType === "AUDIO"),
  });
}

type ImageGenerationSelection = { providerId: string; modelId: string; size: string; ratio: string };

async function startGeneration(selection?: ImageGenerationSelection) {
  const choice = selection ? models.value.find(item => item.providerId === selection.providerId && item.modelId === selection.modelId) : selectedModel.value;
  if (generating.value) throw new Error("图片正在生成，请等待完成");
  if (uploading.value) throw new Error("图片正在替换，请等待完成");
  if (deleting.value) throw new Error("节点正在删除");
  if (referenceHint.value) throw new Error(referenceHint.value);
  if (!choice) throw new Error("请先选择图片模型");
  const settings = selection ? { ...readImageSettings(choice), size: selection.size, ratio: selection.ratio } : imageSettings.value;
  if (data.value.inpaint && settings.n !== 1) throw new Error("局部重绘每次生成一张图片，请将数量设为 1");
  const error = imageCapabilityError(choice, settings);
  if (error) throw new Error(error);
  if (!generationPrompt.value) throw new Error("请输入生成提示词");
  if (refList.value.some(item => item.value === undefined)) throw new Error("引用节点暂无内容，请先补充引用内容");
  const workspace = files.getWorkspaceFiles();
  const controller = new AbortController();
  const input = {
    providerId: choice.providerId,
    modelId: choice.modelId,
    prompt: appendCameraPrompt(generationPrompt.value, data.value.camera),
    size: settings.size || undefined,
    ratio: settings.ratio || undefined,
    n: settings.n,
    quality: settings.quality || undefined,
    outputDirectory: files.nodeDirectory(id),
    images: imageReferences.value,
  };
  const inpaint: ImageInpaint | undefined = data.value.inpaint ? JSON.parse(JSON.stringify(data.value.inpaint)) : undefined;
  generationController = controller;
  // ACT: 工具立即返回，节点卸载时停止轮询，持久任务继续落盘。
  generation = generationState.run(() => workspace
    .list()
    .then(({ directory }) => {
      controller.signal.throwIfAborted();
      return inpaint ? generateInpaint({ ...input, directory }, inpaint, controller.signal) : ai.generateImage({ ...input, directory }, controller.signal);
    })
    .then(([result]) => {
      controller.signal.throwIfAborted();
      if (!result) throw new Error("供应商未返回图片");
      if (result.warning) showNodeError(result.warning, "部分结果未完成");
      outputs.value.image = { dataType: "IMAGE", value: { url: result.path, mimeType: result.mimeType } };
      delete node.data.generationTaskId;
    }))
    .catch((error) => showNodeError(error, "图片生成失败"))
    .finally(() => {
      generationController = undefined;
    });
  return { status: "generating" };
}

nodeEvent.on("canUnload", () => !generating.value && !uploading.value && !deleting.value);
nodeEvent.on("save", (reason) => {
  if (reason === "reload" && (generating.value || uploading.value || deleting.value)) throw new Error("图片处理中，请完成后再刷新节点");
});
nodeEvent.on("delete", async () => {
  if (uploading.value) throw new Error("图片正在处理，请完成后再删除节点");
  deleting.value = true;
  generationController?.abort();
  try {
    await generation;
    await files.removeNodeFiles();
  } finally {
    deleting.value = false;
  }
});

async function resizeImage(event: Event) {
  const image = event.currentTarget as HTMLImageElement;
  if (!image.naturalWidth || !image.naturalHeight) return;
  imageDimensions.value = `${previewInfo.value?.width || image.naturalWidth} × ${previewInfo.value?.height || image.naturalHeight}`;
  await nextTick();
  updateNodeInternals();
}

nodeTools.register({
  name: "setImage",
  description: "选择工作区内已有的图片文件作为此节点的输出，path 使用工作区相对路径",
  parameters: z.strictObject({
    path: z.string().min(1).max(4096),
    mimeType: z.string().regex(/^image\/[a-zA-Z0-9.+-]+$/),
  }),
  async execute({ path, mimeType }, { signal }) {
    signal?.throwIfAborted();
    if (disposed || uploading.value || generating.value || deleting.value) throw new Error("图片处理中，请稍后重试");
    uploading.value = true;
    try {
      const content = await files.getWorkspaceFiles().read(path);
      signal?.throwIfAborted();
      if (!content.byteLength || content.byteLength > 100 * 1024 * 1024) throw new Error("图片不能为空且不能超过 100 MB");
      if (disposed) throw new Error("节点已关闭");
      outputs.value.image = { dataType: "IMAGE", value: { url: path, mimeType } };
      return outputs.value.image;
    } finally {
      uploading.value = false;
    }
  },
});

function getConfig() {
  const { size, ratio, n, quality } = imageSettings.value;
  return {
    config: {
      providerId: selectedModel.value?.providerId ?? "",
      modelId: selectedModel.value?.modelId ?? "",
      size,
      ratio,
      n,
      quality: quality || undefined,
      camera: readCameraSettings(data.value.camera),
    },
    models: models.value,
  };
}

nodeTools.register({
  name: "getConfig",
  description: "读取此图片生成节点的当前模型、分辨率、比例及可选图片模型能力，不含密钥；未声明分辨率或比例时分别使用 2K、16:9",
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
  description: "切换图片节点共用的模型，或设置此节点的分辨率、比例和数量；先用 getConfig 查询可选能力，providerId 与 modelId 必须同时提供；不启动生成",
  parameters: z.strictObject({
    providerId: z.string().min(1).optional(),
    modelId: z.string().min(1).optional(),
    size: z.string().max(64).optional(),
    ratio: z.string().max(64).optional(),
    n: z.number().int().min(1).max(10).optional(),
    camera: cameraSettingsSchema.optional(),
  }).refine((args) => (args.providerId === undefined) === (args.modelId === undefined), "providerId 与 modelId 必须同时提供"),
  async execute(args, { signal }) {
    signal?.throwIfAborted();
    if (generating.value || deleting.value) throw new Error("节点正在生成或删除，请稍后修改配置");
    await loadModels();
    signal?.throwIfAborted();
    if (generating.value || deleting.value) throw new Error("节点正在生成或删除，请稍后修改配置");
    const choice = args.modelId === undefined ? selectedModel.value
      : models.value.find((item) => item.providerId === args.providerId && item.modelId === args.modelId);
    if (!choice) throw new Error("请选择 getConfig 返回的有效图片模型");
    if (args.size && !supportsImageSize(choice, args.size)) throw new Error(`当前模型未声明支持尺寸 ${args.size}，请使用 getConfig 返回的档位或像素范围`);
    if (args.ratio && !choice.imageRatios?.includes(args.ratio)) throw new Error(`当前模型未声明支持比例 ${args.ratio}`);
    if (args.n !== undefined && args.n > (choice.maxImageCount ?? 1)) throw new Error(`当前模型一次最多生成 ${choice.maxImageCount ?? 1} 张`);
    if (args.modelId !== undefined) modelSelection.value = JSON.stringify([choice.providerId, choice.modelId]);
    if (args.size !== undefined) data.value.size = args.size;
    if (args.ratio !== undefined) data.value.ratio = args.ratio;
    if (args.n !== undefined) data.value.n = args.n;
    if (args.camera !== undefined) data.value.camera = args.camera;
    return getConfig();
  },
});

nodeTools.register({
  name: "setPrompt",
  description: "修改此节点的图片生成提示词，支持 {{ref 1}} 等参考标记；只修改提示词，不启动生成",
  parameters: z.strictObject({ prompt: z.string() }),
  execute({ prompt: value }) {
    if (deleting.value) throw new Error("节点正在删除，请稍后修改");
    data.value.prompt = value;
    data.value.promptModel = value.split("\n").map((text) => [{ type: "Write", text }]);
    return { prompt: value };
  },
});

nodeTools.register({
  name: "generateImage",
  description: "启动此节点的后台图片生成，使用当前提示词和参考图片；可为本次生成指定模型、分辨率和比例。用 getGenerationStatus 查询结果，cancelGeneration 停止生成",
  parameters: z.strictObject({
    selection: z.strictObject({ providerId: z.string().min(1), modelId: z.string().min(1), size: z.string().max(64), ratio: z.string().max(64) }).optional(),
  }),
  async execute({ selection }, { signal }) {
    signal?.throwIfAborted();
    if (selection && !models.value.some(item => item.providerId === selection.providerId && item.modelId === selection.modelId)) await loadModels();
    signal?.throwIfAborted();
    return startGeneration(selection);
  },
});
</script>

<style scoped lang="scss">
.mediaNode { --node-handle-opacity: 1; --nodeWidth: 320px; --nodeCardHeight: 240px; }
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

.imageContent {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 0;
  height: 100%;
  overflow: hidden;
  border-radius: var(--el-border-radius-base);

  .imageInfo {
    display: var(--canvasImageInfoDisplay, block);
    position: absolute; right: 6px; bottom: 6px; max-width: calc(100% - 12px);
    padding: 3px 6px; border-radius: 4px; background: #000b; color: #fff;
    font-size: 11px; line-height: 1.4; font-variant-numeric: tabular-nums;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none;
  }


  :deep(.el-loading-mask) {
    pointer-events: none;
  }

  .imagePreview {
    display: block;
    width: 100%;
    height: 100%;
    min-height: 0;
    max-height: 100%;
    object-fit: contain;
    border-radius: var(--el-border-radius-base);
  }

}


.upscaleHint {
  margin: 0 0 12px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--el-text-color-secondary);
}
</style>
