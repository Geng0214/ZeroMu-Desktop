/**
 * 固定的本机人声分离程序：ffmpeg 解出 44.1 kHz 双声道原始采样，
 * 按 HTDemucs 的 7.8 秒窗口（四分之一重叠）分块推理，取第 4 轨（人声）
 * 的时域残差与频谱重建结果相加，块间线性交叉淡化后写出人声与伴奏两条 WAV。
 */
export default async function separateWorker() {
  const config = JSON.parse(process.env.ZM_DEMUCS_WORKER ?? "{}") as {
    runtime: string; processor: string; model: string; ffmpeg: string; ffprobe: string;
    input: string; voice: string; music: string; work: string; maxSeconds: number;
  };
  if (typeof config.runtime !== "string" || typeof config.processor !== "string" || typeof config.model !== "string"
    || typeof config.ffmpeg !== "string" || typeof config.ffprobe !== "string" || typeof config.input !== "string"
    || typeof config.voice !== "string" || typeof config.music !== "string" || typeof config.work !== "string") throw new Error("本机人声分离运行环境不完整");

  const sampleRate = 44100;
  const channels = 2;
  const windowSamples = 343980;
  const stride = (windowSamples * 3) / 4;

  const run = async (argumentsList: string[], limit: number) => {
    const child = Bun.spawn(argumentsList, { stdout: "pipe", stderr: "pipe", windowsHide: true });
    const timer = setTimeout(() => child.kill(), 900000);
    try {
      const output = async () => {
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of child.stdout) {
          size += chunk.length;
          if (size > limit) { child.kill(); throw new Error("人声分离输出超出大小限制"); }
          chunks.push(chunk);
        }
        return Buffer.concat(chunks);
      };
      const [stdout, stderr, code] = await Promise.all([output(), new Response(child.stderr).text(), child.exited]);
      if (code !== 0) throw new Error(stderr.trim().slice(0, 800) || "音频处理未完成，请检查音轨");
      return stdout;
    } finally { clearTimeout(timer); }
  };

  const probe = JSON.parse((await run([config.ffprobe, "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=channels,sample_rate,duration", "-of", "json", config.input], 65536)).toString("utf8"));
  const stream = probe.streams?.[0];
  if (!stream) throw new Error("文件中没有可分离的音轨");
  const duration = Number(stream.duration ?? 0) || 0;
  if (duration > config.maxSeconds) throw new Error(`人声分离只处理不超过 ${config.maxSeconds} 秒的音频，请先裁剪`);
  const pcm = `${config.work}/decoded.f32`;
  await run([config.ffmpeg, "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", config.input,
    "-map", "0:a:0", "-ac", String(channels), "-ar", String(sampleRate), "-f", "f32le", pcm], 1024);

  const source = Bun.file(pcm);
  const total = source.size;
  if (!total || total % (4 * channels)) throw new Error("未能读取有效的音频采样");
  const sampleCount = total / 4;
  const chunkSamples = stride;
  const count = Math.ceil(sampleCount / chunkSamples);
  const reader = source.stream();
  const iterator = reader[Symbol.asyncIterator]();
  let carry = new Uint8Array(0);
  const readSamples = async (index: number) => {
    const start = index * chunkSamples * channels * 4;
    const size = Math.min(total - start, chunkSamples * channels * 4);
    while (carry.length < size) {
      const { value, done } = await iterator.next();
      if (done) break;
      const merged = new Uint8Array(carry.length + value.length);
      merged.set(carry);
      merged.set(value, carry.length);
      carry = merged;
    }
    if (carry.length < size) throw new Error("音频采样数据不完整");
    const bytes = new Uint8Array(carry.subarray(0, size));
    carry = carry.subarray(size);
    return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  };

  const runtime: typeof import("onnxruntime-node") = await import(config.runtime);
  const processor: {
    prepareModelInput(left: Float32Array, right: Float32Array): { waveform: Float32Array; magSpec: Float32Array; numBins: number; numFrames: number };
    standaloneIspec(spectrum: { leftReal: Float32Array; leftImag: Float32Array; rightReal: Float32Array; rightImag: Float32Array }, length: number): { left: Float32Array; right: Float32Array };
  } = await import(config.processor);
  const session = await runtime.InferenceSession.create(config.model, { executionProviders: ["cpu"], intraOpNumThreads: 2, interOpNumThreads: 1 });
  const timeInput = session.inputNames.includes("input") ? "input" : session.inputNames[0]!;
  const specInput = session.inputNames.includes("x") ? "x" : session.inputNames.find(name => name !== timeInput) ?? session.inputNames[1]!;

  const report = (payload: Record<string, unknown>) => { process.stdout.write(`${JSON.stringify(payload)}\n`); };
  report({ phase: "start", chunks: count, seconds: sampleCount / sampleRate });

  const predict = async (current: Float32Array, next: Float32Array) => {
    const windowLength = windowSamples * channels;
    const merged = new Float32Array(windowLength);
    merged.set(current.subarray(0, Math.min(current.length, windowLength)));
    if (current.length < windowLength) merged.set(next.subarray(0, windowLength - current.length), current.length);
    const left = new Float32Array(windowSamples);
    const right = new Float32Array(windowSamples);
    for (let frame = 0; frame < windowSamples; frame++) {
      left[frame] = merged[frame * 2]!;
      right[frame] = merged[frame * 2 + 1]!;
    }
    const { waveform, magSpec, numBins, numFrames } = processor.prepareModelInput(left, right);
    const feeds: Record<string, import("onnxruntime-node").Tensor> = {};
    feeds[timeInput] = new runtime.Tensor("float32", waveform, [1, channels, windowSamples]);
    feeds[specInput] = new runtime.Tensor("float32", magSpec, [1, 4, numBins, numFrames]);
    const outputs = await session.run(feeds);
    const values = Object.values(outputs);
    const time = values.find(tensor => tensor.dims.length === 4);
    const spec = values.find(tensor => tensor.dims.length === 5);
    if (!time || !spec) throw new Error("人声分离模型没有返回预期的音轨");
    const timeData = time.data as Float32Array;
    const specData = spec.data as Float32Array;
    if (timeData.length !== 4 * channels * windowSamples || specData.length !== 4 * 4 * numBins * numFrames) throw new Error("人声分离模型返回的音轨尺寸无效");
    const plane = numBins * numFrames;
    // 模型返回 drums / bass / other / vocals，只重建第 4 轨的频谱，并叠加该轨的时域残差。
    const channel = (index: number) => specData.subarray((12 + index) * plane, (13 + index) * plane);
    const rebuilt = processor.standaloneIspec({ leftReal: channel(0), leftImag: channel(1), rightReal: channel(2), rightImag: channel(3) }, windowSamples);
    const length = Math.min(merged.length, current.length + next.length);
    const vocals = new Float32Array(length);
    for (let frame = 0; frame < length / 2; frame++) {
      vocals[frame * 2] = rebuilt.left[frame]! + timeData[6 * windowSamples + frame]!;
      vocals[frame * 2 + 1] = rebuilt.right[frame]! + timeData[7 * windowSamples + frame]!;
    }
    return vocals;
  };

  const voiceParts: Float32Array[] = [];
  const musicParts: Float32Array[] = [];
  let current = await readSamples(0);
  let tail: Float32Array = new Float32Array(0);
  const started = Date.now();
  let inferred = 0;
  for (let index = 0; index < count; index++) {
    const next = index + 1 < count ? await readSamples(index + 1) : new Float32Array(0);
    const vocals = !next.length && tail.length === current.length ? tail : await predict(current, next);
    if (vocals !== tail) {
      const frames = Math.min(current.length, tail.length) / 2;
      for (let sample = 0; sample < frames * 2; sample++) {
        const blend = (Math.floor(sample / 2) + 1) / (frames + 1);
        vocals[sample] = tail[sample]! * (1 - blend) + vocals[sample]! * blend;
      }
    }
    tail = vocals.slice(current.length);
    const voice = vocals.slice(0, current.length);
    const music = new Float32Array(current.length);
    for (let sample = 0; sample < current.length; sample++) music[sample] = current[sample]! - voice[sample]!;
    voiceParts.push(voice);
    musicParts.push(music);
    current = next;
    inferred++;
    report({ phase: "progress", completed: inferred, chunks: count });
  }

  const merge = (parts: Float32Array[]) => {
    const length = parts.reduce((sum, part) => sum + part.length, 0);
    const merged = new Float32Array(length);
    let offset = 0;
    for (const part of parts) { merged.set(part, offset); offset += part.length; }
    return merged;
  };
  const wav = (samples: Float32Array) => {
    const bytes = new Uint8Array(44 + samples.length * 2);
    const view = new DataView(bytes.buffer);
    const tag = (offset: number, text: string) => { for (let i = 0; i < 4; i++) bytes[offset + i] = text.charCodeAt(i); };
    tag(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); tag(8, "WAVE");
    tag(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
    view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * channels * 2, true);
    view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true);
    tag(36, "data"); view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
      const value = Math.max(-1, Math.min(1, samples[i]!));
      view.setInt16(44 + i * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
    }
    return bytes;
  };
  await Bun.write(config.voice, wav(merge(voiceParts)));
  await Bun.write(config.music, wav(merge(musicParts)));
  report({ phase: "done", chunks: count, seconds: sampleCount / sampleRate, inferenceMs: Date.now() - started, sampleRate, runtimeVersion: runtime.env.versions.node });
}
