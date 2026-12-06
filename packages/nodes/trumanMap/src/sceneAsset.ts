import type { SceneAsset, SceneDocument } from "./sceneDocument";

export const sceneAssetManifestName = "白模场景.json";
export const maxModelBytes = 50 * 1024 * 1024;

export function isGlbAssetPath(path: string) {
  return /\.glb$/i.test(path);
}

export async function createImportedModelAsset(content: ArrayBuffer, filename: string): Promise<SceneAsset> {
  if (!isGlbAssetPath(filename)) throw new Error("请选择自包含的 GLB 模型");
  const { validateModel } = await import("./assetLibrary");
  validateModel(content);
  const name = filename.slice(0, -4).trim().slice(0, 160) || "模型";
  return { id: crypto.randomUUID(), name, category: "本地", kind: "model", bytes: content.byteLength };
}

export async function createSceneFromGlb(content: ArrayBuffer, filename: string, path: string): Promise<SceneDocument> {
  const { createSceneDocument, createSceneObject } = await import("./sceneDocument");
  const asset = await createImportedModelAsset(content, filename);
  const object = createSceneObject({ ...asset, path }, { x: 0, y: 0, z: 0 });
  return { ...createSceneDocument(), objects: [object] };
}

export function createSceneAssetManifest(scene: SceneDocument) {
  for (const { asset } of scene.objects) {
    if (asset.kind === "model" && (!asset.path || !/^assets\/models\/[1-9]\d*\.glb$/.test(asset.path) || !asset.sha256 || !asset.bytes || asset.url || asset.kiln)) {
      throw new Error(`${asset.name}的模型未完整保存到场景包`);
    }
  }
  return { toonflowPrevisScene: true, version: 1, scene } as const;
}

export async function parseSceneAssetManifest(value: unknown) {
  if (!value || typeof value !== "object" || !("toonflowPrevisScene" in value) || value.toonflowPrevisScene !== true
    || !("version" in value) || value.version !== 1 || !("scene" in value)) throw new Error("无法读取白模场景包，请从白模预演重新保存场景素材");
  const { parseSceneDocument } = await import("./sceneValidation");
  return createSceneAssetManifest(parseSceneDocument(value.scene)).scene;
}

export async function sceneModelHash(content: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", content);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
}

export async function validateSceneAssetModel(content: ArrayBuffer, bytes: number, hash: string) {
  const { validateModel } = await import("./assetLibrary");
  if (content.byteLength !== bytes) throw new Error("白模场景包的 GLB 文件大小与清单不一致");
  validateModel(content);
  if (await sceneModelHash(content) !== hash) throw new Error("白模场景包的 GLB 文件内容与清单不一致");
}
