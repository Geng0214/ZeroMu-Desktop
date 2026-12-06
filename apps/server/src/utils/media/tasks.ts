import { createReadStream, mkdir, readdir, readFile, writeAtomic, lstat, unlink, watch, withFileAccess, type Stats } from "@toonflow/file";
import { createHash } from "node:crypto";
import { basename, dirname, extname, join, posix, relative } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { setTimeout } from "node:timers/promises";
import { z } from "zod";
import type { GeneratedMedia, MediaGenerationRequest, MediaTaskRecord, MediaTaskSource } from "@toonflow/tools-scaffold/runtime";
import { canvasContentName, hasProjectLayout, projectPath } from "@/utils/workspace/projectLayout";
import { assertNativeCanvasIdentity, getNativeCanvasLocation } from "@/utils/workspace/canvases";
import conf from "@/utils/conf";
import { currentProviderRevision, effectiveMediaRequest, generateMedia, isGeneratingMedia, maxMediaSize, mediaExtensions } from "@/utils/media/generation";
import { lockWorkspaceFiles, resolveWorkspacePath } from "@/utils/workspace/files";
import { redactCredentialText } from "@/utils/media/credentialText";
import { getMediaProviderApiKey } from "@/utils/media/provider";
import { readProject } from "@/utils/production/format";
import { directorTaskSource } from "@/utils/production/director";
import { backgroundRemovalTaskSource } from "@/utils/production/backgroundRemoval";
import type { MediaCostQuote, MediaMoney } from "@toonflow/providers/mediaCosts";
import { assertCurrentQuote, assertMediaBudget, costAdmissionPath, newTaskCost, quoteMediaCost, readCostPolicy, summarizeMediaCosts, taskCostSchema, usageSchema } from "@/utils/media/costs";

type MediaTask = Omit<MediaTaskRecord, "canResume" | "canCancel" | "providerTaskId"> & {
  nativeCanvas?: { canvasId: string; identity: string };
  input?: MediaGenerationRequest;
  sourceInput?: MediaTaskSource;
  checkpoints: Record<string, { complete: boolean; value?: unknown }>;
  providerRevision?: string; assets?: MediaAsset[]; saved: Record<string, GeneratedMedia>; results: GeneratedMedia[];
};
type PreparedTask = { request: MediaGenerationRequest; providerRevision: string; quote?: MediaCostQuote; shotReferenceVersions?: MediaTaskSource["shotReferenceVersions"] };
const running = new Map<string, Promise<void>>();
const queued = new Map<string, MediaTask>();
const channelActive = new Map<string, number>();
// ACT: 记录失败原因时把本渠道的密钥一起交给遮盖函数——供应商有时会在错误正文里回显凭据，
// 这段文本会写进任务记录并在任务中心显示。读密钥失败不能反过来吃掉原始错误，所以静默返回空串。
function readProviderKey(id: string) {
  try { return getMediaProviderApiKey(id); }
  catch { return ""; }
}
export const sourceSchema = z.strictObject({
  kind: z.enum(["studio", "node", "agent", "legacy", "batch"]),
  batchId: z.uuid().optional(), batchItemId: z.uuid().optional(),
  projectId: z.uuid().optional(),
  canvasId: z.string().min(1).max(2048).optional(), nodeId: z.string().min(1).max(256).optional(),
  shotId: z.string().min(1).max(256).optional(), toolCallId: z.string().min(1).max(256).optional(),
  directorShotId: z.uuid().optional(),
  imageEdit: z.strictObject({ contextId: z.uuid(), sourceCandidateId: z.uuid() }).optional(),
  referenceVersions: z.array(z.strictObject({ assetId: z.uuid(), versionId: z.uuid(), role: z.string().max(200).optional() })).max(100).optional(),
  shotReferenceVersions: z.array(z.strictObject({ assetId: z.uuid(), versionId: z.uuid(), role: z.string().max(200).optional() })).max(100).optional(),
});
const activeStatuses = new Set(["queued", "submitting", "running", "downloading"]);
const taskSchema = z.object({
  cost: taskCostSchema.optional(),
  id: z.uuid(), directory: z.string().min(1), mediaType: z.enum(["image", "video", "audio"]),
  nativeCanvas: z.object({ canvasId: z.uuid(), identity: z.string().min(1) }).optional(),
  request: z.object({ providerId: z.string(), modelId: z.string(), prompt: z.string() }).passthrough(),
  input: z.object({ providerId: z.string(), modelId: z.string(), prompt: z.string() }).passthrough().optional(),
  createdAt: z.number().finite(), updatedAt: z.number().finite().optional(), source: sourceSchema.optional(),
  sourceInput: sourceSchema.optional(),
  status: z.enum(["queued", "submitting", "running", "downloading", "unknown", "completed", "partial", "failed", "cancelled"]),
  phase: z.enum(["validation", "submission", "generation", "download"]).optional(),
  error: z.string().optional(), providerRevision: z.string().optional(),
  assets: z.array(z.object({ type: z.enum(["url", "base64"]), mediaType: z.enum(["image", "video", "audio"]) }).passthrough()).optional(),
  checkpoints: z.record(z.string(), z.object({ complete: z.boolean(), value: z.unknown().optional() })),
  saved: z.record(z.string(), z.object({ path: z.string(), mimeType: z.string(), mediaType: z.enum(["image", "video", "audio"]) }).passthrough()),
  results: z.array(z.object({ path: z.string(), mimeType: z.string(), mediaType: z.enum(["image", "video", "audio"]) }).passthrough()),
}).passthrough();
type TaskOwner = { canvasId?: string; identity?: string; projectId?: string };
const taskIndex = new Map<string, { directory: string; nativeCanvas?: MediaTask["nativeCanvas"]; providerRevision?: string; task: ReturnType<typeof view> }>();
const workspaceTaskIds = new Map<string, Set<string>>();
let indexing: Promise<void> | undefined;
const invalidTasks = new Set<string>();
const collections = new Map<string, Promise<void>>();
const taskDirectory = () => join(dirname(conf.path), "mediaTasks");
const taskPath = (id: string) => join(taskDirectory(), `${id}.json`);
const canvasHistory = "history/tasks";
async function taskOwner(directory: string): Promise<TaskOwner> {
  return await getNativeCanvasLocation(directory) ?? { projectId: (await readProject(directory))?.projectId };
}
function belongsTo(nativeCanvas: MediaTask["nativeCanvas"], projectId: string | undefined, owner: TaskOwner) {
  return nativeCanvas?.canvasId === owner.canvasId && nativeCanvas?.identity === owner.identity && (!projectId || projectId === owner.projectId);
}
function indexTask(task: MediaTask) {
  const previous = taskIndex.get(task.id);
  if (previous && previous.directory !== task.directory) workspaceTaskIds.get(previous.directory)?.delete(task.id);
  let ids = workspaceTaskIds.get(task.directory);
  if (!ids) workspaceTaskIds.set(task.directory, ids = new Set());
  ids.add(task.id);
  taskIndex.set(task.id, { directory: task.directory, nativeCanvas: task.nativeCanvas, providerRevision: task.providerRevision, task: { ...view(task), status: task.status, error: task.error } });
}
async function writeTask(task: MediaTask) {
  task.updatedAt = Date.now();
  await writeAtomic(taskPath(task.id), JSON.stringify(task), { mode: 0o600 });
  if (task.nativeCanvas) await saveTaskArchive(task);
  indexTask(task);
  if (!task.nativeCanvas) await saveTaskArchive(task);
}
async function saveTaskArchive(task: MediaTask) {
  if (task.nativeCanvas) {
    const { canvasId: archiveCanvasId, identity } = task.nativeCanvas;
    try {
      await assertNativeCanvasIdentity(task.directory, archiveCanvasId, identity);
      const { path } = await resolveWorkspacePath(task.directory, `${canvasHistory}/${task.id}.json`, true);
      await mkdir(dirname(path), { recursive: true });
      const { id, createdAt, updatedAt, mediaType, phase, status, results } = view(task);
      const { kind, nodeId, canvasId } = task.source;
      const { providerId, modelId } = task.request;
      // ACT: 可移动摘要仅保存列表与结果所需字段，调度数据、提示词和渠道回执留在应用目录。
      const snapshot = { id, createdAt, updatedAt, mediaType, phase, status, archiveCanvasId, archived: true,
        source: { kind, nodeId, canvasId }, request: { providerId, modelId, prompt: "" },
        results: results.map(({ path, mimeType, mediaType, contentHash }) => ({ path, mimeType, mediaType, contentHash })) };
      await assertNativeCanvasIdentity(task.directory, archiveCanvasId, identity);
      await writeAtomic(path, JSON.stringify(snapshot), { mode: 0o600 });
    } catch (cause) {
      if ((cause as { status?: number }).status !== 409) console.warn("画布任务历史摘要保存失败", { id: task.id, code: (cause as NodeJS.ErrnoException).code });
    }
    return;
  }
  if (hasProjectLayout(task.directory) && task.source.projectId) {
    const path = await resolveWorkspacePath(task.directory, projectPath(task.directory, `productionTasks/${task.id}.json`), true);
    await mkdir(dirname(path.path), { recursive: true });
    const { directory: _directory, ...record } = view(task);
    const snapshot = { ...record, archived: true, archiveProjectId: task.source.projectId };
    await writeAtomic(path.path, JSON.stringify(snapshot), { mode: 0o600 });
  }
}
function interruption(task: Pick<MediaTaskRecord, "id" | "status" | "canResume" | "error">) {
  if (!activeStatuses.has(task.status) || running.has(task.id) || queued.get(task.id)?.status === "queued") return { status: task.status, error: task.error };
  if (task.status === "queued") return { status: "interrupted" as const, error: "服务已重启，此任务尚未提交。可继续排队或取消排队。" };
  return { status: task.canResume ? "interrupted" as const : "unknown" as const, error: task.canResume
    ? "服务已重启，可继续查询原任务或取回结果。" : "服务已重启，提交结果尚未确认。请到渠道核对结果，避免重复生成。" };
}
function view(task: MediaTask): MediaTaskRecord {
  const collectionPending = !!task.collectionPending && (running.has(task.id) || collections.has(task.id));
  const collectionError = task.collectionError || (task.collectionPending && !collectionPending ? "服务已重启，结果已保存，可重新登记镜头候选" : undefined);
  const canResume = task.status === "queued" || !["completed", "cancelled"].includes(task.status) && (task.assets ? Object.keys(task.saved).length < task.assets.length
    : Object.values(task.checkpoints).some(item => item.complete) && !Object.values(task.checkpoints).some(item => !item.complete));
  const submission = task.checkpoints.videoSubmission?.value ?? Object.entries(task.checkpoints).find(([key, item]) => key.includes("Submission") && item.complete)?.[1].value;
  const source = submission && typeof submission === "object" ? submission as Record<string, unknown> : {};
  const nested = source.data && typeof source.data === "object" && !Array.isArray(source.data) ? source.data as Record<string, unknown> : {};
  const providerTaskId = typeof submission === "string" ? submission : [source.video_id, nested.video_id, source.id, source.task_id, source.requestId, nested.id, nested.task_id]
    .find(value => typeof value === "string" && value.trim());
  return { id: task.id, directory: task.directory, source: task.source ?? { kind: "studio" },
    providerTaskId: typeof providerTaskId === "string" ? providerTaskId : undefined, mediaType: task.mediaType,
    request: task.request, createdAt: task.createdAt, updatedAt: task.updatedAt ?? task.createdAt, results: task.results,
    phase: task.phase ?? "generation", cost: task.cost, collectionError, collectionPending, canResume, canCancel: task.status === "queued" && !task.cost?.submittedAt && !Object.keys(task.checkpoints).length, ...interruption({ ...task, canResume }) };
}
async function readTask(id: string, directory?: string, owner?: TaskOwner) {
  const task = JSON.parse(await readFile(taskPath(id), "utf8")) as MediaTask;
  if (!taskSchema.safeParse(task).success || task.id !== id) throw Object.assign(new Error(`任务记录 ${id}.json 损坏，请先备份并检查该文件`), { status: 422 });
  if (directory !== undefined && task.directory !== directory) throw Object.assign(new Error("任务不属于当前工作空间"), { status: 403 });
  if (directory !== undefined && !belongsTo(task.nativeCanvas, task.source?.projectId, owner ?? await taskOwner(directory))) throw Object.assign(new Error("任务不属于当前画布或工作空间"), { status: 403 });
  task.source ??= { kind: "studio" };
  task.updatedAt ??= task.createdAt;
  task.phase ??= "generation";
  return task;
}
function execute(task: MediaTask) {
  if (running.has(task.id)) return;
  task.status = task.assets ? "downloading" : "running"; task.phase = task.assets ? "download" : "validation"; task.error = undefined;
  indexTask(task);
  const promise = (async () => {
    try {
      await writeTask(task);
      task.results = await generateMedia(task.directory, task.mediaType, task.request, undefined, {
        assets: task.assets, saved: task.saved, canvas: task.nativeCanvas,
        // 已确认提交的任务只沿用原请求查询或取回，不用新的能力规则阻断原任务恢复。
        validateCapabilities: !Object.values(task.checkpoints).some(item => item.complete),
        async onGenerating() {
          if (!task.cost?.submittedAt && !Object.keys(task.checkpoints).length) await withFileAccess([costAdmissionPath()], "write", async () => {
            await ensureTaskIndex();
            const policy = await readCostPolicy();
            task.cost ??= newTaskCost({ kind: "unknown", reason: "旧任务没有保存提交时的单价依据" });
            assertCurrentQuote(task.cost.quote, quoteMediaCost(policy, task.mediaType, task.request));
            assertMediaBudget(policy, task.directory, (await indexedCostTasks(task.directory)).filter(item => item.id !== task.id), [view(task)], [...invalidTasks]);
            task.cost.submittedAt = Date.now();
            await writeTask(task);
          });
          task.phase = Object.values(task.checkpoints).some(item => item.complete) ? "generation" : "submission";
          task.status = task.phase === "generation" ? "running" : "submitting";
          await writeTask(task);
        },
        async onProvider(revision) {
          if (task.providerRevision && task.providerRevision !== revision) throw new Error("此任务的渠道配置已变更，请还原渠道配置后继续查询原任务。");
          task.providerRevision = revision; await writeTask(task);
        },
        async onUsage(value) {
          const report = usageSchema.parse(value);
          await withFileAccess([costAdmissionPath()], "write", async () => {
            task.cost ??= newTaskCost({ kind: "unknown", reason: "旧任务没有保存提交时的单价依据" });
            const prior = task.cost.reports.findIndex(item => item.key === report.key);
            if (prior >= 0) task.cost.reports[prior] = { ...report, reportedAt: Date.now() };
            else if (task.cost.reports.length < 100) task.cost.reports.push({ ...report, reportedAt: Date.now() });
            else throw new Error("任务用量回执超过 100 份，请核对供应商账单");
            task.cost.revision++;
            await writeTask(task);
          });
        },
        task: { async run<T>(key: string, submit: () => Promise<T>): Promise<T> {
          const existing = task.checkpoints[key];
          if (existing?.complete) return existing.value as T;
          if (existing) throw new Error("提交响应尚未确认，已停止自动重提以避免重复计费，请在渠道核对任务。");
          task.checkpoints[key] = { complete: false }; await writeTask(task);
          const value = await submit();
          task.checkpoints[key] = { complete: true, value }; task.status = "running"; task.phase = "generation"; await writeTask(task);
          return value;
        } },
        async onAssets(assets) {
          task.status = "downloading"; task.phase = "download";
          task.assets = assets.map(asset => asset.type === "binary" ? { ...asset, type: "base64", data: Buffer.from(asset.data).toString("base64") } : asset);
          await writeTask(task);
        },
        async onSaved(index, item) {
          item.taskId = task.id;
          task.saved[index] = item;
          if (task.assets) task.assets[index] = { type: "url", url: "", mediaType: task.mediaType };
          task.results = Object.values(task.saved); await writeTask(task);
        },
      });
      task.status = task.results.some(item => item.warning) ? "partial" : "completed";
      task.error = task.results.find(item => item.warning)?.warning;
      if (task.assets && Object.keys(task.saved).length === task.assets.length) delete task.assets;
    } catch (cause) {
      task.status = !(cause as { submissionRejected?: boolean })?.submissionRejected && (Object.values(task.checkpoints).some(item => !item.complete) || task.phase === "submission") ? "unknown"
        : Object.keys(task.saved).length ? "partial" : "failed";
      task.error = redactCredentialText(cause instanceof Error ? cause.message : "生成失败", [readProviderKey(task.request.providerId)]);
      task.results = Object.values(task.saved);
    }
    task.collectionPending = !!(task.source.directorShotId || task.source.imageEdit || task.source.kind === "batch") && !!task.source.shotId && !!task.results.length;
    await writeTask(task);
    if (task.collectionPending) await collectDirectorResults(task);
  })();
  running.set(task.id, promise);
  void promise.catch(cause => console.error("保存媒体任务失败", cause)).finally(() => {
    running.delete(task.id);
    const count = (channelActive.get(task.request.providerId) ?? 1) - 1;
    if (count) channelActive.set(task.request.providerId, count); else channelActive.delete(task.request.providerId);
    scheduleQueuedTasks();
  });
}
export function scheduleQueuedTasks() {
  const configs = conf.get("settings", {}).mediaProviderConfigs as Record<string, { maxConcurrentTasks?: unknown }> | undefined;
  for (const task of queued.values()) {
    if (task.status !== "queued") continue;
    const configured = configs?.[task.request.providerId]?.maxConcurrentTasks;
    // ACT: 内置背景模型每次加载一份 CPU 模型，统一队列保留其单进程容量上限。
    const limit = task.request.providerId === "biRefNet" ? 1 : typeof configured === "number" && Number.isInteger(configured) ? Math.min(8, Math.max(1, configured)) : 2;
    const count = channelActive.get(task.request.providerId) ?? 0;
    if (count >= limit) continue;
    queued.delete(task.id);
    channelActive.set(task.request.providerId, count + 1);
    execute(task);
  }
}
export async function startTask(id: string, directory: string, mediaType: MediaTask["mediaType"], request: MediaGenerationRequest, source: MediaTaskSource = { kind: "studio" }, prepared?: PreparedTask) {
  if (!z.uuid().safeParse(id).success) throw Object.assign(new Error("任务编号无效"), { status: 400 });
  source = sourceSchema.parse(source);
  if (source.kind === "batch" && (!prepared || !source.batchId || !source.batchItemId || !source.shotId)) throw Object.assign(new Error("批次任务须通过已确认的批次提交"), { status: 403 });
  return withFileAccess([join(directory, projectPath(directory, "studioReferences")), costAdmissionPath()], "write", async () => {
    const release = lockWorkspaceFiles([join(directory, projectPath(directory, "studioReferences"))]);
    try {
      await mkdir(taskDirectory(), { recursive: true });
      // 已有编号先按原始输入返回；镜头之后归档或改引用不影响原任务的重放。
      const prior = await readTask(id, directory).catch((cause: NodeJS.ErrnoException) => { if (cause.code !== "ENOENT") throw cause; return undefined; });
      if (prior) {
        if (prior.mediaType !== mediaType || !isDeepStrictEqual(prior.input ?? prior.request, request) || !isDeepStrictEqual(prior.sourceInput ?? prior.source, source)) throw Object.assign(new Error("任务编号已用于其他请求"), { status: 409 });
        return view(prior);
      }
      const nativeCanvas = await getNativeCanvasLocation(directory);
      const nativeCanvasId = nativeCanvas?.canvasId;
      const project = nativeCanvasId ? null : await readProject(directory);
      if (!project && !nativeCanvasId) throw Object.assign(new Error("请先打开画布或选择工作空间"), { status: 409 });
      if (nativeCanvasId && source.canvasId && source.canvasId.toLowerCase() !== nativeCanvasId && !(source.kind === "agent" && source.canvasId === canvasContentName)) {
        throw Object.assign(new Error("任务归属的画布已变更，请重新打开画布"), { status: 409 });
      }
      if (nativeCanvasId && await archivedTask(id, directory, { canvasId: nativeCanvasId })) {
        throw Object.assign(new Error("此编号已有历史任务，无法重新提交"), { status: 409 });
      }
      if (source.projectId && source.projectId !== project?.projectId) throw Object.assign(new Error("任务归属的工作空间标识不匹配"), { status: 409 });
      const ownedSource = nativeCanvasId ? { ...source, canvasId: nativeCanvasId } : source;
      const contextualSource = await directorTaskSource(directory, project, await backgroundRemovalTaskSource(directory, project, ownedSource, request), request);
      const shot = contextualSource.shotId ? project?.shots.find(item => item.shotId === contextualSource.shotId && !item.archived)
        : source.canvasId && source.nodeId ? project?.shots.find(item => !item.archived && item.canvasId === source.canvasId && item.nodeId === source.nodeId) : undefined;
      if (contextualSource.shotId && !shot) throw Object.assign(new Error("镜头不存在或已归档，请重新选择目标"), { status: 409 });
      const capture = project?.directorShots.find(item => item.directorShotId === contextualSource.directorShotId);
      const fixedReferences = capture ? [capture.sceneVersionId, capture.referenceVersionId].flatMap(id => { const version = project?.assetVersions.find(version => version.versionId === id); return version ? [{ assetId: version.assetId, versionId: version.versionId, role: "导演生成依据" }] : []; }) : [];
      const shotReferences = shot ? source.kind === "batch" ? source.shotReferenceVersions : prepared?.shotReferenceVersions ?? shot.references : undefined;
      const taskSource = project ? { ...contextualSource, shotReferenceVersions: undefined, projectId: project.projectId, ...(shot ? {
        shotId: shot.shotId, shotReferenceVersions: shotReferences && structuredClone(shotReferences),
        referenceVersions: source.kind === "batch" ? structuredClone(source.referenceVersions ?? []) : [...structuredClone(shotReferences ?? []).filter(reference => !fixedReferences.some(fixed => fixed.assetId === reference.assetId)), ...fixedReferences],
      } : {}) } : { ...contextualSource, shotReferenceVersions: undefined };
      const task: MediaTask = { id, directory, nativeCanvas, mediaType, source: taskSource, sourceInput: source, input: request, request: { ...request }, createdAt: Date.now(), updatedAt: Date.now(), status: "queued", phase: "validation", checkpoints: {}, saved: {}, results: [] };
      try { task.request = prepared ? structuredClone(prepared.request) : await effectiveMediaRequest(mediaType, request); task.providerRevision = prepared?.providerRevision ?? await currentProviderRevision(request.providerId); }
      catch (cause) { task.status = "failed"; task.error = cause instanceof Error ? cause.message : "渠道配置无法读取"; }
      await ensureTaskIndex();
      const policy = await readCostPolicy();
      task.cost = newTaskCost(prepared?.quote ?? quoteMediaCost(policy, mediaType, task.request));
      if (task.status === "queued") try { assertMediaBudget(policy, directory, await indexedCostTasks(directory), [view(task)], [...invalidTasks]); }
      catch (cause) { task.status = "failed"; task.error = cause instanceof Error ? cause.message : "预算校验失败"; }
      try { await writeAtomic(taskPath(id), JSON.stringify(task), { exclusive: true, mode: 0o600 }); }
      catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
        const current = await readTask(id, directory);
        if (current.mediaType !== mediaType || !isDeepStrictEqual(current.input ?? current.request, request) || !isDeepStrictEqual(current.sourceInput ?? current.source, source)) throw Object.assign(new Error("任务编号已用于其他请求"), { status: 409 });
        return view(current);
      }
      indexTask(task);
      await saveTaskArchive(task);
      if (task.status === "queued") { queued.set(id, task); scheduleQueuedTasks(); }
      return view(task);
    } finally { release(); }
  });
}
async function initializeTaskIndex() {
  const files = await readdir(taskDirectory()).catch((cause: NodeJS.ErrnoException) => { if (cause.code === "ENOENT") return []; throw cause; });
  const names = files.filter(file => /^[a-f0-9-]{36}\.json$/i.test(file));
  let next = 0;
  // 限制在八个读取任务，避免启动时串行等待，也避免一次打开整个历史库。
  await Promise.all(Array.from({ length: Math.min(8, names.length) }, async () => {
    while (next < names.length) {
      const file = names[next++]!;
      const id = file.slice(0, -5);
      if (taskIndex.has(id)) continue;
      try {
        const task = await readTask(id);
        if (!taskIndex.has(id)) indexTask(task);
      } catch (cause) {
        if (cause instanceof SyntaxError || (cause as { status?: number }).status === 422 || (cause as NodeJS.ErrnoException).code === "ENOENT") {
          if ((cause as NodeJS.ErrnoException).code !== "ENOENT") invalidTasks.add(file);
          console.warn("已跳过损坏或消失的任务记录", { file });
          continue;
        }
        throw cause;
      }
    }
  }));
}
async function ensureTaskIndex() { indexing ??= initializeTaskIndex().catch(cause => { indexing = undefined; throw cause; }); await indexing; }
async function indexedCostTasks(directory: string) {
  const owner = await taskOwner(directory);
  return [...workspaceTaskIds.get(directory) ?? []].map(id => taskIndex.get(id)!).filter(item => belongsTo(item.nativeCanvas, item.task.source.projectId, owner)).map(item => item.task);
}
export async function projectMediaCosts(directory: string) {
  await ensureTaskIndex();
  const policy = await readCostPolicy();
  return { summary: summarizeMediaCosts(await indexedCostTasks(directory), policy.budgets.find(item => item.directory === directory)), warnings: [...invalidTasks].map(file => `任务记录 ${file} 损坏，预算占用可能不完整`) };
}
export async function checkBatchBudget(directory: string, items: { taskId: string; quote?: MediaCostQuote }[]) {
  return withFileAccess([costAdmissionPath()], "write", async () => {
    await ensureTaskIndex();
    const policy = await readCostPolicy(); const tasks = await indexedCostTasks(directory);
    const pending = items.filter(item => !tasks.some(task => task.id === item.taskId)).map(item => ({ id: item.taskId, cost: newTaskCost(item.quote ?? { kind: "unknown", reason: "旧批次没有保存单价依据" }), status: "queued" as const, phase: "validation" as const, createdAt: Date.now() }));
    if (!pending.length) return;
    assertMediaBudget(policy, directory, tasks, pending, [...invalidTasks]);
  });
}
export async function recordTaskStatement(id: string, directory: string, expectedRevision: number, money: MediaMoney, note: string) {
  return withFileAccess([costAdmissionPath()], "write", async () => {
    if (running.has(id) || queued.has(id)) throw Object.assign(new Error("任务仍在运行或排队，请完成后核对账单"), { status: 409 });
    const task = await readTask(id, directory);
    task.cost ??= newTaskCost({ kind: "unknown", reason: "旧任务没有保存提交时的单价依据" });
    if (task.cost.revision !== expectedRevision) throw Object.assign(new Error("费用回执已变化，请刷新后重试"), { status: 409 });
    if (task.cost.statement) {
      if ((task.cost.statementHistory?.length ?? 0) >= 100) throw Object.assign(new Error("本任务已保留 100 次账单修改，请先导出核对记录"), { status: 409 });
      task.cost.statementHistory = [...task.cost.statementHistory ?? [], task.cost.statement];
    }
    task.cost.statement = { ...money, note, recordedAt: Date.now() }; task.cost.revision++;
    await writeTask(task); return view(task);
  });
}
export async function getTask(id: string, directory: string) {
  if (!z.uuid().safeParse(id).success) throw Object.assign(new Error("任务编号无效"), { status: 400 });
  const owner = await taskOwner(directory);
  const cached = taskIndex.get(id);
  if (cached) {
    if (cached.directory !== directory || !belongsTo(cached.nativeCanvas, cached.task.source.projectId, owner)) {
      const archived = await archivedTask(id, directory, owner);
      if (archived) return archived;
      throw Object.assign(new Error("任务不属于当前画布或工作空间"), { status: 403 });
    }
    return { ...cached.task, ...interruption(cached.task) };
  }
  let task: MediaTask;
  try { task = await readTask(id, directory, owner); }
  catch (error) { const cause = error as NodeJS.ErrnoException & { status?: number }; if (cause.code === "ENOENT" || cause.status === 403) { const archived = await archivedTask(id, directory, owner); if (archived) return archived; } throw error; }
  indexTask(task);
  return view(task);
}
const archivedTaskSchema = z.object({ id: z.uuid(), archiveProjectId: z.uuid(), archived: z.literal(true), mediaType: z.enum(["image", "video", "audio"]), source: sourceSchema, request: taskSchema.shape.request, createdAt: z.number().finite(), updatedAt: z.number().finite(), status: z.enum(["queued", "submitting", "running", "downloading", "unknown", "interrupted", "completed", "partial", "failed", "cancelled"]), phase: z.enum(["validation", "submission", "generation", "download"]), error: z.string().optional(), results: z.array(z.object({ path: z.string(), mimeType: z.string(), mediaType: z.enum(["image", "video", "audio"]) }).passthrough()).max(10000) }).passthrough();
const nativeArchivedTaskSchema = archivedTaskSchema.omit({ archiveProjectId: true, error: true }).extend({
  archiveCanvasId: z.uuid(), request: taskSchema.shape.request.pick({ providerId: true, modelId: true, prompt: true }).strip(),
}).strip();
const archiveCache = new Map<string, { revision: string; bytes: number; task: MediaTaskRecord }>();
let archiveCacheBytes = 0;
type TaskSummary = Pick<MediaTaskRecord, "id" | "mediaType" | "createdAt" | "updatedAt" | "status" | "canResume" | "error" | "collectionPending" | "collectionError"> & { shotId?: string; resultCount: number };
function taskSummary(task: MediaTaskRecord): TaskSummary {
  const { id, mediaType, createdAt, updatedAt, status, canResume, error, collectionPending, collectionError } = task;
  return { id, mediaType, createdAt, updatedAt, status, canResume, error, collectionPending, collectionError, shotId: task.source.shotId, resultCount: task.results.length };
}
const taskOrder = (a: TaskSummary, b: TaskSummary) => b.createdAt - a.createdAt || a.id.localeCompare(b.id);
const archiveWarning = (name: string) => `历史任务记录 ${name} 无法读取，已跳过；请保留并修复原文件`;
const archiveRevision = (owner: TaskOwner, info: Stats) => `${owner.canvasId ?? owner.projectId}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
const archiveFolder = (directory: string, owner: TaskOwner) => owner.canvasId ? canvasHistory : projectPath(directory, "productionTasks");
async function readArchive(path: string, id: string, directory: string, owner: TaskOwner, info: Stats): Promise<MediaTaskRecord> {
  if (!info.isFile() || info.isSymbolicLink() || info.size > 8 * 1024 * 1024) throw Object.assign(new Error("迁移任务记录无效"), { status: 422 });
  const revision = archiveRevision(owner, info);
  const cached = archiveCache.get(path);
  if (cached?.revision === revision) {
    archiveCache.delete(path);
    archiveCache.set(path, cached);
    return cached.task;
  }
  const raw = JSON.parse(await readFile(path, "utf8"));
  const saved = owner.canvasId ? nativeArchivedTaskSchema.parse(raw) : archivedTaskSchema.parse(raw);
  if ("cost" in saved && saved.cost !== undefined) taskCostSchema.parse(saved.cost);
  const sameOwner = owner.canvasId ? raw.archiveCanvasId === owner.canvasId && saved.source.canvasId === owner.canvasId : !!owner.projectId && raw.archiveProjectId === owner.projectId;
  if (!sameOwner || saved.id !== id) throw Object.assign(new Error("迁移任务记录与画布或工作空间不一致"), { status: 422 });
  const incomplete = !["completed", "failed", "cancelled"].includes(saved.status) && !(owner.canvasId && saved.status === "partial");
  const error = incomplete ? "这是迁移的历史任务，请在原机器核对未完成提交；本机不会继续原付费请求" : "error" in saved ? saved.error : undefined;
  const task = { ...saved, directory, archived: true, status: incomplete ? "unknown" : saved.status, canResume: false, canCancel: false, collectionPending: false, collectionError: undefined, error } as MediaTaskRecord;
  // ACT: 大字段只留在有上限的详情缓存；列表索引不保存提示词、请求、结果数组和供应商回执。
  archiveCacheBytes += info.size - (archiveCache.get(path)?.bytes ?? 0);
  archiveCache.delete(path);
  archiveCache.set(path, { revision, bytes: info.size, task });
  while (archiveCache.size > 2000 || archiveCacheBytes > 32 * 1024 * 1024) {
    const first = archiveCache.keys().next().value!;
    archiveCacheBytes -= archiveCache.get(first)!.bytes;
    archiveCache.delete(first);
  }
  return task;
}
async function archivedTask(id: string, directory: string, owner: TaskOwner): Promise<MediaTaskRecord | null> {
  const path = await resolveWorkspacePath(directory, `${archiveFolder(directory, owner)}/${id}.json`, true);
  const info = await lstat(path.path).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
  if (!info) return null;
  return readArchive(path.path, id, directory, owner, info);
}
type ArchiveIndex = {
  path: string; owner: TaskOwner; identity: string; refreshedAt: number; full: boolean;
  entries: Map<string, { revision: string; task?: TaskSummary; warning?: string }>;
  tasks: TaskSummary[]; warnings: string[]; dirty: Set<string>;
  watcher?: ReturnType<typeof watch>; pending?: Promise<void>;
};
const archiveIndexes = new Map<string, ArchiveIndex>();
async function archivedTasks(directory: string, owner: TaskOwner, currentIds: Set<string>, force: boolean) {
  // 每次请求重新授权目录并检查目录身份，移动、替换目录或切换项目不能复用旧索引。
  const folder = await resolveWorkspacePath(directory, archiveFolder(directory, owner), true);
  const info = await lstat(folder.path).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
  if (info && !info.isDirectory()) throw Object.assign(new Error("历史任务目录无效"), { status: 422 });
  const identity = info ? `${info.dev}:${info.ino}:${info.birthtimeMs}` : "missing";
  let index = archiveIndexes.get(directory);
  if (!index || index.path !== folder.path || !isDeepStrictEqual(index.owner, owner) || index.identity !== identity) {
    index?.watcher?.close();
    index = { path: folder.path, owner, identity, refreshedAt: 0, full: true, entries: new Map(), tasks: [], warnings: [], dirty: new Set() };
    archiveIndexes.set(directory, index);
    if (info) {
      const watched = index;
      try {
        watched.watcher = watch(folder.path, { persistent: false }, (_event, filename) => {
          if (!filename) watched.full = true;
          else if (/^[a-f0-9-]{36}\.json$/i.test(filename.toString())) watched.dirty.add(filename.toString());
        });
        watched.watcher.on("error", () => { watched.watcher?.close(); watched.watcher = undefined; watched.full = true; });
      } catch { /* 不支持监听时使用五秒校准，不把监听失败当作目录为空。 */ }
    }
  }
  archiveIndexes.delete(directory);
  archiveIndexes.set(directory, index);
  // ACT: 最多保留四个工作空间的摘要，Windows 目录事件驱动增量刷新；每分钟校准，清理操作强制校准。
  // 单库摘要仍为 O(n)，超过数十万条后应改用磁盘分页索引。
  for (const [key, value] of archiveIndexes) {
    if (archiveIndexes.size <= 4) break;
    if (key === directory || value.pending) continue;
    value.watcher?.close();
    archiveIndexes.delete(key);
  }
  while (index.pending) await index.pending;
  if (force || Date.now() - index.refreshedAt >= (index.watcher ? 60_000 : 5_000)) index.full = true;
  if (index.full || index.dirty.size) {
    const current = index;
    current.pending = refreshArchives(current, directory, currentIds).finally(() => { current.pending = undefined; });
    await current.pending;
  }
  return index;
}
async function refreshArchives(index: ArchiveIndex, directory: string, currentIds: Set<string>) {
  const full = index.full;
  index.full = false;
  const dirty = new Set(index.dirty);
  index.dirty.clear();
  try {
    if (full) {
      const names = new Set((await readdir(index.path).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return []; throw error; })).filter(name => /^[a-f0-9-]{36}\.json$/i.test(name)));
      for (const name of index.entries.keys()) if (!names.has(name)) index.entries.delete(name);
      for (const name of names) dirty.add(name);
    }
    const names = [...dirty];
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(8, names.length) }, async () => {
      while (next < names.length) {
        const name = names[next++]!;
        const id = name.slice(0, -5);
        if (currentIds.has(id)) { index.entries.delete(name); continue; }
        try {
          const path = join(index.path, name);
          const info = await lstat(path).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return null; throw error; });
          if (!info) { index.entries.delete(name); continue; }
          const revision = archiveRevision(index.owner, info);
          if (index.entries.get(name)?.revision === revision && !info.isSymbolicLink()) continue;
          const task = await readArchive(path, id, directory, index.owner, info);
          index.entries.set(name, { revision, task: taskSummary(task) });
        } catch { index.entries.set(name, { revision: "", warning: archiveWarning(name) }); }
      }
    }));
    index.tasks = [];
    index.warnings = [];
    for (const entry of index.entries.values()) {
      if (entry.task) index.tasks.push(entry.task);
      if (entry.warning) index.warnings.push(entry.warning);
    }
    index.tasks.sort(taskOrder);
    if (full) index.refreshedAt = Date.now();
  } catch (error) { index.full = true; throw error; }
}
async function taskListing(directory: string, force = false) {
  await ensureTaskIndex();
  const owner = await taskOwner(directory);
  const current = new Map<string, MediaTaskRecord>();
  for (const id of workspaceTaskIds.get(directory) ?? []) {
    const { task, nativeCanvas } = taskIndex.get(id)!;
    if (belongsTo(nativeCanvas, task.source.projectId, owner)) current.set(id, { ...task, ...interruption(task) });
  }
  const archived = await archivedTasks(directory, owner, new Set(current.keys()), force);
  const active = [...current.values()].map(taskSummary).sort(taskOrder);
  const tasks: TaskSummary[] = [];
  let cursor = 0;
  for (const task of archived.tasks) {
    if (current.has(task.id)) continue;
    while (cursor < active.length && taskOrder(active[cursor]!, task) < 0) tasks.push(active[cursor++]!);
    tasks.push(task);
  }
  while (cursor < active.length) tasks.push(active[cursor++]!);
  const warnings = [...invalidTasks].map(file => `任务记录 ${file} 损坏，已跳过；请备份并修复后重启服务`).concat(archived.warnings);
  return { tasks, current, owner, warnings };
}
export async function waitForTask(id: string, directory: string, signal?: AbortSignal) {
  while (true) {
    signal?.throwIfAborted();
    const task = await getTask(id, directory);
    if (!activeStatuses.has(task.status)) {
      if (task.results.length) return task.results.map(item => ({ ...item, taskId: id, ...(task.error ? { warning: task.error } : {}) }));
      throw new Error(`任务 ${id}：${task.error || "没有可保存的生成结果"}；可在任务中心查看记录。`);
    }
    await setTimeout(500, undefined, { signal });
  }
}
export async function generateTask(directory: string, mediaType: MediaTask["mediaType"], request: MediaGenerationRequest, source: MediaTaskSource, signal?: AbortSignal, prepared?: PreparedTask) {
  signal?.throwIfAborted();
  const task = await startTask(crypto.randomUUID(), directory, mediaType, request, source, prepared);
  return waitForTask(task.id, directory, signal);
}
async function collectDirectorResults(task: MediaTask) {
  const prior = collections.get(task.id); if (prior) return prior;
  const job = Promise.resolve().then(async () => {
    try {
      if (task.source.imageEdit) {
        const project = await readProject(task.directory);
        if (!project) throw new Error("来源工作空间不存在，背景移除结果已保存，请保留任务和文件");
        const { updateProject } = await import("@/utils/production");
        await updateProject(task.directory, project.revision, { type: "addBackgroundRemovedCandidate", contextId: task.source.imageEdit.contextId, taskId: task.id });
        task.collectionError = undefined;
        return;
      }
      if (!(task.source.directorShotId || task.source.kind === "batch") || !task.source.shotId || !task.results.length) throw new Error("此任务没有可登记的镜头结果");
      const { transferResult } = await import("@/utils/production/transfer");
      for (const result of task.results) await transferResult(task.directory, { resultId: `${task.id}:${result.path}`, taskId: task.id, path: result.path, mimeType: result.mimeType, mediaType: result.mediaType, prompt: task.request.prompt, request: task.request, contentHash: result.contentHash }, { kind: "shot", shotId: task.source.shotId });
      task.collectionError = undefined;
    } catch (cause) { task.collectionError = cause instanceof Error ? cause.message : "镜头候选登记失败，可重试登记已保存结果"; }
    finally { task.collectionPending = false; try { await writeTask(task); } finally { collections.delete(task.id); } }
  });
  collections.set(task.id, job); return job;
}
export async function collectTaskResults(id: string, directory: string) {
  if (!z.uuid().safeParse(id).success) throw Object.assign(new Error("任务编号无效"), { status: 400 });
  if (running.has(id) || queued.has(id)) throw Object.assign(new Error("任务仍在处理中，请稍后登记已有结果"), { status: 409 });
  const task = await readTask(id, directory);
  await collectDirectorResults(task);
  if (task.collectionError) throw Object.assign(new Error(`结果文件已保存，候选仍待登记：${task.collectionError}`), { status: 409 });
  return getTask(id, directory);
}
export async function listTasks(directory: string, mediaType?: MediaTask["mediaType"], offset = 0, limit = 100) {
  const listing = await taskListing(directory);
  const filtered = listing.tasks.filter(task => !mediaType || task.mediaType === mediaType);
  const tasks: MediaTaskRecord[] = [];
  for (const summary of filtered.slice(offset, offset + limit)) {
    try {
      const task = listing.current.get(summary.id) ?? await archivedTask(summary.id, directory, listing.owner);
      if (task) tasks.push(task);
      else listing.warnings.push(archiveWarning(summary.id + ".json"));
    } catch { listing.warnings.push(archiveWarning(summary.id + ".json")); }
  }
  return { tasks, total: filtered.length, runningCount: filtered.filter(task => activeStatuses.has(task.status)).length,
    attentionCount: filtered.filter(task => !!task.collectionError || ["unknown", "interrupted", "partial", "failed"].includes(task.status)).length, warnings: listing.warnings };
}

type HistoryCanvas = { canvasId: string; name: string; directory: string };
const historyCursorSchema = z.tuple([z.number().finite(), z.uuid(), z.uuid(), z.string().min(1).max(4096)]);
type HistoryPosition = z.infer<typeof historyCursorSchema>;
const historyFileHashes = new Map<string, { revision: string; hash: string }>();

function historyFileRevision(stats: Stats) {
  return `${stats.dev}:${stats.ino}:${stats.size}:${stats.mtimeMs}:${stats.ctimeMs}`;
}

async function historyFileHash(path: string, stats: Stats) {
  const revision = historyFileRevision(stats);
  const cached = historyFileHashes.get(path);
  if (cached?.revision === revision) return cached.hash;
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(path, { end: stats.size - 1 })) digest.update(chunk);
  const after = await lstat(path);
  if (!after.isFile() || historyFileRevision(after) !== revision) return;
  const hash = digest.digest("hex");
  if (historyFileHashes.size >= 512) historyFileHashes.delete(historyFileHashes.keys().next().value!);
  historyFileHashes.set(path, { revision, hash });
  return hash;
}

async function historyResult(canvas: HistoryCanvas, task: MediaTaskRecord, result: GeneratedMedia, path: string) {
  const recordedPath = result.path.replaceAll("\\", "/");
  const mimeType = result.mimeType.toLowerCase();
  const extension = extname(recordedPath).toLowerCase();
  if (recordedPath.length > 4096 || result.mediaType !== task.mediaType || !mimeType.startsWith(`${task.mediaType}/`) || !Object.hasOwn(mediaExtensions, mimeType)
    || (extension !== `.${mediaExtensions[mimeType]}` && !(mimeType === "image/jpeg" && extension === ".jpeg"))) return;
  if (result.contentHash !== undefined && (typeof result.contentHash !== "string" || !/^[a-f0-9]{64}$/i.test(result.contentHash))) return;

  try {
    const file = await resolveWorkspacePath(canvas.directory, recordedPath);
    if (relative(join(canvas.directory, recordedPath), file.path)) return;
    const stats = await lstat(file.path);
    if (!stats.isFile() || !stats.size || stats.size > maxMediaSize) return;
    const contentHash = result.contentHash?.toLowerCase();
    if (contentHash && await historyFileHash(file.path, stats) !== contentHash) return;
    return {
      id: JSON.stringify([canvas.canvasId, task.id, path]), canvasId: canvas.canvasId, canvasName: canvas.name,
      taskId: task.id, createdAt: task.createdAt, mediaType: task.mediaType, name: basename(path), mimeType, path,
      size: stats.size, contentHash,
    };
  } catch { return; }
}

function historyPosition(entry: { createdAt: number; taskId: string; canvasId: string; path: string }): HistoryPosition {
  return [entry.createdAt, entry.taskId, entry.canvasId, entry.path];
}

function compareHistoryPaths(left: string, right: string) {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function compareHistoryPosition(left: HistoryPosition, right: HistoryPosition) {
  return right[0] - left[0] || left[1].localeCompare(right[1]) || left[2].localeCompare(right[2]) || compareHistoryPaths(left[3], right[3]);
}

export async function listWorkspaceMediaHistory(canvases: readonly HistoryCanvas[], mediaType?: MediaTaskRecord["mediaType"], cursor?: string, limit = 50) {
  let after: HistoryPosition | undefined;
  if (cursor) {
    try { after = historyCursorSchema.parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"))); }
    catch { throw Object.assign(new Error("生成历史分页游标无效"), { status: 400 }); }
  }
  const candidates: { canvas: HistoryCanvas; listing: Awaited<ReturnType<typeof taskListing>>; summary: TaskSummary }[] = [];
  for (const canvas of canvases) {
    const listing = await taskListing(canvas.directory).catch(() => undefined);
    if (listing?.owner.canvasId !== canvas.canvasId.toLowerCase()) continue;
    for (const summary of listing.tasks) {
      if (summary.resultCount && (summary.status === "completed" || summary.status === "partial") && (!mediaType || summary.mediaType === mediaType)) {
        candidates.push({ canvas, listing, summary });
      }
    }
  }
  candidates.sort((left, right) => taskOrder(left.summary, right.summary) || left.canvas.canvasId.localeCompare(right.canvas.canvasId));

  // ACT: 候选按任务与路径排序。游标仅定位排序位置，仍检查前面的真实成果，避免后续页重复；哈希按文件版本缓存。
  const entries: NonNullable<Awaited<ReturnType<typeof historyResult>>>[] = [];
  const seen = new Set<string>();
  for (const { canvas, listing, summary } of candidates) {
    const task = listing.current.get(summary.id) ?? await archivedTask(summary.id, canvas.directory, listing.owner).catch(() => null);
    if (!task || (task.status !== "completed" && task.status !== "partial")) continue;
    const orderedResults = task.results.map(result => ({ result, path: posix.normalize(result.path.replaceAll("\\", "/")) }))
      .sort((left, right) => compareHistoryPaths(left.path, right.path));
    for (const { result, path } of orderedResults) {
      const entry = await historyResult(canvas, task, result, path);
      if (!entry) continue;
      const key = JSON.stringify([entry.canvasId, process.platform === "win32" ? entry.path.toLowerCase() : entry.path]);
      if (seen.has(key)) continue;
      seen.add(key);
      if (after && compareHistoryPosition(historyPosition(entry), after) <= 0) continue;
      if (entries.length === limit) return { entries, nextCursor: Buffer.from(JSON.stringify(historyPosition(entries.at(-1)!))).toString("base64url") };
      entries.push(entry);
    }
  }
  return { entries, nextCursor: null };
}

export async function providerGenerationChecks(providerId: string, revision: string) {
  indexing ??= initializeTaskIndex().catch(cause => { indexing = undefined; throw cause; });
  await indexing;
  const latest = new Map<string, MediaTaskRecord>();
  for (const item of taskIndex.values()) {
    const task = item.task;
    if (task.request.providerId !== providerId || item.providerRevision !== revision) continue;
    // 本地参数校验和未提交排队不能证明渠道生成接口的行为。
    if (task.phase === "validation" || task.status === "queued" || task.status === "cancelled") continue;
    const previous = latest.get(task.request.modelId);
    if (!previous || task.createdAt > previous.createdAt) latest.set(task.request.modelId, task);
  }
  return [...latest.values()].map(task => ({ modelId: task.request.modelId, mediaType: task.mediaType, taskId: task.id, status: interruption(task).status, checkedAt: task.updatedAt, resultCount: task.results.length }));
}

export async function latestShotTasks(directory: string) {
  const { warnings, tasks } = await taskListing(directory);
  const latest = new Map<string, TaskSummary>();
  for (const task of tasks) if (task.shotId && !latest.has(task.shotId)) latest.set(task.shotId, task);
  return { tasks: [...latest.values()].map(task => ({ id: task.id, shotId: task.shotId!, createdAt: task.createdAt, updatedAt: task.updatedAt, collectionPending: task.collectionPending, collectionError: task.collectionError, ...interruption(task), resultCount: task.resultCount })), warnings };
}

export async function cleanupReferences(directory: string) {
  const { warnings } = await taskListing(directory, true);
  if (warnings.length) throw Object.assign(new Error("存在无法读取的任务记录，修复前不能清理引用文件"), { status: 409 });
  if (invalidTasks.size) throw Object.assign(new Error("存在损坏的任务记录，无法确认素材引用；修复记录后再清理"), { status: 409 });
  if (isGeneratingMedia(directory) || [...taskIndex.values()].some(item => item.directory === directory && (running.has(item.task.id) || queued.has(item.task.id)))) {
    throw Object.assign(new Error("工作空间仍有生成任务，请等待完成后再清理"), { status: 409 });
  }
  const release = lockWorkspaceFiles([directory]);
  try {
    const root = (await resolveWorkspacePath(directory, projectPath(directory, "studioReferences"))).path;
    const entries = await readdir(root, { withFileTypes: true }).catch((cause: NodeJS.ErrnoException) => { if (cause.code === "ENOENT") return []; throw cause; });
    const candidates: string[] = [];
    for (const entry of entries) if (entry.isFile() && /^[a-f0-9-]{36}$/i.test(entry.name)) {
      const info = await lstat(join(root, entry.name));
      if (Date.now() - info.mtimeMs >= 24 * 3600_000) candidates.push(entry.name);
    }
    if (!candidates.length) return { removed: 0 };
    const retained = new Set<string>();
    function collect(text: string) {
      for (const match of text.matchAll(/(?:studioReferences|assets(?:[\\/]|%2f|%5c)+studio|references(?:[\\/]|%2f|%5c)+studio)(?:[\\/]|%2f|%5c)+([a-f0-9-]{36})/gi)) retained.add(match[1]!.toLowerCase());
    }
    for (const item of taskIndex.values()) if (item.directory === directory) collect(JSON.stringify(item.task.request));
    async function scan(path: string) {
      for (const entry of await readdir(path, { withFileTypes: true })) {
        const child = join(path, entry.name);
        if (entry.isSymbolicLink()) throw new Error("工作空间包含链接，无法完整确认引用，已停止清理");
        if (entry.isDirectory()) { if (child !== root) await scan(child); }
        else if (entry.isFile() && /\.(json|jsonl|md|markdown|txt|csv)$/i.test(entry.name)) {
          // 与链接处理一致：读不动就停止清理，不整读超大文本，否则一次回收可能耗尽内存把接口打挂。
          if ((await lstat(child)).size > 32 * 1024 * 1024) throw new Error(`文本文件 ${entry.name} 超过 32 MB，无法完整确认引用，已停止清理`);
          const text = await readFile(child, "utf8");
          if (/\.json$/i.test(entry.name)) JSON.parse(text);
          if (/\.jsonl$/i.test(entry.name)) for (const line of text.split(/\r?\n/)) if (line.trim()) JSON.parse(line);
          collect(text);
        }
      }
    }
    await scan(directory);
    const unused = candidates.filter(name => !retained.has(name.toLowerCase()));
    // ACT: 只清理本功能生成的 UUID 缓存；保留最近一天、任务、项目文档及对话的引用，检查失败时不删除。
    for (const name of unused) await unlink(join(root, name));
    return { removed: unused.length };
  } finally { release(); }
}
export async function resumeTask(id: string, directory: string) {
  const task = await readTask(id, directory);
  if (task.status === "completed" || running.has(id) || queued.get(id)?.status === "queued") return getTask(id, directory);
  if (!view(task).canResume) throw Object.assign(new Error("该渠道未保存可恢复的任务响应，请在渠道确认原任务状态，避免重复生成。"), { status: 409 });
  task.status = "queued";
  task.error = undefined;
  await writeTask(task);
  queued.set(id, task);
  scheduleQueuedTasks();
  return view(task);
}
export async function cancelTask(id: string, directory: string) {
  const task = queued.get(id) ?? await readTask(id, directory);
  if (task.directory !== directory || !belongsTo(task.nativeCanvas, task.source.projectId, await taskOwner(directory))) throw Object.assign(new Error("任务不属于当前画布或工作空间"), { status: 403 });
  if (task.status === "cancelled") return view(task);
  if (task.status !== "queued" || running.has(id) || task.cost?.submittedAt || Object.keys(task.checkpoints).length) throw Object.assign(new Error("任务已经开始处理，不能取消排队。停止等待不代表终止远端生成或计费。"), { status: 409 });
  task.status = "cancelled";
  task.error = "排队已取消，未向渠道提交生成。";
  indexTask(task);
  try { await writeTask(task); }
  catch (cause) {
    task.error = "本次排队已停止，但取消记录保存失败。请检查数据目录，重启后重新核对并取消。";
    indexTask(task);
    throw cause;
  }
  queued.delete(id);
  return view(task);
}
