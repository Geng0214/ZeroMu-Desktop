import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdir, rm, unlink } from "@toonflow/file";
import { requireFfmpeg } from "@/utils/ffmpeg";
import { requireLocalModel } from "./download";
import separateWorker from "./separateWorker";

export const separateMaxSeconds = 180;

function invalid(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status, submissionRejected: true });
}

/** 用 HTDemucs 把音轨拆成人声与伴奏两条 WAV；CPU 推理约 2 倍速于实时。 */
export async function separateVocals(input: { audioPath: string; voicePath: string; musicPath: string }, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { model, path } = await requireLocalModel("demucs");
  const tools = await requireFfmpeg(signal);
  let runtime: string;
  try { runtime = require.resolve("onnxruntime-node"); }
  catch { invalid("当前应用缺少本机推理运行环境，请安装包含该能力的完整版本", 424); }
  let processor: string;
  try { processor = require.resolve("demucs-web/processor"); }
  catch { invalid("当前应用缺少人声分离的信号处理组件，请重新安装完整版本", 424); }
  const work = join(tmpdir(), `zmDemucs${randomUUID().replaceAll("-", "")}`);
  await mkdir(work, { recursive: true });
  try {
    const child = Bun.spawn([process.execPath, "--eval", `(${separateWorker.toString()})().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;})`], {
      env: {
        ...process.env,
        ZM_DEMUCS_WORKER: JSON.stringify({ runtime, processor, model: path, ffmpeg: tools.ffmpeg.path, ffprobe: tools.ffprobe.path,
          input: input.audioPath, voice: input.voicePath, music: input.musicPath, work, maxSeconds: separateMaxSeconds }),
      },
      stdout: "pipe", stderr: "pipe", windowsHide: true,
    });
    const abort = () => child.kill();
    signal?.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(() => child.kill(), 30 * 60 * 1000);
    try {
      const read = async (stream: ReadableStream<Uint8Array>, limit: number) => {
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of stream) {
          size += chunk.length;
          if (size > limit) { child.kill(); throw new Error("人声分离输出超出大小限制"); }
          chunks.push(chunk);
        }
        return Buffer.concat(chunks);
      };
      const [stdout, stderr, code] = await Promise.all([read(child.stdout, 1024 * 1024), read(child.stderr, 65536), child.exited]);
      signal?.throwIfAborted();
      if (code !== 0) {
        await Promise.all([unlink(input.voicePath).catch(() => {}), unlink(input.musicPath).catch(() => {})]);
        throw new Error(stderr.toString("utf8").trim().slice(0, 800) || "本机人声分离未完成，请重试");
      }
      const lines = stdout.toString("utf8").trim().split("\n").filter(Boolean);
      const metadata = JSON.parse(lines.at(-1) ?? "{}") as { phase?: string; chunks?: number; seconds?: number; sampleRate?: number; inferenceMs?: number; runtimeVersion?: string };
      if (metadata.phase !== "done" || metadata.runtimeVersion !== model.runtimeVersion) {
        await Promise.all([unlink(input.voicePath).catch(() => {}), unlink(input.musicPath).catch(() => {})]);
        throw new Error("本机人声分离结果或运行环境版本不匹配");
      }
      return { chunks: metadata.chunks ?? 0, seconds: metadata.seconds ?? 0, sampleRate: metadata.sampleRate ?? 44100, inferenceMs: metadata.inferenceMs ?? 0 };
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      if (child.exitCode === null) child.kill();
    }
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}
