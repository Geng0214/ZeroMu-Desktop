import { lstat, open } from "@toonflow/file";
import { join, relative } from "node:path";
import type { Request } from "express";
import { z } from "zod";
import { readCanvas } from "@/agent/mentionFiles";
import { mentionNodeName, mentionRecord, type MentionCanvasNode } from "@/agent/mentionSources";
import { listActiveCanvases } from "@/utils/workspace/canvases";
import { resolveWorkspacePath } from "@/utils/workspace/files";
import { canvasContentName, projectPath } from "@/utils/workspace/projectLayout";

export const canvasTextNodeId = z.string().min(1).max(255).refine(value =>
  value !== "." && value !== ".." && !/[\\/<>:"|?*\x00-\x1f]/.test(value));
const textLimit = 100 * 1024 * 1024;
const previewLimit = 256 * 1024;
const listExcerptLimit = 2048;
const listExcerptBudget = 256 * 1024;

type CanvasText = { content: string; size: number; modifiedAt?: string; path?: string };
type CanvasTextEntry = {
  canvasId: string; nodeId: string; canvasName: string; name: string; size: number; modifiedAt?: string; content?: string;
};

function fail(message: string, status: number): never {
  throw Object.assign(new Error(message), { status });
}

function isoTime(timestamp: number) {
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

async function readTextNodes(directory: string) {
  const { nodes, byId } = await readCanvas(directory, canvasContentName);
  if (nodes.length === byId.size) return byId;
  const unique = new Map(byId);
  const seen = new Set<string>();
  for (const node of nodes) {
    if (seen.has(node.id)) unique.delete(node.id);
    else seen.add(node.id);
  }
  return unique;
}

function inlineText(value: string, modifiedAt: string | undefined, limit?: number): CanvasText | null {
  if (!value.trim()) return null;
  const size = Buffer.byteLength(value);
  if (size > textLimit) fail("文本正文超过 100 MB", 413);
  const content = limit !== undefined && size > limit
    ? new TextDecoder().decode(Buffer.from(value.slice(0, limit)).subarray(0, limit), { stream: true })
    : value;
  return { content, size, modifiedAt };
}

async function savedText(directory: string, nodeId: string, storedPath: string, limit = 0): Promise<CanvasText | null> {
  const path = storedPath.replaceAll("\\", "/");
  const ownPaths = [`media/${nodeId}/content.md`, `assets/${nodeId}/content.md`, `references/nodes/${nodeId}/content.md`];
  if (!ownPaths.includes(path) && !/^(?:assets\/production|references\/versions)\/[a-f0-9-]{36}\/reference\d+\.md$/i.test(path)) {
    fail("文本来源路径无效", 422);
  }
  const { path: resolved } = await resolveWorkspacePath(directory, path);
  if (relative(join(directory, projectPath(directory, path)), resolved)) fail("文本正文不能通过链接读取", 403);
  if (!(await lstat(resolved)).isFile()) fail("文本正文不是普通文件", 422);
  const handle = await open(resolved, "r");
  try {
    const info = await handle.stat();
    if (!info.isFile()) fail("文本正文不是普通文件", 422);
    if (info.size > textLimit) fail("文本正文超过 100 MB", 413);
    if (!info.size) return null;
    const buffer = Buffer.allocUnsafe(Math.min(info.size, 64 * 1024));
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const previewSize = Math.min(info.size, limit);
    let content = "";
    let position = 0;
    let nonempty = false;
    // 正文可能前面有多段空白。只保留有限的预览，但继续扫描到第一个非空字符，避免误筛。
    while (position < info.size && (!nonempty || position < previewSize)) {
      const inPreview = position < previewSize;
      const length = Math.min(buffer.length, (inPreview ? previewSize : info.size) - position);
      const { bytesRead } = await handle.read(buffer, 0, length, position);
      if (!bytesRead) fail("文本正文正在变更，请重新读取", 409);
      position += bytesRead;
      const chunk = decoder.decode(buffer.subarray(0, bytesRead), { stream: position < info.size });
      if (inPreview) content += chunk;
      if (!nonempty && chunk.trim()) nonempty = true;
    }
    return nonempty ? { content, size: info.size, modifiedAt: info.mtime.toISOString(), path: resolved } : null;
  } finally { await handle.close(); }
}

async function nodeText(directory: string, node: MentionCanvasNode, modifiedAt: string | undefined, limit?: number) {
  if (node.type !== "remote-textNode" || !canvasTextNodeId.safeParse(node.id).success || !mentionRecord(node.data)) return null;
  const { textSnapshot, textPath, outputs } = node.data;
  if (typeof textSnapshot === "string") return inlineText(textSnapshot, modifiedAt, limit);
  const output = mentionRecord(outputs) ? outputs.text : undefined;
  let fileError: unknown;
  if (typeof textPath === "string" && textPath) {
    try { return await savedText(directory, node.id, textPath, limit); }
    catch (cause) { fileError = cause; }
  }
  if (mentionRecord(output) && output.dataType === "STRING" && typeof output.value === "string") {
    return inlineText(output.value, modifiedAt, limit);
  }
  if (fileError) throw fileError;
  return null;
}

export async function listCanvasTexts(req: Request, directory: string) {
  const items: CanvasTextEntry[] = [];
  let previewBytes = listExcerptBudget;
  for (const canvas of await listActiveCanvases(req, directory)) {
    const nodes = await readTextNodes(canvas.directory).catch(() => null);
    if (!nodes) continue;
    const modifiedAt = isoTime(canvas.updatedAt);
    for (const [nodeId, node] of nodes) {
      const limit = Math.min(previewBytes, listExcerptLimit);
      const text = await nodeText(canvas.directory, node, modifiedAt, limit).catch(() => null);
      if (!text) continue;
      previewBytes -= Buffer.byteLength(text.content);
      items.push({
        canvasId: canvas.canvasId, nodeId, canvasName: canvas.name, name: mentionNodeName(node),
        size: text.size, modifiedAt: text.modifiedAt, ...(limit ? { content: text.content } : {}),
      });
    }
  }
  return items;
}

export async function readCanvasText(req: Request, directory: string, canvasId: string, nodeId: string, preview: boolean) {
  const canvas = (await listActiveCanvases(req, directory)).find(item => item.canvasId.toLowerCase() === canvasId.toLowerCase());
  if (!canvas) fail("画布已移除或不在当前工作空间", 404);
  const node = (await readTextNodes(canvas.directory)).get(nodeId);
  if (!node) fail("文本节点已移除", 404);
  const text = await nodeText(canvas.directory, node, isoTime(canvas.updatedAt), preview ? previewLimit : undefined);
  if (!text) fail("文本节点暂无正文", 404);
  return { ...text, name: mentionNodeName(node), truncated: preview && text.size > previewLimit };
}
