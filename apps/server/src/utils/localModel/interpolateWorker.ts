/**
 * 固定的本机补帧程序：用 ffmpeg 解出原始 RGB 帧，逐对送入 RIFE 生成中间帧，
 * 再按 2 倍帧率编码。模型输入输出尺寸动态，尺寸不是 32 的倍数时先补边再裁回。
 */
export default async function interpolateWorker() {
  const config = JSON.parse(process.env.ZM_RIFE_WORKER ?? "{}") as {
    runtime: string; model: string; ffmpeg: string; ffprobe: string; input: string; output: string; work: string; maxSeconds: number;
  };
  if (typeof config.runtime !== "string" || typeof config.model !== "string" || typeof config.ffmpeg !== "string" || typeof config.ffprobe !== "string"
    || typeof config.input !== "string" || typeof config.output !== "string" || typeof config.work !== "string") throw new Error("本机补帧运行环境不完整");
  const run = async (argumentsList: string[], limit: number) => {
    const child = Bun.spawn(argumentsList, { stdout: "pipe", stderr: "pipe", windowsHide: true });
    const timer = setTimeout(() => child.kill(), 600000);
    try {
      const output = async () => {
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of child.stdout) {
          size += chunk.length;
          if (size > limit) { child.kill(); throw new Error("补帧输出超出大小限制"); }
          chunks.push(chunk);
        }
        return Buffer.concat(chunks);
      };
      const [stdout, stderr, code] = await Promise.all([output(), new Response(child.stderr).text(), child.exited]);
      if (code !== 0) throw new Error(stderr.trim().slice(0, 800) || "补帧处理未完成，请检查视频");
      return stdout;
    } finally { clearTimeout(timer); }
  };
  const probe = JSON.parse((await run([config.ffprobe, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate,nb_frames,duration", "-of", "json", config.input], 65536)).toString("utf8"));
  const stream = probe.streams?.[0];
  const width = stream?.width;
  const height = stream?.height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2) throw new Error("无法读取视频尺寸");
  const [numerator, denominator = "1"] = String(stream?.r_frame_rate ?? "25/1").split("/");
  const fps = Number(numerator) / Number(denominator || 1);
  if (!Number.isFinite(fps) || fps <= 0) throw new Error("无法读取视频帧率");
  const duration = Number(stream?.duration ?? 0) || 0;
  if (duration > config.maxSeconds) throw new Error(`补帧只处理不超过 ${config.maxSeconds} 秒的片段，请先裁剪`);
  if (width * height > 1920 * 1080) throw new Error("补帧只处理不超过 1080p 的视频");
  const raw = `${config.work}/frames.raw`;
  const out = `${config.work}/frames2x.raw`;
  await run([config.ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", config.input, "-map", "0:v:0", "-vsync", "0",
    "-pix_fmt", "rgb24", "-f", "rawvideo", raw], 1024);
  const frameBytes = width * height * 3;
  const source = Bun.file(raw);
  const frames = Math.floor(source.size / frameBytes);
  if (frames < 2) throw new Error("视频帧数不足，无法补帧");
  const outputFrames = frames * 2 - 1;
  const writer = Bun.file(out).writer({ highWaterMark: 8 * 1024 * 1024 });
  const reader = source.stream();
  let carry = new Uint8Array(0);
  const readExactly = async (iterator: AsyncIterator<Uint8Array>, size: number) => {
    // 解码流的分块与帧边界无关，保留余量再按整帧切分。
    while (carry.length < size) {
      const { value, done } = await iterator.next();
      if (done) break;
      const merged = new Uint8Array(carry.length + value.length);
      merged.set(carry);
      merged.set(value, carry.length);
      carry = merged;
    }
    if (carry.length < size) throw new Error("视频帧数据不完整");
    const frame = new Uint8Array(carry.subarray(0, size));
    carry = carry.subarray(size);
    return frame;
  };
  const iterator = reader[Symbol.asyncIterator]();
  const runtime: typeof import("onnxruntime-node") = await import(config.runtime);
  const session = await runtime.InferenceSession.create(config.model, { executionProviders: ["cpu"], intraOpNumThreads: 2, interOpNumThreads: 1 });
  // RIFE 的卷积要求边长是 32 的倍数，尺寸不足时用边缘像素补齐，输出再裁回。
  const padWidth = Math.ceil(width / 32) * 32;
  const padHeight = Math.ceil(height / 32) * 32;
  const toTensor = (rgb: Uint8Array) => {
    const tensor = new Float32Array(3 * padWidth * padHeight);
    for (let y = 0; y < padHeight; y++) {
      const sourceY = Math.min(height - 1, y);
      for (let x = 0; x < padWidth; x++) {
        const sourceX = Math.min(width - 1, x);
        const index = (sourceY * width + sourceX) * 3;
        const target = y * padWidth + x;
        tensor[target] = rgb[index]! / 255;
        tensor[padWidth * padHeight + target] = rgb[index + 1]! / 255;
        tensor[2 * padWidth * padHeight + target] = rgb[index + 2]! / 255;
      }
    }
    return tensor;
  };
  const started = performance.now();
  let previous: Uint8Array | undefined;
  let written = 0;
  try {
    for (let index = 0; index < frames; index++) {
      const current = await readExactly(iterator, frameBytes);
      if (previous) {
        const result = (await session.run({
          img0: new runtime.Tensor("float32", toTensor(previous), [1, 3, padHeight, padWidth]),
          img1: new runtime.Tensor("float32", toTensor(current), [1, 3, padHeight, padWidth]),
          timestep: new runtime.Tensor("float32", new Float32Array([0.5]), [1, 1, 1, 1]),
        })).frame;
        if (!result || result.type !== "float32") throw new Error("补帧模型返回了无效结果");
        const data = result.data as Float32Array;
        const middle = new Uint8Array(frameBytes);
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const source = y * padWidth + x;
            const target = (y * width + x) * 3;
            const plane = padWidth * padHeight;
            for (let channel = 0; channel < 3; channel++) {
              const value = data[channel * plane + source]! * 255;
              middle[target + channel] = value < 0 ? 0 : value > 255 ? 255 : Math.round(value);
            }
          }
        }
        writer.write(previous);
        writer.write(middle);
        written += 2;
      }
      previous = current;
    }
    if (previous) { writer.write(previous); written++; }
    await writer.end();
  } finally { await session.release(); }
  if (written !== outputFrames) throw new Error(`补帧输出帧数不符：${written}/${outputFrames}`);
  const targetFps = fps * 2;
  await run([config.ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
    "-s", `${width}x${height}`, "-r", String(targetFps), "-i", out, "-i", config.input, "-map", "0:v:0", "-map", "1:a?",
    "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p", "-c:a", "copy", "-shortest",
    "-movflags", "+faststart", config.output], 65536);
  process.stdout.write(`${JSON.stringify({ width, height, sourceFrames: frames, outputFrames: written, fps, targetFps, inferenceMs: Math.round(performance.now() - started), runtimeVersion: runtime.env.versions.node })}\n`);
}
