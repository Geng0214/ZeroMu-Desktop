import { requireFfmpeg } from "@/utils/ffmpeg";
import { requireLocalModel } from "./download";
import upscaleWorker from "./upscaleWorker";

export const upscaleScales = [2, 3, 4] as const;

function invalid(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status, submissionRejected: true });
}

/** 在本机把图片放大 2/3/4 倍；输入为原始文件字节，输出为 PNG。 */
export async function upscaleImage(input: Uint8Array, scale: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!upscaleScales.some(value => value === scale)) invalid("放大倍率可选 2、3 或 4 倍");
  if (!ArrayBuffer.isView(input) || input.BYTES_PER_ELEMENT !== 1 || !input.length || input.length > 32 * 1024 ** 2) invalid("请选择不超过 32 MB 的 PNG、JPEG 或 WebP 图片");
  const bytes = Buffer.from(input);
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const isPng = bytes.subarray(0, 8).equals(png);
  const isJpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const isWebp = bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (!isPng && !isJpeg && !isWebp) invalid("图片超分仅支持 PNG、JPEG 和 WebP 图片");
  const { model, path } = await requireLocalModel("realEsrgan");
  const tools = await requireFfmpeg(signal);
  let runtime: string;
  try { runtime = require.resolve("onnxruntime-node"); }
  catch { invalid("当前应用缺少本机推理运行环境，请安装包含该能力的完整版本", 424); }
  signal?.throwIfAborted();
  const child = Bun.spawn([process.execPath, "--eval", `(${upscaleWorker.toString()})().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;})`], {
    env: { ...process.env, ZM_UPSCALE_WORKER: JSON.stringify({ runtime, model: path, ffmpeg: tools.ffmpeg.path, ffprobe: tools.ffprobe.path, scale }) },
    stdin: new Blob([bytes]), stdout: "pipe", stderr: "pipe", windowsHide: true,
  });
  const abort = () => child.kill();
  signal?.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(() => child.kill(), 300000);
  try {
    const read = async (stream: ReadableStream<Uint8Array>, limit: number) => {
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of stream) {
        size += chunk.length;
        if (size > limit) { child.kill(); throw new Error("本机图片输出超出大小限制"); }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    };
    const [output, errors, code] = await Promise.all([read(child.stdout, 192 * 1024 ** 2), read(child.stderr, 65536), child.exited]);
    signal?.throwIfAborted();
    if (code !== 0) throw new Error(errors.toString("utf8").trim().slice(0, 1000) || "本机图片超分未完成，请重试");
    const headerEnd = output.indexOf(10);
    if (headerEnd < 1 || headerEnd > 4096) throw new Error("本机推理环境返回了无效响应");
    const metadata = JSON.parse(output.subarray(0, headerEnd).toString("utf8")) as { width: number; height: number; scale: number; tiles: number; inferenceMs: number; runtimeVersion: string };
    const data = output.subarray(headerEnd + 1);
    if (metadata.runtimeVersion !== model.runtimeVersion || data.length < 33 || !data.subarray(0, 8).equals(png)
      || data.readUInt32BE(16) !== metadata.width || data.readUInt32BE(20) !== metadata.height) throw new Error("本机图片结果格式或运行环境版本不匹配");
    return { data: new Uint8Array(data), mimeType: "image/png" as const, ...metadata, modelId: model.id, modelSha256: model.sha256 };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
    if (child.exitCode === null) child.kill();
  }
}
