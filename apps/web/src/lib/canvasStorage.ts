import { projectLayoutVersion, toonflowLayoutVersion } from './projectPaths';
import { useWorkspaceStore } from '@/stores/workspace';
import type useWorkspaceFiles from './workspaceFiles';
import { canvasContentName, canvasInfoName } from '@/pages/workspace/canvasFile';

export function canvasProjects() {
  const workspace = useWorkspaceStore();
  const projects = [...workspace.projectList, ...(workspace.selectedProject ? [workspace.selectedProject] : [])];
  return [...new Map(projects.map(project => [project.directory, project])).values()];
}
export async function canvasLayout(directory: string) {
  const version = await projectLayoutVersion(directory);
  return { folder: [1, 3, 4, 5].includes(version) ? 'canvases' : '', folderCanvas: version === 4 || version === 5, recursive: version === toonflowLayoutVersion };
}

const canvasSearchExcluded = new Set(['assets', '.agent', '.git', 'node_modules', 'zeromutrash']);

export async function listCanvasEntries(files: ReturnType<typeof useWorkspaceFiles>, folder: string, recursive: boolean, signal?: AbortSignal) {
  const { entries } = await files.list(folder, signal);
  if (recursive) {
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (entry.type !== 'directory' || entry.name.startsWith('.canvas') || canvasSearchExcluded.has(entry.name.toLowerCase())) continue;
      const children = (await files.list(entry.path, signal)).entries;
      if (children.some(child => child.name === canvasContentName) && children.some(child => child.name === canvasInfoName)) {
        const info = await files.readJson<{ zeromuCanvasInfo?: boolean }>(`${entry.path}/${canvasInfoName}`, signal).catch(() => null);
        if (info?.zeromuCanvasInfo === true) continue;
      }
      entries.push(...children);
    }
  }
  return entries;
}
export async function ensureCanvasDirectory(): Promise<string> {
  const workspace = useWorkspaceStore();
  await workspace.initialize();
  if (!workspace.project) {
    const { default: router } = await import('@/router');
    await router.push({ path: '/home' });
    throw new Error('请先打开工作空间');
  }
  return workspace.project.directory;
}
