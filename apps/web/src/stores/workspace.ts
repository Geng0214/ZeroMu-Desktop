import { defineStore } from "pinia";
import { computed, ref, shallowRef } from "vue";
import axios from "axios";
import { useTaskCenterStore } from "./taskCenter";
import { settingsStorage } from "./settings";
import type { IndependentCanvas } from "@/lib/independentCanvas";

type WorkspaceRoot = { directory: string; name: string; workspaceId: string };
type WorkspaceState = { workspace: WorkspaceRoot | null; issues: string[] };
type PrevisScene = { directory: string; name: string };
const headers = { "x-toonflow-workspace": "1" };

function legacyPrevisScenes(): PrevisScene[] {
  try {
    const raw = settingsStorage.getItem("toonflow.projectList");
    const scenes: unknown = raw && JSON.parse(raw)?.previsScenes;
    if (Array.isArray(scenes)) return scenes.filter(scene => typeof scene?.directory === "string" && typeof scene?.name === "string");
  } catch (cause) {
    console.warn("旧版白模预演列表读取失败", cause);
  }
  return [];
}

export const useWorkspaceStore = defineStore("workspace", () => {
  const workspaceRoot = ref<WorkspaceRoot | null>(null);
  const independentCanvas = shallowRef<IndependentCanvas>();
  const activeDirectory = computed(() => independentCanvas.value?.directory ?? workspaceRoot.value?.directory);
  const activeName = computed(() => independentCanvas.value?.name ?? workspaceRoot.value?.name);
  const issues = ref<string[]>([]);
  const startupError = ref("");
  const previsScenes = ref(legacyPrevisScenes());
  let initializing: Promise<void> | undefined;

  function applyState(state: WorkspaceState) {
    if (workspaceRoot.value?.directory !== state.workspace?.directory) independentCanvas.value = undefined;
    workspaceRoot.value = state.workspace;
    issues.value = state.issues;
    startupError.value = "";
    useTaskCenterStore().studioDirectory = activeDirectory.value ?? "";
  }
  async function refresh() {
    const { data } = await axios.get<{ data: WorkspaceState }>("/api/workspace/state", { headers });
    applyState(data.data);
  }
  function initialize() {
    if (!initializing) initializing = refresh().catch(cause => {
      startupError.value = axios.isAxiosError(cause) ? cause.response?.data?.message || cause.message : String(cause);
      initializing = undefined;
    });
    return initializing;
  }
  async function selectWorkspace(directory: string) {
    await initializing;
    const { data } = await axios.post<{ data: WorkspaceState }>("/api/workspace/select", { directory }, { headers });
    applyState(data.data);
    initializing = Promise.resolve();
  }
  function setIndependentCanvas(canvas?: IndependentCanvas) {
    independentCanvas.value = canvas;
    useTaskCenterStore().studioDirectory = activeDirectory.value ?? "";
  }
  return { workspaceRoot, activeDirectory, activeName, independentCanvas, issues, startupError, previsScenes, initialize, refresh, selectWorkspace, setIndependentCanvas };
}, { persist: { key: "zeromu.workspace", pick: ["previsScenes"] } });
