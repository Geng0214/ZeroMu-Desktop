import axios from "axios";
import assetClient from "@/lib/assetClient";
import { ElMessage } from "element-plus";
import type { useVueFlow } from "@vue-flow/core";
import { nodeFileDirectory, nodeMediaDirectory, uploadNodeFile, type NodeAssetKind } from "@toonflow/nodes-scaffold/workspaceFiles";
import type { NodeOutput } from "@toonflow/nodes-scaffold/values";
import { createSceneFromGlb, isGlbAssetPath, maxModelBytes, parseSceneAssetManifest, sceneAssetManifestName, validateSceneAssetModel } from "@toonflow/node-truman-map/sceneAsset";
import useWorkspaceFiles from "@/lib/workspaceFiles";

export { isGlbAssetPath };

const assetDragType = "application/toonflow-asset";
const mediaFileLimit = 100 * 1024 * 1024;
const fileMimeTypes: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
  avif: "image/avif", apng: "image/apng", bmp: "image/bmp", svg: "image/svg+xml", ico: "image/x-icon",
  mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime", mkv: "video/x-matroska", avi: "video/x-msvideo", ogv: "video/ogg",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", opus: "audio/ogg", flac: "audio/flac", m4a: "audio/mp4", aac: "audio/aac",
  txt: "text/plain", md: "text/markdown", markdown: "text/markdown", csv: "text/csv", log: "text/plain",
  json: "application/json", xml: "application/xml", html: "text/html", css: "text/css", js: "text/javascript", ndjson: "application/x-ndjson",
};

export function startAssetDrag(event: DragEvent, path: string | undefined, directory: string) {
  if (!path || !event.dataTransfer) return;
  event.dataTransfer.effectAllowed = "copy";
  event.dataTransfer.setData(assetDragType, JSON.stringify({ path, directory }));
}

export function isCanvasFileDrag(event: DragEvent) {
  return event.dataTransfer?.types.some(type => type === assetDragType || type === "Files") ?? false;
}

export async function readCanvasLibraryFile(directory: string, path: string, signal: AbortSignal, kind?: NodeAssetKind | "model") {
  const limit = kind === "model" ? maxModelBytes : kind ? mediaFileLimit : undefined;
  const response = await assetClient.get<Blob>("/api/assets/read", {
    params: { directory, path }, responseType: "blob", signal,
    headers: limit ? { Range: `bytes=0-${limit - 1}` } : undefined,
  });
  const file = response.data;
  const name = path.split("/").pop()!;
  if (!limit) return new File([file], name, { type: file.type });

  const range = /^bytes 0-(\d+)\/(\d+)$/.exec(String(response.headers["content-range"] ?? ""));
  if (!file.size || file.size > limit || !range || Number(range[1]) !== file.size - 1 || Number(range[2]) !== file.size) {
    throw new Error(kind === "model" ? "请选择不超过 50 MB 的完整 GLB 模型" : "请选择不超过 100 MB 的完整媒体文件");
  }
  if (kind === "model") return new File([file], name, { type: "model/gltf-binary" });

  const contentType = file.type.split(";")[0]!.trim().toLowerCase();
  const mimeType = !contentType || contentType === "application/octet-stream" ? fileMimeTypes[name.split(".").pop()!.toLowerCase()] : contentType;
  if (!mimeType?.startsWith(`${kind}/`)) throw new Error("所选素材与节点类型不匹配");
  return new File([file], name, { type: mimeType });
}

export function readCanvasLibraryModel(directory: string, path: string, signal: AbortSignal) {
  if (!isGlbAssetPath(path)) throw new Error("请选择 GLB 模型");
  return readCanvasLibraryFile(directory, path, signal, "model");
}

type CanvasFileContext = {
  directory: string;
  canvasId: string;
  independentCanvasId?: string;
  availableNodes: { type: string }[];
  signal: AbortSignal;
  flow: Pick<ReturnType<typeof useVueFlow>, "addNodes" | "screenToFlowCoordinate">;
};

export async function dropCanvasFiles(event: DragEvent, context: CanvasFileContext) {
  const transfer = event.dataTransfer;
  if (!transfer) return;
  const payload = transfer.getData(assetDragType);
  const { signal, flow } = context;
  const position = flow.screenToFlowCoordinate({ x: event.clientX, y: event.clientY });
  try {
    signal.throwIfAborted();
    if (payload) {
      const { path, directory } = JSON.parse(payload);
      if (typeof path !== "string" || typeof directory !== "string" || !directory) throw new Error("素材拖拽信息已失效，请重新选择");
      return await importCanvasLibraryAsset(directory, path, position, context);
    }
    await importCanvasFiles(Array.from(transfer.files), position, context);
  } catch (error) {
    if (!signal.aborted) showError(error);
  }
}

export async function importCanvasLibraryAsset(libraryDirectory: string, path: string, position: { x: number; y: number }, context: CanvasFileContext) {
  const isModel = isGlbAssetPath(path);
  if (!isModel && path.split("/").at(-1) !== sceneAssetManifestName) {
    const file = await readCanvasLibraryFile(libraryDirectory, path, context.signal);
    return importCanvasFiles([file], position, context);
  }
  const type = "remote-trumanMap";
  if (!context.availableNodes.some(node => node.type === type)) throw new Error("请先启用白模预演节点");
  const { signal, flow } = context;
  const sourceDirectory = path.slice(0, path.lastIndexOf("/") + 1);
  const id = crypto.randomUUID();
  const files = useWorkspaceFiles(context.directory, context.independentCanvasId);
  const target = nodeMediaDirectory(context.canvasId, id, false, !!context.independentCanvasId);
  const file = isModel ? await readCanvasLibraryModel(libraryDirectory, path, signal) : await readCanvasLibraryFile(libraryDirectory, path, signal);
  const modelPath = `${target}/model.glb`;
  const scene = isModel
    ? await createSceneFromGlb(await file.arrayBuffer(), file.name, modelPath)
    : await parseSceneAssetManifest(JSON.parse(await file.text()));
  const label = isModel ? scene.objects[0]!.name : sourceDirectory.slice(0, -1).split("/").at(-1) || "白模预演";
  signal.throwIfAborted();

  const copied = new Map<string, { path: string; bytes: number; hash: string }>();
  await files.mkdir(target.split("/")[0]!).catch((error: unknown) => {
    if (!axios.isAxiosError<{ data?: { code?: string } }>(error) || error.response?.data.data?.code !== "EEXIST") throw error;
  });
  signal.throwIfAborted();
  await files.mkdir(target);
  try {
    if (isModel) await files.write(modelPath, file, true);
    for (const { asset } of scene.objects) {
      if (isModel || asset.kind !== "model") continue;
      const { path, bytes, sha256 } = asset;
      const previous = copied.get(path!);
      if (previous) {
        if (previous.hash !== sha256 || previous.bytes !== bytes) throw new Error("白模场景包中同一个 GLB 的清单记录不一致");
        asset.path = previous.path;
        continue;
      }
      const file = await readCanvasLibraryFile(libraryDirectory, sourceDirectory + path, signal);
      const content = await file.arrayBuffer();
      await validateSceneAssetModel(content, bytes!, sha256!);
      signal.throwIfAborted();
      const targetPath = `${target}/${file.name}`;
      await files.write(targetPath, content, true);
      copied.set(path!, { path: targetPath, bytes: bytes!, hash: sha256! });
      asset.path = targetPath;
    }
    signal.throwIfAborted();
    const scenePath = `${target}/scene.json`;
    await files.writeJson(scenePath, scene, true);
    signal.throwIfAborted();
    flow.addNodes({ id, type, position, data: { label, trumanMapPath: scenePath } });
  } catch (error) {
    await files.remove(target, true).catch(showError);
    throw error;
  }
  ElMessage.success("已添加白模预演节点");
}

export async function importCanvasFiles(droppedFiles: File[], position: { x: number; y: number }, context: CanvasFileContext) {
  const { signal, flow, availableNodes } = context;
  const files = useWorkspaceFiles(context.directory, context.independentCanvasId);
  let imported = 0;
  for (const [index, file] of droppedFiles.entries()) {
    if (signal.aborted) break;
    const id = crypto.randomUUID();
    let copiedPath: string | undefined;
    try {
      const fileType = file.type.split(";")[0]!.trim().toLowerCase();
      const extension = file.name.split(".").pop()!.toLowerCase();
      const mimeType = !fileType || fileType === "application/octet-stream" ? fileMimeTypes[extension] ?? fileType : fileType;
      const kind = mimeType.startsWith("image/") ? "image" : mimeType.startsWith("audio/") ? "audio" : mimeType.startsWith("video/") ? "video"
        : mimeType.startsWith("text/") || /^application\/(json|xml|javascript|x-ndjson)$/.test(mimeType) ? "text" : undefined;
      if (!kind) throw new Error(`${file.name}：该文件类型暂不支持导入画布`);
      const type = `remote-${kind}Node`;
      if (!availableNodes.some(node => node.type === type)) throw new Error(`${file.name}：请先安装并启用对应的基础节点`);
      let output: NodeOutput | undefined;
      let textSnapshot: string | undefined;
      if (kind === "text") {
        textSnapshot = await file.text();
      } else {
        copiedPath = await uploadNodeFile(files, id, file, await nodeFileDirectory(files, id, context.canvasId));
        output = { dataType: kind === "image" ? "IMAGE" : kind === "audio" ? "AUDIO" : "VIDEO", value: { url: copiedPath, mimeType } };
      }
      signal.throwIfAborted();
      flow.addNodes({ id, type, position: { x: position.x + index * 32, y: position.y + index * 32 },
        data: kind === "text" ? { label: file.name, textSnapshot } : { label: file.name, outputs: { [kind]: output } } });
      imported++;
    } catch (error) {
      if (copiedPath) await files.remove(copiedPath).catch(showError);
      if (!signal.aborted) showError(error);
    }
  }
  return imported;
}

function showError(error: unknown) {
  ElMessage.error(axios.isAxiosError<{ message: string }>(error) ? error.response?.data.message || error.message : error instanceof Error ? error.message : "文件导入失败");
}
