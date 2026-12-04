import axios from "axios";
import useWorkspaceFiles from "./workspaceFiles";

export const toonflowLayoutVersion = 6;

// v4：一个画布一个文件夹（draftContent.json + canvasInfo.json + cover.webp）。
export async function projectLayoutVersion(directory: string) {
  const files = useWorkspaceFiles(directory);
  try {
    const workspace = await files.readJson<{ zeromuWorkspace?: boolean }>(".agent/zeromu/workspace.json");
    if (workspace?.zeromuWorkspace !== true) throw new Error("工作空间记录无效，请重新选择完整的工作空间");
    return toonflowLayoutVersion;
  } catch (cause) {
    if (!axios.isAxiosError(cause) || cause.response?.status !== 404) throw cause;
  }
  try {
    const layout = await files.readJson<{ zeromuProjectLayout?: number }>("data/layout.json");
    if (layout.zeromuProjectLayout !== 3 && layout.zeromuProjectLayout !== 4 && layout.zeromuProjectLayout !== 5) throw new Error("工作空间目录格式不受支持，请更新客户端");
    return layout.zeromuProjectLayout!;
  } catch (cause) {
    if (!axios.isAxiosError(cause) || cause.response?.status !== 404) throw cause;
  }
  try {
    const layout = await files.readJson<{ zeromuProjectLayout?: number }>("projectData/layout.json");
    return layout.zeromuProjectLayout === 2 ? 2 : 1;
  } catch (cause) {
    if (axios.isAxiosError(cause) && cause.response?.status === 404) return 0;
    throw cause;
  }
}
export async function organizedProject(directory: string) {
  return (await projectLayoutVersion(directory)) > 0;
}
export async function legacyProjectAssets(directory: string) {
  return await projectLayoutVersion(directory) === 1;
}
export async function projectHistoryPath(directory: string, name: string) {
  const version = await projectLayoutVersion(directory);
  if (version === toonflowLayoutVersion) return `.agent/zeromu/history/${name}`;
  return version >= 3 ? `data/history/${name}` : version > 0 ? `projectData/history/${name}` : name;
}
export async function projectReferencesPath(directory: string) {
  const version = await projectLayoutVersion(directory);
  return version >= 3 ? "assets/studio" : version > 0 ? "references/studio" : "studioReferences";
}
