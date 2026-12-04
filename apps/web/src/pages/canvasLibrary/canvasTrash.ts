import axios from "axios";
import { canvasLayout } from "@/lib/canvasStorage";
import { projectLayoutVersion } from "@/lib/projectPaths";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { canvasContentName, isCanvasFile } from "@/pages/workspace/canvasFile";
import { canvasNameKey, canvasTrashFolder, validateCanvas } from "./canvasTransfer";

export type TrashedCanvas = {
  directory: string;
  path: string;
  name: string;
  deletedAt: number;
  folderCanvas: boolean;
};

const trashName = /^(.+)_(\d{4})-(\d{1,2})-(\d{1,2})_(\d{2})-(\d{2})(?:（\d+）)?(?:\.json)?$/i;

export async function listTrashedCanvases(directory: string, signal?: AbortSignal): Promise<TrashedCanvas[]> {
  const files = useWorkspaceFiles(directory);
  const version = await projectLayoutVersion(directory);
  const { entries } = await files.list(canvasTrashFolder(version), signal).catch(error => {
    if (axios.isAxiosError(error) && error.response?.status === 404) return { entries: [] };
    throw error;
  });
  const canvases: TrashedCanvas[] = [];
  for (const entry of entries) {
    const match = trashName.exec(entry.name);
    if (!match) continue;
    const folderCanvas = entry.type === "directory";
    const path = folderCanvas ? `${entry.path}/${canvasContentName}` : entry.path;
    if (!await isCanvasFile(files, path, signal)) continue;
    const [, name, year, month, day, hour, minute] = match;
    const deletedAt = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute)).getTime();
    canvases.push({ directory, path: entry.path, name: name!, deletedAt, folderCanvas });
  }
  return canvases;
}

export async function restoreTrashedCanvas(item: TrashedCanvas, occupiedNames: ReadonlySet<string>) {
  const files = useWorkspaceFiles(item.directory);
  const { folder } = await canvasLayout(item.directory);
  validateCanvas(await files.readJson(item.folderCanvas ? `${item.path}/${canvasContentName}` : item.path));
  for (let index = 1; ; index++) {
    const name = index === 1 ? item.name : `${item.name}（恢复 ${index}）`;
    if (occupiedNames.has(canvasNameKey(name))) {
      if (item.folderCanvas) throw new Error("已存在同名画布，请先重命名同名画布再恢复");
      continue;
    }
    const target = `${folder ? `${folder}/` : ""}${name}${item.folderCanvas ? "" : ".json"}`;
    try {
      await files.rename(item.path, target);
      return name;
    } catch (error) {
      if (!axios.isAxiosError<{ data?: { code?: string } }>(error) || error.response?.data?.data?.code !== "EEXIST") throw error;
      // 文件夹画布的素材引用包含原文件夹名称，恢复时保留名称和路径。
      if (item.folderCanvas) throw new Error("已存在同名画布，请先处理同名画布再恢复");
    }
  }
}

export async function purgeTrashedCanvas(item: TrashedCanvas) {
  const files = useWorkspaceFiles(item.directory);
  const folder = canvasTrashFolder(await projectLayoutVersion(item.directory));
  const { entries } = await files.list(folder);
  const entry = entries.find(entry => entry.path === item.path);
  const path = item.folderCanvas ? `${item.path}/${canvasContentName}` : item.path;
  if (!entry || !trashName.test(entry.name) || (entry.type === "directory") !== item.folderCanvas || !await isCanvasFile(files, path)) {
    throw new Error("回收站记录已变更，请重新打开回收站");
  }
  await files.remove(item.path, item.folderCanvas);
}
