import { t, translateMessage } from "@/lib/i18n";
import { assertPublicUrl } from "@/lib/publicUrl";
import { mkdir, readFile, readdir, realpath, stat, withFileAccess } from "@toonflow/file";
import { createHash } from "node:crypto";
import { join, relative } from "node:path";
import { mediaProviders, type Provider } from "@toonflow/providers";
import type { GeneratedMedia, MediaGenerationRequest, MediaModel, MediaReference } from "@toonflow/tools-scaffold/runtime";
import { projectPath } from "@/utils/workspace/projectLayout";
import { assertNativeCanvasIdentity, getNativeCanvasLocation } from "@/utils/workspace/canvases";
import conf from "@/utils/conf";
import { orderByDefaultModel } from "@/utils/modelDefaults";
import { getMediaProvider, getMediaProviderApiKey, listMediaProviders, loadMediaProviderSource } from "@/utils/media/provider";
import { lockWorkspaceFiles, resolveWorkspacePath, writeWorkspaceFile } from "@/utils/workspace/files";
import { validateModelCapabilities } from "@/utils/media/capabilities";
import { assertProductionWrite, readProject } from "@/utils/production/format";
import { verifyTransferFile } from "@/utils/production/transfer";

export const maxMediaSize = 100 * 1024 * 1024;
export const mediaExtensions: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif",
  "image/avif": "avif", "image/bmp": "bmp", "image/tiff": "tiff",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "video/ogg": "ogv",
  "audio/mpeg": "mp3", "audio/wav": "wav", "audio/ogg": "ogg", "audio/webm": "webm",
  "audio/flac": "flac", "audio/aac": "aac", "audio/mp4": "m4a", "audio/opus": "opus", "audio/pcm": "pcm",
};

function invalid(message: string): never {
  throw Object.assign(new Error(message), { status: 400 });
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function imageOptions(value: unknown, pattern: RegExp) {
  return Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === "string" && item.length <= 64 && item === item.trim() && pattern.test(item)))] : undefined;
}

export async function listMediaModels(): Promise<MediaModel[]> {
  const installedProviders = await listMediaProviders();
  // 远端默认需要凭据；明确不需要 API Key 的本机能力仍须通过运行设备的实际能力读取。
  return orderByDefaultModel(installedProviders.filter(provider => provider.requiresApiKey === false || !!getMediaProviderApiKey(provider.id)).flatMap(provider => provider.models.flatMap(model => {
    if (model.type !== "image" && model.type !== "video" && model.type !== "audio") return [];
    const builtIn = (mediaProviders as readonly Provider[]).find(item => item.id === provider.id)?.models.find(item => item.id === model.id);
    return [{
      providerId: provider.id, providerLabel: provider.label, modelId: model.id, label: model.label, type: model.type,
      mode: model.mode, durationResolutionMap: model.durationResolutionMap, audio: model.audio, videoRatios: model.videoRatios,
      maxImageCount: model.maxImageCount, imageReferenceLimit: model.imageReferenceLimit, imageQualities: model.imageQualities,
      ...(model.type === "audio" ? { voices: model.voices, audioFormats: model.audioFormats, audioSpeedRange: model.audioSpeedRange } : {}),
      ...(model.type === "image" ? {
        imageSizeRange: model.imageSizeRange,
        imageSizes: imageOptions(Array.isArray(model.imageSizes) ? model.imageSizes : builtIn?.imageSizes, /^[^\u0000-\u001f\u007f]+$/),
        imageRatios: imageOptions(Array.isArray(model.imageRatios) ? model.imageRatios : builtIn?.imageRatios, /^[1-9]\d{0,3}:[1-9]\d{0,3}$/),
      } : {}),
    } as MediaModel];
  })), model => model.type, model => model);
}

function detectMimeType(bytes: Uint8Array, fallback: string) {
  const header = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 16));
  const text = header.toString("ascii");
  const mimeType = fallback.split(";")[0].trim().toLowerCase();
  if (header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (header[0] === 255 && header[1] === 216 && header[2] === 255) return "image/jpeg";
  if (/^GIF8[79]a/.test(text)) return "image/gif";
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "image/webp";
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WAVE") return "audio/wav";
  if (text.startsWith("fLaC")) return "audio/flac";
  if (text.startsWith("OggS")) return mimeType.startsWith("video/") ? "video/ogg" : mimeType === "audio/opus" ? "audio/opus" : "audio/ogg";
  if (header[0] === 0xff && (header[1]! & 0xf6) === 0xf0) return "audio/aac";
  if (text.startsWith("ID3") || (header[0] === 0xff && (header[1]! & 0xe0) === 0xe0 && (header[1]! & 0x06) !== 0)) return "audio/mpeg";
  if (text.slice(4, 8) === "ftyp") {
    if (/avif|avis/.test(text.slice(8))) return "image/avif";
    if (/^M4[AB] $/.test(text.slice(8, 12)) || mimeType.startsWith("audio/")) return "audio/mp4";
    return text.slice(8, 12) === "qt  " ? "video/quicktime" : "video/mp4";
  }
  if (header.subarray(0, 4).equals(Buffer.from([26, 69, 223, 163]))) return mimeType.startsWith("audio/") ? "audio/webm" : "video/webm";
  return ({ "image/jpg": "image/jpeg", "audio/mp3": "audio/mpeg", "audio/x-wav": "audio/wav", "audio/wave": "audio/wav", "audio/x-flac": "audio/flac" } as Record<string, string>)[mimeType] ?? mimeType;
}

export async function readReference(cwd: string, reference: MediaReference, mediaType: string, signal?: AbortSignal): Promise<Extract<MediaInput, { type: "base64" }>> {
  signal?.throwIfAborted();
  const { path } = await resolveWorkspacePath(cwd, reference.path);
  const info = await stat(path);
  if (!info.isFile() || info.size > maxMediaSize) invalid("参考媒体须为不超过 100 MB 的文件");
  const bytes = await readFile(path, { signal });
  if (!bytes.length || bytes.length > maxMediaSize) invalid("参考媒体为空或超过 100 MB");
  const referencePath = relative(cwd, path).replaceAll("\\", "/");
  if (/^(assets\/transfers|references\/transfers)\//i.test(referencePath)) await verifyTransferFile(cwd, referencePath, bytes);
  if (/^(assets\/production|references\/versions)\//i.test(referencePath)) {
    const project = await readProject(cwd);
    const file = project?.assetVersions.flatMap(version => version.files).find(file => process.platform === "win32" ? file.path.toLowerCase() === referencePath.toLowerCase() : file.path === referencePath);
    if (!file || file.hash !== createHash("sha256").update(bytes).digest("hex")) invalid("固定参考版本未登记或内容已改变，请先恢复原版本，再开始生成");
  }
  const mimeType = detectMimeType(bytes, reference.mimeType);
  if (!mimeType.startsWith(`${mediaType}/`)) invalid(t`参考媒体类型须为 ${mediaType}`);
  return { type: "base64", data: bytes.toString("base64"), mimeType };
}

// 导出仅为了能在不联网的情况下驱动这段重定向循环，逐跳复验目标的真实链路可被核对。
export async function downloadAsset(value: string, signal?: AbortSignal) {
  // 渠道返回的地址同样要过出网校验；改为手动跟随重定向，逐次复验目标，避免被引导到本机或内网地址。
  let url = assertPublicUrl(value, "生成结果地址");
  const timeout = AbortSignal.timeout(120000);
  const abortSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response | undefined;
  for (let redirects = 0; ; redirects++) {
    response = await fetch(url, { redirect: "manual", signal: abortSignal, headers: { "user-agent": "ZEROMU/2.0", accept: "*/*" } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      if (redirects >= 5) invalid("生成结果重定向超过 5 次");
      const location = response.headers.get("location");
      if (!location) invalid("生成结果重定向缺少目标地址");
      url = assertPublicUrl(location, "生成结果重定向地址");
      continue;
    }
    break;
  }
  if (!response?.ok) throw new Error(t`下载生成结果失败（HTTP ${response.status}）`);
  if (Number(response.headers.get("content-length")) > maxMediaSize) {
    await response.body?.cancel();
    invalid("生成文件不能超过 100 MB");
  }
  const reader = response.body?.getReader();
  if (!reader) invalid("生成结果为空");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxMediaSize) invalid("生成文件不能超过 100 MB");
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  return { bytes: Buffer.concat(chunks, size), mimeType: response.headers.get("content-type") ?? "" };
}

async function assetBytes(asset: MediaAsset, mediaType: "image" | "video" | "audio", signal?: AbortSignal) {
  if (!asset || asset.mediaType !== mediaType) invalid("供应商返回的媒体类型不正确");
  let bytes: Uint8Array;
  let mimeType = asset.mimeType ?? "";
  if (asset.type === "url") {
    const result = await downloadAsset(asset.url, signal);
    bytes = result.bytes;
    mimeType = result.mimeType || mimeType;
  } else if (asset.type === "base64") {
    const data = /^data:([^;,]+);base64,([\s\S]+)$/.exec(asset.data);
    const content = (data?.[2] ?? asset.data).replace(/\s/g, "");
    if (content.length > Math.ceil(maxMediaSize / 3) * 4 || !/^[a-zA-Z0-9+/]*={0,2}$/.test(content) || content.length % 4 === 1) invalid("生成结果的 base64 内容无效或超过 100 MB");
    bytes = Buffer.from(content, "base64");
    mimeType = data?.[1] ?? mimeType;
  } else if (asset.type === "binary" && ArrayBuffer.isView(asset.data) && asset.data.BYTES_PER_ELEMENT === 1) {
    bytes = asset.data;
  } else { return invalid("供应商返回了无效的媒体结果"); }
  if (!bytes.byteLength || bytes.byteLength > maxMediaSize) invalid("生成文件为空或超过 100 MB");
  mimeType = detectMimeType(bytes, mimeType);
  if (!mimeType.startsWith(`${mediaType}/`) || !mediaExtensions[mimeType]) invalid("生成结果不是支持的图片、视频或音频格式");
  return { bytes, mimeType };
}

export interface GenerationRecovery {
  canvas?: NonNullable<Awaited<ReturnType<typeof getNativeCanvasLocation>>>;
  onUsage?: ProviderTools["reportUsage"];
  validateCapabilities?: boolean;
  onGenerating?: () => Promise<void>;
  task?: ProviderTools["task"];
  assets?: MediaAsset[];
  saved?: Record<string, GeneratedMedia>;
  onProvider?: (revision: string) => Promise<void>;
  onAssets?: (assets: MediaAsset[]) => Promise<void>;
  onSaved?: (index: number, item: GeneratedMedia) => Promise<void>;
}

export async function effectiveMediaRequest(mediaType: "image" | "video" | "audio", request: MediaGenerationRequest): Promise<MediaGenerationRequest> {
  const preferences = record(conf.get("settings", {}).mediaCreationPreferences);
  const provider = await getMediaProvider(request.providerId); const model = provider.models.find(model => model.id === request.modelId && model.type === mediaType);
  if (!model) return { ...request };
  if (mediaType === "image") {
    const count = typeof preferences.imageCount === "number" && Number.isInteger(preferences.imageCount) && preferences.imageCount >= 1 && preferences.imageCount <= (model.maxImageCount ?? 1) ? preferences.imageCount : 1;
    const configs = record(conf.get("settings", {}).mediaProviderConfigs);
    const config = record(configs[provider.id]);
    return { ...request, n: request.n ?? count, imageTransport: {
      streamImages: preferences.streamImages === true, codexCli: preferences.codexCli === true,
      ...(typeof (preferences.returnBase64 ?? config.returnBase64) === "boolean" ? { returnBase64: (preferences.returnBase64 ?? config.returnBase64) === true } : {}),
    } };
  }
  if (mediaType === "audio") return {
    ...request,
    ...(request.voice === undefined && typeof preferences.voice === "string" && model.voices?.some(item => item.voice === preferences.voice) ? { voice: preferences.voice } : {}),
    ...(request.speed === undefined && typeof preferences.speed === "number" && model.audioSpeedRange && preferences.speed >= model.audioSpeedRange.min && preferences.speed <= model.audioSpeedRange.max ? { speed: preferences.speed } : {}),
    ...(request.format === undefined && typeof preferences.format === "string" && model.audioFormats?.includes(preferences.format) ? { format: preferences.format } : {}),
  };
  return request;
}

export async function currentProviderRevision(providerId: string) {
  const provider = await getMediaProvider(providerId);
  const configurations = record(conf.get("settings", {}).mediaProviderConfigs);
  const configuration = { ...record(configurations[provider.id]) };
  delete configuration.maxConcurrentTasks;
  return createHash("sha256").update(JSON.stringify([provider.source, configuration])).digest("hex");
}

const activeGenerations = new Map<string, number>();
export function isGeneratingMedia(directory: string) { return activeGenerations.has(directory); }

export async function generateMedia(
  cwd: string,
  mediaType: "image" | "video" | "audio",
  request: MediaGenerationRequest,
  signal?: AbortSignal,
  recovery: GenerationRecovery = {},
): Promise<GeneratedMedia[]> {
  if (recovery.canvas) await assertNativeCanvasIdentity(cwd, recovery.canvas.canvasId, recovery.canvas.identity);
  const directory = await realpath(cwd);
  // 持久任务在创建记录时保护参考目录，运行表阻止清理；直接调用仍在登记前检查工作区锁。
  const release = recovery.task ? undefined : lockWorkspaceFiles([join(directory, projectPath(directory, "studioReferences"))]);
  activeGenerations.set(directory, (activeGenerations.get(directory) ?? 0) + 1);
  release?.();
  try { return await generateMediaFiles(directory, mediaType, recovery.task ? request : await effectiveMediaRequest(mediaType, request), signal, recovery); }
  finally {
    const remaining = activeGenerations.get(directory)! - 1;
    if (remaining) activeGenerations.set(directory, remaining); else activeGenerations.delete(directory);
  }
}

/** 落盘名用 image-01、video-02 这类序号，便于直接在文件夹里辨认；旧文件保留原名不冲突。 */
async function nextAssetIndex(directory: string, mediaType: string) {
  const pattern = new RegExp(`^${mediaType}-(\\d+)\\.[a-z0-9]{1,10}$`, "i");
  const used = new Set<number>();
  for (const name of await readdir(directory).catch(() => [] as string[])) {
    const match = name.match(pattern);
    if (match) used.add(Number(match[1]));
  }
  let index = 1;
  while (used.has(index)) index++;
  return index;
}

async function generateMediaFiles(
  directory: string, mediaType: "image" | "video" | "audio", request: MediaGenerationRequest,
  signal: AbortSignal | undefined, recovery: GenerationRecovery,
): Promise<GeneratedMedia[]> {
  signal?.throwIfAborted();
  const canvas = recovery.canvas ?? await getNativeCanvasLocation(directory);
  const outputDirectory = request.outputDirectory ?? (canvas ? "media/generated" : "assets/generated");
  await resolveWorkspacePath(directory, outputDirectory, true);
  await assertProductionWrite(directory, [outputDirectory]);
  const result: GeneratedMedia[] = [];
  const failures: string[] = [];
  const processed = new Set<number>();
  let emitted = 0;
  async function saveAsset(index: number, asset: MediaAsset) {
    if (processed.has(index)) return;
    processed.add(index);
    if (recovery.saved?.[index]) { result.push(recovery.saved[index]!); return; }
    try {
      signal?.throwIfAborted();
      const { bytes, mimeType } = await assetBytes(asset, mediaType, signal);
      const output = await resolveWorkspacePath(directory, outputDirectory, true);
      await withFileAccess([`${output.path}.generationAdmission`], "write", async () => {
      const release = lockWorkspaceFiles([output.path]);
      let item: GeneratedMedia;
      try {
        if (canvas) await assertNativeCanvasIdentity(directory, canvas.canvasId, canvas.identity);
        await mkdir(output.path, { recursive: true });
        const sequence = String(await nextAssetIndex(output.path, mediaType)).padStart(2, "0");
        const file = join(outputDirectory, `${mediaType}-${sequence}.${mediaExtensions[mimeType]}`);
        const { path } = await resolveWorkspacePath(directory, file);
        if (canvas) await assertNativeCanvasIdentity(directory, canvas.canvasId, canvas.identity);
        await writeWorkspaceFile(path, bytes, true);
        item = { path: relative(directory, path).replace(/\\/g, "/"), mimeType, mediaType, contentHash: createHash("sha256").update(bytes).digest("hex") };
        result.push(item);
      } finally { release(); }
      await recovery.onSaved?.(index, item);
      }, signal);
    } catch (cause) { failures.push(`第 ${index + 1} 个结果：${cause instanceof Error ? cause.message : "下载失败"}`); }
  }
  const createAssets = async () => {
    const providerInfo = await getMediaProvider(request.providerId);
    const model = providerInfo.models.find(model => model.id === request.modelId && model.type === mediaType);
    if (!model) invalid("所选媒体模型不存在或类型不匹配，请重新选择");
    if (recovery.validateCapabilities !== false) validateModelCapabilities(model, mediaType, request);
    const configurations = record(conf.get("settings", {}).mediaProviderConfigs);
    const providerConfiguration = { ...record(configurations[providerInfo.id]) };
    delete providerConfiguration.maxConcurrentTasks;
    await recovery.onProvider?.(createHash("sha256").update(JSON.stringify([providerInfo.source, providerConfiguration])).digest("hex"));
    const provider = await loadMediaProviderSource(providerInfo.source, record(configurations[providerInfo.id]), signal, undefined, directory, recovery.task,
      asset => saveAsset(emitted++, asset), request.imageTransport, recovery.onUsage);
    try {
      if (!request.prompt.trim()) invalid("请输入生成提示词");
      const generate = mediaType === "image" ? provider.generateImage : mediaType === "video" ? provider.generateVideo : provider.generateAudio;
      if (typeof generate !== "function") invalid(t`此供应商不支持${translateMessage({ image: "图片", video: "视频", audio: "音频" }[mediaType])}生成`);
      const rules = Array.isArray(provider.rules) ? provider.rules : [];
      if (provider.requiresApiKey !== false && rules.some(rule => rule.field === "apiKey") && (typeof provider.config.apiKey !== "string" || !provider.config.apiKey.trim())) invalid("请先在媒体模型设置中配置供应商 API Key");
      const references = async (items: MediaReference[] | undefined, type: string) => items ? Promise.all(items.map(item => readReference(directory, item, type, signal))) : undefined;
      const images = await references(request.images, "image");
      const videos = await references(request.videos, "video");
      const audios = await references(request.audios, "audio");
      const firstFrame = request.firstFrame ? await readReference(directory, request.firstFrame, "image", signal) : undefined;
      const lastFrame = request.lastFrame ? await readReference(directory, request.lastFrame, "image", signal) : undefined;
      signal?.throwIfAborted();
      if (canvas) await assertNativeCanvasIdentity(directory, canvas.canvasId, canvas.identity);
      await recovery.onGenerating?.();
      if (canvas) await assertNativeCanvasIdentity(directory, canvas.canvasId, canvas.identity);
      const assets = mediaType === "audio"
        ? await provider.generateAudio!({
          model: request.modelId, text: request.prompt, audios,
          voice: request.voice, speed: request.speed, volume: request.volume, format: request.format, sampleRate: request.sampleRate,
        })
        : mediaType === "image"
        ? await provider.generateImage!({ model: request.modelId, prompt: request.prompt, images, ratio: request.ratio, size: request.size, quality: request.quality, n: request.n })
        : await provider.generateVideo!({
          model: request.modelId, prompt: request.prompt, images,
          videos, audios, firstFrame, lastFrame,
          ratio: request.ratio, resolution: request.resolution, duration: request.duration,
          generateAudio: request.generateAudio, mode: request.mode,
        });
      return assets;
    } finally { await provider.dispose(); }
  };
  const assets = recovery.assets ?? await createAssets();
  if (!Array.isArray(assets) || !assets.length) invalid("供应商未返回生成结果");
  await recovery.onAssets?.(assets);
  if (mediaType === "image" && request.n && assets.length < request.n) failures.push(`请求 ${request.n} 张，渠道只返回 ${assets.length} 张；已保留返回结果`);
  for (const [index, asset] of assets.entries()) {
    await saveAsset(index, asset);
  }
  if (!result.length) throw new Error(failures.join("；") || "没有可保存的结果");
  const warning = failures.length ? `已保留 ${result.length} 个结果。${failures.join("；")}` : undefined;
  return result.map(item => ({ ...item, ...(warning ? { warning } : {}) }));
}
