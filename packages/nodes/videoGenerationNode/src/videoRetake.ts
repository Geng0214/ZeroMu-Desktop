import { z, type BrowserFfmpegFactory, type NodeVideoRequest, type WorkspaceFiles } from "@toonflow/nodes-scaffold/runtime";
import type { useNodeAi } from "@toonflow/nodes-scaffold/nodeAi";
import { processVideo, spliceVideo } from "@toonflow/node-video/videoProcessing";

// ACT: 限制单批片段数，避免 Windows 的 FFmpeg 参数长度和生成任务数随选区无界增长。
export const maxRetakeClips = 12;
export type RetakeClip = { id: string; start: number | ""; end: number | ""; prompt: string };
type RetakeRequest = Omit<NodeVideoRequest, "directory" | "videos" | "outputDirectory">;
type RetakePart = { start: number; end: number; request: RetakeRequest; taskId: string };
export type RetakeJob = { id: string; nodeId: string; canvasId: string; sourcePath: string; parts: RetakePart[] };

const savedJobShape = z.object({
  id: z.uuid(), nodeId: z.string().min(1), canvasId: z.string().min(1), sourcePath: z.string().min(1),
  parts: z.array(z.object({
    start: z.number().min(0), end: z.number().positive(), taskId: z.uuid(),
    request: z.looseObject({ providerId: z.string().min(1), modelId: z.string().min(1), prompt: z.string().min(1),
      duration: z.number().positive().max(3600).optional() }),
  })).min(1).max(maxRetakeClips),
});

export function readRetakeJob(value: unknown, nodeId: string, canvasId: string): RetakeJob {
  const job = savedJobShape.parse(value);
  if (job.nodeId !== nodeId || job.canvasId !== canvasId) throw new Error("原重拍任务属于另一张画布或节点，请放弃记录后重新选择片段");
  if (new Set(job.parts.map(part => part.taskId)).size !== job.parts.length
    || job.parts.some((part, index) => part.end <= part.start || part.start < (job.parts[index - 1]?.end ?? 0))) {
    throw new Error("重拍任务的片段记录无效");
  }
  return job;
}

export function getRetakeRange(clip: RetakeClip, duration: number) {
  const { start, end } = clip;
  if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end)
    || start < 0 || end <= start || end > duration) return;
  return { start, end };
}

export async function prepareRetakeClips(ffmpeg: BrowserFfmpegFactory, root: string, job: RetakeJob, signal: AbortSignal) {
  for (const part of job.parts) {
    await processVideo(ffmpeg, job.sourcePath, {
      action: "trim", start: part.start, end: part.end, videoPath: `${root}/${part.taskId}.mp4`, stretchTo: part.request.duration,
    }, signal);
  }
}

export async function finishVideoRetake(options: {
  ffmpeg: BrowserFfmpegFactory; workspace: WorkspaceFiles; root: string; outputPath: string;
  job: RetakeJob; ai: ReturnType<typeof useNodeAi>; continuing: boolean; signal: AbortSignal; onSplice(): void;
}) {
  const { ffmpeg, workspace, root, outputPath, job, ai, continuing, signal, onSplice } = options;
  const directory = workspace.getDirectory?.() ?? (await workspace.list()).directory;
  const replacements = [];
  // 已提交的片段保留原任务编号，停止等待后可继续核对，再把全部结果一次拼回原片。
  for (const [index, part] of job.parts.entries()) {
    signal.throwIfAborted();
    const outputDirectory = `${root}/${part.taskId}`;
    const task = continuing ? await ai.resumeMediaTask(directory, part.taskId, signal) : undefined;
    if (task && (task.mediaType !== "video" || task.source.kind !== "node" || task.source.nodeId !== job.nodeId
      || task.source.canvasId !== job.canvasId || task.request.outputDirectory !== outputDirectory)) {
      throw new Error(`第 ${index + 1} 段任务与当前重拍不匹配`);
    }
    const results = task ? (task.canResume ? await ai.resumeMedia(directory, part.taskId, signal) : task.results)
      : await ai.generateVideo({ ...part.request, directory, outputDirectory, videos: [{ path: `${root}/${part.taskId}.mp4`, mimeType: "video/mp4" }] },
        signal, { taskId: part.taskId });
    const result = results.find(item => item.mediaType === "video" && item.path.replaceAll("\\", "/").startsWith(`${outputDirectory}/`));
    if (!result) throw new Error(`第 ${index + 1} 段没有可用的视频结果。${task?.error || "请在任务中心核对原任务。"}`);
    replacements.push({ start: part.start, end: part.end, path: result.path });
  }
  signal.throwIfAborted();
  onSplice();
  await spliceVideo(ffmpeg, job.sourcePath, replacements, outputPath, signal);
  signal.throwIfAborted();
  return { dataType: "VIDEO" as const, value: { url: outputPath, mimeType: "video/mp4" } };
}
