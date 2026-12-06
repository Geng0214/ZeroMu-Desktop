import assetClient, { assetReadUrl } from "@/lib/assetClient";
import { getAssetPreview } from "@toonflow/node-truman-map/assetPreview";
import { parseSceneAssetManifest, validateSceneAssetModel } from "@toonflow/node-truman-map/sceneAsset";
import { renderSceneCover } from "@toonflow/node-truman-map/sceneCover";

const modelByteLimit = 50 * 1024 * 1024;
const manifestByteLimit = 100 * 1024 * 1024;

async function readPreviewFile(url: string, limit: number, signal: AbortSignal) {
  const response = await assetClient.get<ArrayBuffer>(url, {
    responseType: "arraybuffer", headers: { Range: `bytes=0-${limit - 1}` }, signal, timeout: 30000,
  });
  const range = /^bytes 0-(\d+)\/(\d+)$/.exec(String(response.headers["content-range"] ?? ""));
  if (response.status !== 206 || !range || Number(range[1]) + 1 !== response.data.byteLength || Number(range[2]) !== response.data.byteLength) {
    throw new Error("素材文件过大或读取不完整");
  }
  return response.data;
}

export function readLibraryModel(directory: string, path: string, signal: AbortSignal) {
  return readPreviewFile(assetReadUrl(directory, path), modelByteLimit, signal);
}

function readModelCover(asset: { path?: string }, signal: AbortSignal) {
  return readPreviewFile(asset.path!, modelByteLimit, signal);
}

export function loadModelCover(directory: string, path: string, revision: string | undefined, signal: AbortSignal) {
  const url = assetReadUrl(directory, path);
  return getAssetPreview({ id: revision ?? url, name: path.split("/").at(-1)!, path: url, category: "本地", kind: "model" }, readModelCover, signal);
}

export async function readLibraryScene(directory: string, path: string, signal: AbortSignal) {
  const content = await readPreviewFile(assetReadUrl(directory, path), manifestByteLimit, signal);
  const scene = await parseSceneAssetManifest(JSON.parse(new TextDecoder().decode(content)));
  signal.throwIfAborted();
  const parent = path.slice(0, path.lastIndexOf("/") + 1);
  const models = new Map<string, { bytes: number; sha256: string; content: Promise<ArrayBuffer> }>();
  const loadModel: Parameters<typeof renderSceneCover>[1] = ({ path, bytes, sha256 }, modelSignal) => {
    if (!path || !bytes || !sha256) throw new Error("白模场景包的模型引用不完整");
    const previous = models.get(path);
    if (previous) {
      if (previous.bytes !== bytes || previous.sha256 !== sha256) throw new Error("白模场景包中的模型记录不一致");
      return previous.content;
    }
    const content = readLibraryModel(directory, parent + path, modelSignal).then(async content => {
      await validateSceneAssetModel(content, bytes, sha256);
      return content;
    });
    models.set(path, { bytes, sha256, content });
    return content;
  };
  return { scene, loadModel };
}

export async function loadSceneCover(directory: string, path: string, signal: AbortSignal) {
  const { scene, loadModel } = await readLibraryScene(directory, path, signal);
  return renderSceneCover(scene, loadModel, signal);
}
