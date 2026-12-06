<template>
  <div class="sceneProject" inert aria-hidden="true">
    <vue-flow v-if="nodes" :id="flowId" :nodes="nodes" :nodeTypes="nodeTypes" :nodesDraggable="false"
      :nodesConnectable="false" :elementsSelectable="false" :deleteKeyCode="null" />
  </div>
  <assetLibrary ref="assetLibraryRef" />
</template>

<script setup lang="ts">
import axios from "axios";
import { markRaw, onBeforeUnmount, onMounted, provide, shallowRef, watch } from "vue";
import { ElMessage } from "element-plus";
import { VueFlow, useVueFlow, type Node, type NodeTypesObject } from "@vue-flow/core";
import type { AssetExportEntries, NodePersistenceContext, NodeProjectContext } from "@toonflow/nodes-scaffold/nodeDocument";
import { useNodeToolsContext } from "@toonflow/nodes-scaffold/nodeTools";
import { uploadNodeFile } from "@toonflow/nodes-scaffold/workspaceFiles";
import assetClient from "@/lib/assetClient";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { readCanvasLibraryModel } from "@/pages/workspace/panels/canvas/canvasDrop";
import { loadNodeComponent } from "@/pages/workspace/panels/canvas/loadNodeComponent";
import assetLibrary from "@/pages/workspace/panels/canvas/components/assetLibrary.vue";
import "@vue-flow/core/dist/style.css";

type SceneFile = { toonflowCanvas: true; nodes: Node[]; edges: unknown[]; viewport: { x: number; y: number; zoom: number } };
export type PrevisRequest = { prompt: string; format: string; model?: string; images: File[]; thinking?: string };
export type SceneOpenMode = "open" | "new" | "generate";
const props = defineProps<{ directory: string; mode: SceneOpenMode; request?: PrevisRequest }>();
const emit = defineEmits<{ close: []; opened: [directory: string] }>();
const flowId = `previs-${crypto.randomUUID()}`;
const flow = useVueFlow(flowId);
const getNodeTools = useNodeToolsContext();
const assetLibraryRef = shallowRef<InstanceType<typeof assetLibrary>>();
let assetTarget: Awaited<ReturnType<InstanceType<typeof assetLibrary>["chooseFolder"]>>;
const lifetime = new AbortController();
onBeforeUnmount(() => lifetime.abort());
const projectPath = "白模预演.json";
const nodeType = "remote-trumanMap";
const nodes = shallowRef<Node[]>();
const nodeTypes = shallowRef<NodeTypesObject>({});
let files: ReturnType<typeof useWorkspaceFiles> | undefined;
let project: SceneFile | undefined;
let nodeId = "";
let savedText: string | undefined;
let pending = Promise.resolve();

function showError(error: unknown) {
  ElMessage.error(axios.isAxiosError(error) ? error.response?.data?.message || error.message : error instanceof Error ? error.message : "无法打开白模场景");
}

function saveProject(signal?: AbortSignal) {
  const save = pending.then(async () => {
    signal?.throwIfAborted();
    const node = flow.findNode(nodeId);
    if (!files || !project || !node) throw new Error("白模场景尚未载入");
    const text = JSON.stringify({ ...project, nodes: project.nodes.map(item => item.id === nodeId ? { ...item, data: node.data } : item) }, null, 2) + "\n";
    if (text === savedText) return;
    await files.write(projectPath, text, false, signal, savedText);
    savedText = text;
  });
  pending = save.catch(() => {});
  return save;
}

async function startPrevis(request: PrevisRequest) {
  const signal = lifetime.signal;
  const tools = getNodeTools();
  const startTool = request.model ? "node:editorAgentChat" : "node:editorPrevisScript";
  const call = (name: `node:${string}`, args: Record<string, unknown> = {}) => tools.call({ nodeId, name, args }, signal);
  for (let attempt = 0; !tools.list([nodeId], [startTool]).next().value; attempt++) {
    signal.throwIfAborted();
    if (attempt >= 200) throw new Error("场景编辑器未就绪，请在打开后重试生成");
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await call("node:editorCameras", { action: "format", format: request.format });
  const target = files;
  if (!target) throw new Error("白模场景尚未载入");
  const images: string[] = [];
  for (const file of request.images) {
    signal.throwIfAborted();
    images.push(await uploadNodeFile({
      mkdir: path => target.mkdir(path, signal),
      write: (path, content, exclusive) => target.write(path, content, exclusive, signal),
    }, nodeId, file));
  }
  let result = await call(startTool, request.model
    ? { message: request.prompt, model: request.model, images, ...(request.thinking ? { thinking: request.thinking } : {}) }
    : { script: request.prompt });
  while (result && typeof result === "object" && "running" in result && result.running && "jobId" in result && typeof result.jobId === "string") {
    result = await call("node:editorWait", { jobId: result.jobId });
  }
  if (result && typeof result === "object" && "error" in result && typeof result.error === "string") throw new Error(result.error);
  if (!request.model && result && typeof result === "object" && "objects" in result && result.objects === 0) throw new Error("未识别出可布景的地点，请补充场景地点或选择文本模型");
  await call("node:editorSave");
}

provide("workspaceFiles", () => {
  if (!files) throw new Error("白模场景尚未载入");
  return files;
});
provide("nodePersistence", (): NodePersistenceContext | undefined => files && ({
  directory: files.getDirectory(),
  canvasPath: projectPath,
  save: saveProject,
}));
provide("chooseSceneLibraryModel", async (signal: AbortSignal) => {
  const combined = AbortSignal.any([signal, lifetime.signal]);
  if (combined.aborted) return;
  const choice = await assetLibraryRef.value?.chooseModel(combined);
  if (!choice || combined.aborted) return;
  return readCanvasLibraryModel(choice.directory, choice.path, combined);
});
provide("nodeProject", {
  close(error?: unknown) {
    if (error) showError(error);
    emit("close");
  },
  async chooseAssetFolder(name: string) {
    assetTarget = undefined;
    try { assetTarget = await assetLibraryRef.value?.chooseFolder(name); }
    catch (error) { showError(error); }
    return assetTarget?.path;
  },
  saveAssets,
} satisfies NodeProjectContext);

async function saveAssets(folder: string, entries: AssetExportEntries, signal?: AbortSignal) {
  const choice = assetTarget;
  assetTarget = undefined;
  if (!choice || choice.path !== folder) throw new Error("请选择素材库导出位置");
  const { directory } = choice;
  const parent = folder.slice(0, folder.lastIndexOf("/") + 1);
  const staging = `${parent}.previs-${crypto.randomUUID()}`;
  const folders = new Set<string>();
  const written: string[] = [];
  async function mkdir(path: string) {
    signal?.throwIfAborted();
    await assetClient.post("/api/assets/mkdir", { directory, path });
    folders.add(path);
  }

  // ACT: 逐个写入临时目录，文件全部成功后再改名，避免半个导出包占用正式名称。
  try {
    await mkdir(staging);
    for await (const entry of entries) {
      const parts = entry.path.split("/");
      for (let index = 1; index < parts.length; index++) {
        const path = `${staging}/${parts.slice(0, index).join("/")}`;
        if (!folders.has(path)) await mkdir(path);
      }
      signal?.throwIfAborted();
      const path = `${staging}/${entry.path}`;
      await assetClient.put("/api/assets/save", entry.file, { params: { directory, path }, headers: { "Content-Type": "application/octet-stream" } });
      written.push(path);
    }
    for (let number = 1; ; number++) {
      signal?.throwIfAborted();
      const target = number === 1 ? folder : `${folder} (${number})`;
      try {
        await assetClient.post("/api/assets/rename", { directory, path: staging, target });
        return target;
      } catch (error) {
        if (!isExistingPath(error) || number >= 99) throw error;
      }
    }
  } catch (error) {
    for (const path of [...written, ...[...folders].reverse()]) {
      await assetClient.delete("/api/assets/remove", { data: { directory, path } }).catch(cleanupError => console.warn("无法清理白模导出临时文件", path, cleanupError));
    }
    throw error;
  }
}

function isExistingPath(error: unknown) {
  return axios.isAxiosError<{ data?: { code?: string } }>(error) && error.response?.data.data?.code === "EEXIST";
}
watch(() => flow.findNode(nodes.value?.[0]?.id ?? "")?.data, (value, previous) => {
  if (value && previous) saveProject().catch(showError);
}, { deep: true });

onMounted(async () => {
  try {
    const [{ data }, listing] = await Promise.all([
      axios.get<{ data: { name: string; enabled?: boolean; url: string }[] }>("/api/nodes/get", { headers: { "x-toonflow-workspace": "1", "Cache-Control": "no-cache" }, signal: lifetime.signal }),
      useWorkspaceFiles(props.directory).list("", lifetime.signal),
    ]);
    const plugin = data.data.find(item => item.name === "trumanMap" && item.enabled !== false && item.url === "/api/nodes/files?name=trumanMap");
    if (!plugin) throw new Error("请在插件市场启用白模预演");
    let component = await loadNodeComponent(plugin.name, plugin.url);
    if (!("nodeProject" in component) || component.nodeProject !== true) component = await loadNodeComponent(plugin.name, plugin.url, true);
    lifetime.signal.throwIfAborted();
    if (!("nodeProject" in component) || component.nodeProject !== true) throw new Error("当前版本的插件无法独立打开白模场景");
    const target = useWorkspaceFiles(listing.directory);
    const existing = listing.entries.some(entry => entry.path === projectPath && entry.type === "file");
    if (props.mode === "generate" && !listing.empty) throw new Error("生成预演请选择空文件夹");
    if (existing) {
      savedText = await target.readText(projectPath, undefined, lifetime.signal);
      project = JSON.parse(savedText) as SceneFile;
    } else {
      if (props.mode === "open") throw new Error("请选择包含「白模预演.json」的场景文件夹");
      const scene: SceneFile = { toonflowCanvas: true, nodes: [{ id: crypto.randomUUID(), type: nodeType, position: { x: 0, y: 0 }, data: { label: "白模预演" } }], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
      savedText = JSON.stringify(scene, null, 2) + "\n";
      await target.write(projectPath, savedText, true, lifetime.signal);
      project = scene;
    }
    const node = project?.toonflowCanvas === true && Array.isArray(project.nodes) ? project.nodes.find(item =>
      item?.type === nodeType && typeof item.id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(item.id)) : undefined;
    if (!node) throw new Error("该目录里的白模预演文件无效");
    files = target;
    nodeId = node.id;
    nodeTypes.value = { [nodeType]: markRaw(component) };
    nodes.value = [{ ...node, data: node.data && typeof node.data === "object" && !Array.isArray(node.data) ? node.data : { label: "白模预演" } }];
    emit("opened", listing.directory);
    if (props.request) void startPrevis(props.request).catch(error => { if (!lifetime.signal.aborted) showError(error); });
  } catch (error) {
    if (lifetime.signal.aborted) return;
    showError(error);
    emit("close");
  }
});
</script>

<style scoped lang="scss">
.sceneProject {
  position: fixed;
  inset: 0 auto auto 0;
  width: 320px;
  height: 240px;
  visibility: hidden;
  pointer-events: none;
}
</style>
