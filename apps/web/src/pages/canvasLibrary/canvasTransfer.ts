import type { FlowExportObject } from '@vue-flow/core';
import useWorkspaceFiles from '@/lib/workspaceFiles';
import saveFile from '@/lib/saveFile';
import { legacyProjectAssets, projectLayoutVersion, toonflowLayoutVersion } from '@/lib/projectPaths';
import { canvasFolderOf, isFolderCanvasId, writeCanvasInfo, canvasNameOf } from '@/pages/workspace/canvasFile';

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

export function canvasTrashFolder(version: number) {
  return version === toonflowLayoutVersion ? ".agent/zeromu/trash" : version >= 3 ? "data/trash" : "zeromuTrash";
}

// 回收文件随工作空间保存；移动失败时保留原画布。v4 文件夹画布整文件夹移入。
export async function trashCanvasFile(files: ReturnType<typeof useWorkspaceFiles>, path: string) {
  const version = await projectLayoutVersion(files.getDirectory());
  const toonflowLayout = version === toonflowLayoutVersion;
  const folder = canvasTrashFolder(version);
  const folderCanvas = (version === 4 || version === 5) && isFolderCanvasId(path);
  // ACT: 保留原画布名和删除时间，便于在文件夹里直接辨认；同名同分钟时追加序号。
  const base = canvasNameOf(path, folderCanvas) || "画布";
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${now.getDate()}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
  await files.mkdir(folder).catch((cause: { response?: { data?: { data?: { code?: string } } } }) => {
    if (cause.response?.data?.data?.code !== "EEXIST") throw cause;
  });
  const used = new Set((await files.list(folder)).entries.map(item => item.name));
  const extension = toonflowLayout ? ".json" : "";
  let name = `${base}_${stamp}${extension}`;
  for (let index = 2; used.has(name); index++) name = `${base}_${stamp}（${index}）${extension}`;
  const target = `${folder}/${name}`;
  await files.rename(folderCanvas ? canvasFolderOf(path) : path, target);
  return target;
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

async function bundleCanvas(directory: string, path: string) {
  const files = useWorkspaceFiles(directory);
  const data = await files.readJson<CanvasDocument>(path);
  validateCanvas(data);
  delete data.bundledAssets;
  const paths = canvasAssetPaths(data);
  const bundledAssets: NonNullable<CanvasDocument['bundledAssets']> = [];
  for (const path of paths) {
    const bytes = new Uint8Array(await files.read(path));
    let binary = '';
    for (let index = 0; index < bytes.length; index += 32768) binary += String.fromCharCode(...bytes.subarray(index, index + 32768));
    bundledAssets.push({ path, base64: btoa(binary) });
  }
  return { ...data, bundledAssets };
}

// 写入画布目标：v4 文件夹画布建文件夹并补信息文件，平铺画布直接写 JSON。
async function saveCanvasDocument(files: ReturnType<typeof useWorkspaceFiles>, target: string, canvas: CanvasDocument, folderCanvas: boolean) {
  if (!folderCanvas) {
    await files.writeJson(target, JSON.parse(JSON.stringify(canvas)), true);
    return;
  }
  await files.mkdir(canvasFolderOf(target));
  await files.writeJson(target, JSON.parse(JSON.stringify(canvas)), true);
  await writeCanvasInfo(files, target, { nodeCount: canvas.nodes.length, edgeCount: canvas.edges.length });
}

export async function exportCanvas(directory: string, path: string, fileName: string) {
  const data = await bundleCanvas(directory, path);
  await saveFile(new Blob([JSON.stringify(data)], { type: "application/json" }), fileName);
}

export async function copyCanvasFile(directory: string, source: string, target: string) {
  const data = await bundleCanvas(directory, source);
  await importCanvasAssets(directory, data, target);
}

// v5：导入/复制到文件夹画布时，画布自有媒体（assets/<节点>/… 或 源画布 media/…）按新节点 id 搬进目标画布 media/，
// 共享目录素材（studio/library/transfers）收进 media/import/，保证拷走的画布文件夹自包含。
async function importBundledToCanvasMedia(
  directory: string, files: ReturnType<typeof useWorkspaceFiles>,
  canvas: CanvasDocument, bundledAssets: NonNullable<CanvasDocument['bundledAssets']>, target: string,
) {
  const mediaRoot = `${canvasFolderOf(target)}/media`;
  const paths = new Map<string, string>();
  const nodeIds = new Map(canvas.nodes.map(node => [node.id, crypto.randomUUID()]));
  try {
    for (const [index, item] of bundledAssets.entries()) {
      const normalized = item.path.replaceAll('\\', '/');
      const extension = normalized.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? '';
      const owned = (/^assets\/([^/]+)\/(.+)$/.exec(normalized) ?? /^canvases\/[^/]+\/media\/([^/]+)\/(.+)$/.exec(normalized))?.slice(1) as [string, string] | undefined;
      const targetPath = owned && !/^(studio|library|transfers)$/.test(owned[0])
        ? `${mediaRoot}/${nodeIds.get(owned[0]) ?? owned[0]}/${owned[1]}`
        : `${mediaRoot}/import/${index}${extension}`;
      const segments = targetPath.split('/');
      for (let depth = mediaRoot.split('/').length; depth < segments.length; depth++) {
        await files.mkdir(segments.slice(0, depth).join('/')).catch((error: { response?: { data?: { data?: { code?: string } } } }) => {
          if (error.response?.data?.data?.code !== 'EEXIST') throw error;
        });
      }
      const binary = atob(item.base64);
      const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
      await files.write(targetPath, bytes.buffer, true);
      paths.set(item.path, targetPath);
    }
    const imported = JSON.parse(JSON.stringify(canvas, (_key, value) => typeof value === 'string' ? paths.get(value) ?? nodeIds.get(value) ?? value : value)) as CanvasDocument;
    await saveCanvasDocument(files, target, imported, true);
  } catch (error) {
    await files.remove(mediaRoot, true).catch(cleanupError => console.warn('导入素材清理失败', cleanupError));
    throw error;
  }
}

export async function importCanvasAssets(directory: string, data: CanvasDocument, target: string) {
  const { bundledAssets, ...canvas } = data;
  const files = useWorkspaceFiles(directory);
  const version = await projectLayoutVersion(directory);
  const folderCanvas = (version === 4 || version === 5) && isFolderCanvasId(target);
  const references = canvasAssetPaths(canvas);
  if (bundledAssets === undefined || Array.isArray(bundledAssets) && !bundledAssets.length) {
    for (const path of references) {
      const parts = path.replaceAll('\\', '/').split('/');
      const name = parts.pop();
      try {
        if (!(await files.list(parts.join('/'))).entries.some(item => item.type === 'file' && item.name === name)) throw new Error('缺少素材');
      } catch { throw new Error(`画布缺少素材 ${path}，请从原工作空间完整导出后重新导入`); }
    }
    const ids = new Map(canvas.nodes.map(node => [node.id, crypto.randomUUID()]));
    return saveCanvasDocument(files, target, JSON.parse(JSON.stringify(canvas, (_key, value) => typeof value === 'string' ? ids.get(value) ?? value : value)), folderCanvas);
  }
  if (!Array.isArray(bundledAssets) || bundledAssets.some(item => !item || typeof item.path !== 'string' || !assetPath(item.path) || typeof item.base64 !== 'string')) throw new Error('画布素材数据无效');
  if (new Set(bundledAssets.map(item => item.path)).size !== bundledAssets.length) throw new Error('画布包含重复素材路径');
  for (const path of references) if (!bundledAssets.some(asset => asset.path === path)) throw new Error(`画布缺少素材 ${path}，请重新完整导出后导入`);
  if (folderCanvas) return importBundledToCanvasMedia(directory, files, canvas, bundledAssets, target);
  const paths = new Map<string, string>();
  const nodeIds = new Map(canvas.nodes.map(node => [node.id, crypto.randomUUID()]));
  const createdDirectories: string[] = [];
  const organized = await legacyProjectAssets(directory);
  const nodeRoot = organized ? 'references/nodes' : 'assets';
  const prefix = `${organized ? 'references' : 'assets'}/import${crypto.randomUUID().replaceAll('-', '')}`;
  if (!organized && !(await files.list()).entries.some(item => item.name === 'assets' && item.type === 'directory')) await files.mkdir('assets');
  await files.mkdir(prefix);
  createdDirectories.push(prefix);
  try {
  for (const [index, item] of bundledAssets.entries()) {
    const extension = item.path.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? '';
    const parts = item.path.replaceAll('\\', '/').split('/');
    const owner = parts[0] === 'assets' ? nodeIds.get(parts[1]) : parts[0] === 'references' && parts[1] === 'nodes' ? nodeIds.get(parts[2]) : undefined;
    const suffix = parts.slice(parts[0] === 'assets' ? 2 : 3).join('/');
    const path = owner ? `${nodeRoot}/${owner}/${suffix}` : `${prefix}/${index}${extension}`;
    if (owner) {
      const segments = path.split('/');
      for (let depth = nodeRoot.split('/').length + 1; depth < segments.length; depth++) {
        const parent = segments.slice(0, depth).join('/');
        if (!createdDirectories.includes(parent)) { await files.mkdir(parent); createdDirectories.push(parent); }
      }
    }
    const binary = atob(item.base64);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    await files.write(path, bytes.buffer, true);
    paths.set(item.path, path);
  }
    const imported = JSON.parse(JSON.stringify(canvas, (_key, value) => typeof value === 'string' ? paths.get(value) ?? nodeIds.get(value) ?? value : value)) as CanvasDocument;
    await saveCanvasDocument(files, target, imported, false);
  } catch (error) {
    for (const path of createdDirectories.filter(path => path === prefix || path.split('/').length === nodeRoot.split('/').length + 1 && path.startsWith(nodeRoot + '/'))) {
      await files.remove(path, true).catch(cleanupError => console.warn('导入素材清理失败', cleanupError));
    }
    throw error;
  }
}
