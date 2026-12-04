import axios from "axios";
import type useWorkspaceFiles from "@/lib/workspaceFiles";

// v4 文件夹画布三件套：内容 + 信息 + 封面。
export const canvasContentName = "draftContent.json";
export const canvasInfoName = "canvasInfo.json";
export const canvasCoverName = "cover.webp";

export function isFolderCanvasId(canvasId: string) {
  return canvasId.endsWith(`/${canvasContentName}`);
}
export function canvasFolderOf(canvasId: string) {
  return canvasId.slice(0, canvasId.length - canvasContentName.length - 1);
}
export function canvasCoverPath(canvasId: string) {
  return `${canvasFolderOf(canvasId)}/${canvasCoverName}`;
}
export function canvasNameOf(canvasId: string, folderCanvas = true) {
  return folderCanvas && isFolderCanvasId(canvasId)
    ? canvasFolderOf(canvasId).split("/").pop()!
    : (canvasId.split("/").pop() ?? "画布").replace(/\.json$/i, "");
}

export type canvasInfoRecord = {
  toonflowCanvasInfo: true; schemaVersion: 1; canvasId: string;
  name: string; createdAt: number; updatedAt: number; nodeCount: number; edgeCount: number;
};

export async function readCanvasInfo(files: Pick<ReturnType<typeof useWorkspaceFiles>, "readJson">, canvasId: string, signal?: AbortSignal) {
  try {
    const info = await files.readJson<Partial<canvasInfoRecord>>(`${canvasFolderOf(canvasId)}/${canvasInfoName}`, signal);
    return info?.toonflowCanvasInfo === true && typeof info.name === "string" ? info as canvasInfoRecord : null;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) return null;
    throw error;
  }
}

export async function writeCanvasInfo(
  files: Pick<ReturnType<typeof useWorkspaceFiles>, "readJson" | "writeJson">,
  canvasId: string,
  counts: { nodeCount: number; edgeCount: number },
) {
  const previous = await readCanvasInfo(files, canvasId).catch(() => null);
  await files.writeJson(`${canvasFolderOf(canvasId)}/${canvasInfoName}`, {
    toonflowCanvasInfo: true, schemaVersion: 1, canvasId,
    name: canvasNameOf(canvasId),
    createdAt: previous?.createdAt ?? Date.now(), updatedAt: Date.now(),
    nodeCount: counts.nodeCount, edgeCount: counts.edgeCount,
  });
}

export async function isCanvasFile(files: Pick<ReturnType<typeof useWorkspaceFiles>, "readText">, path: string, signal?: AbortSignal) {
  try {
    const header = await files.readText(path, 4096, signal);
    return /^\s*\{/.test(header) && /"toonflowCanvas"\s*:\s*true\s*[,}]/.test(header);
  } catch (error) {
    // ACT: 扫描期间已消失或不可作为文件读取的条目跳过，权限及其他 IO 错误继续抛出。
    if (axios.isAxiosError(error) && [400, 404].includes(error.response?.status ?? 0)) return;
    throw error;
  }
}
