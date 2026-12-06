import type { FlowExportObject } from '@vue-flow/core';
import useWorkspaceFiles from '@/lib/workspaceFiles';
import { createIndependentCanvas, trashIndependentCanvas } from '@/lib/independentCanvas';
import saveFile from '@/lib/saveFile';
import { canvasContentName } from '@/pages/workspace/canvasFile';

export type CanvasDocument = FlowExportObject & { toonflowCanvas: true; bundledAssets?: { path: string; base64: string }[] };

export function validateCanvas(value: unknown): asserts value is CanvasDocument {
  const data = value as Partial<CanvasDocument> | null;
  if (data?.toonflowCanvas !== true || !Array.isArray(data.nodes) || !Array.isArray(data.edges) || !data.viewport
    || ![data.viewport.x, data.viewport.y, data.viewport.zoom].every(Number.isFinite) || data.viewport.zoom <= 0
    || data.nodes.some(node => !node || typeof node.id !== 'string' || !node.position || !Number.isFinite(node.position.x) || !Number.isFinite(node.position.y))
    || data.edges.some(edge => !edge || typeof edge.id !== 'string' || typeof edge.source !== 'string' || typeof edge.target !== 'string')) throw new Error('不是有效的零幕画布文件');
  if (new Set(data.nodes.map(node => node.id)).size !== data.nodes.length) throw new Error('画布包含重复节点');
}

export function validCanvasName(value: string) {
  return !!value.trim() && value.trim().length <= 120 && !/[<>:"/\\|?*\x00-\x1f]/.test(value.trim())
    && !/[. ]$/.test(value.trim()) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value.trim());
}

export function canvasNameKey(name: string) {
  return name.trim().normalize('NFC').toLowerCase();
}

function assetPath(value: string) {
  return !!value && !/^[\\/]|[<>:"|?*\x00-\x1f]/.test(value)
    && !value.replaceAll('\\', '/').split('/').some(part => !part || part === '..' || part === '.' || /[. ]$/.test(part)
      || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}

function canvasAssetPaths(data: CanvasDocument) {
  const paths = new Set<string>();
  JSON.stringify(data.nodes, (key, value) => {
    if (typeof value === 'string' && assetPath(value)
      // 只收集文件形状的引用（末段带扩展名），跳过 generationConfig 里记录的目录路径，避免导出时读到文件夹。
      && /\.[a-z0-9]{1,10}$/i.test(value)
      && (/^(assets|studioReferences|media|references)[/\\]/.test(value) || /^canvases\/[^/]+\/media[/\\]/.test(value)
        || ['url', 'path', 'textPath', 'modelPath'].includes(key))) paths.add(value);
    return value;
  });
  return paths;
}

function previsScenePaths(data: CanvasDocument) {
  return data.nodes.flatMap(node => (node.type === 'remote-trumanMap' || node.type === 'remote-director3dNode')
    && typeof node.data?.trumanMapPath === 'string' ? [node.data.trumanMapPath] : []);
}

function sceneModels(document: unknown) {
  const scene = document as { objects?: { asset?: { path?: string } }[]; version?: number } | null;
  if (scene?.version !== 1 || !Array.isArray(scene.objects)) throw new Error('白模场景文件无效');
  return scene.objects.map(object => object?.asset).filter((asset): asset is { path: string } => typeof asset?.path === 'string' && !!asset.path);
}

async function bundleCanvas(directory: string, path: string) {
  const files = useWorkspaceFiles(directory);
  const data = await files.readJson<CanvasDocument>(path);
  validateCanvas(data);
  delete data.bundledAssets;
  const paths = canvasAssetPaths(data);
  for (const path of previsScenePaths(data)) {
    if (!assetPath(path)) throw new Error(`白模场景文件路径无效：${path}`);
    paths.add(path);
    for (const asset of sceneModels(await files.readJson(path))) {
      if (!assetPath(asset.path)) throw new Error(`白模模型文件路径无效：${asset.path}`);
      paths.add(asset.path);
    }
  }
  const bundledAssets: NonNullable<CanvasDocument['bundledAssets']> = [];
  for (const path of paths) {
    const bytes = new Uint8Array(await files.read(path));
    let binary = '';
    for (let index = 0; index < bytes.length; index += 32768) binary += String.fromCharCode(...bytes.subarray(index, index + 32768));
    bundledAssets.push({ path, base64: btoa(binary) });
  }
  return { ...data, bundledAssets };
}

export async function exportCanvas(directory: string, path: string, fileName: string) {
  const data = await bundleCanvas(directory, path);
  await saveFile(new Blob([JSON.stringify(data)], { type: "application/json" }), fileName);
}

export async function copyCanvasFile(directory: string, source: string, name: string) {
  const data = await bundleCanvas(directory, source);
  return importCanvasAssets(data, name);
}

export async function importCanvasAssets(data: CanvasDocument, name: string) {
  const { bundledAssets = [], ...canvas } = data;
  if (canvas.nodes.some(node => node.data?.previsReferenceSource || node.data?.productionReferenceSource)) {
    throw new Error('固定机位快照需要原画布的制作记录，请从原画布打开');
  }
  if (!Array.isArray(bundledAssets) || bundledAssets.some(item => !item || typeof item.path !== 'string' || !assetPath(item.path) || typeof item.base64 !== 'string')) throw new Error('画布素材数据无效');
  const assets = new Map(bundledAssets.map(item => [item.path, item]));
  if (assets.size !== bundledAssets.length) throw new Error('画布包含重复素材路径');
  for (const path of canvasAssetPaths(canvas)) {
    if (!assets.has(path)) throw new Error(`画布缺少素材 ${path}，请从原画布完整导出后重新导入`);
  }
  const nodeIds = new Map(canvas.nodes.map(node => [node.id, crypto.randomUUID()]));
  const paths = new Map(bundledAssets.map(({ path }, index) => {
    const own = /^(?:assets|references\/nodes|media|canvases\/[^/]+\/media)\/([^/]+)\/(.+)$/.exec(path.replaceAll('\\', '/'));
    const nodeId = own && nodeIds.get(own[1]);
    const extension = path.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? '';
    return [path, own && nodeId ? `media/${nodeId}/${own[2]}` : `media/import/${index}${extension}`];
  }));
  if (new Set([...paths.values()].map(path => path.toLowerCase())).size !== paths.size) throw new Error('多份素材占用同一路径');
  const scenes = new Map<string, unknown>();
  for (const scenePath of previsScenePaths(canvas)) {
    const entry = assets.get(scenePath);
    if (!entry) throw new Error(`画布缺少白模场景 ${scenePath}，请重新完整导出`);
    const scene: unknown = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(entry.base64), char => char.charCodeAt(0))));
    for (const asset of sceneModels(scene)) {
      const target = paths.get(asset.path);
      if (!target) throw new Error(`画布缺少白模模型 ${asset.path}，请重新完整导出`);
      asset.path = target;
    }
    scenes.set(scenePath, scene);
  }
  const document = JSON.parse(JSON.stringify(canvas, (_key, value) => typeof value === 'string' ? paths.get(value) ?? nodeIds.get(value) ?? value : value)) as CanvasDocument;
  const targetCanvas = await createIndependentCanvas(name);
  const files = useWorkspaceFiles(targetCanvas.directory, targetCanvas.canvasId);
  const original = await files.readText(canvasContentName);
  const directories = new Set<string>();
  try {
    for (const [source, path] of paths) {
      const segments = path.split('/');
      for (let depth = 1; depth < segments.length; depth++) {
        const folder = segments.slice(0, depth).join('/');
        if (!directories.has(folder)) { await files.mkdir(folder); directories.add(folder); }
      }
      const scene = scenes.get(source);
      if (scene) await files.writeJson(path, scene, true);
      else await files.write(path, Uint8Array.from(atob(assets.get(source)!.base64), char => char.charCodeAt(0)).buffer, true);
    }
    await files.writeJson(canvasContentName, document, false, undefined, original, targetCanvas.canvasId);
  } catch (error) {
    if (await files.readText(canvasContentName).catch(() => undefined) === original) {
      await trashIndependentCanvas(targetCanvas.canvasId).catch(cleanupError => console.warn('导入的空画布回收失败', cleanupError));
    }
    throw error;
  }
  return targetCanvas;
}
