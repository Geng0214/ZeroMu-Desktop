import { existsSync, lstat, mkdirSync, readFile, readdir, realpath, withFileAccess, writeAtomic } from "@toonflow/file";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import type { Request } from "express";
import { z } from "zod";
import conf from "@/utils/conf";
import { resolveWorkspace } from "@/utils/workspace";
import { isNativeCanvasDirectory } from "./canvases";
import { resolveWorkspacePath } from "./files";
import { canvasContentName, canvasDisplayName, projectCanvasFolder, projectLayoutVersion, readCanvasHeader, toonflowLayoutVersion, toonflowWorkspaceMarker } from "./projectLayout";

const workspaceFile = "zeromuWorkspace.json";
const workspaceFiles = [workspaceFile, toonflowWorkspaceMarker, "data/workspace.json"];
const workspaceSchema = z.object({ zeromuWorkspace: z.literal(true), schemaVersion: z.literal(1), workspaceId: z.uuid(), name: z.string().min(1), createdAt: z.number() });
const legacyDirectorySchema = z.object({ directory: z.string().max(4096).refine(isAbsolute) });
const canvasSearchExcluded = new Set(["assets", "data", "projectdata", "node_modules", "zeromutrash", "references", "studioreferences"]);
const defaultWorkspace = join(dirname(conf.path), "workspaces");
export const canvasStorageMutation = join(dirname(conf.path), "canvasStorage.mutation");

function fail(message: string, status: number): never {
  throw Object.assign(new Error(message), { status });
}

function info(path: string) {
  return lstat(path).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT" || cause.code === "ENOTDIR") return null;
    throw cause;
  });
}

export function selectedWorkspace() {
  // 先接回旧独立画布的实际目录，原目录不可访问时保留仍然存在的工作空间。
  const native = conf.get("nativeCanvasDirectory", "");
  const workspace = conf.get("workspaceDirectory", "");
  if (native && (!workspace || existsSync(native))) return native;
  if (workspace) return workspace;
  mkdirSync(defaultWorkspace, { recursive: true });
  return defaultWorkspace;
}

async function workspaceRecord(directory: string) {
  return withFileAccess([join(directory, workspaceFile) + ".mutation"], "write", async () => {
    for (const name of workspaceFiles) {
      const path = join(directory, name);
      const record = await info(path);
      if (!record) continue;
      if (!record.isFile() || record.size > 65536 || relative(path, await realpath(path))) fail("工作空间记录无效，请重新选择完整的工作空间", 422);
      try { return workspaceSchema.parse(JSON.parse(await readFile(path, "utf8"))); }
      catch { fail("工作空间记录无法读取，原文件已保留", 422); }
    }
    // 新标记和旧布局独立，避免已有 data/layout.json 工作区的素材、会话和历史被重定向。
    const record = { zeromuWorkspace: true, schemaVersion: 1, workspaceId: crypto.randomUUID(), name: basename(directory) || "工作空间", createdAt: Date.now() } as const;
    await writeAtomic(join(directory, workspaceFile), JSON.stringify(record, null, 2), { exclusive: true });
    return record;
  });
}

async function readWorkspace(directory: string) {
  const record = await workspaceRecord(directory);
  return { directory, name: record.name, workspaceId: record.workspaceId };
}

export async function hasWorkspaceMarker(directory: string) {
  for (const name of workspaceFiles) if (await info(join(directory, name))) return true;
  return false;
}

export async function resolveSelectedWorkspace(req: Request) {
  const selected = selectedWorkspace();
  const directory = await resolveWorkspace(req, selected);
  if (relative(selected, directory)) fail("工作空间目录不能通过符号链接访问，请选择实际文件夹", 403);
  return readWorkspace(directory);
}

function saveWorkspaceSelection(directory: string) {
  const previousNative = conf.get("nativeCanvasDirectory", "");
  const previousWorkspace = conf.get("workspaceDirectory", "");
  const legacy = [...conf.get("legacyCanvasDirectories", []), previousNative, previousNative && previousWorkspace];
  const legacyCanvasDirectories = [...new Set(legacy.filter(value => value && relative(directory, value)))];
  conf.set({ workspaceDirectory: directory, nativeCanvasDirectory: "", legacyCanvasDirectories });
}

export async function workspaceState(req: Request) {
  return withFileAccess([canvasStorageMutation], "write", async () => {
    try {
      const workspace = await resolveSelectedWorkspace(req);
      if (conf.get("nativeCanvasDirectory", "")) saveWorkspaceSelection(workspace.directory);
      return { workspace, issues: [] };
    } catch (cause) {
      if ((cause as { status?: number }).status === 403) throw cause;
      return { workspace: null, issues: [cause instanceof Error ? cause.message : "工作空间读取失败"] };
    }
  });
}

export async function selectWorkspace(directory: string) {
  return withFileAccess([canvasStorageMutation], "write", async () => {
    if (await isNativeCanvasDirectory(directory)) fail("请选择存放画布的工作空间目录", 400);
    for (let parent = directory; ; parent = dirname(parent)) {
      if (basename(parent).toLowerCase() === ".canvastrash" || (parent !== directory && await isNativeCanvasDirectory(parent))) {
        fail("请选择存放画布的工作空间目录", 400);
      }
      if (parent === dirname(parent)) break;
    }
    const workspace = await readWorkspace(directory);
    saveWorkspaceSelection(directory);
    return { workspace, issues: [] };
  });
}

// 兼容曾保存的项目索引。新工作空间和画布操作都不更新这份旧索引。
export function registeredCanvasDirectories() {
  const stores = conf.get("settings", {}).stores;
  let raw = stores && typeof stores === "object" ? (stores as Record<string, unknown>)["toonflow.projectList"] : undefined;
  const issues: string[] = [];
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); }
    catch { issues.push("旧画布来源记录无法读取，请重新选择原目录。"); }
  }
  const stored = z.object({ project: z.unknown().optional(), projectList: z.array(z.unknown()).optional(), legacyProjects: z.array(z.unknown()).optional() }).safeParse(raw ?? {});
  const paths = [join(defaultWorkspace, "canvases"), conf.get("workspaceDirectory", ""), conf.get("nativeCanvasDirectory", ""), ...conf.get("legacyCanvasDirectories", [])];
  if (stored.success) {
    for (const value of [stored.data.project, ...(stored.data.projectList ?? []), ...(stored.data.legacyProjects ?? [])]) {
      const entry = legacyDirectorySchema.safeParse(value);
      if (entry.success) paths.push(entry.data.directory);
    }
  } else if (!issues.length) issues.push("旧画布来源记录无法读取，请重新选择原目录。");
  return { directories: [...new Set(paths.filter(isAbsolute))], issues };
}

// 老版本允许平铺 JSON、旧文件夹画布和原版用户整理的子目录，读取兼容供迁入使用。
export async function listCanvasFiles(directory: string) {
  if (await isNativeCanvasDirectory(directory)) return [];
  const version = projectLayoutVersion(directory);
  const folder = projectCanvasFolder(directory);
  const folders = [folder];
  const canvases: { canvasId: string; name: string; updatedAt: number }[] = [];
  for (const current of folders) {
    const entries = await resolveWorkspacePath(directory, current)
      .then(({ path }) => readdir(path, { withFileTypes: true }))
      .catch((cause: NodeJS.ErrnoException) => { if (cause.code === "ENOENT") return []; throw cause; });
    for (const entry of entries) {
      const relativePath = current ? `${current}/${entry.name}` : entry.name;
      const path = join(directory, relativePath);
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || canvasSearchExcluded.has(entry.name.toLowerCase()) || await isNativeCanvasDirectory(path)) continue;
        if (version === toonflowLayoutVersion && !await hasWorkspaceMarker(path)) folders.push(relativePath);
        else if (folder) {
          const canvasId = `${relativePath}/${canvasContentName}`;
          const content = join(directory, canvasId);
          const file = await info(content);
          if (file?.isFile() && await readCanvasHeader(content)) canvases.push({ canvasId, name: entry.name, updatedAt: file.mtimeMs });
        }
      } else if (entry.isFile() && /\.json$/i.test(entry.name) && await readCanvasHeader(path)) {
        if (entry.name === "白模预演.json") {
          // 独立白模页沿用画布数据格式，通过自己的入口读写。
          const scene = z.object({ nodes: z.tuple([z.object({ type: z.literal("remote-trumanMap") })]), edges: z.tuple([]) });
          const document = JSON.parse(await readFile(path, "utf8"));
          if (scene.safeParse(document).success) continue;
        }
        canvases.push({ canvasId: relativePath, name: canvasDisplayName(relativePath), updatedAt: (await lstat(path)).mtimeMs });
      }
    }
  }
  return canvases;
}
