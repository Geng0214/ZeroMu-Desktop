import { canvasContentName, projectLayoutVersion, toonflowLayoutVersion } from "@/utils/workspace/projectLayout";
import { createHash } from "node:crypto";
import { z } from "zod";
import { readProjectFile, stableId } from "./index";
import { previsSnapshotSchema, relativePathSchema, type AssetVersion } from "./schema";

const digest = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const identifier = z.string().min(1).max(160);
const anchorIdentifier = z.string().min(1).max(256);
const seconds = z.number().finite().min(0).max(86400);
const segment = z.looseObject({ id: identifier, start: seconds, end: seconds, front: z.number().int().min(0).max(1000000).optional(),
  frame: z.looseObject({ focalLength: z.number().finite().min(12).max(200) }),
}).refine(shot => shot.end > shot.start, "白模镜头段时间范围无效");
const camera = z.looseObject({ id: identifier, name: z.string().min(1).max(160), enabled: z.boolean().optional(), legacyRole: z.enum(["anchor", "motion"]).optional(), legacyAnchorId: anchorIdentifier.optional(), shots: z.array(segment).max(64).optional() })
  .refine(value => new Set(value.shots?.map(shot => shot.id)).size === (value.shots?.length ?? 0), "白模镜头段编号重复");
const legacyAnchors = z.array(z.object({ id: z.string().min(1) })).max(1000);
const previsDocumentSchema = z.looseObject({
  version: z.literal(1),
  objects: z.array(z.looseObject({ asset: z.looseObject({
    kind: z.enum(["primitive", "model"]), path: relativePathSchema.optional(), url: z.string().optional(), sha256: z.string().optional(),
    kiln: z.looseObject({ glbSha256: z.string() }).optional(),
  }) })),
  cameras: z.array(camera).max(125).refine(value => new Set(value.map(item => item.id)).size === value.length, "白模机位编号重复").optional(),
  film: z.looseObject({ format: z.enum(["16:9", "2.39:1", "1.85:1", "4:3", "9:16", "1:1"]).optional() }).optional(),
  time: z.looseObject({ date: z.string(), hour: z.number(), paused: z.boolean() }).optional(),
  life: z.looseObject({ enabled: z.boolean().optional(), time: z.number().optional() }).optional(),
});
type PrevisDocument = z.infer<typeof previsDocumentSchema>;
type PrevisInterval = { start: number; end: number };
type PrevisSegment = { anchorId: string; cameraId: string; segmentId: string; name: string; focalLength: number; intervals: PrevisInterval[] };

function fail(message: string, status = 422): never {
  throw Object.assign(new Error(message), { status });
}

function canvasMediaDirectory(directory: string, canvasId: string) {
  const path = canvasId.replaceAll("\\", "/");
  if (path === canvasContentName) return "media/";
  if (path.endsWith(`/${canvasContentName}`) && projectLayoutVersion(directory) !== toonflowLayoutVersion) return `${path.slice(0, -canvasContentName.length)}media/`;
  return undefined;
}

export function directorNodeFilePaths(directory: string, canvasId: string, nodeId: string, fileName: "scene.json" | "model.json") {
  if (nodeId.includes("/") || nodeId.includes("\\") || !relativePathSchema.safeParse(nodeId).success) fail("节点编号不能作为场景目录", 400);
  const media = canvasMediaDirectory(directory, canvasId);
  return [`assets/${nodeId}/${fileName}`, ...(media ? [`${media}${nodeId}/${fileName}`] : [])];
}

function parsePrevisDocument(value: unknown) {
  const result = previsDocumentSchema.safeParse(value);
  if (!result.success) fail("白模场景或镜头段无法读取，请在白模编辑器保存后重试");
  return result.data;
}

function previsRenderHash(document: PrevisDocument, modelHashes: string[]) {
  const { view, time, life, ...scene } = document;
  if (!time) return digest(JSON.stringify([scene, life, modelHashes]));
  const { date, hour, paused, ...clock } = time;
  const dayStart = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(dayStart) || !life?.enabled || life.time === undefined) {
    return digest(JSON.stringify([scene, life, { date, hour, ...clock }, modelHashes]));
  }
  const { time: playhead, ...performance } = life;
  // ACT: 演绎定位同时更新世界时钟和播放头，原点保持不变。手动调整场景日夜仍会改变原点。
  const origin = Math.round(dayStart + hour * 3600000 - playhead * 1000);
  return digest(JSON.stringify([scene, performance, { origin, ...clock }, modelHashes]));
}

export async function readFrozenPrevisRenderHash(directory: string, version: AssetVersion) {
  const [scene, ...models] = version.files;
  if (scene?.mimeType !== "application/json") return;
  const bytes = await readProjectFile(directory, scene.path);
  if (digest(bytes) !== scene.hash) return;
  return previsRenderHash(parsePrevisDocument(JSON.parse(bytes.toString("utf8"))), models.map(model => model.hash));
}

function getPrevisSegments(document: PrevisDocument, legacyAnchorIds: Set<string>) {
  const segments = (document.cameras ?? []).flatMap(camera => (camera.shots ?? []).map(shot => {
    // ACT: 旧机位可以独立截取完整镜头段，同时沿用原编号连接现有制作镜头。
    const isolated = camera.legacyRole === "anchor" && shot.id === "legacyAnchor";
    const originalId = camera.legacyAnchorId ?? camera.id;
    const anchorId = isolated && legacyAnchorIds.delete(originalId) ? originalId : stableId(JSON.stringify(["previs", camera.id, shot.id]));
    const target: PrevisSegment = { anchorId, cameraId: camera.id, segmentId: shot.id,
      name: camera.name, focalLength: shot.frame.focalLength, intervals: isolated ? [{ start: shot.start, end: shot.end }] : [] };
    return { camera, shot, target, isolated };
  }));
  const times = [...new Set(segments.flatMap(({ shot }) => [shot.start, shot.end]))].sort((a, b) => a - b);
  // ACT: 与白模成片按 front、开始时间和机位顺序取胜相同。按镜头段收集连续上画区间，插切两侧不会跨越别的机位合成一段。
  const ranked = segments.filter(item => item.camera.enabled !== false)
    .sort((a, b) => (b.shot.front ?? 0) - (a.shot.front ?? 0) || b.shot.start - a.shot.start);
  for (const [index, start] of times.entries()) {
    const end = times[index + 1];
    if (end === undefined) break;
    const winner = ranked.find(({ shot }) => shot.start <= start && shot.end > start);
    if (!winner || winner.isolated) continue;
    const intervals = winner.target.intervals;
    const last = intervals.at(-1);
    if (last?.end === start) last.end = end;
    else intervals.push({ start, end });
  }
  return segments.map(item => item.target);
}

export async function readPrevisDirector(directory: string, canvasId: string, node: { id: string; type: string; data: Record<string, unknown> }) {
  const expectedPaths = directorNodeFilePaths(directory, canvasId, node.id, "scene.json");
  const path = node.data.trumanMapPath ?? expectedPaths[0]!;
  if (typeof path !== "string" || !expectedPaths.includes(path)) fail("白模场景文件路径无效");
  const bytes = await readProjectFile(directory, path).catch((error: NodeJS.ErrnoException) => {
    if (node.data.trumanMapPath === undefined && error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!bytes) return { files: [], fileHashes: [], sceneHash: "", renderHash: "", aspect: "16:9" as const, targets: [] };
  const document = parsePrevisDocument(JSON.parse(bytes.toString("utf8")));
  const files = [{ path, mimeType: "application/json" }];
  const hashes = new Map<string, string>();
  const mediaPath = canvasMediaDirectory(directory, canvasId);
  for (const { asset } of document.objects) {
    if (asset.url && !asset.path) fail("请先在白模编辑器将在线模型保存到工作区，再制作固定参考");
    if (!asset.path) continue;
    const source = asset.path.replaceAll("\\", "/");
    if (asset.kind !== "model" || !/\.glb$/i.test(source) || source.includes("%") || !(source.startsWith("assets/")
      || source.startsWith("references/nodes/") || !!mediaPath && source.startsWith(mediaPath))) fail("白模模型文件路径无效");
    let modelHash = hashes.get(source);
    if (!modelHash) {
      const model = await readProjectFile(directory, source);
      if (model.byteLength < 20 || model.toString("ascii", 0, 4) !== "glTF" || model.readUInt32LE(4) !== 2 || model.readUInt32LE(8) !== model.byteLength) fail("白模场景引用的不是有效 GLB 模型");
      modelHash = digest(model);
      hashes.set(source, modelHash);
      files.push({ path: source, mimeType: "model/gltf-binary" });
    }
    if (asset.sha256 && asset.sha256 !== modelHash || asset.kiln && asset.kiln.glbSha256 !== modelHash) fail("白模场景模型与原始摘要不一致，请恢复模型后重试", 409);
  }
  const fileHashes = [digest(bytes), ...hashes.values()];
  const sceneHash = digest(JSON.stringify(["previs", fileHashes]));
  const originals = node.type === "remote-director3dNode" ? legacyAnchors.safeParse(node.data.anchors).data : undefined;
  const legacyAnchorIds = new Set(originals?.map(anchor => anchor.id));
  const targets = getPrevisSegments(document, legacyAnchorIds).map(({ intervals, ...target }) => ({ ...target, intervals: intervals.map(interval => ({
    ...interval, stateHash: digest(JSON.stringify([sceneHash, target.anchorId, interval.start, interval.end])),
  })) }));
  return { files, fileHashes, sceneHash, renderHash: previsRenderHash(document, fileHashes.slice(1)), aspect: document.film?.format ?? "16:9", targets };
}

export function stateForPrevis(value: Awaited<ReturnType<typeof readPrevisDirector>>, anchorId: string, interval?: PrevisInterval) {
  const target = value.targets.find(item => item.anchorId === anchorId);
  if (!target) fail("白模镜头段已失效，请重新选择", 404);
  const selected = interval && target.intervals.find(item => item.start === interval.start && item.end === interval.end);
  if (!selected) fail("白模镜头的连续上画区间已变化，请重新选择", 409);
  const { start, end, stateHash } = selected;
  const snapshot = previsSnapshotSchema.parse({ cameraId: target.cameraId, segmentId: target.segmentId, start, end,
    time: start + (end - start) / 2, aspect: value.aspect, focalLength: target.focalLength });
  return { name: target.name, stateHash, snapshot };
}

export function frozenPrevisDocument(value: unknown, version: AssetVersion) {
  const document = parsePrevisDocument(value);
  const models = new Map<string, string>();
  for (const { asset } of document.objects) {
    if (!asset.path) continue;
    const original = asset.path.replaceAll("\\", "/");
    let frozen = models.get(original);
    if (!frozen) {
      const file = version.files[models.size + 1];
      if (file?.mimeType !== "model/gltf-binary") fail("固定白模场景缺少引用模型");
      models.set(original, frozen = file.path);
    }
    asset.path = frozen;
  }
  if (version.files.length !== models.size + 1) fail("固定白模场景的模型清单不匹配");
  return document;
}
