import { defineStore } from "pinia";
import { computed, ref, shallowRef } from "vue";
import axios from "axios";
import { useTaskCenterStore } from "./taskCenter";
import type { IndependentCanvas } from "@/lib/independentCanvas";

export type Project = { directory: string; name: string; lastOpenedAt: number; projectId?: string; layout?: "organized" | "legacy" | "toonflow"; canvasCount?: number; updatedAt?: number };
type WorkspaceRoot = { directory: string; name: string; workspaceId: string };
type WorkspaceState = { workspace: WorkspaceRoot | null; projects: Project[]; project: Project | null; recoverableProjects?: Project[]; issues: string[] };
const headers = { "x-toonflow-workspace": "1" };

export const useWorkspaceStore = defineStore("workspace", () => {
  const workspaceRoot = ref<WorkspaceRoot | null>(null);
  const selectedProject = ref<Project | null>(null);
  const independentCanvas = shallowRef<IndependentCanvas>();
  // 独立画布的目录直接作为现有编辑器读写根，项目列表继续保存真实工作空间。
  const project = computed<Project | null>(() => {
    const canvas = independentCanvas.value;
    return canvas ? { directory: canvas.directory, name: canvas.name, lastOpenedAt: canvas.updatedAt } : selectedProject.value;
  });
  const projectList = ref<Project[]>([]);
  const legacyProjects = ref<Project[]>([]);
  const recoverableProjects = ref<Project[]>([]);
  const issues = ref<string[]>([]);
  const startupError = ref("");
  const lastCanvas = ref<{ directory: string; canvasId: string }>();
  const previsScenes = ref<{ directory: string; name: string }[]>([]);
  let initializing: Promise<void> | undefined;

  function applyState(state: WorkspaceState) {
    workspaceRoot.value = state.workspace;
    projectList.value = state.projects;
    legacyProjects.value = [];
    recoverableProjects.value = state.recoverableProjects ?? [];
    selectedProject.value = state.project;
    issues.value = state.issues;
    startupError.value = "";
    useTaskCenterStore().studioDirectory = project.value?.directory ?? "";
  }
  async function refresh() {
    const { data } = await axios.get<{ data: WorkspaceState }>("/api/workspace/state", { headers });
    applyState(data.data);
  }
  function initialize() {
    if (!initializing) initializing = (async () => {
      // 旧版本记录过的项目目录仍可直接作为独立项目打开。
      legacyProjects.value = [...new Map([...legacyProjects.value, ...projectList.value.filter(item => !item.projectId)].map(item => [item.directory, item])).values()];
      try { await refresh(); }
      catch (cause) {
        workspaceRoot.value = null; selectedProject.value = null;
        if (projectList.value.length) projectList.value = [];
        startupError.value = axios.isAxiosError(cause) ? cause.response?.data?.message || cause.message : String(cause);
        initializing = undefined;
      }
    })();
    return initializing;
  }
  async function selectWorkspace(directory: string) {
    const { data } = await axios.post<{ data: WorkspaceState }>("/api/workspace/select", { directory }, { headers });
    applyState(data.data);
    initializing = Promise.resolve();
  }
  async function openProject(path: string, previousDirectory = path, signal?: AbortSignal) {
    await initialize();
    const { data } = await axios.post<{ data: Project }>("/api/workspace/openProject", { directory: path }, { headers, signal });
    signal?.throwIfAborted();
    const previous = projectList.value.find(item => item.directory === previousDirectory);
    const opened = previous ? { ...data.data, name: previous.name } : data.data;
    selectedProject.value = opened;
    projectList.value = [opened, ...projectList.value.filter(item => item.directory !== previousDirectory && item.directory !== data.data.directory)];
    useTaskCenterStore().studioDirectory = project.value?.directory ?? "";
    return opened;
  }
  function setIndependentCanvas(canvas?: IndependentCanvas) {
    independentCanvas.value = canvas;
    useTaskCenterStore().studioDirectory = project.value?.directory ?? "";
  }
  return { workspaceRoot, project, selectedProject, independentCanvas, projectList, legacyProjects, recoverableProjects, issues, startupError, lastCanvas, previsScenes, initialize, refresh, selectWorkspace, openProject, setIndependentCanvas };
}, { persist: { key: "toonflow.projectList", pick: ["projectList", "legacyProjects", "lastCanvas", "previsScenes"] } });
