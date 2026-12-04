import { existsSync, open, readFileSync } from "@toonflow/file";
import { basename, join } from "node:path";

// v4：一个画布一个文件夹，draftContent.json + canvasInfo.json + cover.webp。
export const canvasContentName = "draftContent.json";
export const toonflowLayoutVersion = 6;
export const toonflowWorkspaceMarker = ".agent/zeromu/workspace.json";

export async function readCanvasHeader(path: string) {
  const handle = await open(path, "r");
  const header = Buffer.alloc(4096);
  try {
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    const text = header.toString("utf8", 0, bytesRead);
    return /^\s*\{/.test(text) && /"toonflowCanvas"\s*:\s*true\s*[,}]/.test(text);
  } finally { await handle.close(); }
}

export function projectLayoutVersion(directory: string) {
  if (existsSync(join(directory, toonflowWorkspaceMarker))) return toonflowLayoutVersion;
  const compactPath = join(directory, "data", "layout.json");
  if (existsSync(compactPath)) {
    const version = JSON.parse(readFileSync(compactPath, "utf8")).zeromuProjectLayout;
    if (version !== 3 && version !== 4 && version !== 5) throw new Error("工作空间目录格式不受支持，请保留原文件并更新客户端");
    return version;
  }
  const path = join(directory, "projectData", "layout.json");
  if (!existsSync(path)) return 0;
  try {
    const version = JSON.parse(readFileSync(path, "utf8")).zeromuProjectLayout;
    return version === 2 ? 2 : 1;
  } catch { return 1; }
}

export function hasProjectLayout(directory: string) {
  return projectLayoutVersion(directory) > 0;
}

export function projectCanvasFolder(directory: string) {
  return [1, 3, 4, 5].includes(projectLayoutVersion(directory)) ? "canvases" : "";
}

// 画布内容文件路径转显示名：v4 文件夹画布取文件夹名，其余取文件名。
export function canvasDisplayName(canvasId: string, folderCanvas = true) {
  return folderCanvas && canvasId.endsWith(`/${canvasContentName}`)
    ? canvasId.slice(0, -(canvasContentName.length + 1)).split("/").pop()!
    : basename(canvasId, ".json");
}

// 旧格式保留原路径；新格式集中到 canvases、assets、data。
export function projectPath(directory: string, path: string) {
  const version = projectLayoutVersion(directory);
  if (!version) return path;
  if (version >= 3) {
    const prefixes: Record<string, string> = {
      "zeromuWorkspace.json": "data/workspace.json",
      "zeromuProject.json": "data/project.json",
      "projectImportState.json": "data/importState.json",
      projectData: "data",
      "library/files": "assets/library",
      "library/metadata.json": "data/assetMetadata.json",
      promptLibrary: "data/promptLibrary",
      studioDrafts: "data/drafts",
      studioReferences: "assets/studio",
      projectBackups: "data/backups",
      productionTasks: "data/tasks",
      productionBatches: "data/tasks/batches",
      productionTransfers: "data/history/transfers",
      productionImageEdits: "data/history/imageEdits",
      productionTemplateInputs: "data/history/templateInputs",
      productionLibraryImports: "data/history/libraryImports",
      productionExports: "data/exports",
      projectImports: "data/cache/imports",
      zeromuTrash: "data/trash",
      ".agent": "data/agent",
      skill: "data/skills",
      tools: "data/tools",
      "AGENTS.md": "data/agents.md",
    };
    const prefix = Object.keys(prefixes).find(prefix => path === prefix || path.startsWith(`${prefix}/`));
    if (!prefix) return path;
    const mapped = prefixes[prefix] + path.slice(prefix.length);
    if (version !== toonflowLayoutVersion) return mapped;
    // Toonflow 的会话、技能和工具保留原路径。制作索引放在 Agent 私有目录下，避免被识别为画布。
    if ([".agent", "skill", "tools", "AGENTS.md"].includes(prefix)) return path;
    return mapped === "data" || mapped.startsWith("data/") ? ".agent/zeromu" + mapped.slice(4) : mapped;
  }
  const prefixes: Record<string, string> = {
    "assets/production": "references/versions",
    "assets/transfers": "references/transfers",
    studioDrafts: "projectData/drafts",
    studioReferences: "references/studio",
    projectBackups: "projectData/backups",
    productionTasks: "projectData/tasks",
    productionBatches: "projectData/tasks/batches",
    productionTransfers: "projectData/history/transfers",
    productionImageEdits: "projectData/history/imageEdits",
    productionTemplateInputs: "projectData/history/templateInputs",
    productionLibraryImports: "projectData/history/libraryImports",
    productionExports: "exports",
    projectImports: "projectData/cache/imports",
  };
  const prefix = Object.keys(prefixes).find(prefix => path === prefix || path.startsWith(`${prefix}/`));
  return prefix ? prefixes[prefix] + path.slice(prefix.length) : path;
}
