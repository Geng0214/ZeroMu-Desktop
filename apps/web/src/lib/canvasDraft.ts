import axios from "axios";
import { projectHistoryPath } from "./projectPaths";
import useWorkspaceFiles from "./workspaceFiles";

export function canvasDraftKey(directory: string, path: string, canvasId?: string) {
  if (canvasId) return `zeromu.canvasDraft:${canvasId}`;
  const root = directory.replaceAll("\\", "/").replace(/\/+$/, "");
  return `toonflow.canvasDraft:${JSON.stringify([/^[a-z]:/i.test(root) ? root.toLocaleLowerCase() : root, path.replaceAll("\\", "/")])}`;
}

export function saveCanvasDraft(directory: string, path: string, data: unknown, canvasId?: string, baseHash?: string) {
  const value = JSON.stringify({ savedAt: Date.now(), data, baseHash });
  localStorage.setItem(canvasDraftKey(directory, path, canvasId), value);
  return value;
}

export function clearCanvasDraft(directory: string, path: string, expected?: string, canvasId?: string) {
  const key = canvasDraftKey(directory, path, canvasId);
  if (expected === undefined || localStorage.getItem(key) === expected) localStorage.removeItem(key);
}
export async function archiveCanvasDraft(directory: string, data: string, signal: AbortSignal) {
  const path = await projectHistoryPath(directory, `canvasBackups/canvasConflict${Date.now()}${crypto.randomUUID().replaceAll("-", "")}.json`);
  const files = useWorkspaceFiles(directory);
  let folder = "";
  for (const name of path.split("/").slice(0, -1)) {
    folder = folder ? `${folder}/${name}` : name;
    await files.mkdir(folder, signal).catch(error => {
      if (!axios.isAxiosError<{ data?: { code?: string } }>(error) || error.response?.data.data?.code !== "EEXIST") throw error;
    });
  }
  await files.write(path, data, true, signal);
  return path;
}
