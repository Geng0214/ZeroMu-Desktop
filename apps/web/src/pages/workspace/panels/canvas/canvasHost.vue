<template>
  <canvasPanel ref="panel" :runtimeKey="runtimeKey" :active="active" :settingsVisible="settingsVisible" />
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref } from "vue";
import type { ProductionSelection } from "@toonflow/server/production";
import axios from "axios";
import canvasPanel from "./index.vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { useWorkspaceStore } from "@/stores/workspace";
import { createCanvasMention, mentionNodeOutputs, queryMentionNodes, type MentionCanvasSource } from "@toonflow/server/agent/mentionSources";

const props = withDefaults(defineProps<{ active?: boolean; settingsVisible?: boolean }>(), { active: true, settingsVisible: false });
const panel = ref<InstanceType<typeof canvasPanel>>();
const runtimeKey = crypto.randomUUID();
const canvasId = computed(() => panel.value?.canvasId ?? "");
const canvasReady = computed(() => panel.value?.canvasReady ?? false);
const lifetime = new AbortController();
const workspaceStore = useWorkspaceStore();
onScopeDispose(() => lifetime.abort(new Error("工作区已关闭")));

function getCanvasContext() {
  return props.active ? panel.value?.getCanvasContext() : undefined;
}

const mentionSource: MentionCanvasSource = {
  currentCanvasId: () => canvasId.value,
  canvases: () => {
    const canvas = workspaceStore.independentCanvas;
    return canvas && canvasId.value ? [{ id: canvasId.value, name: canvas.name }] : [];
  },
  nodes(id, options) {
    if (id !== canvasId.value || !panel.value) return;
    const nodes = panel.value.getMentionNodes();
    return queryMentionNodes(nodes, `${workspaceStore.activeDirectory}:${id}:${nodes.length}`, options);
  },
  outputs(id, nodeId) {
    const node = id === canvasId.value ? panel.value?.findMentionNode(nodeId) : undefined;
    if (!node) throw new Error("节点已删除，请重新选择");
    return mentionNodeOutputs(node);
  },
  selectCanvas(id, nodeId, outputId) {
    const node = id === canvasId.value ? panel.value?.findMentionNode(nodeId) : undefined;
    if (!node) throw new Error("节点已删除，请重新选择");
    const directory = workspaceStore.independentCanvas?.directory;
    if (!directory) throw new Error("请先打开画布");
    return createCanvasMention(node, id, outputId, async path => {
      const text = await useWorkspaceFiles(directory).readText(path, 400001);
      if (text.length > 100000) throw new Error("文本引用最多支持 100000 个字符，请缩小内容后重试");
      return text;
    });
  },
};

async function locateTask(id: string, nodeId?: string) {
  if (id !== canvasId.value) throw new Error("任务所属画布未打开");
  if (!nodeId) return;
  const context = getCanvasContext();
  if (!context) throw new Error("画布仍未加载完成，请重新定位");
  await context.call({ name: "selectNodes", args: { nodeIds: [nodeId] } });
  await context.call({ name: "fitCanvas", args: { nodeIds: [nodeId] } });
}
async function applyProductionSelection(shotId: string, directory: string) {
  if (directory !== workspaceStore.independentCanvas?.directory) throw new Error("工作空间已切换，请重新同步采用结果");
  const { data } = await axios.get<{ data: ProductionSelection }>("/api/production/selection", { params: { directory, shotId }, headers: { "x-toonflow-workspace": "1" }, signal: lifetime.signal });
  if (directory !== workspaceStore.independentCanvas?.directory) throw new Error("工作空间已切换，采用记录保留在原工作空间");
  const selection = data.data;
  if (!selection.canvasId || !selection.nodeId) return selection;
  if (!panel.value || selection.canvasId !== canvasId.value) throw new Error("绑定画布暂无法打开，请重新同步");
  await panel.value.applyProductionSelection(selection, directory);
  return selection;
}
defineExpose({
  canvasId, canvasReady, getCanvasContext, locateTask, applyProductionSelection, mentionSource,
  hasProductionSelection: (id: string, nodeId: string, candidateId: string) =>
    id === canvasId.value && (panel.value?.hasProductionSelection(nodeId, candidateId) ?? false),
  flushSave: () => panel.value?.flushSave(),
  cancelSave: () => panel.value?.cancelSave(),
  async openOverview(id?: string) {
    if (!panel.value) throw new Error("画布尚未就绪");
    return panel.value.openOverview(id);
  },
  get saveBusy() { return panel.value?.saveBusy ?? false; },
});
</script>
