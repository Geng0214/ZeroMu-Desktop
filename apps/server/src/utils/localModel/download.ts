import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, relative } from "node:path";
import { constants, copyFile, lstat, mkdir, open, readFile, realpath, unlink } from "@toonflow/file";
import conf from "@/utils/conf";
import { findLocalModel, localModels, type LocalModelDefinition, type LocalModelSource } from "./catalog";

type DownloadPhase = "idle" | "downloading" | "ready" | "cancelled" | "failed";
type DownloadState = { phase: DownloadPhase; received: number; error?: string };

const states = new Map<string, DownloadState>();
const controllers = new Map<string, AbortController>();
const verified = new Map<string, { mtimeMs: number; size: number }>();
const allowedHosts = ["hf-mirror.net", "hf-mirror.com", "huggingface.co", "cdn-lfs.huggingface.co", "cdn-lfs.hf.co", "cas-bridge.xethub.hf.co"];

function invalid(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status, submissionRejected: true });
}

function stateOf(id: string) {
  const current = states.get(id);
  if (current) return current;
  const created: DownloadState = { phase: "idle", received: 0 };
  states.set(id, created);
  return created;
}

function setState(id: string, state: DownloadState) {
  states.set(id, state);
  return state;
}

export function modelDirectory(model: LocalModelDefinition) {
  return join(dirname(conf.path), "localModels", model.id);
}

export function modelPath(model: LocalModelDefinition) {
  return join(modelDirectory(model), model.fileName);
}

async function modelReady(model: LocalModelDefinition) {
  const path = modelPath(model);
  const metadata = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!metadata) return false;
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size !== model.bytes) invalid(`${model.label}模型文件不完整，请重新下载；现有普通文件会保留副本`, 409);
  const cached = verified.get(model.id);
  if (cached && cached.mtimeMs === metadata.mtimeMs && cached.size === metadata.size) return true;
  if (createHash("sha256").update(await readFile(path)).digest("hex") !== model.sha256) invalid(`${model.label}模型摘要与固定版本不符，请重新下载；现有文件会保留副本`, 409);
  verified.set(model.id, { mtimeMs: metadata.mtimeMs, size: metadata.size });
  return true;
}

export async function localModelStatus(id: string) {
  const model = findLocalModel(id);
  if (!model) invalid("未知的本机模型", 404);
  const current = stateOf(model.id);
  if (!controllers.has(model.id)) {
    try {
      if (await modelReady(model)) return { ...setState(model.id, { phase: "ready", received: model.bytes }), model };
      if (current.phase === "ready") setState(model.id, { phase: "idle", received: 0 });
      verified.delete(model.id);
    } catch (error) {
      return { ...setState(model.id, { phase: "failed", received: 0, error: error instanceof Error ? error.message : "模型无法读取" }), model };
    }
  }
  return { ...current, model };
}

export async function listLocalModels() {
  return Promise.all(localModels.map(async model => ({ ...(await localModelStatus(model.id)), model })));
}

async function downloadSource(model: LocalModelDefinition, source: LocalModelSource, signal: AbortSignal, range?: string) {
  let address = new URL(source.url);
  let response: Response | undefined;
  for (let redirect = 0; redirect < 5; redirect++) {
    signal.throwIfAborted();
    if (address.protocol !== "https:" || !allowedHosts.includes(address.hostname)) invalid("模型下载发生了不受支持的跳转", 502);
    response = await fetch(address, { redirect: "manual", signal, ...(range ? { headers: { Range: range } } : {}) });
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location || redirect === 4) invalid("模型下载跳转过多或缺少目标", 502);
    address = new URL(location, address);
  }
  if (!response?.ok || !response.body) invalid("模型下载失败，请稍后重新下载", 502);
  return response;
}

// ACT: 大模型单连接容易被镜像限速，按体积切成多段并发拉取；小模型仍走单连接。
function segmentCount(bytes: number) {
  return bytes >= 96 * 1024 ** 2 ? 8 : bytes >= 24 * 1024 ** 2 ? 4 : 1;
}

async function supportsRange(model: LocalModelDefinition, source: LocalModelSource, signal: AbortSignal) {
  const response = await downloadSource(model, source, signal, "bytes=0-0");
  const supported = response.status === 206;
  await response.body?.cancel();
  return supported;
}

async function downloadSingle(model: LocalModelDefinition, source: LocalModelSource, signal: AbortSignal, path: string, resetIdle: () => void) {
  const response = await downloadSource(model, source, signal);
  const handle = await open(path, "wx", 0o600);
  const hash = createHash("sha256");
  let received = 0;
  try {
    for await (const chunk of response.body!) {
      signal.throwIfAborted();
      resetIdle();
      received += chunk.length;
      if (received > model.bytes) invalid("模型下载大小与固定版本不符", 502);
      let written = 0;
      while (written < chunk.length) written += (await handle.write(chunk.subarray(written))).bytesWritten;
      hash.update(chunk);
      setState(model.id, { phase: "downloading", received });
    }
  } finally { await handle.close().catch(() => {}); }
  if (received !== model.bytes || hash.digest("hex") !== model.sha256) invalid(`${source.label} 返回的模型校验失败`, 502);
}

async function downloadParallel(model: LocalModelDefinition, source: LocalModelSource, signal: AbortSignal, temporary: string, resetIdle: () => void, parts: string[]) {
  const count = segmentCount(model.bytes);
  const step = Math.ceil(model.bytes / count);
  const pieces = Array.from({ length: count }, (_, index) => {
    const start = index * step;
    return { start, end: Math.min(start + step, model.bytes) - 1, received: 0, path: `${temporary}.part${index}` };
  });
  parts.push(...pieces.map(piece => piece.path));
  let total = 0;
  await Promise.all(pieces.map(async piece => {
    const response = await downloadSource(model, source, signal, `bytes=${piece.start}-${piece.end}`);
    if (response.status !== 206) invalid("当前线路不支持分段下载", 502);
    const handle = await open(piece.path, "wx", 0o600);
    try {
      for await (const chunk of response.body!) {
        signal.throwIfAborted();
        resetIdle();
        let written = 0;
        while (written < chunk.length) written += (await handle.write(chunk.subarray(written))).bytesWritten;
        piece.received += chunk.length;
        total += chunk.length;
        if (total > model.bytes) invalid("模型下载大小与固定版本不符", 502);
        setState(model.id, { phase: "downloading", received: total });
      }
    } finally { await handle.close().catch(() => {}); }
    if (piece.received !== piece.end - piece.start + 1) invalid("模型分片长度不符", 502);
  }));
  // 分片顺序拼接并统一校验摘要，任何一段损坏都会被摘要拦住。
  const hash = createHash("sha256");
  const handle = await open(temporary, "wx", 0o600);
  try {
    for (const piece of pieces) {
      const data = await readFile(piece.path);
      hash.update(data);
      let written = 0;
      while (written < data.length) written += (await handle.write(data.subarray(written))).bytesWritten;
    }
  } finally { await handle.close().catch(() => {}); }
  if (hash.digest("hex") !== model.sha256) invalid(`${source.label} 返回的模型校验失败`, 502);
}

async function downloadModel(model: LocalModelDefinition, signal: AbortSignal) {
  const directory = modelDirectory(model);
  await mkdir(directory, { recursive: true });
  const offset = relative(await realpath(dirname(conf.path)), await realpath(directory));
  if (isAbsolute(offset) || offset === ".." || offset.startsWith("..\\") || offset.startsWith("../")) invalid("模型安装目录超出应用数据范围", 403);
  try {
    if (await modelReady(model)) {
      setState(model.id, { phase: "ready", received: model.bytes });
      return;
    }
  } catch (error) {
    if (!(error instanceof Error) || !("status" in error) || error.status !== 409) throw error;
    const prior = await lstat(modelPath(model));
    if (!prior.isFile() || prior.isSymbolicLink()) invalid("模型缓存位置不是普通文件，请检查应用数据目录后重试", 409);
    await copyFile(modelPath(model), join(directory, `preserved${crypto.randomUUID().replaceAll("-", "")}.onnx`), constants.COPYFILE_EXCL);
    await unlink(modelPath(model));
    verified.delete(model.id);
  }
  const temporary = join(directory, `download${crypto.randomUUID().replaceAll("-", "")}.onnx`);
  const parts: string[] = [];
  const cleanupParts = async () => {
    while (parts.length) await unlink(parts.pop()!).catch(() => {});
  };
  try {
    let lastError: unknown;
    for (const source of model.sources) {
      signal.throwIfAborted();
      // 单个镜像长时间没有新数据时主动断开并换下一个线路，避免卡在慢源上无法自愈。
      const sourceController = new AbortController();
      const forward = () => sourceController.abort();
      signal.addEventListener("abort", forward, { once: true });
      let idle: ReturnType<typeof setTimeout> | undefined;
      const resetIdle = () => {
        clearTimeout(idle);
        idle = setTimeout(() => sourceController.abort(), 45000);
      };
      try {
        resetIdle();
        if (segmentCount(model.bytes) > 1 && await supportsRange(model, source, sourceController.signal)) {
          await downloadParallel(model, source, sourceController.signal, temporary, resetIdle, parts);
        } else {
          await downloadSingle(model, source, sourceController.signal, temporary, resetIdle);
        }
        lastError = undefined;
        break;
      } catch (error) {
        signal.throwIfAborted();
        lastError = sourceController.signal.aborted && !signal.aborted
          ? new Error(`${source.label} 下载超时，请换一个网络环境后重试`) : error;
        await cleanupParts();
        await unlink(temporary).catch(() => {});
      } finally {
        clearTimeout(idle);
        signal.removeEventListener("abort", forward);
      }
    }
    if (lastError) throw lastError;
    signal.throwIfAborted();
    await copyFile(temporary, modelPath(model), constants.COPYFILE_EXCL);
    verified.delete(model.id);
    if (!await modelReady(model)) invalid("模型安装未完成", 500);
    setState(model.id, { phase: "ready", received: model.bytes });
  } finally {
    await cleanupParts();
    await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

export function startLocalModelDownload(id: string) {
  const model = findLocalModel(id);
  if (!model) invalid("未知的本机模型", 404);
  if (controllers.has(model.id)) invalid(`正在下载${model.label}，请等待或先取消`, 409);
  const controller = new AbortController();
  controllers.set(model.id, controller);
  const timeout = setTimeout(() => controller.abort(new Error("模型下载超时，请重新下载")), 15 * 60 * 1000);
  setState(model.id, { phase: "downloading", received: 0 });
  void downloadModel(model, controller.signal).catch(error => {
    const cancelled = controller.signal.aborted && controller.signal.reason?.name === "AbortError";
    setState(model.id, {
      phase: cancelled ? "cancelled" : "failed",
      received: stateOf(model.id).received,
      ...(cancelled ? {} : { error: controller.signal.aborted ? "模型下载超时，请重新下载" : error instanceof Error ? error.message : "模型下载失败" }),
    });
  }).finally(() => {
    clearTimeout(timeout);
    if (controllers.get(model.id) === controller) controllers.delete(model.id);
  });
  return { ...stateOf(model.id), model };
}

export function cancelLocalModelDownload(id: string) {
  const model = findLocalModel(id);
  if (!model) invalid("未知的本机模型", 404);
  controllers.get(model.id)?.abort();
  return { ...stateOf(model.id), model };
}

export async function requireLocalModel(id: string) {
  const model = findLocalModel(id);
  if (!model) invalid("未知的本机模型", 404);
  if (!await modelReady(model)) invalid(`请先下载${model.label}模型`, 424);
  return { model, path: modelPath(model) };
}
