import { constants, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, withFileAccess, writeAtomic } from "@toonflow/file";
import { randomUUID } from "node:crypto";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import type { Request } from "express";
import { z } from "zod";
import conf, { type CanvasTrashRecord } from "@/utils/conf";
import { resolveWorkspace } from "@/utils/workspace";
import { isWithin, lockWorkspaceFiles, renameWorkspaceFile } from "./files";
import { canvasContentName, readCanvasHeader } from "./projectLayout";

const canvasInfoName = "canvasInfo.json";
const canvasTrashFolder = ".canvasTrash";
const indexLock = join(dirname(conf.path), "nativeCanvasLocations.mutation");
const ignoredFolders = new Set(["assets", "node_modules", "zeromutrash"]);
const canvasMediaEntries = new Set(["assets", "media", "references", "studioReferences", "cover.webp"]);
const unnamedCanvas = "未命名画布";
const canvasNameLength = 120;
export const canvasNameSchema = z.string().trim().min(1).max(canvasNameLength).regex(/^[^\x00-\x1f\x7f]+$/u);
const canvasInfoSchema = z.object({
  zeromuCanvasInfo: z.literal(true), schemaVersion: z.literal(1), canvasId: z.uuid(), name: canvasNameSchema,
  createdAt: z.number().int().nonnegative(), updatedAt: z.number().int().nonnegative(),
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
  const selected = conf.get("nativeCanvasDirectory", "");
  if (selected) return authorizedDirectory(req, selected);
  const directory = join(dirname(conf.path), "workspaces", "canvases");
  await mkdir(directory, { recursive: true });
  return authorizedDirectory(req, directory);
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

async function findCanvases(req: Request, directory: string | null) {
  const canvases = new Map<string, NativeCanvas[]>();
  function add(path: string, record: NonNullable<Awaited<ReturnType<typeof readCanvas>>>) {
    const canvas = summary(path, record.info, record.contentModifiedAt);
    const key = canvas.canvasId.toLowerCase();
    const matches = canvases.get(key) ?? [];
    if (!matches.some(item => !relative(item.directory, path))) matches.push(canvas);
    canvases.set(key, matches);
  }

  const folders = directory ? [directory] : [];
  for (const folder of folders) {
    // ACT: 递归发现用户整理后的目录，已经识别的画布包无需扫描其中素材。
    const entries = await readdir(folder, { withFileTypes: true }).catch(cause => {
      if (folder === directory) throw cause;
      return skipUnavailable(cause) ?? [];
    });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || ignoredFolders.has(entry.name.toLowerCase())) continue;
      const path = join(folder, entry.name);
      const actual = await realpath(path).catch(skipUnavailable);
      if (!actual || relative(path, actual)) continue;
      const record = await readCanvas(path).catch(skipUnavailable);
      if (record) add(path, record);
      else folders.push(path);
    }
  }

  for (const [id, path] of Object.entries(conf.get("nativeCanvasLocations", {}))) {
    if (typeof path !== "string" || !path) continue;
    const actual = await authorizedDirectory(req, path).catch(skipUnavailable);
    if (!actual || inCanvasTrash(actual)) continue;
    const record = await readCanvas(actual).catch(skipUnavailable);
    if (record?.info.canvasId.toLowerCase() === id) add(actual, record);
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

async function occupiedCanvasNames(req: Request, matches: Awaited<ReturnType<typeof findCanvases>>, exceptId?: string, exceptSource?: CanvasInfo["legacySource"]) {
  const active = visibleCanvases(matches);
  const names = new Set(active.filter(item => item.canvasId.toLowerCase() !== exceptId).map(item => nameKey(item.name)));
  const migrated = new Set(Object.values(conf.get("nativeCanvasPurgedSources", {})).map(sourceKey));
  if (exceptSource) migrated.add(sourceKey(exceptSource));
  for (const item of active) if (item.legacySource) migrated.add(sourceKey(item.legacySource));
  for (const [id, entry] of Object.entries(conf.get("nativeCanvasTrash", {}))) {
    const trash = !entry.purge && await readTrashedCanvas(req, id, entry).catch(skipUnavailable);
    if (trash && trash.canvas.legacySource) migrated.add(sourceKey(trash.canvas.legacySource));
  }

  const { listCanvasFiles, registeredCanvasDirectories } = await import("./projects");
  for (const candidate of await registeredCanvasDirectories()) {
    const directory = await resolveWorkspace(req, candidate).catch(skipUnavailable);
    if (!directory) continue;
    // 独立画布库仍能管理画布，即使某个已登记旧项目的布局文件损坏。
    const canvases = await listCanvasFiles(directory).catch(cause => {
      if (cause instanceof SyntaxError) return [];
      return skipUnavailable(cause) ?? [];
    });
    for (const canvas of canvases) if (!migrated.has(sourceKey({ directory, canvasPath: canvas.canvasId }))) names.add(nameKey(canvas.name));
  }
  return names;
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

async function trashedCanvasPath(req: Request, canvasId: string, entry: CanvasTrashRecord) {
  if (!z.uuid().safeParse(canvasId).success || !entry || typeof entry.directory !== "string"
    || !isAbsolute(entry.directory) || !Number.isFinite(entry.deletedAt)) return null;
  const parent = await authorizedDirectory(req, dirname(entry.directory));
  return authorizedDirectory(req, join(parent, canvasTrashFolder, canvasId));
}

async function readTrashedCanvas(req: Request, canvasId: string, entry: CanvasTrashRecord) {
  const path = await trashedCanvasPath(req, canvasId, entry);
  if (!path) return null;
  const record = await readCanvas(path);
  if (record?.info.canvasId.toLowerCase() !== canvasId) return null;
  return { path, record, canvas: { ...summary(entry.directory, record.info, record.contentModifiedAt), deletedAt: entry.deletedAt } };
}

export async function listCanvases(req: Request) {
  return withFileAccess([indexLock], "read", async () => {
    const directory = await canvasRoot(req);
    const canvases = visibleCanvases(await findCanvases(req, directory));
    const trash = [];
    for (const [id, entry] of Object.entries(conf.get("nativeCanvasTrash", {}))) {
      if (entry?.purge) {
        const path = await trashedCanvasPath(req, id, entry).catch(skipUnavailable);
        if (path && entry.purge.identity === await canvasDirectoryIdentity(path).catch(skipUnavailable)) {
          trash.push({ directory: entry.directory, canvasId: id, name: entry.purge.name, deletedAt: entry.deletedAt, purging: true });
        }
      } else {
        const item = await readTrashedCanvas(req, id, entry).catch(skipUnavailable);
        if (item) trash.push(item.canvas);
      }
    }
    return { directory, canvases, trash, purgedLegacySources: Object.values(conf.get("nativeCanvasPurgedSources", {})) };
  });
}

export async function selectCanvasDirectory(req: Request, selected: string) {
  return withFileAccess([indexLock], "write", async () => {
    const directory = await authorizedDirectory(req, selected);
    if (inCanvasTrash(directory)) fail("请选择画布回收站以外的目录", 400);
    for (let current = directory; ; current = dirname(current)) {
      if (await isNativeCanvasDirectory(current)) fail("请选择保存画布的目录，不能选在画布包内", 400);
      if (current === dirname(current)) break;
    }
    const canvases = visibleCanvases(await findCanvases(req, directory));
    conf.set("nativeCanvasDirectory", directory);
    return { directory, canvases };
  });
}

async function saveCanvasBundle(root: string, canvasId: string, name: string, createdAt: number, prepare: (staging: string) => Promise<void>, legacySource?: CanvasInfo["legacySource"]) {
  const directory = join(root, canvasId);
  const canvasName = canvasNameSchema.parse(name);
  const staging = await mkdtemp(join(root, ".canvas"));
  try {
    await prepare(staging);
    const contentPath = join(staging, canvasContentName);
    const updatedAt = Math.max(createdAt, Math.trunc((await lstat(contentPath)).mtimeMs));
    const info = { zeromuCanvasInfo: true, schemaVersion: 1, canvasId, name: canvasName, createdAt, updatedAt, legacySource } as const;
    await writeAtomic(join(staging, canvasInfoName), JSON.stringify(info, null, 2), { exclusive: true });
    await renameWorkspaceFile(staging, directory);
    return summary(directory, info, updatedAt);
  } catch (cause) {
    await rm(staging, { recursive: true, force: true }).catch(error => console.warn("画布暂存目录清理失败", error));
    throw cause;
  }
}

export async function createCanvas(req: Request, name?: string) {
  return withFileAccess([indexLock], "write", async () => {
    const root = await canvasRoot(req);
    const names = await occupiedCanvasNames(req, await findCanvases(req, root));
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
  return withFileAccess([indexLock], "write", async () => {
    const root = await canvasRoot(req);
    const matches = await findCanvases(req, root);
    const candidates = matches.get(canvasId.toLowerCase()) ?? [];
    if (candidates.length > 1) fail("找到多个使用相同编号的画布，请移走重复副本后重试", 409);
    const source = candidates[0];
    if (!source) fail("找不到要复制的画布", 404);
    const copyName = availableCanvasName(await occupiedCanvasNames(req, matches), name);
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

export async function publishCanvasMigration(req: Request, canvasId: string, name: string, createdAt: number, legacySource: NonNullable<CanvasInfo["legacySource"]>, prepare: (staging: string) => Promise<void>) {
  return withFileAccess([indexLock], "write", async () => {
    const root = await canvasRoot(req);
    // ACT: 搜索整个已登记画布库才能发现曾改名或移动的包；数量显著增长时可维护独立的编号索引。
    const canvases = await findCanvases(req, root);
    const matches = canvases.get(canvasId) ?? [];
    if (matches.length > 1) fail("找到多个使用相同编号的画布，请移走重复副本后重试", 409);
    const existing = matches[0];
    if (existing) {
      if (!existing.legacySource || relative(existing.legacySource.directory, legacySource.directory) || existing.legacySource.canvasPath !== legacySource.canvasPath) fail("画布编号已被其他来源占用", 409);
      return { canvas: existing, alreadyMigrated: true };
    }
    const names = await occupiedCanvasNames(req, canvases, undefined, legacySource);
    return { canvas: await saveCanvasBundle(root, canvasId, nextCanvasName(names, name), createdAt, prepare, legacySource), alreadyMigrated: false };
  });
}

export async function openCanvas(req: Request, canvasId?: string, selected?: string) {
  if (!selected && !canvasId) fail("请选择画布或指定画布编号", 400);
  return withFileAccess([indexLock], selected ? "write" : "read", async () => {
    const directory = selected ? await authorizedDirectory(req, selected) : undefined;
    if (directory && inCanvasTrash(directory)) fail("画布已移入回收站，请先恢复", 409);
    const record = directory ? await readCanvas(directory) : null;
    if (directory && !record) fail("所选目录不是零幕画布包", 422);
    const id = (record?.info.canvasId ?? canvasId!).toLowerCase();
    if (canvasId && canvasId.toLowerCase() !== id) fail("所选目录中的画布编号不同", 409);
    const root = await canvasRoot(req).catch(cause => {
      if (cause.status === 404) return null;
      throw cause;
    });
    const matches = (await findCanvases(req, root)).get(id) ?? [];
    if (matches.length > 1 || directory && matches.some(item => relative(item.directory, directory))) fail("找到多个使用相同编号的画布，请移走重复副本后重试", 409);
    if (!directory || !record) {
      if (!matches.length) fail("找不到这张画布，请重新选择画布目录", 404);
      return matches[0];
    }
    if ((!root || !isWithin(root, directory) || !matches.length) && conf.get("nativeCanvasLocations", {})[id] !== directory) {
      conf.set("nativeCanvasLocations", { ...conf.get("nativeCanvasLocations", {}), [id]: directory });
    }
    return summary(directory, record.info, record.contentModifiedAt);
  });
}

export async function trashCanvas(req: Request, canvasId: string) {
  return withFileAccess([indexLock], "write", async () => {
    const id = canvasId.toLowerCase();
    const root = await canvasRoot(req);
    const matches = (await findCanvases(req, root)).get(id) ?? [];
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
      const [{ isGeneratingMedia }, { listTasks }] = await Promise.all([import("@/utils/media/generation"), import("@/utils/media/tasks")]);
      if (isGeneratingMedia(directory) || (await listTasks(directory, undefined, 0, 0)).runningCount > 0) {
        fail("画布还有媒体任务运行，请完成或取消后再删除", 409);
      }
      if (await fileInfo(target)) fail("回收站已有同编号的画布，请检查后重试", 409);
      // ACT: 先保存原路径，再移动完整画布包。意外退出后只显示磁盘上已经移入回收站的记录。
      conf.set({
        nativeCanvasLocations: { ...conf.get("nativeCanvasLocations", {}), [id]: directory },
        nativeCanvasTrash: { ...conf.get("nativeCanvasTrash", {}), [id]: { directory, deletedAt: Date.now() } },
      });
      await renameWorkspaceFile(directory, target);
    } finally { release(); }
  });
}

export async function restoreCanvas(req: Request, canvasId: string) {
  return withFileAccess([indexLock], "write", async () => {
    const id = canvasId.toLowerCase();
    const entry = conf.get("nativeCanvasTrash", {})[id];
    if (entry?.purge) fail("画布已开始彻底删除，无法恢复", 409);
    const trashed = entry && await readTrashedCanvas(req, id, entry).catch(skipUnavailable);
    if (!entry || !trashed) fail("找不到这张已删除的画布", 404);
    const root = await canvasRoot(req).catch(cause => {
      if (cause.status === 404) return null;
      throw cause;
    });
    const matches = await findCanvases(req, root);
    if (matches.has(id)) fail("已有同编号的画布，回收站中的画布已保留", 409);
    const names = await occupiedCanvasNames(req, matches, undefined, trashed.canvas.legacySource);
    if (names.has(nameKey(trashed.canvas.name))) fail("请先重命名库中同名的画布，再恢复这一张", 409);
    const release = lockWorkspaceFiles([trashed.path, entry.directory]);
    try {
      await assertNativeCanvasIdentity(trashed.path, id);
      await renameWorkspaceFile(trashed.path, entry.directory);
      try { conf.delete(`nativeCanvasTrash.${id}`); }
      catch (error) {
        try { await renameWorkspaceFile(entry.directory, trashed.path); }
        catch (rollback) { throw new AggregateError([error, rollback], "回收站记录更新失败，请检查画布的原目录"); }
        throw error;
      }
      return summary(entry.directory, trashed.record.info, trashed.record.contentModifiedAt);
    } finally { release(); }
  });
}

export async function purgeCanvas(req: Request, canvasId: string, deletedAt: number) {
  return withFileAccess([indexLock], "write", async () => {
    const id = canvasId.toLowerCase();
    const entry = conf.get("nativeCanvasTrash", {})[id];
    if (!entry || entry.deletedAt !== deletedAt) fail("回收站记录已变更，请重新打开回收站", 409);
    const path = await trashedCanvasPath(req, id, entry);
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
          nativeCanvasTrash: { ...conf.get("nativeCanvasTrash", {}), [id]: { ...entry, purge: { name: record.info.name, identity } } },
          ...(legacySource ? { nativeCanvasPurgedSources: { ...conf.get("nativeCanvasPurgedSources", {}), [id]: legacySource } } : {}),
        });
      }
      await rm(path, { recursive: true });
      const trash = conf.get("nativeCanvasTrash", {});
      const locations = conf.get("nativeCanvasLocations", {});
      delete trash[id];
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
  return withFileAccess([indexLock], "write", async () => {
    const directory = await authorizedDirectory(req, selected);
    const path = join(directory, canvasInfoName);
    const release = lockWorkspaceFiles([path]);
    try {
      const record = await readCanvas(directory);
      if (!record) fail("所选目录不是零幕画布包", 422);
      const id = canvasId.toLowerCase();
      if (record.info.canvasId.toLowerCase() !== id) fail("所选目录中的画布编号不同", 409);
      const nextName = canvasNameSchema.parse(name);
      if (record.info.name === nextName) return summary(directory, record.info, record.contentModifiedAt);
      const root = await canvasRoot(req).catch(skipUnavailable);
      const matches = await findCanvases(req, root);
      availableCanvasName(await occupiedCanvasNames(req, matches, id, record.info.legacySource), nextName);
      const info = { ...record.info, name: nextName, updatedAt: Date.now() };
      await writeAtomic(path, JSON.stringify(info, null, 2));
      return summary(directory, info, record.contentModifiedAt);
    } finally { release(); }
  });
}
