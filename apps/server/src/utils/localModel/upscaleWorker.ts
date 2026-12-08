/**
 * 固定的本机超分推理程序；单独进程运行，模型与图片由宿主通过环境变量和标准输入提供。
 * 模型固定输入 64×64、原生输出 256×256（×4），相邻图块预留 8 像素上下文，只拼接中间部分。
 */
export default async function upscaleWorker() {
  // 与原图整数坐标对齐的图块：相邻块预留 8 像素上下文，最后一块回退以覆盖边缘。
  function tileSpans(length: number) {
    const spans: { start: number; size: number; origin: number }[] = [];
    for (let start = 0; start < length;) {
      const left = start ? 8 : 0;
      const size = length - start <= 64 - left ? length - start : 64 - left - 8;
      const origin = length < 64 ? -Math.floor((64 - length) / 2) : Math.min(length - 64, start - left);
      spans.push({ start, size, origin });
      start += size;
    }
    return spans;
  }
  const config = JSON.parse(process.env.ZM_UPSCALE_WORKER ?? "{}") as { runtime: string; model: string; ffmpeg: string; ffprobe: string; scale: number };
  if (typeof config.runtime !== "string" || typeof config.model !== "string" || typeof config.ffmpeg !== "string" || typeof config.ffprobe !== "string"
    || ![2, 3, 4].includes(config.scale)) throw new Error("本机超分运行环境不完整");
  const inputChunks: Buffer[] = [];
  let inputBytes = 0;
  for await (const chunk of process.stdin) {
    inputBytes += chunk.length;
    if (inputBytes > 32 * 1024 ** 2) throw new Error("输入图片不能超过 32 MB");
    inputChunks.push(Buffer.from(chunk));
  }
  const source = Buffer.concat(inputChunks);
  const run = async (argumentsList: string[], input: Uint8Array, limit: number) => {
    const child = Bun.spawn(argumentsList, { stdin: new Blob([new Uint8Array(input)]), stdout: "pipe", stderr: "pipe", windowsHide: true });
    const timer = setTimeout(() => child.kill(), 120000);
    try {
      const output = async () => {
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of child.stdout) {
          size += chunk.length;
          if (size > limit) { child.kill(); throw new Error("图片处理结果超出大小限制"); }
          chunks.push(chunk);
        }
        return Buffer.concat(chunks);
      };
      const [bytes, , code] = await Promise.all([output(), new Response(child.stderr).text(), child.exited]);
      if (code !== 0) throw new Error("本机图片解码或编码失败，请检查图片与 FFmpeg");
      return bytes;
    } finally { clearTimeout(timer); }
  };
  const probe = JSON.parse((await run([config.ffprobe, "-v", "error", "-protocol_whitelist", "pipe", "-show_entries", "stream=width,height,codec_type", "-of", "json", "pipe:0"], source, 65536)).toString("utf8"));
  const stream = probe.streams?.find((item: { codec_type?: string }) => item.codec_type === "video");
  const width = stream?.width;
  const height = stream?.height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new Error("无法读取图片尺寸");
  const targetWidth = width * 4;
  const targetHeight = height * 4;
  if (targetWidth * targetHeight > 48_000_000 || Math.max(targetWidth, targetHeight) > 32767) throw new Error("输出尺寸超过上限，请降低倍率或裁剪原图");
  const pixels = await run([config.ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-protocol_whitelist", "pipe", "-max_pixels", "48000000", "-i", "pipe:0",
    "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"], source, width * height * 3 + 1024);
  if (pixels.length !== width * height * 3) throw new Error("图片像素读取不完整");
  const runtime: typeof import("onnxruntime-node") = await import(config.runtime);
  const session = await runtime.InferenceSession.create(config.model, { executionProviders: ["cpu"], intraOpNumThreads: 2, interOpNumThreads: 1 });
  const output = new Uint8Array(targetWidth * targetHeight * 3);
  const started = performance.now();
  let tiles = 0;
  try {
    for (const row of tileSpans(height)) {
      for (const column of tileSpans(width)) {
        const input = new Float32Array(64 * 64 * 3);
        for (let py = 0; py < 64; py++) {
          const sy = Math.max(0, Math.min(height - 1, row.origin + py));
          for (let px = 0; px < 64; px++) {
            const sx = Math.max(0, Math.min(width - 1, column.origin + px));
            const index = (sy * width + sx) * 3;
            const target = py * 64 + px;
            input[target] = pixels[index]! / 255;
            input[4096 + target] = pixels[index + 1]! / 255;
            input[8192 + target] = pixels[index + 2]! / 255;
          }
        }
        const result = (await session.run({ "input.1": new runtime.Tensor("float32", input, [1, 3, 64, 64]) }))["1895"];
        if (!result || result.type !== "float32" || result.dims.join(",") !== "1,3,256,256") throw new Error("超分模型输出尺寸与图块不符");
        const prediction = result.data as Float32Array;
        const left = (column.start - column.origin) * 4;
        const top = (row.start - row.origin) * 4;
        for (let py = 0; py < row.size * 4; py++) {
          for (let px = 0; px < column.size * 4; px++) {
            const sourceIndex = (top + py) * 256 + left + px;
            const targetIndex = ((row.start * 4 + py) * targetWidth + column.start * 4 + px) * 3;
            for (let channel = 0; channel < 3; channel++) {
              const value = prediction[channel * 65536 + sourceIndex]! * 255;
              output[targetIndex + channel] = value < 0 ? 0 : value > 255 ? 255 : Math.round(value);
            }
          }
        }
        tiles++;
      }
    }
  } finally { await session.release(); }
  const inferenceMs = Math.round(performance.now() - started);
  const filters = config.scale === 4 ? [] : ["-vf", `scale=${width * config.scale}:${height * config.scale}:flags=lanczos`];
  const png = await run([config.ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-f", "rawvideo", "-pix_fmt", "rgb24",
    "-s", `${targetWidth}x${targetHeight}`, "-i", "pipe:0", "-frames:v", "1", ...filters, "-pix_fmt", "rgba", "-f", "image2pipe", "-vcodec", "png", "pipe:1"],
  output, 96 * 1024 ** 2);
  process.stdout.write(`${JSON.stringify({ width: width * config.scale, height: height * config.scale, scale: config.scale, tiles, inferenceMs, runtimeVersion: runtime.env.versions.node })}\n`);
  process.stdout.write(png);
}
