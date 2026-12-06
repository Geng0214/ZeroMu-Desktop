import { constants, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, withFileAccess, writeAtomic } from "@toonflow/file";
import { randomUUID } from "node:crypto";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import type { Request } from "express";
import { z } from "zod";
import conf, { type CanvasTrashRecord } from "@/utils/conf";
import { resolveWorkspace } from "@/utils/workspace";
import { isWithin, lockWorkspaceFiles, renameWorkspaceFile } from "./files";
import { canvasContentName, readCanvasHeader } from "./projectLayout";
import { canvasStorageMutation, hasWorkspaceMarker, listCanvasFiles, registeredCanvasDirectories, resolveSelectedWorkspace, selectedWorkspace } from "./projects";

const canvasInfoName = "canvasInfo.json";
const canvasTrashFolder = ".canvasTrash";
const ignoredFolders = new Set(["assets", "data", "node_modules", "projectdata", "references", "studioreferences", "zeromutrash"]);
const canvasMediaEntries = new Set(["assets", "media", "references", "studioReferences", "cover.webp"]);
const unnamedCanvas = "未命名画布";
const canvasNameLength = 120;
export const canvasNameSchema = z.string().trim().min(1).max(canvasNameLength).regex(/^[^\x00-\x1f\x7f]+$/u);
const canvasInfoSchema = z.object({
  zeromuCanvasInfo: z.literal(true), schemaVersion: z.literal(1), canvasId: z.uuid(), name: canvasNameSchema,
  createdAt: z.number().int().nonnegative(), updatedAt: z.number().int().nonnegative(),
  importedFromDirectory: z.string().max(4096).refine(isAbsolute).optional(),
  legacySource: z.object({ directory: z.string().max(4096).refine(isAbsolute), canvasPath: z.string().min(1).max(4096) }).optional(),
}).passthrough();

type CanvasInfo = z.infer<typeof canvasInfoSchema>;
type NativeCanvas = Pick<CanvasInfo, "canvasId" | "name" | "createdAt" | "updatedAt" | "legacySource"> & { directory: string };

function fail(message: string, status: number): never {
  throw Object.assign(new Error(message), { status });
}

function fileInfo(path: string) {
  return lstat(path).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT" || cause.code === "ENOTDIR") return null;
    throw cause;
  });
}

async function authorizedDirectory(req: Request, directory: string) {
  const actual = await resolveWorkspace(req, directory);
  if (relative(directory, actual)) fail("画布目录不能通过符号链接访问，请选择实际文件夹", 403);
  return actual;
}

async function canvasRoot(req: Request) {
  return (await resolveSelectedWorkspace(req)).directory;
}

async function readCanvasMarker(directory: string) {
  const infoPath = join(directory, canvasInfoName);
  const record = await fileInfo(infoPath);
  if (!record) return null;
  if (!record.isFile() || record.size > 65536 || relative(infoPath, await realpath(infoPath))) fail("零幕画布信息无效", 422);
  let raw: unknown;
  try { raw = JSON.parse(await readFile(infoPath, "utf8")); }
  catch (cause) {
    if (cause instanceof SyntaxError) fail("零幕画布信息无法读取，原文件已保留", 422);
    throw cause;
  }
  return raw && typeof raw === "object" && "zeromuCanvasInfo" in raw ? raw : null;
}

export async function isNativeCanvasDirectory(directory: string) {
  return !!await readCanvasMarker(directory).catch(skipUnavailable);
}

async function readCanvas(directory: string) {
  const marker = await readCanvasMarker(directory);
  if (!marker) return null;
  const parsed = canvasInfoSchema.safeParse(marker);
  if (!parsed.success) fail("零幕画布信息无效或版本不受支持", 422);
  const contentPath = join(directory, canvasContentName);
  const content = await fileInfo(contentPath);
  if (!content?.isFile() || relative(contentPath, await realpath(contentPath)) || !await readCanvasHeader(contentPath)) fail("零幕画布正文无效，原文件已保留", 422);
  return { info: parsed.data, contentModifiedAt: Math.trunc(content.mtimeMs) };
}

function summary(directory: string, info: CanvasInfo, contentModifiedAt: number): NativeCanvas {
  return { directory, canvasId: info.canvasId, name: info.name, createdAt: info.createdAt, updatedAt: Math.max(info.updatedAt, contentModifiedAt), legacySource: info.legacySource };
}

function skipUnavailable(cause: NodeJS.ErrnoException & { status?: number }) {
  if ([403, 404, 422].includes(cause.status ?? 0) || ["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(cause.code ?? "")) return null;
  throw cause;
}

async function findCanvases(directory: string, issues?: string[], excludeDirectory?: string) {
  const canvases = new Map<string, NativeCanvas[]>();
  function add(path: string, record: NonNullable<Awaited<ReturnType<typeof readCanvas>>>) {
    const canvas = summary(path, record.info, record.contentModifiedAt);
    const key = canvas.canvasId.toLowerCase();
    const matches = canvases.get(key) ?? [];
    if (!matches.some(item => !relative(item.directory, path))) matches.push(canvas);
    canvases.set(key, matches);
  }

  const folders = [directory];
  for (const folder of folders) {
    // ACT: 递归发现用户整理后的目录，已经识别的画布包无需扫描其中素材。
    const entries = await readdir(folder, { withFileTypes: true }).catch(cause => {
      if (folder === directory) throw cause;
      return skipUnavailable(cause) ?? [];
    });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || ignoredFolders.has(entry.name.toLowerCase())) continue;
      const path = join(folder, entry.name);
      if (excludeDirectory && !relative(excludeDirectory, path)) continue;
      const actual = await realpath(path).catch(skipUnavailable);
      if (!actual || relative(path, actual)) continue;
      try {
        const record = await readCanvas(path);
        if (record) add(path, record);
        else if (!await hasWorkspaceMarker(path)) folders.push(path);
      } catch (cause) {
        skipUnavailable(cause as NodeJS.ErrnoException);
        issues?.push(`${path}：${cause instanceof Error ? cause.message : "画布读取失败"}`);
      }
    }
  }
  return canvases;
}

function visibleCanvases(matches: Map<string, NativeCanvas[]>) {
  return [...matches.values()].filter(items => items.length === 1).map(([item]) => item).sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
}

function nameKey(name: string) {
  return name.trim().normalize("NFC").toLowerCase();
}

function sourceKey(source: NonNullable<CanvasInfo["legacySource"]>) {
  const key = JSON.stringify([source.directory.replaceAll("\\", "/").replace(/\/+$/, ""), source.canvasPath.replaceAll("\\", "/")]);
  return process.platform === "win32" ? key.toLowerCase() : key;
}

async function legacyCanvasSources(req: Request, root: string, matches: Awaited<ReturnType<typeof findCanvases>>, trash: Pick<NativeCanvas, "canvasId" | "legacySource">[], excludedSource?: CanvasInfo["legacySource"]) {
  const registered = registeredCanvasDirectories();
  const issues = [...registered.issues];
  const purged = conf.get("nativeCanvasPurgedSources", {});
  const migrated = new Set(Object.values(purged).map(sourceKey));
  const usedIds = new Set([...matches.keys(), ...trash.map(item => item.canvasId.toLowerCase()), ...Object.keys(purged)]);
  const active = [...matches.values()].flat();
  for (const item of [...active, ...trash]) if (item.legacySource) migrated.add(sourceKey(item.legacySource));
  if (excludedSource) migrated.add(sourceKey(excludedSource));

  const directories = new Set<string>();
  const scanned = new Set<string>();
  const candidates = new Map<string, { directory: string; canvasPath: string; name: string; updatedAt: number; canvasId?: string }>();
  function add(directory: string, canvasPath: string, name: string, updatedAt: number, canvasId?: string) {
    const key = sourceKey({ directory, canvasPath });
    if (!migrated.has(key) && (!canvasId || !usedIds.has(canvasId.toLowerCase()))) candidates.set(key, { directory, canvasPath, name, updatedAt, canvasId });
  }
  for (const candidate of [root, ...registered.directories]) {
    const directory = await authorizedDirectory(req, candidate).catch(skipUnavailable);
    if (!directory || scanned.has(directory) || inCanvasTrash(directory)) continue;
    scanned.add(directory);
    try {
      if (relative(root, directory)) {
        const record = await readCanvas(directory);
        if (record) {
          add(directory, canvasContentName, record.info.name, Math.max(record.info.updatedAt, record.contentModifiedAt), record.info.canvasId);
          continue;
        }
        // 有标记的完整空间可单独切换，里面的新画布不会成为其他空间的旧来源。
        if (!await hasWorkspaceMarker(directory)) {
          for (const items of (await findCanvases(directory, issues, root)).values()) {
            for (const item of items) add(item.directory, canvasContentName, item.name, item.updatedAt, item.canvasId);
          }
        }
      }
      directories.add(directory);
      for (const item of await listCanvasFiles(directory)) add(directory, item.canvasId, item.name, item.updatedAt);
    } catch (cause) {
      issues.push(`${directory}：${cause instanceof Error ? cause.message : "旧画布读取失败"}`);
    }
  }
  for (const [id, path] of Object.entries(conf.get("nativeCanvasLocations", {}))) {
    if (typeof path !== "string" || !isAbsolute(path) || usedIds.has(id)) continue;
    const directory = await authorizedDirectory(req, path).catch(skipUnavailable);
    if (!directory || inCanvasTrash(directory)) continue;
    const record = await readCanvas(directory).catch(skipUnavailable);
    if (record?.info.canvasId.toLowerCase() === id) add(directory, canvasContentName, record.info.name, Math.max(record.info.updatedAt, record.contentModifiedAt), record.info.canvasId);
  }
  return { legacyCanvases: [...candidates.values()], legacyDirectories: [...directories], issues };
}

async function occupiedCanvasNames(req: Request, root: string, matches: Awaited<ReturnType<typeof findCanvases>>, exceptId?: string, exceptSource?: CanvasInfo["legacySource"]) {
  const trash = await visibleTrash(req, root);
  const { legacyCanvases } = await legacyCanvasSources(req, root, matches, trash, exceptSource);
  return new Set([...visibleCanvases(matches).filter(item => item.canvasId.toLowerCase() !== exceptId), ...legacyCanvases].map(item => nameKey(item.name)));
}

function nextCanvasName(names: ReadonlySet<string>, base = unnamedCanvas) {
  let name = base;
  for (let index = 2; names.has(nameKey(name)); index++) {
    const suffix = base === unnamedCanvas ? String(index) : `（${index}）`;
    const prefix = base.slice(0, canvasNameLength - suffix.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
    name = prefix + suffix;
  }
  return name;
}

function availableCanvasName(names: ReadonlySet<string>, requested?: string) {
  if (requested === undefined) return nextCanvasName(names);
  const name = canvasNameSchema.parse(requested);
  if (names.has(nameKey(name))) fail("已存在同名画布，请更换名称", 409);
  return name;
}

function inCanvasTrash(directory: string) {
  for (let current = directory; current !== dirname(current); current = dirname(current)) {
    if (basename(current).toLowerCase() === canvasTrashFolder.toLowerCase()) return true;
  }
  return false;
}

async function canvasPathInWorkspace(root: string, directory: string) {
  if (!relative(root, directory) || !isWithin(root, directory)) return false;
  for (let parent = dirname(directory); relative(root, parent); parent = dirname(parent)) {
    const name = basename(parent).toLowerCase();
    if (name.startsWith(".") || ignoredFolders.has(name) || await hasWorkspaceMarker(parent)) return false;
  }
  return true;
}

async function trashedCanvasPath(req: Request, root: string, canvasId: string, entry: CanvasTrashRecord) {
  if (!z.uuid().safeParse(canvasId).success || !entry || typeof entry.directory !== "string"
    || !isAbsolute(entry.directory) || !Number.isFinite(entry.deletedAt)) return null;
  if (entry.workspaceDirectory && (typeof entry.workspaceDirectory !== "string" || relative(root, entry.workspaceDirectory))) return null;
  const parent = await authorizedDirectory(req, dirname(entry.directory));
  return authorizedDirectory(req, join(parent, canvasTrashFolder, canvasId));
}

async function readTrashedCanvas(req: Request, root: string, canvasId: string, entry: CanvasTrashRecord) {
  const path = await trashedCanvasPath(req, root, canvasId, entry);
  if (!path) return null;
  const record = await readCanvas(path);
  if (record?.info.canvasId.toLowerCase() !== canvasId) return null;
  return { path, record, canvas: { ...summary(entry.directory, record.info, record.contentModifiedAt), deletedAt: entry.deletedAt } };
}

function trashKey(root: string, canvasId: string) {
  return sourceKey({ directory: root, canvasPath: canvasId });
}

function trashRecord(root: string, canvasId: string) {
  const records = conf.get("nativeCanvasTrash", {});
  const key = trashKey(root, canvasId);
  return records[key] ? { key, entry: records[key] } : { key: canvasId, entry: records[canvasId] };
}

async function visibleTrash(req: Request, root: string) {
  const trash: (Pick<NativeCanvas, "directory" | "canvasId" | "name" | "legacySource"> & { deletedAt: number; purging?: boolean })[] = [];
  const records = conf.get("nativeCanvasTrash", {});
  for (const [key, entry] of Object.entries(records)) {
    const id = entry?.canvasId ?? key;
    if (key === id && records[trashKey(root, id)]) continue;
    if (entry?.purge) {
      const path = await trashedCanvasPath(req, root, id, entry).catch(skipUnavailable);
      if (path && entry.purge.identity === await canvasDirectoryIdentity(path).catch(skipUnavailable)) {
        trash.push({ directory: entry.directory, canvasId: id, name: entry.purge.name, deletedAt: entry.deletedAt, purging: true });
      }
    } else {
      const item = await readTrashedCanvas(req, root, id, entry).catch(skipUnavailable);
      if (item) trash.push(item.canvas);
    }
  }
  return trash;
}

export async function listCanvases(req: Request) {
  return withFileAccess([canvasStorageMutation], "read", async () => {
    const directory = await canvasRoot(req);
    const issues: string[] = [];
    const matches = await findCanvases(directory, issues);
    for (const items of matches.values()) if (items.length > 1) issues.push(`找到多个使用相同编号的画布：${items.map(item => item.directory).join("、")}`);
    const trash = await visibleTrash(req, directory);
    const legacy = await legacyCanvasSources(req, directory, matches, trash);
    return {
      directory, canvases: visibleCanvases(matches), trash, purgedLegacySources: Object.values(conf.get("nativeCanvasPurgedSources", {})),
      ...legacy, issues: [...issues, ...legacy.issues],
    };
  });
}

export async function listActiveCanvases(req: Request, directory: string) {
  return withFileAccess([canvasStorageMutation], "read", async () => {
    const root = await authorizedDirectory(req, selectedWorkspace());
    if (relative(root, directory)) fail("工作空间已切换，请重新打开素材库", 409);
    return visibleCanvases(await findCanvases(root));
  });
}

async function saveCanvasBundle(root: string, canvasId: string, name: string, createdAt: number, prepare: (staging: string) => Promise<void>, metadata?: Partial<CanvasInfo>) {
  const directory = join(root, canvasId);
  const canvasName = canvasNameSchema.parse(name);
  const staging = await mkdtemp(join(root, ".canvas"));
  try {
    await prepare(staging);
    const contentPath = join(staging, canvasContentName);
    const updatedAt = Math.max(metadata?.updatedAt ?? createdAt, Math.trunc((await lstat(contentPath)).mtimeMs));
    const info = { ...metadata, zeromuCanvasInfo: true, schemaVersion: 1, canvasId, name: canvasName, createdAt, updatedAt } as const;
    await writeAtomic(join(staging, canvasInfoName), JSON.stringify(info, null, 2), { exclusive: true });
    await renameWorkspaceFile(staging, directory);
    return summary(directory, info, updatedAt);
  } catch (cause) {
    await rm(staging, { recursive: true, force: true }).catch(error => console.warn("画布暂存目录清理失败", error));
    throw cause;
  }
}

export async function createCanvas(req: Request, name?: string) {
  return withFileAccess([canvasStorageMutation], "write", async () => {
    const root = await canvasRoot(req);
    const names = await occupiedCanvasNames(req, root, await findCanvases(root));
    return saveCanvasBundle(root, randomUUID(), availableCanvasName(names, name), Date.now(), staging => writeAtomic(join(staging, canvasContentName),
      JSON.stringify({ toonflowCanvas: true, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }), { exclusive: true }));
  });
}

async function copyCanvasEntry(source: string, target: string) {
  const entry = await lstat(source);
  if (relative(source, await realpath(source)) || !entry.isFile() && !entry.isDirectory()) fail("画布素材包含链接或非普通文件，无法复制", 422);
  if (entry.isFile()) {
    await copyFile(source, target, constants.COPYFILE_EXCL);
    return;
  }
  await mkdir(target);
  for (const name of await readdir(source)) await copyCanvasEntry(join(source, name), join(target, name));
}

export async function copyCanvas(req: Request, canvasId: string, name: string) {
  return withFileAccess([canvasStorageMutation], "write", async () => {
    const root = await canvasRoot(req);
    const matches = await findCanvases(root);
    const candidates = matches.get(canvasId.toLowerCase()) ?? [];
    if (candidates.length > 1) fail("找到多个使用相同编号的画布，请移走重复副本后重试", 409);
    const source = candidates[0];
    if (!source) fail("找不到要复制的画布", 404);
    const copyName = availableCanvasName(await occupiedCanvasNames(req, root, matches), name);
    const release = lockWorkspaceFiles([source.directory]);
    try {
      await assertNativeCanvasIdentity(source.directory, source.canvasId);
      return await saveCanvasBundle(root, randomUUID(), copyName, Date.now(), async staging => {
        const content = await readFile(join(source.directory, canvasContentName));
        for (const entry of await readdir(source.directory)) {
          if (canvasMediaEntries.has(entry)) await copyCanvasEntry(join(source.directory, entry), join(staging, entry));
        }
        await writeAtomic(join(staging, canvasContentName), content, { exclusive: true });
      });
    } finally { release(); }
  });
}

export async function publishCanvasMigration(req: Request, expectedRoot: string, canvasId: string, name: string, createdAt: number, legacySource: NonNullable<CanvasInfo["legacySource"]>, prepare: (staging: string) => Promise<void>) {
  return withFileAccess([canvasStorageMutation], "write", async () => {
    const root = await canvasRoot(req);
    if (relative(expectedRoot, root)) fail("工作空间已切换，请重新迁入画布", 409);
    const canvases = await findCanvases(root);
    const matches = canvases.get(canvasId.toLowerCase()) ?? [];
    if (matches.length > 1) fail("找到多个使用相同编号的画布，请移走重复副本后重试", 409);
    const existing = matches[0];
    if (existing) {
      if (!existing.legacySource || relative(existing.legacySource.directory, legacySource.directory) || existing.legacySource.canvasPath !== legacySource.canvasPath) fail("画布编号已被其他来源占用", 409);
      return { canvas: existing, alreadyMigrated: true };
    }
    const names = await occupiedCanvasNames(req, root, canvases, undefined, legacySource);
    return { canvas: await saveCanvasBundle(root, canvasId, nextCanvasName(names, name), createdAt, prepare, { legacySource }), alreadyMigrated: false };
  });
}

function copyCanvasBundle(root: string, source: string, info: CanvasInfo, name: string) {
  return saveCanvasBundle(root, info.canvasId, name, info.createdAt, async staging => {
    for (const entry of await readdir(source)) {
      if (entry !== canvasInfoName) await copyCanvasEntry(join(source, entry), join(staging, entry));
    }
  }, info);
}

export async function importCanvasBundle(req: Request, expectedRoot: string, selected: string) {
  return withFileAccess([canvasStorageMutation], "write", async () => {
    const root = await canvasRoot(req);
    if (relative(expectedRoot, root)) fail("工作空间已切换，请重新迁入画布", 409);
    const directory = await authorizedDirectory(req, selected);
    if (inCanvasTrash(directory)) fail("画布已移入回收站，请先恢复", 409);
    const release = lockWorkspaceFiles([directory]);
    try {
      const record = await readCanvas(directory);
      if (!record) fail("所选目录不是零幕画布包", 422);
      const id = record.info.canvasId.toLowerCase();
      const canvases = await findCanvases(root);
      const existing = canvases.get(id) ?? [];
      if (existing.length === 1) {
        const canvas = existing[0];
        const origin = (await readCanvas(canvas.directory))?.info.importedFromDirectory;
        if (!relative(canvas.directory, directory) || (origin && !relative(origin, directory))) return { canvas, alreadyMigrated: true, warnings: [] };
      }
      if (existing.length) fail("工作空间已有同编号的画布，请核对来源目录", 409);
      if ((await visibleTrash(req, root)).some(item => item.canvasId.toLowerCase() === id)) fail("同编号画布已移入回收站，请先恢复", 409);
      await assertCanvasIdle(directory, "画布还有媒体任务运行，请完成或取消后再迁入");
      const source = { directory, canvasPath: canvasContentName };
      const names = await occupiedCanvasNames(req, root, canvases, undefined, source);
      const info = { ...record.info, importedFromDirectory: directory, legacySource: record.info.legacySource ?? source };
      const canvas = await copyCanvasBundle(root, directory, info, nextCanvasName(names, record.info.name));
      return { canvas, alreadyMigrated: false, warnings: [] };
    } finally { release(); }
  });
}

export async function openCanvas(req: Request, canvasId?: string, selected?: string, workspaceDirectory?: string) {
  if (!selected && !canvasId) fail("请选择画布或指定画布编号", 400);
  return withFileAccess([canvasStorageMutation], "read", async () => {
    const root = await canvasRoot(req);
    if (workspaceDirectory && relative(root, await authorizedDirectory(req, workspaceDirectory))) fail("工作空间已切换，请重新打开生成历史", 409);
    const directory = selected ? await authorizedDirectory(req, selected) : undefined;
    if (directory && (!isWithin(root, directory) || inCanvasTrash(directory))) fail("请在当前工作空间打开画布，或先迁入画布", 409);
    const record = directory ? await readCanvas(directory) : null;
    if (directory && !record) fail("所选目录不是零幕画布包", 422);
    const id = (record?.info.canvasId ?? canvasId!).toLowerCase();
    if (canvasId && canvasId.toLowerCase() !== id) fail("所选目录中的画布编号不同", 409);
    const matches = (await findCanvases(root)).get(id) ?? [];
    if (matches.length > 1 || directory && matches.some(item => relative(item.directory, directory))) {
      fail("找到多个使用相同编号的画布，请移走重复副本后重试", 409);
    }
    if (!matches.length) fail("在当前工作空间找不到这张画布", 404);
    return matches[0];
  });
}

export async function trashCanvas(req: Request, canvasId: string) {
  return withFileAccess([canvasStorageMutation], "write", async () => {
    const id = canvasId.toLowerCase();
    const root = await canvasRoot(req);
    const matches = (await findCanvases(root)).get(id) ?? [];
    if (matches.length > 1) fail("找到多个使用相同编号的画布，请移走重复副本后重试", 409);
    const canvas = matches[0];
    if (!canvas) fail("找不到这张画布，请重新选择画布目录", 404);
    const directory = await authorizedDirectory(req, canvas.directory);
    const parent = await authorizedDirectory(req, dirname(directory));
    const trashFolder = join(parent, canvasTrashFolder);
    await mkdir(trashFolder, { recursive: true });
    const target = join(await authorizedDirectory(req, trashFolder), id);
    const release = lockWorkspaceFiles([directory, target]);
    try {
      await assertNativeCanvasIdentity(directory, id);
      await assertCanvasIdle(directory, "画布还有媒体任务运行，请完成或取消后再删除");
      if (await fileInfo(target)) fail("回收站已有同编号的画布，请检查后重试", 409);
      // ACT: 先保存原路径，再移动完整画布包。意外退出后只显示磁盘上已经移入回收站的记录。
      const key = trashKey(root, id);
      const previous = conf.get("nativeCanvasTrash", {});
      conf.set("nativeCanvasTrash", { ...previous, [key]: { directory, canvasId: id, workspaceDirectory: root, deletedAt: Date.now() } });
      try { await renameWorkspaceFile(directory, target); }
      catch (cause) {
        try { conf.set("nativeCanvasTrash", previous); }
        catch (rollback) { throw new AggregateError([cause, rollback], "画布移动失败，回收站记录未能回滚"); }
        throw cause;
      }
    } finally { release(); }
  });
}

async function assertCanvasIdle(directory: string, message: string) {
  const [{ isGeneratingMedia }, { listTasks }] = await Promise.all([import("@/utils/media/generation"), import("@/utils/media/tasks")]);
  if (isGeneratingMedia(directory) || (await listTasks(directory, undefined, 0, 0)).runningCount > 0) fail(message, 409);
}

export async function restoreCanvas(req: Request, canvasId: string) {
  return withFileAccess([canvasStorageMutation], "write", async () => {
    const root = await canvasRoot(req);
    const id = canvasId.toLowerCase();
    const { key, entry } = trashRecord(root, id);
    if (entry?.purge) fail("画布已开始彻底删除，无法恢复", 409);
    const trashed = entry && await readTrashedCanvas(req, root, id, entry).catch(skipUnavailable);
    if (!entry || !trashed) fail("找不到这张已删除的画布", 404);
    const matches = await findCanvases(root);
    if (matches.has(id)) fail("已有同编号的画布，回收站中的画布已保留", 409);
    const names = await occupiedCanvasNames(req, root, matches, undefined, trashed.canvas.legacySource);
    if (names.has(nameKey(trashed.canvas.name))) fail("请先重命名库中同名的画布，再恢复这一张", 409);
    const ownPath = await canvasPathInWorkspace(root, entry.directory);
    const target = ownPath ? entry.directory : join(root, trashed.record.info.canvasId);
    const release = lockWorkspaceFiles([trashed.path, target]);
    try {
      await assertNativeCanvasIdentity(trashed.path, id);
      let copied: NativeCanvas | undefined;
      try { await renameWorkspaceFile(trashed.path, target); }
      catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "EXDEV" || ownPath) throw cause;
        // ACT: 跨盘恢复以完整副本发布，旧盘上的回收副本留作恢复备份。
        copied = await copyCanvasBundle(root, trashed.path, trashed.record.info, trashed.canvas.name);
      }
      try {
        const records = conf.get("nativeCanvasTrash", {});
        delete records[key];
        conf.set("nativeCanvasTrash", records);
      }
      catch (error) {
        try {
          if (copied) await rm(copied.directory, { recursive: true });
          else await renameWorkspaceFile(target, trashed.path);
        }
        catch (rollback) { throw new AggregateError([error, rollback], "回收站记录更新失败，请检查画布的原目录"); }
        throw error;
      }
      return copied ?? summary(target, trashed.record.info, trashed.record.contentModifiedAt);
    } finally { release(); }
  });
}

export async function purgeCanvas(req: Request, canvasId: string, deletedAt: number) {
  return withFileAccess([canvasStorageMutation], "write", async () => {
    const root = await canvasRoot(req);
    const id = canvasId.toLowerCase();
    const { key, entry } = trashRecord(root, id);
    if (!entry || entry.deletedAt !== deletedAt) fail("回收站记录已变更，请重新打开回收站", 409);
    const path = await trashedCanvasPath(req, root, id, entry);
    if (!path) fail("找不到这张已删除的画布", 404);
    const release = lockWorkspaceFiles([path]);
    try {
      const identity = await canvasDirectoryIdentity(path);
      if (entry.purge) {
        if (entry.purge.identity !== identity) fail("回收站中的画布目录已变更，已停止删除", 409);
      } else {
        const record = await readCanvas(path);
        if (record?.info.canvasId.toLowerCase() !== id) fail("回收站中的画布目录已变更，已停止删除", 409);
        const legacySource = record.info.legacySource;
        // ACT: 记录开始删除时的目录身份，清理部分失败后只能重试同一个目录。
        conf.set({
          nativeCanvasTrash: { ...conf.get("nativeCanvasTrash", {}), [key]: { ...entry, purge: { name: record.info.name, identity } } },
          ...(legacySource ? { nativeCanvasPurgedSources: { ...conf.get("nativeCanvasPurgedSources", {}), [id]: legacySource } } : {}),
        });
      }
      await rm(path, { recursive: true });
      const trash = conf.get("nativeCanvasTrash", {});
      const locations = conf.get("nativeCanvasLocations", {});
      delete trash[key];
      if (locations[id] === entry.directory) delete locations[id];
      conf.set({ nativeCanvasTrash: trash, nativeCanvasLocations: locations });
    } finally { release(); }
  });
}

async function canvasDirectoryIdentity(directory: string) {
  const folder = await lstat(directory);
  if (!folder.isDirectory()) fail("画布目录已变更，请重新打开", 409);
  return `${folder.dev}:${folder.ino}:${folder.birthtimeMs}`;
}

export async function getNativeCanvasLocation(directory: string) {
  const marker = await readCanvasMarker(directory);
  if (!marker) return undefined;
  const actual = await realpath(directory);
  if (relative(directory, actual)) fail("画布目录不能通过符号链接访问，请选择实际文件夹", 403);
  const parsed = canvasInfoSchema.safeParse(marker);
  if (!parsed.success) fail("零幕画布信息无效或版本不受支持", 422);
  return { canvasId: parsed.data.canvasId.toLowerCase(), identity: await canvasDirectoryIdentity(directory) };
}

export async function getNativeCanvasId(directory: string) {
  return (await getNativeCanvasLocation(directory))?.canvasId;
}

export async function assertNativeCanvasIdentity(directory: string, canvasId: string, identity?: string) {
  const current = await getNativeCanvasLocation(directory).catch(skipUnavailable);
  if (current?.canvasId !== canvasId.toLowerCase() || identity !== undefined && current.identity !== identity) {
    fail("画布已移动或当前目录中的画布已变更，请重新打开", 409);
  }
}

export async function assertCanvasWrite(selected: string, directory: string, path: string, canvasId: string) {
  if (relative(selected, directory)) fail("画布已移动或当前目录已被重定向，请重新打开", 409);
  if (relative(join(directory, canvasContentName), path)) fail("只能通过画布编号保存画布正文", 400);
  const record = await readCanvas(directory).catch(skipUnavailable);
  if (record?.info.canvasId.toLowerCase() !== canvasId.toLowerCase()) fail("画布已移动或当前目录中的画布已变更，请重新打开", 409);
}

export async function renameCanvas(req: Request, selected: string, canvasId: string, name: string) {
  return withFileAccess([canvasStorageMutation], "write", async () => {
    const root = await canvasRoot(req);
    const directory = await authorizedDirectory(req, selected);
    if (!isWithin(root, directory) || inCanvasTrash(directory)) fail("只能重命名当前工作空间中的画布", 409);
    const path = join(directory, canvasInfoName);
    const release = lockWorkspaceFiles([path]);
    try {
      const record = await readCanvas(directory);
      if (!record) fail("所选目录不是零幕画布包", 422);
      const id = canvasId.toLowerCase();
      if (record.info.canvasId.toLowerCase() !== id) fail("所选目录中的画布编号不同", 409);
      const nextName = canvasNameSchema.parse(name);
      if (record.info.name === nextName) return summary(directory, record.info, record.contentModifiedAt);
      const matches = await findCanvases(root);
      const matching = matches.get(id);
      if (matching?.length !== 1 || relative(matching[0].directory, directory)) fail("画布已移动或编号重复，请重新打开", 409);
      availableCanvasName(await occupiedCanvasNames(req, root, matches, id, record.info.legacySource), nextName);
      const info = { ...record.info, name: nextName, updatedAt: Date.now() };
      await writeAtomic(path, JSON.stringify(info, null, 2));
      return summary(directory, info, record.contentModifiedAt);
    } finally { release(); }
  });
}
