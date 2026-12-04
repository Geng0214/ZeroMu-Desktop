import { isAbsolute, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeAtomic } from "@toonflow/file";
import { validateSourcePolicy } from "./sourcePolicy";
// 固定 CPU 渲染所需的依赖，保留 Sharp 平台包，去掉 Kiln 的可选 WebGPU 后端。
import kilnLock from "./kilnLock.json";

export type KilnRenderResult = { glb: Buffer; tris: number; meta: Record<string, unknown>; warnings: string[]; artifactGlbSha256: string; buildCache?: { key: string; hit: boolean }; [key: string]: unknown };
type KilnControls = { deadlineMs?: number; maxGlbBytes?: number; maxResponseBytes?: number; signal?: AbortSignal };
type KilnContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
export type KilnHost = {
  defs: { name: string; description: string; inputSchema: unknown }[];
  callTool(name: string, args: Record<string, unknown>, request: { signal: AbortSignal }): Promise<{ content: KilnContent[]; isError?: boolean }>;
};
type EvaluatorLaunch = { command: string; args: string[]; env: NodeJS.ProcessEnv };
type KilnRuntime = {
  mcp: { createKilnToolHost(context: Record<string, unknown>): KilnHost };
  cache: { createCachedEvaluatorPort(evaluator: { render: typeof evaluateKiln }, options: { cache: { get(key: string): Promise<KilnRenderResult | undefined>; put(key: string, result: KilnRenderResult): Promise<void> }; identity(): string }): { render: typeof evaluateKiln } };
  views: { MemoryCaptureCache: new (maxBytes: number) => unknown };
  evaluator: {
    renderGLBViaProcessLaunch(code: string, options: Record<string, unknown>, controls: KilnControls, launch: EvaluatorLaunch): Promise<KilnRenderResult>;
    sanitizedEvaluatorEnv(): NodeJS.ProcessEnv;
  };
  launch: EvaluatorLaunch;
  helperNames: ReadonlySet<string>;
};

const kilnVersion = "1.6.0";
const runtimePackage = { private: true, type: "module", dependencies: { "@instruktlabs/kiln": kilnVersion } };
const forbiddenHelpers = new Set(["console", "loadApprovedTexture"]);
let runtime: Promise<KilnRuntime> | undefined;
let preparation: Promise<KilnRuntime> | undefined;
let compiling = false;

async function runtimeRoot(create = false) {
  const directory = process.env.TOONFLOW_KILN_DATA_DIR;
  if (!directory || !isAbsolute(directory)) throw new Error("当前宿主未配置 Kiln 运行目录");
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  const resolved = await realpath(directory);
  if (relative(directory, resolved)) throw new Error("Kiln 运行目录指向了其他位置");
  return resolved;
}

async function nodePermissions() {
  const nodePath = Bun.which("node");
  if (!nodePath) throw new Error("Kiln 需要 Node.js 22.2 或更新版本");
  const version = Bun.spawn([nodePath, "--version"], { stdout: "pipe", stderr: "ignore", timeout: 5000, windowsHide: true });
  const versionText = (await new Response(version.stdout).text()).trim();
  const match = /^v(\d+)\.(\d+)\./.exec(versionText);
  if (await version.exited || !match || Number(match[1]) < 22 || Number(match[1]) === 22 && Number(match[2]) < 2) throw new Error("Kiln 需要 Node.js 22.2 或更新版本");
  return { nodePath, flag: Number(match[1]) === 22 && Number(match[2]) < 13 ? "--experimental-permission" : "--permission" };
}

async function loadRuntime(directory?: string): Promise<KilnRuntime> {
  directory ??= join(await runtimeRoot(), kilnVersion);
  const base = await realpath(directory);
  if (relative(directory, base)) throw new Error("Kiln 固定版本目录指向了其他位置");
  const kilnRoot = join(base, "node_modules", "@instruktlabs", "kiln");
  const manifest = JSON.parse(await readFile(join(kilnRoot, "package.json"), "utf8"));
  if (manifest.version !== kilnVersion) throw new Error("Kiln 运行版本不一致，请重新准备固定版本");
  const { nodePath, flag } = await nodePermissions();
  const load = (specifier: string) => import(pathToFileURL(Bun.resolveSync(specifier, base)).href);
  // 固定 SDK 版本的子进程入口支持传递经过限制的 Node 启动参数。
  const [mcp, primitives, cache, views, evaluator] = await Promise.all([
    load("@instruktlabs/kiln/mcp"), load("@instruktlabs/kiln/primitives"), load("@instruktlabs/kiln/cache"), load("@instruktlabs/kiln/views"),
    import(pathToFileURL(join(kilnRoot, "lib", "evaluator", "subprocess.js")).href),
  ]);
  const globals = primitives.buildSandboxGlobals() as Record<string, unknown>;
  const helperNames = new Set(Object.keys(globals).filter(name => typeof globals[name] === "function" && !forbiddenHelpers.has(name)));
  // ACT: SDK 启动时静态加载 Sharp。在支持 drop 的 Node 上预载后立即撤回原生模块权限。
  const sharp = pathToFileURL(Bun.resolveSync("sharp", kilnRoot)).href;
  const preload = `data:text/javascript,${encodeURIComponent(`import ${JSON.stringify(sharp)};process.permission.drop?.("addon");`)}`;
  const args = ["--max-old-space-size=512", "--disable-proto=delete", flag, "--allow-addons", `--allow-fs-read=${base}`, "--import", preload, join(kilnRoot, "dist", "evaluator-worker.mjs")];
  return { mcp, evaluator, cache, views, helperNames, launch: { command: nodePath, args, env: evaluator.sanitizedEvaluatorEnv() } };
}

export async function getKilnRuntime() {
  if (preparation) return preparation;
  runtime ??= loadRuntime().catch(error => { runtime = undefined; throw new Error(`Kiln 尚未就绪，请调用 kilnPrepare。${error instanceof Error ? error.message : ""}`); });
  return runtime;
}

export async function prepareKiln(signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!preparation) {
    const available = getKilnRuntime();
    const pending = available.catch(async () => {
      signal?.throwIfAborted();
      await nodePermissions();
      const root = await runtimeRoot(true);
      const stage = await mkdtemp(join(root, "install"));
      try {
        await writeAtomic(join(stage, "package.json"), JSON.stringify(runtimePackage, null, 2));
        await writeAtomic(join(stage, "bun.lock"), JSON.stringify(kilnLock));
        const deadline = AbortSignal.timeout(420000);
        const installSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
        installSignal.throwIfAborted();
        const child = Bun.spawn([process.execPath, "install", "--production", "--frozen-lockfile", "--ignore-scripts", "--no-progress", "--registry", "https://registry.npmjs.org"], {
          cwd: stage, stdout: "ignore", stderr: "pipe", windowsHide: true, signal: installSignal,
        });
        let errors = "";
        for await (const chunk of child.stderr) if (errors.length < 16000) errors += Buffer.from(chunk).toString("utf8").slice(0, 16000 - errors.length);
        const exitCode = await child.exited;
        signal?.throwIfAborted();
        if (deadline.aborted) throw new Error("Kiln 依赖下载超过 7 分钟，请检查网络后重试");
        if (exitCode !== 0) throw new Error(`Kiln 下载失败，请检查网络后重试。${errors.slice(-1500)}`);
        const destination = join(root, kilnVersion);
        try { await rename(stage, destination); }
        catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== "EEXIST" && code !== "ENOTEMPTY" && code !== "EPERM") throw error;
        }
        return loadRuntime(destination);
      } finally {
        await rm(stage, { recursive: true, force: true });
      }
    });
    preparation = pending.then(loaded => {
      runtime = Promise.resolve(loaded);
      return loaded;
    }).finally(() => { preparation = undefined; });
  }
  const loaded = await preparation;
  signal?.throwIfAborted();
  return loaded;
}

export async function evaluateKiln(code: string, options: Record<string, unknown> = {}, controls: KilnControls = {}): Promise<KilnRenderResult> {
  controls.signal?.throwIfAborted();
  const loaded = await getKilnRuntime();
  validateSourcePolicy(code, loaded.helperNames);
  if (compiling) throw new Error("Kiln 正在编译另一个模型，请等待后重试");
  compiling = true;
  try {
    const result = await loaded.evaluator.renderGLBViaProcessLaunch(code, { ...options, instance: "off", geometryPolicy: "strict" }, {
      deadlineMs: Math.min(45000, controls.deadlineMs ?? 45000),
      maxGlbBytes: Math.min(16 * 1024 * 1024, controls.maxGlbBytes ?? Infinity),
      maxResponseBytes: Math.min(28 * 1024 * 1024, controls.maxResponseBytes ?? Infinity),
      signal: controls.signal,
    }, loaded.launch);
    if (result.tris > 50000) throw new Error("模型超过 50000 个三角形，请降低几何细分或拆分资产");
    return result;
  } finally {
    compiling = false;
  }
}
