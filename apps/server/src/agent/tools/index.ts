import { t } from "@/lib/i18n";
import { currentProviderRevision, effectiveMediaRequest, listMediaModels } from "@/utils/media/generation";
import { validateModelCapabilities } from "@/utils/media/capabilities";
import { generateTask } from "@/utils/media/tasks";
import { assertCurrentQuote, quoteMediaCost, readCostPolicy } from "@/utils/media/costs";
import { createWorkspaceFfmpeg } from "@/utils/ffmpeg";
import { assertFileNotOpen } from "@/utils/mcp/control";
import { basename, dirname, join, relative, resolve } from "node:path";
import { access, constants, copyFile, lstat, mkdir, readFile, readdir, rm, rmdir, stat, withFileAccess } from "@toonflow/file";
import {
  defineTool, createReadToolDefinition, createWriteToolDefinition, createEditToolDefinition, createLsToolDefinition,
  detectSupportedImageMimeTypeFromFile, type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { CanvasContext, QuestionContext, ToolContext, ToolFiles, MediaGenerationRequest, MediaTaskSource } from "@toonflow/tools-scaffold/runtime";
import conf from "@/utils/conf";
import { isWithin, resolveWorkspacePath, writeWorkspaceFile, lockWorkspaceFiles, protectWorkspaceRoot } from "@/utils/workspace/files";
import { listTools, loadTool, validateToolConfig } from "@/utils/plugins/tools";
import { createSkillContext } from "@/agent/skills";
import { createAssetContext } from "@/agent/assets";
import { assertProductionWrite } from "@/utils/production/format";
import { readProject, updateProject } from "@/utils/production";
import { shotInputSchema } from "@/utils/production/schema";
import { z } from "zod";
import { createMcpAgentTools } from "@/utils/mcp/servers";
import { canvasSchemas, isNodeToolAllowed } from "@toonflow/tool-canvas/runtime";
import { assertAgentNodeToolAllowed, getAgentNodeToolPermissions } from "@/agent/bridge/canvas";
import { createSandboxContext } from "@toonflow/tool-sandbox/host";
import { createBrowserContext } from "@/utils/browser";

export function createAgentToolContext(cwd: string, config: Record<string, unknown> = {}, canvas?: CanvasContext, question?: QuestionContext): ToolContext {
  const sourceCanvas = canvas;
  if (sourceCanvas) {
    canvas = {
      get id() { return sourceCanvas.id; },
      get tools() {
        const permissions = getAgentNodeToolPermissions();
        return sourceCanvas.tools.filter(tool => isNodeToolAllowed(tool.name, permissions));
      },
      getNodeLabel: sourceCanvas.getNodeLabel?.bind(sourceCanvas),
      async call(request, signal) {
        if (request.name === "nodeTools") assertAgentNodeToolAllowed(canvasSchemas.nodeTools.parse(request.args).name);
        const result = await sourceCanvas.call(request, signal);
        if (request.name !== "getNodeTools" || !result || typeof result !== "object" || !("nodeTools" in result) || !Array.isArray(result.nodeTools)) return result;
        const permissions = getAgentNodeToolPermissions();
        const nodeTools = result.nodeTools.filter(tool => tool && typeof tool.name === "string" && isNodeToolAllowed(tool.name, permissions));
        return { ...result, nodeTools };
      },
    };
  }
  async function generate(mediaType: "image" | "video" | "audio", input: MediaGenerationRequest, signal?: AbortSignal, source?: Partial<MediaTaskSource>) {
    signal?.throwIfAborted();
    const original = structuredClone(input);
    const providerRevision = await currentProviderRevision(original.providerId);
    const request = await effectiveMediaRequest(mediaType, original);
    const model = (await listMediaModels()).find(model => model.providerId === request.providerId && model.modelId === request.modelId && model.type === mediaType);
    if (!model) throw new Error("所选模型已改变或不可用，请重新查询模型列表");
    validateModelCapabilities(model, mediaType, request);
    const project = await readProject(cwd);
    if (source?.projectId && source.projectId !== project?.projectId) throw new Error("生成所属工作空间已变化，请重新核对范围。");
    const sourceCanvasId = canvas?.id ?? source?.canvasId;
    const shot = project?.shots.find(shot => !shot.archived && (source?.shotId ? shot.shotId === source.shotId : !!source?.nodeId && shot.canvasId === sourceCanvasId && shot.nodeId === source.nodeId));
    const shotReferenceVersions = shot && structuredClone(shot.references);
    const shotReferenceLabel = shotReferenceVersions?.map(reference => { const asset = project?.assets.find(asset => asset.assetId === reference.assetId); return `${asset?.name ?? "素材"} · v${(asset?.versionIds.indexOf(reference.versionId) ?? -1) + 1}${reference.role ? ` · ${reference.role}` : ""}`; }).join("；");
    const quote = quoteMediaCost(await readCostPolicy(), mediaType, request);
    const costLabel = quote.kind === "estimated" ? `预估 ${quote.money.currency} ${quote.money.amount}；单价来源：${quote.rate.source}；更新于 ${new Date(quote.rate.updatedAt).toLocaleString()}，以渠道账单为准。` : `费用未知：${quote.reason}，以渠道账单为准。`;
    if (await currentProviderRevision(request.providerId) !== providerRevision) throw new Error("渠道或模型能力已改变，请重新查询模型列表。");
    const preferences = conf.get("settings", {}).agentPreferences as { autoGenerateMedia?: boolean } | undefined;
    // 默认不自动生成媒体；用户在设置里显式开启后才直接执行。
    if (preferences?.autoGenerateMedia !== true) {
      if (!question) throw new Error("当前会话无法确认生成，请在画布中手动执行。");
      const { prompt, ...parameters } = request;
      const answer = await question.ask(source?.toolCallId ?? crypto.randomUUID(), {
        title: `确认生成${{ image: "图片", video: "视频", audio: "音频" }[mediaType]}`,
        question: `渠道：${model.providerLabel || model.providerId}\n模型：${model.label || model.modelId}\n本次范围：1 个任务；${costLabel}\n参数与参考素材：\n${JSON.stringify(parameters, null, 2)}${shot ? `\n镜头资料快照（不替代实际媒体输入）：${shotReferenceLabel || "无"}` : ""}\n\n提示词${prompt.length > 600 ? `（前 600 字，共 ${prompt.length} 字）` : ""}：\n${prompt.slice(0, 600)}`,
        options: ["确认生成", "取消生成"],
      }, signal);
      if (answer.skipped || answer.answer !== "确认生成") throw new Error("用户未确认生成。请停止本次生成，等待用户的新指令。");
    }
    signal?.throwIfAborted();
    if (await currentProviderRevision(request.providerId) !== providerRevision) throw new Error("确认期间渠道或模型能力已改变，请重新查询模型并确认本次生成。");
    assertCurrentQuote(quote, quoteMediaCost(await readCostPolicy(), mediaType, request));
    return generateTask(cwd, mediaType, original, { ...source, projectId: source?.projectId ?? project?.projectId, shotId: shot?.shotId ?? source?.shotId, kind: "agent", ...(canvas ? { canvasId: canvas.id } : {}) }, signal, { request, providerRevision, quote, shotReferenceVersions });
  }
  const skillsDirectory = join(dirname(conf.path), "skills");
  const resolvePath = async (path: string, readOnly = false) => {
    const absolute = resolve(cwd, path);
    const root = readOnly && isWithin(skillsDirectory, absolute) ? skillsDirectory : cwd;
    return (await resolveWorkspacePath(root, relative(root, absolute), true)).path;
  };
  const withWritePaths = async (paths: string[], operation: (targets: string[]) => Promise<void>, readOnlyCount = 0, includeParents = false) => {
    const targets = await Promise.all(paths.map(path => resolvePath(path)));
    await assertProductionWrite(cwd, targets.slice(readOnlyCount), includeParents);
    const release = lockWorkspaceFiles(targets);
    try { await operation(targets); }
    finally { release(); }
  };
  const files: ToolFiles = {
    readFile: async (path, readOnly = false) => readFile(await resolvePath(path, readOnly)),
    access: async (path, readOnly = false) => access(await resolvePath(path, readOnly)),
    stat: async (path, readOnly = false) => stat(await resolvePath(path, readOnly)),
    readdir: async (path, readOnly = false) => readdir(await resolvePath(path, readOnly)),
    detectImageMimeType: async (path, readOnly = false) => {
      const target = await resolvePath(path, readOnly);
      return withFileAccess([target], "read", () => detectSupportedImageMimeTypeFromFile(target));
    },
    writeFile: (path, content, exclusive = false) => withWritePaths([path], async ([target]) => {
      await assertFileNotOpen(cwd, path);
      await writeWorkspaceFile(target, content, exclusive);
    }),
    mkdir: (path, recursive = false) => withWritePaths([path], async ([target]) => {
      await mkdir(target, { recursive });
    }),
    rename: async (path, target) => {
      const [source, destination] = await Promise.all([resolvePath(path), resolvePath(target)]);
      await assertProductionWrite(cwd, [source!, destination!], true);
      await assertFileNotOpen(cwd, path);
      await assertFileNotOpen(cwd, target);
      protectWorkspaceRoot(cwd, source);
      protectWorkspaceRoot(cwd, destination);
      await (await import("@/utils/production")).renameWorkspaceEntry(cwd, source!, resolve(dirname(destination!), basename(resolve(cwd, target))));
    },
    remove: (path, recursive = false) => withWritePaths([path], async ([target]) => {
      await assertFileNotOpen(cwd, path);
      protectWorkspaceRoot(cwd, target);
      if ((await lstat(target)).isDirectory() && !recursive) await rmdir(target);
      else await rm(target, { recursive });
    }, 0, true),
    copyFile: (path, target, exclusive = false) => withWritePaths([path, target], async ([source, destination]) => {
      await copyFile(source, destination, exclusive ? constants.COPYFILE_EXCL : 0);
    }, 1),
  };
  return {
    cwd, config, files, resolvePath, writeFile: files.writeFile, canvas, question, skills: createSkillContext(cwd), assets: createAssetContext(cwd),
    sandbox: createSandboxContext({ files, resolvePath }),
    browser: createBrowserContext(cwd),
    ffmpeg: signal => createWorkspaceFfmpeg(cwd, signal),
    media: {
      listModels: listMediaModels,
      generateImage: (request, signal, source) => generate("image", request, signal, source),
      generateVideo: (request, signal, source) => generate("video", request, signal, source),
      generateAudio: (request, signal, source) => generate("audio", request, signal, source),
    },
    sdk: {
      defineTool, createReadToolDefinition, createWriteToolDefinition, createEditToolDefinition, createLsToolDefinition,
      detectSupportedImageMimeTypeFromFile: path => files.detectImageMimeType(path, true),
    },
  };
}

export type AgentTools = ToolDefinition[] & { dispose(): Promise<void> };

export async function createAgentTools(cwd: string, canvas?: CanvasContext, question?: QuestionContext, signal?: AbortSignal, includeMcp = true): Promise<AgentTools> {
  const plugins: Awaited<ReturnType<typeof loadTool>>["plugin"][] = [];
  let externalMcp: Awaited<ReturnType<typeof createMcpAgentTools>> | undefined;
  const dispose = async () => { await Promise.allSettled([...plugins.map(plugin => plugin.dispose()), externalMcp?.dispose()]); };
  const tools: ToolDefinition[] = [{
    name: "getProjectProduction", label: "读取制作记录",
    description: "读取当前工作空间的制作单元、镜头、固定素材版本、候选和用户采用状态。没有制作记录时返回 null；不得把文字评价当作已采用或已检查状态。",
    parameters: z.toJSONSchema(z.strictObject({})),
    async execute(_id, _params, signal) {
      signal?.throwIfAborted(); const project = await readProject(cwd);
      return { content: [{ type: "text", text: JSON.stringify(project) }], details: project };
    },
  }];
  const names = new Set(tools.map(tool => tool.name));
  const context = createAgentToolContext(cwd, {}, canvas, question);
  try {
    for (const item of await listTools()) {
      signal?.throwIfAborted();
      if (!item.enabled) continue;
      if (item.loadError) throw new Error(`${item.displayName}：${item.loadError}`);
      const { plugin, metadata } = await loadTool(item.name);
      plugins.push(plugin);
      const config = await validateToolConfig(plugin, item.config);
      const definitions = await plugin.createTools({ ...context, config });
      for (const tool of definitions) {
        if (!tool.name || typeof tool.execute !== "function") throw new Error(t`${item.displayName} 返回了无效的工具`);
        if (names.has(tool.name)) throw new Error(t`工具名称重复：${tool.name}`);
        names.add(tool.name);
        tools.push({
          ...tool,
          async execute(toolCallId, params, signal, ...rest) {
            const mediaNames = ["generateImage", "generateVideo", "generateAudio"];
            const nodeCall = tool.name === "nodeTools" ? canvasSchemas.nodeTools.parse(params) : undefined;
            if (nodeCall) assertAgentNodeToolAllowed(nodeCall.name);
            const operation = nodeCall?.name.slice(5) ?? tool.name;
            const preferences = conf.get("settings", {}).agentPreferences as { autoGenerateMedia?: boolean } | undefined;
            if (preferences?.autoGenerateMedia !== true && nodeCall && mediaNames.includes(operation)) {
              if (!question) throw new Error("当前会话无法确认生成，请在画布中手动执行。");
              const label = { generateImage: "图片", generateVideo: "视频", generateAudio: "音频" }[operation];
              const prompt = nodeCall.args.prompt;
              const answer = await question.ask(toolCallId, {
                title: `确认生成${label}`,
                question: `Agent 准备生成${label}，是否继续？${typeof prompt === "string" ? `\n\n${prompt.slice(0, 600)}` : ""}`,
                options: ["确认生成", "取消生成"],
              }, signal);
              if (answer.skipped || answer.answer !== "确认生成") throw new Error("用户未确认生成。请停止本次生成，等待用户的新指令。");
              assertAgentNodeToolAllowed(nodeCall.name);
            }
            signal?.throwIfAborted();
            return tool.execute(toolCallId, params, signal, ...rest);
          },
          promptGuidelines: [
            ...(metadata.prompt ? [metadata.prompt] : []),
            ...(tool.promptGuidelines ?? []),
          ],
        });
      }
    }
    if (includeMcp) {
      externalMcp = await createMcpAgentTools(signal);
      for (const tool of externalMcp.tools) {
        if (names.has(tool.name)) throw new Error(t`工具名称重复：${tool.name}`);
        names.add(tool.name);
        tools.push(tool);
      }
    }
    signal?.throwIfAborted();
    return Object.defineProperty(tools, "dispose", { value: dispose }) as AgentTools;
  } catch (error) { await dispose(); throw error; }
}
