import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdir, rm } from "@toonflow/file";
import { requireFfmpeg } from "@/utils/ffmpeg";
import { requireLocalModel } from "./download";
import interpolateWorker from "./interpolateWorker";

export const interpolateMaxSeconds = 10;

function invalid(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status, submissionRejected: true });
}

/** 用 RIFE 把视频帧率翻倍；输出 H.264 MP4，音频直接复制。 */
export async function interpolateVideo(input: { videoPath: string; outputPath: string }, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { model, path } = await requireLocalModel("rife");
  const tools = await requireFfmpeg(signal);
  let runtime: string;
  try { runtime = require.resolve("onnxruntime-node"); }
  catch { invalid("当前应用缺少本机推理运行环境，请安装包含该能力的完整版本", 424); }
  const work = join(tmpdir(), `zmRife${randomUUID().replaceAll("-", "")}`);
  await mkdir(work, { recursive: true });
  try {
    const child = Bun.spawn([process.execPath, "--eval", `(${interpolateWorker.toString()})().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;})`], {
      env: {
        ...process.env,
        ZM_RIFE_WORKER: JSON.stringify({ runtime, model: path, ffmpeg: tools.ffmpeg.path, ffprobe: tools.ffprobe.path,
          input: input.videoPath, output: input.outputPath, work, maxSeconds: interpolateMaxSeconds }),
      },
      stdout: "pipe", stderr: "pipe", windowsHide: true,
    });
    const abort = () => child.kill();
    signal?.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(() => child.kill(), 15 * 60 * 1000);
    try {
      const read = async (stream: ReadableStream<Uint8Array>, limit: number) => {
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of stream) {
          size += chunk.length;
          if (size > limit) { child.kill(); throw new Error("补帧输出超出大小限制"); }
          chunks.push(chunk);
        }
        return Buffer.concat(chunks);
      };
      const [stdout, stderr, code] = await Promise.all([read(child.stdout, 65536), read(child.stderr, 65536), child.exited]);
      signal?.throwIfAborted();
      if (code !== 0) throw new Error(stderr.toString("utf8").trim().slice(0, 800) || "本机补帧未完成，请重试");
      const metadata = JSON.parse(stdout.toString("utf8").trim()) as { width: number; height: number; sourceFrames: number; outputFrames: number; fps: number; targetFps: number; inferenceMs: number; runtimeVersion: string };
      if (metadata.runtimeVersion !== model.runtimeVersion) throw new Error("本机推理运行环境版本与模型不匹配");
      return metadata;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      if (child.exitCode === null) child.kill();
    }
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}
