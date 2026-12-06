import { lstat, open, readFile, realpath, unlink, writeAtomic } from '@toonflow/file';
import { createHash } from "node:crypto";
import { resolveWorkspacePath } from "@/utils/workspace/files";

export type AssetMetadata = { title: string; description: string; category: string; tags: string[]; source: string };

async function isSceneAsset(path: string, content: string | undefined) {
  if (!/\.json$/i.test(path)) return false;
  if (content === undefined) {
    // 场景包清单的格式标记写在文件开头，列表只读取文件头，打开预览时再完整校验。
    const file = await open(path, "r");
    try {
      const header = Buffer.alloc(4096);
      const { bytesRead } = await file.read(header, 0, header.length, 0);
      content = header.toString("utf8", 0, bytesRead);
    } finally { await file.close(); }
  }
  return /^\s*\{\s*"toonflowPrevisScene"\s*:\s*true\s*,\s*"version"\s*:\s*1\s*,\s*"scene"\s*:\s*\{/.test(content);
}

export async function assetDetails(path: string, metadata?: AssetMetadata) {
  const info = await lstat(path);
  const content = /\.(txt|md|markdown|csv|json)$/i.test(path) && info.size <= 262144 ? await readFile(path, "utf8") : undefined;
  const revision = createHash("sha256").update(JSON.stringify([info.size, info.mtimeMs, content, metadata])).digest("hex");
  const scene = await isSceneAsset(path, content);
  return { size: info.size, modifiedAt: info.mtime.toISOString(), revision, ...(scene ? { kind: "scene" as const } : { content }) };
}
export async function metadataFile(workspace: string) {
  return (await resolveWorkspacePath(await realpath(workspace), "library/metadata.json")).path;
}
export const metadataKey = (path: string) => {
  const key = path.replaceAll('\\', '/').replace(/^\.\//, '');
  return process.platform === 'win32' ? key.toLowerCase() : key;
};
async function readMetadataSource(path: string) {
  return readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
}
function parseMetadata(source: string | undefined): Record<string, AssetMetadata> {
  const data = source === undefined ? {} : JSON.parse(source);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw Object.assign(new Error("素材资料格式无效，请保留原文件并修复后重试"), { status: 422 });
  }
  return Object.assign(Object.create(null), data);
}
export async function readMetadata(path: string) {
  return parseMetadata(await readMetadataSource(path));
}
let pending: Promise<unknown> = Promise.resolve();
export function updateMetadata(update: (data: Record<string, AssetMetadata>) => void, path: string, commit?: () => Promise<void>) {
  const operation = pending.catch(() => {}).then(async () => {
    const source = await readMetadataSource(path);
    const data = parseMetadata(source);
    const before = JSON.stringify(data);
    update(data);
    const after = JSON.stringify(data);
    if (after === before) return commit?.();
    // ACT: 先写资料再改动原件；原件操作失败时恢复资料。两份文件不提供断电级事务。
    await writeAtomic(path, after);
    try { await commit?.(); }
    catch (error) {
      try {
        if (source === undefined) await unlink(path);
        else await writeAtomic(path, source);
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], "素材操作失败且无法恢复资料，请核对素材库后再试");
      }
      throw error;
    }
  });
  pending = operation;
  return operation;
}
export function relocateMetadata(file: string, path: string, target: string | undefined, commit: () => Promise<void>) {
  path = metadataKey(path);
  target = target === undefined ? undefined : metadataKey(target);
  return updateMetadata(data => {
    if (path === target) return;
    for (const key of Object.keys(data)) {
      if (key !== path && !key.startsWith(path + '/')) continue;
      const value = data[key]!;
      delete data[key];
      if (target !== undefined) data[target + key.slice(path.length)] = value;
    }
  }, file, commit);
}
