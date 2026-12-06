import { constants, copyFile, createReadStream, lstat, mkdir, readFile, readdir, writeAtomic } from "@toonflow/file";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, relative } from "node:path";
import type { Request } from "express";
import { z } from "zod";
import { resolveWorkspace } from "@/utils/workspace";
import { canvasNameSchema, importCanvasBundle, isNativeCanvasDirectory, publishCanvasMigration } from "./canvases";
import { lockWorkspaceFiles, resolveWorkspacePath } from "./files";
import { canvasContentName, projectPath } from "./projectLayout";
import { listCanvasFiles, selectedWorkspace } from "./projects";

const sourceSchema = z.object({
  toonflowCanvas: z.literal(true),
  nodes: z.array(z.object({ id: z.string(), position: z.object({ x: z.number(), y: z.number() }) }).passthrough()),
  edges: z.array(z.object({ id: z.string(), source: z.string(), target: z.string() }).passthrough()),
  viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number().positive() }).passthrough(),
}).passthrough();
const referenceFields = new Set(["url", "path", "textPath", "modelPath", "filePath", "thumbnailPath", "previewPath", "outputDirectory"]);

function fail(message: string, status = 422): never {
  throw Object.assign(new Error(message), { status });
}

function normalizedPath(path: string) {
  return path.replaceAll("\\", "/");
}

function pathKey(path: string) {
  const normalized = normalizedPath(path);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function migratedId(directory: string, canvasPath: string) {
  const hash = createHash("sha256").update(JSON.stringify(["zeromuCanvasMigration", pathKey(directory), pathKey(canvasPath)])).digest();
  hash[6] = (hash[6] & 15) | 128;
  hash[8] = (hash[8] & 63) | 128;
  return hash.subarray(0, 16).toString("hex").replace(/^(........)(....)(....)(....)(............)$/, "$1-$2-$3-$4-$5");
}

function validPath(path: string) {
  return !isAbsolute(path) && !path.split("/").some(part => !part || part === "." || part === ".." || part.length > 255
    || /[<>:"|?*\x00-\x1f]|[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}

async function existingFile(directory: string, path: string) {
  if (!validPath(path)) fail(`旧画布引用包含不安全的路径：${path}`);
  const { path: actual } = await resolveWorkspacePath(directory, path, true);
  if (relative(join(directory, projectPath(directory, path)), actual)) fail(`旧画布引用经过链接：${path}`);
  const info = await lstat(actual).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT" || cause.code === "ENOTDIR") return null;
    throw cause;
  });
  if (info && !info.isFile() && !info.isDirectory()) fail(`旧画布引用不是普通文件：${path}`);
  return info && { actual, info };
}

async function digestFile(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function canvasReferenceLooksLocal(key: string, value: string) {
  return /^(?:assets|references|media|studioReferences)[\\/]|^canvases[\\/][^/\\]+[\\/]media[\\/]/i.test(value)
    || referenceFields.has(key) && (key === "outputDirectory" || /[\\/]|\.[a-z\d]{1,12}$/i.test(value));
}

function targetAsset(path: string, ownedMedia: string, nodeIds: Set<string>) {
  if (ownedMedia && (pathKey(path) === pathKey(ownedMedia) || pathKey(path).startsWith(`${pathKey(ownedMedia)}/`))) return "media" + path.slice(ownedMedia.length);
  const oldNodeAsset = /^(?:assets|references\/nodes|canvases\/[^/]+\/media|media)\/([^/]+)(.*)$/i.exec(path);
  if (oldNodeAsset && nodeIds.has(oldNodeAsset[1])) return `media/${oldNodeAsset[1]}${oldNodeAsset[2]}`;
  if (/^assets(?:\/|$)/i.test(path)) return path;
  if (/^(?:references|studioReferences)\//i.test(path)) return path;
  return `assets/migrated/${path}`;
}

export async function migrateCanvas(req: Request, selected: string, requestedPath: string) {
  const expectedRoot = selectedWorkspace();
  const directory = await resolveWorkspace(req, selected);
  const normalized = normalizedPath(requestedPath);
  if (!validPath(normalized)) fail("旧画布路径无效", 400);
  if (normalized === canvasContentName && await isNativeCanvasDirectory(directory)) {
    return importCanvasBundle(req, expectedRoot, directory);
  }
  const release = lockWorkspaceFiles([directory]);
  try {
    const legacy = (await listCanvasFiles(directory)).find(item => pathKey(item.canvasId) === pathKey(normalized));
    if (!legacy) fail("找不到要升级的旧画布", 404);
    const source = await existingFile(directory, legacy.canvasId);
    if (!source?.info.isFile()) fail("旧画布正文无法读取");
    const original = await readFile(source.actual);
    const originalHash = createHash("sha256").update(original).digest("hex");
    let document: z.infer<typeof sourceSchema>;
    try { document = sourceSchema.parse(JSON.parse(original.toString("utf8"))); }
    catch { fail("旧画布正文无法解析，原文件已保留"); }
    const nodeIds = new Set(document.nodes.map(node => node.id));
    if (nodeIds.size !== document.nodes.length || [...nodeIds].some(id => !validPath(id) || id.includes("/"))) fail("旧画布包含无效或重复的节点编号");

    const canvasId = migratedId(directory, legacy.canvasId);
    const name = canvasNameSchema.parse(legacy.name.replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, 120) || "未命名画布");
    const oldFolder = /^canvases\/[^/]+\/draftContent\.json$/i.test(legacy.canvasId) ? dirname(legacy.canvasId).replaceAll("\\", "/") : "";
    const ownedMedia = oldFolder ? `${oldFolder}/media` : "";
    const warnings: string[] = [];
    const sessions = await existingFile(directory, ".agent/sessions");
    if (sessions?.info.isDirectory() && (await readdir(sessions.actual)).some(file => file.endsWith(".jsonl"))) {
      warnings.push("旧工作区会话未记录可靠的画布归属，仍保留在原工作区");
    }
    if ((await existingFile(directory, "zeromuProject.json"))?.info.isFile()) {
      warnings.push("旧目录的共享制作记录和快照仍保留在原目录");
    }

    const result = await publishCanvasMigration(req, expectedRoot, canvasId, name, Math.max(0, Math.trunc(source.info.birthtimeMs)), { directory, canvasPath: legacy.canvasId }, async staging => {
      const copies = new Map<string, { source: string; actual: string; target: string }>();
      const folders = new Set<string>();
      const replacements = new Map<string, string>();
      const missing = new Set<string>();

      async function collect(path: string, target: string, includeChildren: boolean, required: boolean) {
        const entry = await existingFile(directory, path);
        if (!entry) {
          if (required) missing.add(path);
          return;
        }
        if (entry.info.isDirectory()) {
          folders.add(target);
          if (!includeChildren) return;
          for (const child of await readdir(entry.actual)) await collect(`${path}/${child}`, `${target}/${child}`, true, true);
        } else {
          copies.set(JSON.stringify([pathKey(path), pathKey(target)]), { source: path, actual: entry.actual, target });
        }
      }

      if (ownedMedia) {
        await collect(ownedMedia, "media", true, false);
        await collect(`${oldFolder}/cover.webp`, "cover.webp", false, false);
      }
      for (const nodeId of nodeIds) {
        await collect(`assets/${nodeId}`, `media/${nodeId}`, true, false);
        await collect(`references/nodes/${nodeId}`, `media/${nodeId}`, true, false);
      }

      const references = new Map<string, boolean>();
      JSON.stringify(document.nodes, (key, value) => {
        if (typeof value === "string" && canvasReferenceLooksLocal(key, value) && !/^(?:https?:|data:)/i.test(value)) {
          references.set(value, (references.get(value) ?? true) && key === "outputDirectory");
        }
        return value;
      });
      for (const [rawPath, outputDirectory] of references) {
        const path = normalizedPath(rawPath);
        if (!validPath(path) || path.startsWith(".") || path === legacy.canvasId) fail(`旧画布引用包含不安全的路径：${rawPath}`);
        const sourcePath = ownedMedia && path.startsWith("media/") && !await existingFile(directory, path)
          ? `${oldFolder}/${path}` : path;
        const target = targetAsset(sourcePath, ownedMedia, nodeIds);
        replacements.set(rawPath, target);
        if (outputDirectory && !await existingFile(directory, sourcePath)) folders.add(target);
        else await collect(sourcePath, target, !outputDirectory, true);
      }
      if (missing.size) fail(`旧画布缺少素材，原文件已保留：${[...missing].slice(0, 20).join("、")}${missing.size > 20 ? ` 等 ${missing.size} 项` : ""}`);

      for (const folder of folders) await mkdir(join(staging, folder), { recursive: true });
      const copied = new Map<string, string>();
      const restoreFiles: { source: string; target: string; sha256: string }[] = [];
      for (const file of copies.values()) {
        const target = join(staging, file.target);
        const key = pathKey(file.target);
        const existing = copied.get(key);
        if (!existing) {
          await mkdir(dirname(target), { recursive: true });
          await copyFile(file.actual, target, constants.COPYFILE_EXCL);
        }
        const sha256 = existing ?? await digestFile(target);
        if (sha256 !== await digestFile(file.actual)) fail(`无法完整复制素材或多份素材占用同一路径：${file.source}`, 409);
        copied.set(key, sha256);
        restoreFiles.push({ source: file.source, target: file.target, sha256 });
      }
      if (originalHash !== await digestFile(source.actual)) fail("升级期间旧画布发生变化，请先保存后重试", 409);

      const nodes = JSON.parse(JSON.stringify(document.nodes, (key, value) => typeof value === "string" && canvasReferenceLooksLocal(key, value) ? replacements.get(value) ?? value : value));
      const backup = join(staging, "migrationBackup");
      await mkdir(backup);
      await writeAtomic(join(backup, "originalCanvas.json"), original, { exclusive: true });
      if (originalHash !== await digestFile(join(backup, "originalCanvas.json"))) fail("旧画布备份校验失败");
      await writeAtomic(join(backup, "restore.json"), JSON.stringify({ schemaVersion: 1, canvasPath: legacy.canvasId, canvasSha256: originalHash, files: restoreFiles }, null, 2), { exclusive: true });
      await writeAtomic(join(staging, canvasContentName), JSON.stringify({ ...document, nodes }), { exclusive: true });
    });
    return { ...result, warnings };
  } finally { release(); }
}
