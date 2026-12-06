<template>
  <selectionHandle
    v-if="!singleGroupSelected"
    ref="selectionHandleRef"
    @start="startSelectionConnection"
    @release="(event, nodes) => openMenu(event, true, [], undefined, nodes)" />
  <selectionHandle
    v-for="group in groups"
    :key="group.id"
    ref="groupHandleRefs"
    :nodes="[group]"
    @start="startSelectionConnection"
    @release="(event, nodes) => openMenu(event, true, [], undefined, nodes)" />
  <el-dropdown
    ref="menu"
    trigger="contextmenu"
    virtualTriggering
    :virtualRef="menuAnchor"
    placement="bottom-start"
    :showArrow="false"
    :showTimeout="0"
    :hideTimeout="0"
    :hideOnClick="false"
    @command="handleCommand"
    @visibleChange="(visible: boolean) => !visible && clearConnection()">
    <template #dropdown>
      <el-dropdown-menu
        ref="menuList"
        class="nodeMenu"
        :aria-label="menuLevel === 'selection' ? '选区操作' : menuLevel === 'arrange' ? '整理选中节点' : menuLevel === 'actions' ? '操作菜单' : '添加节点和资源'">
        <template v-if="menuLevel === 'selection'">
          <el-dropdown-item command="duplicateSelection" :icon="IconCopyPlus" :disabled="selectionBusy || deleting || !selectedNodes.length">
            创建副本
          </el-dropdown-item>
          <el-dropdown-item command="arrange" :icon="IconLayoutGrid" :disabled="!canArrangeSelection">
            <span>整理选中节点</span>
            <icon-chevron-right class="nextIcon" :size="14" />
          </el-dropdown-item>
          <el-dropdown-item
            command="deleteSelection"
            :icon="IconTrash"
            :disabled="selectionBusy || deleting || !selectedNodes.some((node) => node.deletable !== false)">
            {{ deleting ? "删除中…" : `删除选中节点（${selectedNodes.length}）` }}
          </el-dropdown-item>
        </template>
        <template v-else-if="menuLevel === 'arrange'">
          <el-dropdown-item command="selection" :icon="IconChevronLeft">返回选区操作</el-dropdown-item>
          <el-divider />
          <el-dropdown-item command="horizontal" :icon="IconLayoutColumns" :disabled="!canArrangeSelection">水平排列</el-dropdown-item>
          <el-dropdown-item command="vertical" :icon="IconLayoutRows" :disabled="!canArrangeSelection">垂直排列</el-dropdown-item>
          <el-dropdown-item command="grid" :icon="IconLayoutGrid" :disabled="!canArrangeSelection">宫格排列</el-dropdown-item>
        </template>
        <template v-else-if="menuLevel === 'actions'">
          <el-dropdown-item command="upload" :icon="IconUpload" :disabled="!uploadFiles">上传</el-dropdown-item>
          <el-dropdown-item command="nodes" :icon="IconPlus">
            <span>添加节点</span>
            <icon-chevron-right class="nextIcon" :size="14" />
          </el-dropdown-item>
          <el-divider />
          <el-dropdown-item command="undo" :icon="IconArrowBackUp" :disabled="!canUndo">
            <span>撤销</span>
            <span v-if="undoShortcut" class="shortcut">{{ undoShortcut }}</span>
          </el-dropdown-item>
          <el-dropdown-item command="redo" :icon="IconArrowForwardUp" :disabled="!canRedo">
            <span>重做</span>
            <span v-if="redoShortcut" class="shortcut">{{ redoShortcut }}</span>
          </el-dropdown-item>
          <el-divider />
          <el-dropdown-item command="paste" :icon="IconClipboard" :disabled="!pasteNode || pasting">
            <span>{{ pasting ? "粘贴中…" : "粘贴" }}</span>
            <span v-if="pasteShortcut" class="shortcut">{{ pasteShortcut }}</span>
          </el-dropdown-item>
        </template>
        <template v-else>
          <el-dropdown-item v-if="!directNodes" command="actions" :icon="IconChevronLeft">返回操作菜单</el-dropdown-item>
          <el-dropdown-item v-else-if="!showChooserSections" disabled class="sectionTitle">添加节点</el-dropdown-item>
          <el-dropdown-item v-if="showChooserSections" disabled class="sectionTitle">添加节点</el-dropdown-item>
          <el-dropdown-item v-if="preparingNodes" disabled>正在读取可连接节点…</el-dropdown-item>
          <el-dropdown-item v-for="node in menuNodes" :key="node.type" :command="node.type">
            <component :is="node.icon" class="nodeTypeIcon" :size="16" />
            {{ node.label }}
          </el-dropdown-item>
          <el-dropdown-item v-if="!preparingNodes && (pendingHandle || pendingGroup.length) && !filteredNodes.length" disabled>没有可连接的节点</el-dropdown-item>
          <template v-if="showChooserSections">
            <el-divider />
            <el-dropdown-item disabled class="sectionTitle">添加资源</el-dropdown-item>
            <el-dropdown-item command="upload" :icon="IconUpload" :disabled="!uploadFiles">上传</el-dropdown-item>
            <el-dropdown-item command="generationHistory" :icon="IconHistory" :disabled="historyLoading">从生成历史选择</el-dropdown-item>
          </template>
        </template>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
  <el-dialog v-model="historyVisible" class="historyDialog" title="从生成历史选择" width="min(760px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose>
    <p v-if="historyLoading && !historyItems.length" role="status">正在读取工作空间的生成历史…</p>
    <el-alert v-if="historyError" :title="historyError" type="error" :closable="false" />
    <el-empty v-if="!historyLoading && !historyError && !historyItems.length" description="工作空间还没有可复用的图片、视频或音频生成结果" />
    <div v-if="historyItems.length" class="historyPicker">
      <div class="historyList" role="group" aria-label="生成历史文件">
        <button v-for="item in historyItems" :key="item.id" type="button" class="historyItem" :class="{ selected: selectedHistory?.id === item.id }" :aria-pressed="selectedHistory?.id === item.id" :disabled="historyAdding" @click="selectedHistory = item">
          <component :is="historyKinds[item.mediaType].icon" :size="18" />
          <span>
            <strong :title="item.name">{{ item.name }}</strong>
            <small :title="item.canvasName">{{ item.canvasName }}</small>
            <small>{{ historyKinds[item.mediaType].label }} · {{ formatHistoryTime(item.createdAt) }}</small>
          </span>
        </button>
        <el-button v-if="historyCursor" class="historyMore" text :loading="historyLoading" :disabled="historyAdding" @click="loadGenerationHistory(true)">加载更多</el-button>
      </div>
      <div class="historyPreview" aria-label="生成结果预览">
        <el-alert v-if="historyPreviewError" :title="historyPreviewError" type="error" :closable="false" />
        <img v-else-if="historyPreviewUrl && selectedHistory?.mediaType === 'image'" :src="historyPreviewUrl" :alt="selectedHistory.name" @error="historyPreviewError = '无法预览此生成结果'" />
        <video v-else-if="historyPreviewUrl && selectedHistory?.mediaType === 'video'" :src="historyPreviewUrl" controls playsinline preload="metadata" @error="historyPreviewError = '无法预览此生成结果'" />
        <audio v-else-if="historyPreviewUrl" :src="historyPreviewUrl" controls preload="metadata" @error="historyPreviewError = '无法预览此生成结果'" />
        <span v-else-if="selectedHistory" role="status">正在读取预览…</span>
        <span v-else>选择一项预览</span>
      </div>
    </div>
    <template #footer>
      <el-button @click="historyVisible = false">取消</el-button>
      <el-button v-if="historyError && !historyItems.length" :loading="historyLoading" @click="loadGenerationHistory()">重新读取</el-button>
      <el-button type="primary" :loading="historyAdding" :disabled="!selectedHistory || historyLoading" @click="addHistoryAsset">添加到画布</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { getNodeIcon } from "@toonflow/nodes-scaffold/nodeIcons";
import { newGenerationData } from "@/lib/creationPreferences";
import axios from "axios";
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Component } from "vue";
import { useProductionStore } from "@/stores/production";
import { generalSettings } from "@/stores/settings";
import { useWorkspaceStore } from "@/stores/workspace";
import type { CanvasContext } from "@toonflow/tool-canvas/runtime";
import { useVueFlow, type ConnectingHandle, type GraphNode, type HandleType } from "@vue-flow/core";
import { isTypeCompatible, validateConnection, type NodeHandle } from "@toonflow/nodes-scaffold/connection";
import { useNodeEvent } from "@toonflow/nodes-scaffold/nodeEvent";
import { ElAlert, ElButton, ElDialog, ElEmpty, ElMessage } from "element-plus";
import type { DropdownInstance } from "element-plus";
import { IconHistory, IconMusic, IconPhoto, IconScissors, IconVideo } from "@tabler/icons-vue";
import assetClient from "@/lib/assetClient";
import { openIndependentCanvas } from "@/lib/independentCanvas";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { shortcutLabel } from "@/lib/canvasShortcuts";
import { importCanvasFiles } from "../canvasDrop";
import selectionHandle from "./selectionHandle.vue";
import { getSelectionConnections } from "../selectionConnections";
import { getSelectionRoots, getSelectionTree } from "../selectionNodes";
import { arrangeSelection } from "../arrangeSelection";
import {
  IconClipboard,
  IconCopyPlus,
  IconTrash,
  IconBox,
  IconUpload,
  IconPlus,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconChevronLeft,
  IconChevronRight,
  IconLayoutColumns,
  IconLayoutRows,
  IconLayoutGrid,
} from "@tabler/icons-vue";

const { remoteNodes = [], directory, loadNodes, pasteNode, uploadFiles, canUndo = false, canRedo = false, selectionBusy = false, batchHistory } = defineProps<{
  remoteNodes?: { type: string; label: string }[];
  directory?: string;
  loadNodes: (types: string[]) => Promise<void>;
  pasteNode?: (position: { x: number; y: number }) => Promise<boolean>;
  uploadFiles?: (position: { x: number; y: number }) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  selectionBusy?: boolean;
  batchHistory?: <T>(action: () => Promise<T>) => Promise<T>;
}>();
const emit = defineEmits<{ history: []; undo: []; redo: []; duplicateSelection: [] }>();
const menu = ref<DropdownInstance>();
const menuList = ref<{ $el: HTMLElement }>();
const menuLevel = ref<"actions" | "nodes" | "selection" | "arrange">("actions");
const selectedNodes = shallowRef<GraphNode[]>([]);
const production = useProductionStore();
const workspaceStore = useWorkspaceStore();
const getCanvas = inject<() => (CanvasContext & { independentCanvasId?: string; signal?: AbortSignal }) | undefined>("canvas");
function boundShot(nodeId: string) { return production.project?.shots.find(shot => !shot.archived && shot.canvasId === getCanvas?.()?.id && shot.nodeId === nodeId); }
const deleting = ref(false);
const pasting = ref(false);
const directNodes = ref(false);
const menuAnchor = shallowRef({ getBoundingClientRect: () => new DOMRect() });
const flow = useVueFlow();
const { addNodes, screenToFlowCoordinate, onSelectionContextMenu, onPaneClick, onMoveStart } = flow;
let nodePosition = { x: 0, y: 0 };
type DraggedHandle = { node: GraphNode; id: string; type: HandleType; start: ConnectingHandle };
const pendingHandle = shallowRef<DraggedHandle>();
const pendingGroup = shallowRef<GraphNode[]>([]);
const preparingNodes = ref(false);
let menuRequest = 0;
const selectionHandleRef = ref<InstanceType<typeof selectionHandle>>();
const groupHandleRefs = ref<InstanceType<typeof selectionHandle>[]>([]);
const groups = computed(() => flow.getNodes.value.filter(node => node.type === "canvasGroup" && !node.hidden));
const singleGroupSelected = computed(() => flow.getSelectedNodes.value.length === 1 && flow.getSelectedNodes.value[0]?.type === "canvasGroup");
const showChooserSections = computed(() => !!directory && !pendingHandle.value && !pendingGroup.value.length && !selectedNodes.value.length);
// 菜单右侧的快捷键提示跟随设置里的画布快捷键，用户改键后自动同步。
const undoShortcut = computed(() => shortcutLabel(generalSettings.value.canvasShortcuts.undo));
const redoShortcut = computed(() => shortcutLabel(generalSettings.value.canvasShortcuts.redo));
const pasteShortcut = computed(() => shortcutLabel(generalSettings.value.canvasShortcuts.paste));
const historyVisible = ref(false);
const historyLoading = ref(false);
const historyAdding = ref(false);
const historyError = ref("");
const historyPreviewError = ref("");
const historyPreviewUrl = ref("");
const historyItems = ref<HistoryItem[]>([]);
const selectedHistory = ref<HistoryItem>();
const historyCursor = ref<string>();
const historyKinds = { image: { icon: IconPhoto, label: "图片" }, video: { icon: IconVideo, label: "视频" }, audio: { icon: IconMusic, label: "音频" } };
type HistoryItem = { id: string; canvasId: string; canvasName: string; createdAt: number; mediaType: keyof typeof historyKinds; path: string; name: string; mimeType: string; size: number; contentHash?: string };
type HistoryTarget = { directory: string; workspaceDirectory: string; canvasId: string; independentCanvasId?: string; signal?: AbortSignal; position: { x: number; y: number } };
const historyTarget = shallowRef<HistoryTarget>();
const historyTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
const historyPageSize = 50;
const historyFileLimit = 100 * 1024 * 1024;
let historyController: AbortController | undefined;
let historyImportController: AbortController | undefined;
const canArrangeSelection = computed(() => {
  const nodes = getSelectionRoots(selectedNodes.value, flow.getNodes.value);
  return !selectionBusy && !deleting.value && nodes.length > 1
    && nodes.every(node => flow.findNode(node.id) === node && node.draggable !== false
      && Number.isFinite(node.dimensions.width) && node.dimensions.width > 0
      && Number.isFinite(node.dimensions.height) && node.dimensions.height > 0);
});
const filteredNodes = computed(() => {
  const nodes = remoteNodes.map(node => ({
    ...node,
    icon: getNodeIcon(node.type) ?? (flow.nodeTypes?.value?.[node.type] as { icon?: Component } | undefined)?.icon ?? IconBox,
  }));
  if (pendingGroup.value.length) {
    if (!flow.nodesConnectable.value || pendingGroup.value.some(node => flow.findNode(node.id) !== node || node.connectable === false)) return [];
    return nodes.filter(node => {
      const targets = (flow.nodeTypes?.value?.[node.type] as { handles?: NodeHandle[] } | undefined)?.handles?.filter(handle => handle.type === "target") ?? [];
      return pendingGroup.value.every(source => (source.data.handles as NodeHandle[] | undefined)?.some(output =>
        output.type === "source" && targets.some(input => isTypeCompatible(output.dataType, input.dataType))));
    });
  }
  const handle = pendingHandle.value;
  if (!handle) return nodes;
  if (flow.findNode(handle.node.id) !== handle.node || !flow.nodesConnectable.value || handle.node.connectable === false) return [];
  const port = (handle.node.data.handles as NodeHandle[] | undefined)?.find((item) => item.id === handle.id && item.type === handle.type);
  if (!port) return [];
  return nodes.filter((node) => {
    const handles = (flow.nodeTypes?.value?.[node.type] as { handles?: NodeHandle[] } | undefined)?.handles;
    return handles?.some((item) => item.type !== port.type && isTypeCompatible(port.dataType, item.dataType));
  });
});
// 剪辑器与白模预演相邻，白模预演未启用时接在末尾。
const menuNodes = computed(() => {
  const nodes = [...filteredNodes.value];
  if (!showChooserSections.value) return nodes;
  const smartEdit = { type: "smartEdit", label: "剪辑器", icon: IconScissors as Component };
  const index = nodes.findIndex((node) => node.type === "remote-trumanMap");
  return index < 0 ? [...nodes, smartEdit] : [...nodes.slice(0, index), smartEdit, ...nodes.slice(index)];
});
watch(historyVisible, visible => {
  if (visible) void loadGenerationHistory();
  else stopGenerationHistory();
}, { flush: "sync" });
watch([() => directory, () => getCanvas?.()?.id, () => workspaceStore.workspaceRoot?.directory], () => {
  if (historyTarget.value && !isHistoryTargetCurrent(historyTarget.value)) historyVisible.value = false;
}, { flush: "sync" });
watch([historyVisible, selectedHistory, historyTarget], async ([visible, item, target], _, onCleanup) => {
  historyPreviewUrl.value = "";
  historyPreviewError.value = "";
  if (!visible || !item || !target) return;
  const controller = new AbortController();
  const signal = historySignal(controller, target);
  onCleanup(() => controller.abort());
  try {
    const files = await resolveHistoryFiles(item, target.workspaceDirectory, signal);
    const url = await files.previewUrl(item.path, item.mimeType);
    if (!signal.aborted && isHistoryTargetCurrent(target)) historyPreviewUrl.value = url;
  } catch (error) {
    if (!signal.aborted && isHistoryTargetCurrent(target)) historyPreviewError.value = historyErrorText(error, "生成结果预览失败");
  }
}, { flush: "sync" });

function historyErrorText(error: unknown, fallback: string) {
  if (axios.isAxiosError<{ message?: string }>(error)) return error.response?.data?.message || fallback;
  return error instanceof Error ? error.message : fallback;
}

function formatHistoryTime(timestamp: number) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? "时间未知" : historyTime.format(date);
}

function historySignal(controller: AbortController, target: HistoryTarget) {
  return target.signal ? AbortSignal.any([controller.signal, target.signal]) : controller.signal;
}

function isHistoryTargetCurrent(target: HistoryTarget) {
  return historyVisible.value && historyTarget.value === target && directory === target.directory
    && getCanvas?.()?.id === target.canvasId && workspaceStore.workspaceRoot?.directory === target.workspaceDirectory;
}

async function resolveHistoryFiles(item: HistoryItem, workspaceDirectory: string, signal: AbortSignal) {
  const canvas = await openIndependentCanvas({ canvasId: item.canvasId, workspaceDirectory }, signal);
  signal.throwIfAborted();
  return useWorkspaceFiles(canvas.directory, canvas.canvasId);
}

function openGenerationHistory() {
  const canvas = getCanvas?.();
  const workspaceDirectory = workspaceStore.workspaceRoot?.directory;
  if (!directory || !canvas?.id || !workspaceDirectory) return ElMessage.warning("请先打开工作空间中的画布");
  historyTarget.value = { directory, workspaceDirectory, canvasId: canvas.id, independentCanvasId: canvas.independentCanvasId, signal: canvas.signal, position: { ...nodePosition } };
  historyVisible.value = true;
}

function stopGenerationHistory() {
  historyController?.abort();
  historyImportController?.abort();
  historyController = undefined;
  historyImportController = undefined;
  historyLoading.value = false;
  historyAdding.value = false;
  historyTarget.value = undefined;
}

async function loadGenerationHistory(more = false) {
  const target = historyTarget.value;
  if (!target || historyLoading.value || !isHistoryTargetCurrent(target)) return;
  const cursor = more ? historyCursor.value : undefined;
  if (more && !cursor) return;
  const controller = historyController = new AbortController();
  const signal = historySignal(controller, target);
  if (!more) {
    historyItems.value = [];
    selectedHistory.value = undefined;
    historyCursor.value = undefined;
  }
  historyLoading.value = true;
  historyError.value = "";
  try {
    const { data } = await assetClient.get<{ data: { entries: HistoryItem[]; nextCursor: string | null } }>("/api/ai/media/tasks/history", {
      params: { directory: target.workspaceDirectory, cursor, limit: historyPageSize }, signal,
    });
    if (signal.aborted || !isHistoryTargetCurrent(target)) return;
    const { entries, nextCursor } = data.data;
    const listed = new Set(historyItems.value.map(item => item.id));
    historyItems.value = [...historyItems.value, ...entries.filter(item => !listed.has(item.id))];
    historyCursor.value = nextCursor ?? undefined;
    selectedHistory.value ??= historyItems.value[0];
  } catch (error) {
    if (!signal.aborted && isHistoryTargetCurrent(target)) historyError.value = historyErrorText(error, "读取生成历史失败");
  } finally {
    if (historyController === controller) { historyController = undefined; historyLoading.value = false; }
  }
}

async function addHistoryAsset() {
  const item = selectedHistory.value;
  const target = historyTarget.value;
  if (!item || !target || historyAdding.value || !isHistoryTargetCurrent(target)) return;
  const controller = historyImportController = new AbortController();
  const signal = historySignal(controller, target);
  historyAdding.value = true;
  historyError.value = "";
  try {
    if (!remoteNodes.some(node => node.type === `remote-${item.mediaType}Node`)) throw new Error("请先启用对应的基础节点");
    if (item.size > historyFileLimit) throw new Error("此生成文件超过画布导入的 100 MB 上限");
    const source = await resolveHistoryFiles(item, target.workspaceDirectory, signal);
    const content = await source.read(item.path, signal);
    if (content.byteLength !== item.size) throw new Error("生成文件已变化，请重新读取生成历史");
    if (item.contentHash) {
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", content)), byte => byte.toString(16).padStart(2, "0")).join("");
      if (hash !== item.contentHash) throw new Error("生成文件已变化，请重新读取生成历史");
    }
    if (signal.aborted || !isHistoryTargetCurrent(target)) return;
    const file = new File([content], item.name, { type: item.mimeType });
    const action = () => importCanvasFiles([file], target.position, { directory: target.directory, canvasId: target.canvasId, independentCanvasId: target.independentCanvasId, availableNodes: remoteNodes, signal, flow });
    const imported = batchHistory ? await batchHistory(action) : await action();
    if (!signal.aborted && isHistoryTargetCurrent(target) && imported === 1) historyVisible.value = false;
  } catch (error) {
    if (!signal.aborted && isHistoryTargetCurrent(target)) historyError.value = historyErrorText(error, "添加生成结果失败");
  } finally { if (historyImportController === controller) { historyImportController = undefined; historyAdding.value = false; } }
}

function clearSelectionHandles() {
  selectionHandleRef.value?.clear();
  groupHandleRefs.value.forEach(handle => handle.clear());
}

function clearConnection() {
  menuRequest++;
  preparingNodes.value = false;
  if (pendingHandle.value) {
    pendingHandle.value = undefined;
    flow.endConnection();
  }
  if (pendingGroup.value.length) {
    pendingGroup.value = [];
    clearSelectionHandles();
  }
}

function startSelectionConnection() {
  clearConnection();
  clearSelectionHandles();
  menu.value?.handleClose();
}

onBeforeUnmount(clearConnection);
onBeforeUnmount(stopGenerationHistory);
flow.onConnectStart(() => {
  pendingHandle.value = undefined;
  clearConnection();
  menu.value?.handleClose();
});

flow.onConnectEnd((event) => {
  const handle = flow.connectionStartHandle.value;
  if (!handle || flow.connectionStatus.value === "valid" || !event || event.type === "touchcancel") return;
  const node = flow.findNode(handle.nodeId);
  if (!node || handle.id == null) return;
  const point = "changedTouches" in event ? event.changedTouches[0] : event;
  if (!point) return;
  const target = document.elementFromPoint(point.clientX, point.clientY);
  if (!target?.classList.contains("vue-flow__pane") || !flow.vueFlowRef.value?.contains(target)) return;
  void openMenu(event, true, [], { node, id: handle.id, type: handle.type, start: { ...handle } });
});

async function openMenu(event: MouseEvent | TouchEvent, nodesOnly = false, selection: GraphNode[] = [], handle?: DraggedHandle, group: GraphNode[] = []) {
  event.preventDefault();
  event.stopPropagation();
  emit("history");
  menu.value?.handleClose();
  clearConnection();
  await nextTick();
  if (!menu.value || (handle && flow.findNode(handle.node.id) !== handle.node)) return;
  pendingHandle.value = handle;
  pendingGroup.value = group;
  directNodes.value = nodesOnly;
  selectedNodes.value = [...selection];
  menuLevel.value = selection.length ? "selection" : nodesOnly ? "nodes" : "actions";
  const point = "changedTouches" in event ? event.changedTouches[0] : event;
  if (!point) return;
  const { clientX, clientY } = point;
  nodePosition = screenToFlowCoordinate({ x: clientX, y: clientY });
  menuAnchor.value = { getBoundingClientRect: () => new DOMRect(clientX, clientY, 0, 0) };
  if (handle) {
    const bounds = flow.vueFlowRef.value!.getBoundingClientRect();
    // ACT: VueFlow 在释放后清空拖线；菜单期间复用其预览，避免创建临时节点或边。
    flow.startConnection(handle.start, { x: clientX - bounds.left, y: clientY - bounds.top });
  }
  await nextTick();
  menu.value?.handleOpen();
  if (handle || group.length) {
    const request = ++menuRequest;
    preparingNodes.value = true;
    // 拖线添加节点需要插件声明的端口；按需读取后再筛选兼容类型。
    await Promise.allSettled(remoteNodes.map(node => loadNodes([node.type])));
    if (request === menuRequest) preparingNodes.value = false;
  }
}

// 空白处右键：小幅抖动仍算点击并弹出菜单；按住移动超过阈值即视为拖动画布，不再弹菜单。
const paneDragThreshold = 5;
let rightPress: { x: number; y: number; moved: boolean } | undefined;

function isPaneTarget(target: EventTarget | null) {
  return target instanceof Element && target.classList.contains("vue-flow__pane") && !!flow.vueFlowRef.value?.contains(target);
}

function onPanePointerDown(event: PointerEvent) {
  rightPress = event.button === 2 && isPaneTarget(event.target) ? { x: event.clientX, y: event.clientY, moved: false } : undefined;
}

function onPanePointerMove(event: PointerEvent) {
  if (!rightPress || rightPress.moved) return;
  if (Math.abs(event.clientX - rightPress.x) > paneDragThreshold || Math.abs(event.clientY - rightPress.y) > paneDragThreshold) rightPress.moved = true;
}

function onPanePointerUp(event: PointerEvent) {
  const press = rightPress;
  rightPress = undefined;
  if (press && !press.moved && event.button === 2) void openMenu(event);
}

function clearRightPress() {
  rightPress = undefined;
}

onMounted(() => {
  window.addEventListener("pointerdown", onPanePointerDown, true);
  window.addEventListener("pointermove", onPanePointerMove, true);
  window.addEventListener("pointerup", onPanePointerUp, true);
  window.addEventListener("pointercancel", clearRightPress, true);
});
onBeforeUnmount(() => {
  window.removeEventListener("pointerdown", onPanePointerDown, true);
  window.removeEventListener("pointermove", onPanePointerMove, true);
  window.removeEventListener("pointerup", onPanePointerUp, true);
  window.removeEventListener("pointercancel", clearRightPress, true);
});

onSelectionContextMenu(({ event, nodes }) => openMenu(event, false, nodes));
onPaneClick(() => menu.value?.handleClose());
onMoveStart(() => menu.value?.handleClose());
flow.onNodeContextMenu(({ event, node }) => {
  if (boundShot(node.id)) { void openMenu(event, false, [node]); return; }
  clearConnection();
  menu.value?.handleClose();
});
defineExpose({ openMenu, deleteSelection });

async function handleCommand(command: unknown) {

  if (command === "smartEdit") {
    menu.value?.handleClose();
    const createNode = async () => {
      const id = crypto.randomUUID();
      const order = flow.getNodes.value.filter(node => node.type === command).length + 1;
      flow.removeSelectedElements();
      flow.nodesSelectionActive.value = false;
      addNodes({
        id,
        type: command,
        position: { ...nodePosition },
        data: {
          ...newGenerationData(command),
          label: `剪辑器 ${order}`,
        },
      });
      await nextTick();
      const created = flow.findNode(id);
      if (created) flow.addSelectedNodes([created]);
    };
    try { if (batchHistory) await batchHistory(createNode); else await createNode(); }
    catch (error) { ElMessage.error(error instanceof Error ? error.message : "添加剪辑器节点失败"); }
    return;
  }
  if (command === "generationHistory") { menu.value?.handleClose(); openGenerationHistory(); return; }
  if (command === "nodes" || command === "selection" || command === "arrange") {
    if (command === "arrange" && !canArrangeSelection.value) return;
    menuLevel.value = command;
    await nextTick();
    menuList.value?.$el.focus();
    return;
  }
  if (command === "duplicateSelection") {
    if (selectionBusy || deleting.value || !selectedNodes.value.length) return;
    menu.value?.handleClose();
    emit("duplicateSelection");
    return;
  }
  if (command === "upload") {
    menu.value?.handleClose();
    uploadFiles?.({ ...nodePosition });
    return;
  }
  if (command === "undo" || command === "redo") {
    if (command === "undo" ? !canUndo : !canRedo) return;
    menu.value?.handleClose();
    if (command === "undo") emit("undo");
    else emit("redo");
    return;
  }
  if (batchHistory) {
    try {
      await batchHistory(() => runCommand(command));
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : "画布操作失败");
    }
    return;
  }
  await runCommand(command);
}

async function runCommand(command: unknown) {
  if (command === "horizontal" || command === "vertical" || command === "grid") {
    if (!canArrangeSelection.value) return;
    arrangeSelection(flow, selectedNodes.value, command);
    menu.value?.handleClose();
    return;
  }
  if (command === "paste") {
    if (!pasteNode || pasting.value) return;
    pasting.value = true;
    try {
      if (await pasteNode({ ...nodePosition })) menu.value?.handleClose();
    } finally {
      pasting.value = false;
    }
    return;
  }
  if (command === "deleteSelection") {
    await deleteSelection();
    return;
  }
  const node = filteredNodes.value.find((option) => option.type === command);
  if (!node) return;
  const handle = pendingHandle.value;
  const group = pendingGroup.value;
  const request = menuRequest;
  const position = { ...nodePosition };
  await loadNodes([node.type]);
  if (request !== menuRequest) return;
  if (handle && flow.findNode(handle.node.id) !== handle.node) return;
  if (group.some(source => flow.findNode(source.id) !== source)) return;
  const id = crypto.randomUUID();
  addNodes({ id, type: node.type, position, data: { ...newGenerationData(node.type), label: node.label } });
  if (!handle && !group.length) {
    flow.removeSelectedElements();
    flow.nodesSelectionActive.value = false;
    const created = flow.findNode(id);
    if (created) flow.addSelectedNodes([created]);
    return menu.value?.handleClose();
  }
  // ACT: 远端节点挂载后才注册端口，沿用画布工具的 nextTick 等待方式。
  await nextTick();
  const created = flow.findNode(id);
  if (group.length) {
    if (!created) return;
    const connections = flow.nodesConnectable.value
      ? getSelectionConnections(group, created, flow.getNodes.value, flow.getEdges.value)
      : undefined;
    if (connections) {
      flow.addEdges(connections);
      flow.removeSelectedElements();
      flow.nodesSelectionActive.value = false;
      clearConnection();
      menu.value?.handleClose();
    } else {
      flow.removeNodes(id, true);
      flow.removeSelectedElements();
      flow.addSelectedNodes(group);
      flow.nodesSelectionActive.value = true;
      ElMessage.warning("该节点的接收规则不允许整组选中节点连接");
    }
    return;
  }
  if (!handle) return;
  if (!created || flow.findNode(handle.node.id) !== handle.node) {
    clearConnection();
    return menu.value?.handleClose();
  }
  const sourceNode = handle.type === "source" ? handle.node : created;
  const targetNode = handle.type === "target" ? handle.node : created;
  const connection = (created.data.handles as NodeHandle[] | undefined)
    ?.filter((item) => item.type !== handle.type)
    .map((item) => ({
      source: sourceNode.id,
      target: targetNode.id,
      sourceHandle: handle.type === "source" ? handle.id : item.id,
      targetHandle: handle.type === "target" ? handle.id : item.id,
    }))
    .find(
      (item) =>
        flow.nodesConnectable.value &&
        sourceNode.connectable !== false &&
        targetNode.connectable !== false &&
        validateConnection(item, { sourceNode, targetNode, nodes: flow.getNodes.value, edges: flow.getEdges.value })
    );
  if (connection) flow.addEdges(connection);
  else ElMessage.warning("节点已创建，但没有兼容的端口可连接");
  clearConnection();
  menu.value?.handleClose();
}

async function deleteSelection(selection = selectedNodes.value) {
  if (selectionBusy || deleting.value) return;
  const nodes = getSelectionTree(selection.filter(node => node.deletable !== false), flow.getNodes.value).reverse();
  const nodeIds = new Set(nodes.filter(node => node.deletable !== false).map(node => node.id));
  deleting.value = true;
  try {
    for (const node of nodes) {
      if (node.deletable === false || flow.findNode(node.id) !== node) continue;
      if (flow.getNodes.value.some(item => item.parentNode === node.id && !nodeIds.has(item.id))) throw new Error("分组中存在不可删除的节点");
      if (flow.getConnectedEdges(node.id).some((edge) => edge.deletable === false)) throw new Error("节点存在不可删除的连接");
    }
    for (const node of nodes) {
      if (node.deletable === false || flow.findNode(node.id) !== node) continue;
      await useNodeEvent(node.id, flow).emit("delete");
      if (flow.getNodes.value.some(item => item.parentNode === node.id)) throw new Error("分组内容已变化，请重新删除");
      if (flow.findNode(node.id) === node) flow.removeNodes(node.id, true);
    }
    menu.value?.handleClose();
  } catch (error) {
    const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
    ElMessage.error(message || (error instanceof Error ? error.message : "删除选中节点失败"));
  } finally {
    selectedNodes.value = selectedNodes.value.filter((node) => flow.findNode(node.id) === node);
    deleting.value = false;
  }
}
</script>

<style lang="scss" scoped>
.nodeMenu {
  min-width: 180px;

  // 内置图标与节点图标统一为 16px 方形槽位和 10px 间距，文字才能落在同一列。
  :deep(.el-dropdown-menu__item .el-icon) {
    width: 16px;
    height: 16px;
    margin-right: 10px;
    font-size: 16px;
  }

  .nodeTypeIcon {
    flex: none;
    width: 16px;
    height: 16px;
    margin-right: 10px;
  }

  :deep(.el-divider--horizontal) {
    margin: 4px 0;
  }

  .sectionTitle {
    padding: 6px 16px 2px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 16px;
    cursor: default;
  }

  .nextIcon {
    margin-left: auto;
  }

  .shortcut {
    margin-left: auto;
    padding-left: 24px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
    line-height: 1;
  }

  :deep(.el-dropdown-menu__item.is-disabled) .shortcut {
    color: var(--el-text-color-disabled);
  }
}

.historyPicker {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) minmax(0, 1.6fr);
  gap: 16px;
  min-height: 300px;

  .historyList { max-height: 360px; overflow: auto; }
  .historyMore { display: flex; margin: 8px auto 0; }
  .historyItem { display: flex; width: 100%; align-items: center; gap: 10px; padding: 10px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--el-text-color-primary); text-align: left; cursor: pointer;
    &:hover, &.selected { background: var(--el-fill-color-light); }
    &.selected { border-color: var(--el-color-primary-light-5); }
    span { min-width: 0; display: grid; gap: 4px; }
    strong, small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    strong { font-size: 13px; font-weight: 500; }
    small { color: var(--el-text-color-secondary); font-size: 11px; }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
  }
  .historyPreview { display: grid; min-height: 300px; place-items: center; overflow: hidden; border-radius: 6px; background: var(--el-fill-color-darker); color: var(--el-text-color-secondary);
    img, video { max-width: 100%; max-height: 360px; object-fit: contain; }
    audio { width: min(100%, 440px); }
  }
}

@media (max-width: 620px) {
  .historyPicker { grid-template-columns: 1fr; .historyList { max-height: 180px; } .historyPreview { min-height: 180px; } }
}
</style>
