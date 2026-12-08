import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyFile, mkdir, rm } from "@toonflow/file";
import { requireFfmpeg } from "@/utils/ffmpeg";

function invalid(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status, submissionRejected: true });
}

async function run(argumentsList: string[], limit: number, signal?: AbortSignal, cwd?: string) {
  const child = Bun.spawn(argumentsList, { stdout: "pipe", stderr: "pipe", windowsHide: true, ...(cwd ? { cwd } : {}) });
  const abort = () => child.kill();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const output = async (stream: ReadableStream<Uint8Array>, max: number) => {
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of stream) {
        size += chunk.length;
        if (size > max) { child.kill(); throw new Error("字幕处理输出超出大小限制"); }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    };
    const [stdout, stderr, code] = await Promise.all([output(child.stdout, limit), new Response(child.stderr).text(), child.exited]);
    signal?.throwIfAborted();
    if (code !== 0) throw new Error(stderr.trim().slice(0, 800) || "字幕处理未完成，请检查视频与字幕文件");
    return stdout;
  } finally {
    signal?.removeEventListener("abort", abort);
    if (child.exitCode === null) child.kill();
  }
}

/** 读取视频内嵌的第一条字幕轨，返回 SRT 文本；没有字幕轨时明确报错，不做语音识别。 */
export async function extractSubtitleText(videoPath: string, signal?: AbortSignal) {
  const tools = await requireFfmpeg(signal);
  const probe = await run([tools.ffprobe.path, "-v", "error", "-select_streams", "s", "-show_entries", "stream=index,codec_name", "-of", "json", videoPath], 65536, signal);
  const streams = JSON.parse(probe.toString("utf8")).streams as { index?: number; codec_name?: string }[] | undefined;
  if (!streams?.length) invalid("这个视频没有内嵌字幕轨，无法直接提取；需要语音转字幕请使用逐帧拉片或配音工具", 422);
  const srt = await run([tools.ffmpeg.path, "-hide_banner", "-loglevel", "error", "-nostdin", "-i", videoPath, "-map", "0:s:0", "-f", "srt", "pipe:1"], 8 * 1024 ** 2, signal);
  const text = srt.toString("utf8").trim();
  if (!text) invalid("字幕轨为空，没有可导出的内容", 422);
  return text;
}

/** 把 SRT 字幕烧录进视频画面，输出 H.264 MP4；音频直接复制，不重新编码。 */
export async function burnSubtitles(input: { videoPath: string; subtitlePath: string; outputPath: string }, signal?: AbortSignal) {
  const tools = await requireFfmpeg(signal);
  // ACT: subtitles 滤镜在 Windows 上无法可靠转义盘符冒号，改为临时目录内用相对文件名调用。
  const work = join(tmpdir(), `zmSubtitle${randomUUID().replaceAll("-", "")}`);
  await mkdir(work, { recursive: true });
  // libass 默认字体缺少中文字形，按平台指定系统中文字体，避免烧出方块。
  const font = process.platform === "win32" ? "Microsoft YaHei" : process.platform === "darwin" ? "PingFang SC" : "Noto Sans CJK SC";
  try {
    await copyFile(input.subtitlePath, join(work, "sub.srt"));
    await run([tools.ffmpeg.path, "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", input.videoPath,
      "-vf", `subtitles=sub.srt:force_style='FontName=${font}'`, "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p",
      "-c:a", "copy", "-movflags", "+faststart", input.outputPath], 65536, signal, work);
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}
