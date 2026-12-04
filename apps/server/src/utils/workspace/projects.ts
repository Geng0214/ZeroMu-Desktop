import { lstat, mkdir, mkdirSync, readFile, readdir, realpath, rm, writeAtomic, withFileAccess } from "@toonflow/file";
import { basename, dirname, isAbsolute, join } from "node:path";
import { z } from "zod";
import conf from "@/utils/conf";
import { projectFileName, readProject } from "@/utils/production/format";
import { projectSchema } from "@/utils/production/schema";
import { canvasContentName, canvasDisplayName, projectCanvasFolder, projectLayoutVersion, projectPath, readCanvasHeader, toonflowLayoutVersion, toonflowWorkspaceMarker } from "./projectLayout";
import { isWithin, renameWorkspaceFile, resolveWorkspacePath } from "./files";
import { isNativeCanvasDirectory } from "./canvases";

const workspaceFile = "zeromuWorkspace.json";
// 删除项目改为移入工作空间内的回收目录，避免一次误点造成不可恢复的原件丢失。
const workspaceSchema = z.strictObject({ zeromuWorkspace: z.literal(true), schemaVersion: z.literal(1), workspaceId: z.uuid(), name: z.string().min(1), createdAt: z.number(), lastProject: z.string().optional() });
const storedProjectSchema = z.object({ directory: z.string().min(1).max(4096), name: z.string().optional(), projectId: z.string().optional(), lastOpenedAt: z.number().optional(), canvasCount: z.number().optional(), updatedAt: z.number().optional() });
function fail(message: string, status = 400): never { throw Object.assign(new Error(message), { status }); }
async function info(path: string) { return lstat(path).catch((cause: NodeJS.ErrnoException) => { if (cause.code === "ENOENT" || cause.code === "ENOTDIR") return null; throw cause; }); }
async function ensureFolder(path: string) {
  for (let parent = path; ; parent = dirname(parent)) {
    const existing = await info(parent);
    if (existing && (!existing.isDirectory() || existing.isSymbolicLink())) fail("保存路径中包含链接或非文件夹内容，请选择普通文件夹", 409);
    if (parent === dirname(parent)) break;
  }
  await mkdir(path, { recursive: true });
}
export function selectedWorkspace() {
  const directory = conf.get("workspaceDirectory", "") || join(dirname(conf.path), "workspaces");
  mkdirSync(directory, { recursive: true });
  return directory;
}
async function readWorkspace(directory: string) {
  const { path } = await resolveWorkspacePath(directory, workspaceFile, true);
  const value = await info(path);
  if (!value?.isFile() || value.isSymbolicLink() || value.size > 65536) fail("工作空间记录无效，请重新选择完整的工作空间", 422);
  try { return workspaceSchema.parse(JSON.parse(await readFile(path, "utf8"))); }
  catch { fail("工作空间记录无法读取，原文件已保留", 422); }
}
const canvasSearchExcluded = new Set(["assets", ".agent", ".git", "node_modules", "zeromutrash"]);

// 原版可把 JSON 画布放在任意普通子文件夹，旧零幕空间沿用既有画布目录。
export async function listCanvasFiles(directory: string) {
  if (await isNativeCanvasDirectory(directory)) return [];
  const folder = projectCanvasFolder(directory);
  const recursive = projectLayoutVersion(directory) === toonflowLayoutVersion;
  const folders = [folder];
  const canvases: { canvasId: string; name: string; updatedAt: number }[] = [];
  for (const current of folders) {
    const entries = await resolveWorkspacePath(directory, current)
      .then(({ path }) => readdir(path, { withFileTypes: true }))
      .catch((cause: NodeJS.ErrnoException) => { if (cause.code === "ENOENT") return []; throw cause; });
    for (const entry of entries) {
      const path = current ? `${current}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".canvas") || await isNativeCanvasDirectory(join(directory, path))) continue;
        if (recursive && !canvasSearchExcluded.has(entry.name.toLowerCase())) folders.push(path);
        else if (folder) {
          const canvasId = `${path}/${canvasContentName}`;
          const content = join(directory, canvasId);
          const file = await info(content);
          if (file?.isFile() && await readCanvasHeader(content)) canvases.push({ canvasId, name: entry.name, updatedAt: file.mtimeMs });
        }
      } else if (entry.isFile() && /\.json$/i.test(entry.name) && await readCanvasHeader(join(directory, path))) {
        canvases.push({ canvasId: path, name: entry.name.replace(/\.json$/i, ""), updatedAt: (await lstat(join(directory, path))).mtimeMs });
      }
    }
  }
  return canvases;
}

async function canvasSummary(directory: string) {
  const canvases = await listCanvasFiles(directory);
  return {
    count: canvases.length,
    updatedAt: canvases.reduce((total, canvas) => Math.max(total, canvas.updatedAt), 0),
    canvases: canvases.map(({ canvasId, name }) => ({ canvasId, name })),
  };
}
async function projectInfo(directory: string, name?: string) {
  const record = await readProject(directory);
  const summary = await canvasSummary(directory);
  if (!record && !summary.count) fail("所选文件夹里没有零幕画布或制作记录", 422);
  const layout = projectLayoutVersion(directory);
  return {
    directory,
    name: record?.name || name || basename(directory),
    ...(record?.projectId ? { projectId: record.projectId } : {}),
    layout: layout === toonflowLayoutVersion ? "toonflow" as const : layout > 0 ? "organized" as const : "legacy" as const,
    lastOpenedAt: Date.now(),
    canvasCount: summary.count,
    updatedAt: Math.max(record?.updatedAt ?? 0, summary.updatedAt),
  };
}
function directoryKey(path: string) {
  const value = path.replaceAll("\\", "/").replace(/\/+$/, "");
  return process.platform === "win32" ? value.toLowerCase() : value;
}
function storedState() {
  const stores = conf.get("settings", {}).stores;
  const raw = stores && typeof stores === "object" ? (stores as Record<string, unknown>)["toonflow.projectList"] : undefined;
  let value: unknown = raw;
  if (typeof raw === "string") { try { value = JSON.parse(raw); } catch { value = undefined; } }
  const schema = z.object({
    project: storedProjectSchema.nullable().optional(),
    projectList: z.array(storedProjectSchema).optional(),
    legacyProjects: z.array(storedProjectSchema).optional(),
  });
  return schema.safeParse(raw === undefined ? {} : value);
}
function localProjectAccess() {
  return ["win32", "darwin"].includes(process.platform) && (process.env.toonflowDesktop === "1" || process.env.NODE_ENV === "dev");
}
async function savedProjects() {
  const parsed = storedState();
  if (!parsed.success) return { candidates: [] as z.infer<typeof storedProjectSchema>[], active: null, issues: ["原工作空间索引无法读取；重新选择文件夹可接入。"] };
  const candidates = [...(parsed.data.projectList ?? []), ...(parsed.data.legacyProjects ?? []), ...(parsed.data.project ? [parsed.data.project] : [])];
  return { candidates, active: parsed.data.project ?? null, issues: [] as string[] };
}
export async function registeredCanvasDirectories() {
  const { candidates } = await savedProjects();
  const current = conf.get("workspaceDirectory", "");
  return [...new Map([...candidates.map(item => item.directory), current]
    .filter(isAbsolute).map(path => [directoryKey(path), path])).values()];
}
export async function workspaceState(directory = conf.get("workspaceDirectory", "")) {
  const issues: string[] = [];
  let workspace: { directory: string; name: string; workspaceId: string } | null = null;
  let candidates: z.infer<typeof storedProjectSchema>[] = [];
  let active: z.infer<typeof storedProjectSchema> | null = null;
  const saved = await savedProjects();
  issues.push(...saved.issues);
  candidates.push(...saved.candidates);
  active = saved.active;
  if (directory) {
    try {
      const root = await realpath(directory);
      const record = await readWorkspace(root);
      workspace = { directory: root, name: record.name, workspaceId: record.workspaceId };
      // 一级结构：工作空间根目录就是当前项目容器，不再把子目录当项目列出来。
      await ensureRootProject(root);
      candidates.push({ directory: root, name: record.name });
      active = { directory: root, name: record.name };
    } catch (cause) { issues.push(cause instanceof Error ? cause.message : "旧工作空间读取失败"); }
  }
  const result: Awaited<ReturnType<typeof projectInfo>>[] = [];
  const seen = new Set<string>();
  const allowedRoot = await realpath(join(dirname(conf.path), "workspaces")).catch(() => "");
  for (const candidate of candidates) {
    if (!isAbsolute(candidate.directory) || seen.has(directoryKey(candidate.directory))) continue;
    seen.add(directoryKey(candidate.directory));
    try {
      const value = await info(candidate.directory);
      if (!value?.isDirectory() || value.isSymbolicLink()) continue;
      const actual = await realpath(candidate.directory);
      if (!localProjectAccess() && (!allowedRoot || !isWithin(allowedRoot, actual))) continue;
      const details = await projectInfo(actual, candidate.name);
      result.push({ ...details, lastOpenedAt: candidate.lastOpenedAt ?? 0 });
    } catch (cause) { issues.push((candidate.name || candidate.directory) + "：" + (cause instanceof Error ? cause.message : "工作空间读取失败")); }
  }
  result.sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0) || a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
  const current = active && result.find(item => directoryKey(item.directory) === directoryKey(active!.directory));
  return { workspace, projects: result, project: current ?? null, recoverableProjects: [] as typeof result, issues };
}
// v3 → v4：平铺画布 JSON 挪进同名文件夹并补 canvasInfo.json；有画布未搬完时保持 v3，下次再试。
async function migrateCanvasFolders(directory: string) {
  if (projectLayoutVersion(directory) !== 3) return;
  const folder = projectCanvasFolder(directory);
  const root = join(directory, folder);
  const entries = await readdir(root, { withFileTypes: true }).catch((cause: NodeJS.ErrnoException) => { if (cause.code === "ENOENT") return []; throw cause; });
  let remaining = 0, moved = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !/\.json$/i.test(entry.name)) continue;
    const source = join(root, entry.name);
    if (!await readCanvasHeader(source)) continue;
    const name = entry.name.replace(/\.json$/i, "");
    const target = join(root, name);
    if (await info(target)) { remaining++; continue; }
    const content = await readFile(source, "utf8");
    await mkdir(target);
    let movedContent = false, movedInfo = false;
    try {
      await writeAtomic(join(target, canvasContentName), content, { exclusive: true });
      movedContent = true;
      await writeAtomic(join(target, "canvasInfo.json"), JSON.stringify({
        toonflowCanvasInfo: true, schemaVersion: 1,
        canvasId: `${folder ? `${folder}/` : ""}${name}/${canvasContentName}`,
        name, createdAt: (await lstat(source)).mtimeMs, updatedAt: (await lstat(source)).mtimeMs,
        nodeCount: (JSON.parse(content) as { nodes?: unknown[] }).nodes?.length ?? 0,
        edgeCount: (JSON.parse(content) as { edges?: unknown[] }).edges?.length ?? 0,
      }, null, 2), { exclusive: true });
      movedInfo = true;
      await rm(source);
      moved++;
    } catch (cause) {
      if (movedInfo) await rm(join(target, "canvasInfo.json")).catch(error => console.warn("画布迁移回滚失败", error));
      if (movedContent) await rm(join(target, canvasContentName)).catch(error => console.warn("画布迁移回滚失败", error));
      await rm(target, { recursive: true }).catch(error => console.warn("画布迁移回滚失败", error));
      throw cause;
    }
  }
  if (!remaining && moved) {
    await writeAtomic(join(directory, "data", "layout.json"), JSON.stringify({ zeromuProjectLayout: 5 }, null, 2));
  }
}
// v5 媒体迁移排除的共享目录：参考素材库、素材库、制作传递副本，保持项目级。
const sharedAssetDirectories = new Set(["studio", "library", "transfers"]);

function collectOwnedAssetPaths(value: unknown): string[] {
  const found = new Set<string>();
  const pending = [value];
  const visited = new Set<object>();
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === "string") {
      const normalized = item.replaceAll("\\", "/");
      if (/^assets\/.+/i.test(normalized) && !/^assets\/(?:studio|library|transfers)\//i.test(normalized)) found.add(normalized);
    } else if (item && typeof item === "object" && !visited.has(item)) {
      visited.add(item);
      pending.push(...Object.values(item));
    }
  }
  return [...found];
}

// v4 → v5：画布自有媒体（assets/<节点|generated>/…）搬进 canvases/<画布名>/media/ 并重写画布内引用；
// 共享目录不动。全部画布处理完成后 layout 升 5；失败保持 4，下次打开重试（搬移与重写均幂等）。
async function migrateCanvasMedia(directory: string) {
  if (projectLayoutVersion(directory) !== 4) return;
  const folder = projectCanvasFolder(directory);
  const entries = await readdir(join(directory, folder), { withFileTypes: true }).catch((cause: NodeJS.ErrnoException) => { if (cause.code === "ENOENT") return []; throw cause; });
  const moved = new Map<string, string>();
  let rewritten = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const canvasDirectory = join(directory, folder, entry.name);
    const contentPath = join(canvasDirectory, canvasContentName);
    if (!await info(contentPath).then(value => value?.isFile()).catch(() => false)) continue;
    let document: unknown;
    try { document = JSON.parse(await readFile(contentPath, "utf8")); }
    catch (cause) { throw Object.assign(new Error(`画布 ${entry.name} 无法解析，媒体迁移已暂停，请修复或从备份恢复该画布`), { cause }); }
    const sources = collectOwnedAssetPaths(document);
    if (!sources.length) continue;
    const mediaRoot = `${folder}/${entry.name}/media`;
    const replacements = new Map<string, string>();
    for (const source of sources) {
      const normalized = source.replaceAll("\\", "/");
      const existing = moved.get(normalized);
      if (existing) { replacements.set(source, existing); continue; }
      const target = `${mediaRoot}/${normalized.slice("assets/".length)}`;
      const sourcePath = join(directory, normalized);
      const stat = await info(sourcePath).catch(() => null);
      if (stat?.isFile() || stat?.isDirectory()) {
        await mkdir(join(directory, target, ".."), { recursive: true });
        await renameWorkspaceFile(sourcePath, join(directory, target));
      }
      moved.set(normalized, target);
      replacements.set(source, target);
    }
    const updated = JSON.parse(JSON.stringify(document, (_key, value) => typeof value === "string" ? replacements.get(value) ?? value : value));
    await writeAtomic(contentPath, `${JSON.stringify(updated, null, 2)}\n`);
    rewritten++;
  }
  // 所有画布都处理干净才升 5；任一画布读取失败会抛出并保持 4，下次打开重试。
  await writeAtomic(join(directory, "data", "layout.json"), JSON.stringify({ zeromuProjectLayout: 5 }, null, 2));
  if (!moved.size) return;
  // 文件级搬移后 assets/generated 可能已空；整目录搬移的来源已随 rename 消失。
  for (const leftover of ["assets/generated", ...collectMovedSourceParents(moved)]) {
    await rm(join(directory, leftover)).catch((cause: NodeJS.ErrnoException) => { if (cause.code !== "ENOENT" && cause.code !== "ENOTEMPTY") console.warn("媒体迁移清理失败", leftover, cause); });
  }
}

function collectMovedSourceParents(moved: Map<string, string>): string[] {
  const parents = new Set<string>();
  for (const source of moved.keys()) {
    const parts = source.split("/");
    if (parts.length > 2) parents.add(parts.slice(0, 2).join("/"));
  }
  return [...parents];
}
// 原版画布直接写入根目录，已有项目里的文件与索引按原格式初始化。
async function ensureRootProject(root: string) {
  if (await info(join(root, projectPath(root, projectFileName)))) return;
  const version = projectLayoutVersion(root);
  const folder = projectCanvasFolder(root);
  const folderCanvas = version >= 4 && !!folder;
  const toonflowLayout = version === toonflowLayoutVersion;
  const initialCanvasId = toonflowLayout ? "画布1.json" : folderCanvas ? `${folder}/无限画布1/${canvasContentName}` : `${folder ? `${folder}/` : ""}无限画布1.json`;
  const initialCanvas = join(root, initialCanvasId);
  // 同名文件可能是用户自己的内容；已存在就不再创建，否则独占写抛 EEXIST 会让整个选择流程失败。
  const existing = await canvasSummary(root);
  const canvasPath = existing.count || await info(initialCanvas) ? "" : initialCanvas;
  const canvasDirectory = folderCanvas && canvasPath ? dirname(canvasPath) : "";
  const layoutPath = join(root, version >= 3 ? "data" : "projectData", "layout.json");
  const manifestPath = join(root, projectPath(root, projectFileName));
  const needsLayout = !toonflowLayout && !await info(layoutPath);
  const record = projectSchema.parse({
    zeromuProject: true, schemaVersion: 1, projectId: crypto.randomUUID(), name: basename(root), revision: 0,
    createdAt: Date.now(), updatedAt: Date.now(),
    canvases: canvasPath ? [{ canvasId: initialCanvasId, name: canvasDisplayName(initialCanvasId) }] : existing.canvases,
    sequences: [], shots: [], assets: [], assetVersions: [], candidates: [], adoptionHistory: [], directorBindings: [],
    directorShots: [], edits: [], exports: [], snapshots: [], storyboardDrafts: [],
  });
  let canvasCreated = false, layoutCreated = false, manifestCreated = false;
  try {
    await ensureFolder(dirname(manifestPath));
    if (folder) await ensureFolder(join(root, folder));
    if (canvasPath) {
      if (canvasDirectory) await ensureFolder(canvasDirectory);
      await writeAtomic(canvasPath, JSON.stringify({ toonflowCanvas: true, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } }, null, 2), { exclusive: true });
      canvasCreated = true;
      if (canvasDirectory) {
        await writeAtomic(join(canvasDirectory, "canvasInfo.json"), JSON.stringify({
          toonflowCanvasInfo: true, schemaVersion: 1, canvasId: initialCanvasId, name: "无限画布1",
          createdAt: Date.now(), updatedAt: Date.now(), nodeCount: 0, edgeCount: 0,
        }, null, 2), { exclusive: true });
      }
    }
    if (needsLayout) {
      await ensureFolder(dirname(layoutPath));
      await writeAtomic(layoutPath, JSON.stringify({ zeromuProjectLayout: folderCanvas ? 5 : 2 }, null, 2), { exclusive: true });
      layoutCreated = true;
    }
    await writeAtomic(manifestPath, JSON.stringify(record, null, 2), { exclusive: true });
    manifestCreated = true;
  } catch (cause) {
    if (manifestCreated) await rm(manifestPath).catch(error => console.warn("工作空间初始化回滚失败", error));
    if (layoutCreated) await rm(layoutPath).catch(error => console.warn("工作空间初始化回滚失败", error));
    if (canvasCreated) await rm(canvasDirectory || canvasPath, { recursive: !!canvasDirectory }).catch(error => console.warn("工作空间初始化回滚失败", error));
    throw cause;
  }
}
export async function selectWorkspace(directory: string) {
  directory = await realpath(directory);
  if (await isNativeCanvasDirectory(directory)) fail("请从画布库打开独立画布包");
  for (let parent = dirname(directory); parent !== dirname(parent); parent = dirname(parent)) {
    if (await info(join(parent, workspaceFile)) || await info(join(parent, "data", "workspace.json")) || await info(join(parent, toonflowWorkspaceMarker))) fail("请选择完整的工作空间，不要选择它内部的素材或数据目录", 409);
  }
  return withFileAccess([join(directory, workspaceFile) + ".mutation"], "write", async () => {
    if (!await info(join(directory, projectPath(directory, workspaceFile)))) {
      const native = !projectLayoutVersion(directory) && !await info(join(directory, projectFileName));
      const target = join(directory, native ? toonflowWorkspaceMarker : projectPath(directory, workspaceFile));
      await ensureFolder(dirname(target));
      await writeAtomic(target, JSON.stringify({ zeromuWorkspace: true, schemaVersion: 1, workspaceId: crypto.randomUUID(), name: basename(directory), createdAt: Date.now() }, null, 2), { exclusive: true });
    }
    await readWorkspace(directory);
    const root = await realpath(directory);
    await migrateWorkspaceLayout(root);
    await ensureRootProject(root);
    conf.set("workspaceDirectory", directory);
    return workspaceState(directory);
  });
}
// 打开项目时统一升级：v3 → v4 画布文件夹化，v4 → v5 媒体进画布文件夹。
async function migrateWorkspaceLayout(directory: string) {
  await migrateCanvasFolders(directory);
  await migrateCanvasMedia(directory);
}

export async function openWorkspaceProject(directory: string) {
  const root = await realpath(directory);
  if (await isNativeCanvasDirectory(root)) fail("请从画布库打开独立画布包");
  // 打开时升级到最新布局；此时编辑器尚未加载画布，重命名不会打断保存。
  await migrateWorkspaceLayout(root);
  return projectInfo(root);
}
