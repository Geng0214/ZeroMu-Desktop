import { computed, getCurrentInstance, inject, onMounted, onScopeDispose, readonly, ref, type Component, type Ref } from "vue";
import { useNode as useFlowNode, useVueFlow } from "@vue-flow/core";
import { isTypeCompatible, type NodeData, type NodeHandle } from "./connection";
import { isNodeOutput, type NodeOutputs } from "./values";
import { useNodeEvent } from "./nodeEvent";
import { nodeTools } from "./nodeTools";
import { useNodeFiles } from "./workspaceFiles";
import { useNodeAi } from "./nodeAi";
import { useNodeFfmpeg } from "./nodeFfmpeg";
import { useNodeModel } from "./nodeModel";
import { useNodeAsr } from "./nodeAsr";
import { useNodeServer } from "./nodeServer";
import { useNodePreviewReady } from "./useNodePreviewReady";

export type NodeOptions<T extends NodeOutputs = NodeOutputs> = {
  label?: string;
  icon?: Component;
  handles?: NodeHandle[];
  outputs?: T;
  restoreMediaTask?: "image" | "video" | "audio";
  onModelsChanged?: () => unknown;
};

export function useNode<T extends NodeOutputs = NodeOutputs>(options: NodeOptions<T> = {}) {
  const { id, node } = useFlowNode<NodeData>();
  const getNodeConfig = inject<((nodeType: string) => Record<string, unknown>) | undefined>("nodeConfig", undefined);
  const config = computed(() => readonly(getNodeConfig?.(node.type ?? "") ?? {}));
  const previewReady = useNodePreviewReady();
  const { updateNodeInternals } = useVueFlow();
  const defaults = getCurrentInstance()?.type as Pick<NodeOptions, "handles" | "icon"> | undefined;
  const handles = ref<NodeHandle[]>(options.handles ?? structuredClone(defaults?.handles ?? []));
  const savedOutputs = Object.fromEntries(Object.entries(node.data.outputs ?? {}).filter(([handleId, output]) => {
    const handle = handles.value.find(item => item.type === "source" && item.id === handleId);
    const defaultOutput = options.outputs?.[handleId];
    return handle && isNodeOutput(output) && isTypeCompatible(output.dataType, handle.dataType)
      && (!defaultOutput || defaultOutput.dataType === output.dataType);
  }));
  const outputs = ref({ ...options.outputs, ...savedOutputs }) as Ref<T>;
  const nodeProps = computed(() => ({
    previewReady: previewReady.value,
    label: node.data.label ?? options.label,
    icon: options.icon ?? defaults?.icon,
    handles: handles.value,
    outputs: outputs.value,
  }));
  const nodeEvent = useNodeEvent();
  inject<((id: string, events: typeof nodeEvent) => void) | undefined>("nodeFrameLifecycle", undefined)?.(id, nodeEvent);
  const getCanvasContext = inject<(() => { id: string; independentCanvasId?: string } | undefined) | undefined>("canvas", undefined);
  const { getWorkspaceFiles, nodeDirectory, nodeCanvasId, uploadFile, removeNodeFiles, useFileUrl, useMediaPreview, pickAsset, pickAssets } = useNodeFiles();
  const ai = useNodeAi({
    source: () => {
      const canvas = getCanvasContext?.();
      const canvasId = canvas?.independentCanvasId ?? canvas?.id;
      return { kind: "node", nodeId: id, ...(canvasId ? { canvasId } : {}) };
    },
    onModelsChanged: options.onModelsChanged,
  }, taskId => { node.data.generationTaskId = taskId; });

  const initialTaskId = node.data.generationTaskId;
  const mediaType = options.restoreMediaTask;
  if (initialTaskId && mediaType && ai.canGenerate) {
    const restore = new AbortController();
    onScopeDispose(() => restore.abort());
    onMounted(async () => {
      try {
        const workspace = getWorkspaceFiles();
        const directory = workspace.getDirectory?.();
        const canvasId = workspace.independentCanvasId;
        if (!directory || !canvasId) return;
        const currentOutputs: NodeOutputs = outputs.value;
        const originalOutput = JSON.stringify(currentOutputs[mediaType]);
        const task = await ai.resumeMediaTask(directory, initialTaskId, restore.signal);
        if (!task || restore.signal.aborted || node.data.generationTaskId !== initialTaskId
          || task.source.canvasId !== canvasId || task.source.nodeId !== id) return;
        const prefix = `${nodeDirectory(id)}/`;
        // 重绘等操作的中间结果位于子目录，应由原操作处理。
        const result = task.results.find(item => item.mediaType === mediaType && item.path.startsWith(prefix) && !item.path.slice(prefix.length).includes("/"));
        if (!result || JSON.stringify(currentOutputs[mediaType]) !== originalOutput) return;
        const output = { dataType: mediaType.toUpperCase(), value: { url: result.path, mimeType: result.mimeType } };
        if (isNodeOutput(output)) {
          currentOutputs[mediaType] = output;
          delete node.data.generationTaskId;
        }
      } catch (error) {
        if (!restore.signal.aborted) console.warn("无法恢复画布的生成结果", error);
      }
    });
  }

  return {
    id,
    node,
    config,
    previewReady,
    nodeProps,
    handles,
    outputs,
    nodeEvent,
    nodeTools,
    ai,
    model: useNodeModel(),
    ffmpeg: useNodeFfmpeg(),
    asr: useNodeAsr(),
    server: useNodeServer(),
    files: {
      getWorkspaceFiles,
      nodeDirectory,
      nodeCanvasId,
      useFileUrl,
      useMediaPreview,
      uploadFile: (file: File) => uploadFile(id, file),
      removeNodeFiles: () => removeNodeFiles(id),
      pickAsset: pickAsset && ((kind: "image" | "video" | "audio") => pickAsset(id, kind)),
      pickAssets: pickAssets && ((accept: string, multiple?: boolean, signal?: AbortSignal) => pickAssets(id, accept, multiple, signal)),
    },
    updateNodeInternals: () => updateNodeInternals([id]),
  };
}
