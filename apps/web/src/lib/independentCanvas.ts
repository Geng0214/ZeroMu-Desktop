import axios from "axios";
import { registerApiLanguage } from "@/lib/i18n";

export type LegacyCanvasSource = { directory: string; canvasPath: string };
export type LegacyCanvas = LegacyCanvasSource & { name: string; updatedAt: number; canvasId?: string };

export type IndependentCanvas = {
  directory: string;
  canvasId: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  legacySource?: LegacyCanvasSource;
};

export type TrashedIndependentCanvas = Pick<IndependentCanvas, "directory" | "canvasId" | "name" | "legacySource"> & { deletedAt: number; purging?: boolean };

type CanvasLibrary = {
  directory: string;
  canvases: IndependentCanvas[];
  trash?: TrashedIndependentCanvas[];
  purgedLegacySources?: LegacyCanvasSource[];
  legacyCanvases: LegacyCanvas[];
  legacyDirectories: string[];
  issues: string[];
};
const client = axios.create({ baseURL: "/api/canvases", headers: { "x-toonflow-workspace": "1" } });
registerApiLanguage(client);

export async function listIndependentCanvases(signal?: AbortSignal) {
  const { data } = await client.get<{ data: CanvasLibrary }>("/list", { signal });
  return data.data;
}

export async function createIndependentCanvas(name?: string, signal?: AbortSignal) {
  const { data } = await client.post<{ data: IndependentCanvas }>("/create", { name }, { signal });
  return data.data;
}

export async function copyIndependentCanvas(canvasId: string, name: string) {
  const { data } = await client.post<{ data: IndependentCanvas }>("/copy", { canvasId, name });
  return data.data;
}

export async function openIndependentCanvas(params: { canvasId?: string; directory?: string; workspaceDirectory?: string }, signal?: AbortSignal) {
  const { data } = await client.get<{ data: IndependentCanvas }>("/open", { params, signal });
  return data.data;
}

export async function migrateIndependentCanvas(source: LegacyCanvasSource, signal?: AbortSignal) {
  const { directory, canvasPath } = source;
  const { data } = await client.post<{ data: { canvas: IndependentCanvas; alreadyMigrated: boolean; warnings: string[] } }>("/migrate", { directory, canvasPath }, { signal });
  return data.data;
}

export async function renameIndependentCanvas(canvas: IndependentCanvas, name: string) {
  const { data } = await client.put<{ data: IndependentCanvas }>("/rename", { directory: canvas.directory, canvasId: canvas.canvasId, name });
  return data.data;
}

export async function trashIndependentCanvas(canvasId: string) {
  await client.post("/trash", { canvasId });
}

export async function restoreIndependentCanvas(canvasId: string) {
  const { data } = await client.post<{ data: IndependentCanvas }>("/restore", { canvasId });
  return data.data;
}

export async function purgeIndependentCanvas(canvasId: string, deletedAt: number) {
  await client.delete("/purge", { data: { canvasId, deletedAt } });
}
