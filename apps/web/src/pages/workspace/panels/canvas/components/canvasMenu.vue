<template>
  <panel class="canvasMenuPanel" position="top-left">
    <div class="canvasMenu">
      <template v-if="!independentCanvas">
        <span class="workspaceName" :title="workspaceName">{{ workspaceName }}</span>
        <span class="nameDivider" aria-hidden="true"></span>
      </template>
      <el-popover v-model:visible="canvasListVisible" trigger="click" placement="bottom-start" :width="overviewVisible ? 'min(520px, calc(100vw - 24px))' : 232" :showArrow="false" :disabled="!directory" popperClass="canvasPickerPopover"
        :popperOptions="{ strategy: 'fixed', modifiers: [{ name: 'preventOverflow', options: { rootBoundary: 'viewport', tether: false, altAxis: true, padding: 12 } }] }">
        <template #reference>
          <el-button class="canvasTrigger" text :loading="busy" :disabled="busy || !directory" aria-label="画布列表" :title="activeCanvasName" :aria-expanded="canvasListVisible" @keydown.esc.stop="canvasListVisible = false">
            <span class="canvasName">{{ activeCanvasName }}</span>
            <component :is="canvasListVisible ? IconChevronUp : IconChevronDown" :size="14" aria-hidden="true" />
          </el-button>
        </template>
        <div ref="canvasPicker" class="canvasPicker" @dblclick.stop @keydown.stop @keydown.esc="goBackInPicker">
          <template v-if="!overviewVisible">
            <div class="pickerHeader">
              <span>画布</span>
              <el-button v-if="!independentCanvas" class="addCanvasButton" text :icon="IconPlus" aria-label="新建画布" title="新建画布" :disabled="busy || editingId !== null || !directory" @click="handleAddCanvas" />
            </div>
            <el-scrollbar maxHeight="min(320px, 50dvh)">
              <div v-for="canvas in canvases" :key="canvas.id" class="canvasItem" :class="{ selected: activeCanvasId === canvas.id }">
                <el-input v-if="editingId === canvas.id" ref="nameInputs" v-model="canvasName" class="nameEditor" size="small" :disabled="busy" :maxlength="120" :aria-label="newCanvasId === canvas.id ? '新画布名称' : '画布名称'" @keydown.stop @keydown.enter="saveCanvas" @blur="saveCanvas" />
                <template v-else>
                  <button class="canvasChoice" type="button" :disabled="busy || editingId !== null" :aria-pressed="activeCanvasId === canvas.id" :title="canvas.name" @click="handleSwitchCanvas(canvas.id)">
                    <span class="canvasChoiceName">{{ canvas.name }}</span>
                    <icon-check v-if="activeCanvasId === canvas.id" class="selectedIcon" :size="15" aria-hidden="true" />
                  </button>
                  <div class="itemAction">
                    <el-button class="iconButton renameButton" text :icon="IconEdit" :disabled="busy || editingId !== null" :aria-label="`编辑 ${canvas.name}`" title="编辑" @click="editCanvas(canvas)" />
                    <el-button v-if="!independentCanvas" class="iconButton deleteButton" text :icon="IconTrash" :disabled="busy || editingId !== null || canvases.length <= 1" :aria-label="`删除 ${canvas.name}`" :title="canvases.length <= 1 ? '至少保留一个画布' : '删除画布'" @click="removeCanvas(canvas)" />
                  </div>
                </template>
              </div>
            </el-scrollbar>
            <el-text v-if="renameError" type="danger" role="alert">{{ renameError }}</el-text>
            <div v-if="activeCanvasId" class="pickerSummary">
              <slot name="elements" />
            </div>
            <p v-if="activeCanvasId && !saveFailed && saveStatus !== '已保存'" class="pickerStatus" role="status">{{ saveStatus }}</p>
          </template>
          <template v-else>
            <button ref="pickerBack" class="pickerBack" type="button" @click="goBackInPicker"><icon-chevron-left :size="16" aria-hidden="true" />返回画布列表</button>
            <section class="canvasOverview" aria-label="画布预览">
              <strong>画布管理</strong>
              <nav aria-label="选择预览画布"><button v-for="canvas in canvases" :key="canvas.id" type="button" :aria-pressed="previewId === canvas.id" @click="previewCanvas(canvas.id)">{{ canvas.name }}</button></nav>
              <p v-if="previewError" role="alert">{{ previewError }}</p>
              <canvasPreview v-else-if="previewDocument" :key="previewId" class="overviewFlow" :canvasDocument="previewDocument" />
              <footer><span>{{ previewDocument?.nodes.length ?? 0 }} 个节点 · {{ previewDocument?.edges.length ?? 0 }} 条连线</span><el-button :loading="previewLoading" :disabled="busy || previewLoading || !previewDocument" @click="handleSwitchCanvas(previewId)">{{ previewId === activeCanvasId ? '返回当前画布' : '打开此画布' }}</el-button></footer>
            </section>
          </template>
        </div>
      </el-popover>
    </div>
    <div v-if="activeCanvasId && saveFailed" class="saveWarning" role="status">
      <icon-alert-circle :size="15" aria-hidden="true" />
      <span>{{ saveStatus }}</span>
      <button type="button" @click="emit('retrySave')">重试保存</button>
    </div>
  </panel>
</template>

<script setup lang="ts">
import axios from "axios";
import { useRoute } from "vue-router";
import { translate } from "@toonflow/i18n/vue";
import { computed, inject, nextTick, ref, shallowRef, watch, type ShallowRef } from "vue";
import { Panel, useVueFlow, type FlowExportObject } from "@vue-flow/core";
import { ElMessage, ElMessageBox, type InputInstance } from "element-plus";
import { IconAlertCircle, IconCheck, IconChevronDown, IconChevronLeft, IconChevronUp, IconEdit, IconPlus, IconTrash } from "@tabler/icons-vue";
import { canvasDraftKey, clearCanvasDraft } from "@/lib/canvasDraft";
import { canvasTrashFolder, trashCanvasFile, validateCanvas, validCanvasName } from "@/pages/canvasLibrary/canvasTransfer";
import useWorkspaceFiles, { workspaceContentHash } from "@/lib/workspaceFiles";
import { renameIndependentCanvas, type IndependentCanvas } from "@/lib/independentCanvas";
import { useWorkspaceStore } from "@/stores/workspace";
import { isCanvasFile, canvasContentName, canvasInfoName, isFolderCanvasId, canvasFolderOf, readCanvasInfo, writeCanvasInfo } from "@/pages/workspace/canvasFile";
import { canvasLayout, listCanvasEntries } from "@/lib/canvasStorage";
import { projectLayoutVersion } from "@/lib/projectPaths";
import createNumberedCanvas from "@/pages/workspace/createCanvas";
import canvasPreview from "@/pages/canvasLibrary/canvasPreview.vue";
import type { CanvasDocument } from "@/pages/canvasLibrary/canvasTransfer";

const props = defineProps<{
  directory?: string;
  projectName?: string;
  independentCanvas?: IndependentCanvas;
  initialCanvasId?: string;
  saveStatus: string;
  activateCanvas?: (id: string, signal?: AbortSignal) => Promise<void>;
  flushSave: (action?: () => Promise<void>) => Promise<void>;
}>();
const emit = defineEmits<{ retrySave: []; loaded: [text: string] }>();
const route = useRoute();
const workspaceStore = useWorkspaceStore();
type Canvas = { id: string; name: string; diskText?: string; flow?: Pick<FlowExportObject, "nodes" | "edges" | "viewport"> };
const canvases = inject<ShallowRef<Canvas[]>>("canvasList", shallowRef<Canvas[]>([]));
const boundCanvas = shallowRef<Canvas>();
const activeCanvasId = defineModel<string>("canvasId", { default: "" });
watch(canvases, () => {
  if (boundCanvas.value) activeCanvasId.value = canvases.value.includes(boundCanvas.value) ? boundCanvas.value.id : "";
}, { flush: "sync" });
const canvasListVisible = ref(false);
const overviewVisible = ref(false);
const canvasPicker = ref<HTMLElement>();
const pickerBack = ref<HTMLButtonElement>();
const workspaceName = computed(() => props.projectName?.trim() || translate("未命名工作区"));
const saveFailed = computed(() => props.saveStatus.includes("失败"));
const previewId = ref("");
const previewDocument = shallowRef<CanvasDocument>();
const previewLoading = ref(false);
const previewError = ref("");
let previewRequest = 0;

watch(canvasListVisible, visible => {
  if (visible) return;
  overviewVisible.value = false;
  previewRequest++;
  previewLoading.value = false;
});

function goBackInPicker() {
  if (!overviewVisible.value) {
    canvasListVisible.value = false;
    return;
  }
  overviewVisible.value = false;
  void nextTick(() => {
    const choice = canvasPicker.value?.querySelector<HTMLButtonElement>('.canvasChoice[aria-pressed="true"]');
    choice?.focus();
  });
}

async function previewCanvas(id: string) {
  const request = ++previewRequest;
  const directory = props.directory;
  previewId.value = id;
  previewDocument.value = undefined;
  previewError.value = "";
  if (!directory || !id) return;
  previewLoading.value = true;
  try {
    await props.flushSave();
    const document = id === activeCanvasId.value ? { toonflowCanvas: true, ...toObject() } : await useWorkspaceFiles(directory).readJson(id);
    validateCanvas(document);
    if (request === previewRequest && directory === props.directory) previewDocument.value = document;
  } catch (cause) {
    if (request === previewRequest) previewError.value = errorMessage(cause, "读取画布预览失败");
  } finally { if (request === previewRequest) previewLoading.value = false; }
}
const canvasActive = inject("nodeCanvasActive", ref(true));
watch(canvasActive, active => {
  if (!active) canvasListVisible.value = false;
}, { flush: "sync" });
const activeCanvasName = computed(() => canvases.value.find(canvas => canvas.id === activeCanvasId.value)?.name || translate("选择画布"));
const busy = ref(false);
const loadError = ref("");
const editingId = ref<string | null>(null);
const newCanvasId = ref<string | null>(null);
const nameInputs = ref<InputInstance[]>([]);
const canvasName = ref("");
const renameError = ref("");
const { toObject, setNodes, setEdges, setViewport } = useVueFlow();

watch(() => props.directory, async (directory, _previous, onCleanup) => {
  let cancelled = false;
  onCleanup(() => { cancelled = true; });
  busy.value = true;
  loadError.value = "";
  boundCanvas.value = undefined;
  activeCanvasId.value = "";
  try {
    if (!props.initialCanvasId) canvases.value = [];
    newCanvasId.value = null;
    editingId.value = null;
    renameError.value = "";
    if (!directory) return;
    if (props.independentCanvas) {
      canvases.value = [{ id: canvasContentName, name: props.independentCanvas.name }];
      await applyCanvas(canvasContentName, directory);
      return;
    }
    if (props.initialCanvasId) {
      await applyCanvas(props.initialCanvasId, directory);
      return;
    }
    let loaded = await listCanvases(directory);
    if (cancelled) return;
    if (!loaded.length) loaded = [await createCanvasFile(directory)];
    if (cancelled) return;
    canvases.value = loaded;
    const requested = typeof route.query.canvas === "string" ? canvases.value.find(canvas => canvas.id === route.query.canvas) : undefined;
    const first = requested ?? canvases.value[0];
    if (first) await applyCanvas(first.id, directory);
  } catch (err) {
    if (!cancelled) {
      loadError.value = errorMessage(err, "读取画布失败");
      if (!props.initialCanvasId) ElMessage.error(loadError.value);
    }
  } finally {
    if (!cancelled) busy.value = false;
  }
}, { immediate: true });

function errorMessage(err: unknown, fallback: string) {
  return axios.isAxiosError<{ message?: string }>(err) ? err.response?.data.message || fallback : err instanceof Error ? err.message : fallback;
}

function getCanvases() {
  return canvases.value.map(({ id, name }) => ({ id, name }));
}

function getCanvasDirectory(signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!props.directory) throw new Error("请先选择工作目录");
  if (busy.value || editingId.value !== null) throw new Error("画布正在加载或编辑，请稍后重试");
  return props.directory;
}

function checkCanvasDirectory(directory: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (props.directory !== directory) throw new Error("工作目录已切换，本次画布操作已停止");
}

async function applyCanvas(canvasId: string, directory: string, signal?: AbortSignal) {
  checkCanvasDirectory(directory, signal);
  const nextCanvas = canvases.value.find(canvas => canvas.id === canvasId);
  const currentCanvas = canvases.value.find(canvas => canvas.id === activeCanvasId.value);
  if (!nextCanvas) throw new Error("画布不存在，请重新获取画布列表");
  if (nextCanvas === currentCanvas) return;
  if (currentCanvas && props.activateCanvas) {
    await props.activateCanvas(canvasId, signal);
    checkCanvasDirectory(directory, signal);
    return;
  }
  if (!nextCanvas.flow || nextCanvas.diskText === undefined) {
    const files = useWorkspaceFiles(directory);
    // 读取内容与版本基线，确认恢复和后续保存均用同一份快照校验。
    const disk = await files.readJsonInfo<Partial<NonNullable<Canvas["flow"]>> & { toonflowCanvas?: boolean } | null>(nextCanvas.id);
    let data = disk.data;
    nextCanvas.diskText = disk.text;
    checkCanvasDirectory(directory, signal);
    if (data?.toonflowCanvas !== true || !Array.isArray(data.nodes) || !Array.isArray(data.edges) || !data.viewport
      || ![data.viewport.x, data.viewport.y, data.viewport.zoom].every(Number.isFinite) || data.viewport.zoom <= 0) throw new Error("画布文件格式无效");
    let backup: string | null = null;
    const independentId = props.independentCanvas?.canvasId;
    try { backup = localStorage.getItem(canvasDraftKey(directory, nextCanvas.id, independentId)); } catch { /* 浏览器存储不可用时继续读取磁盘。 */ }
    if (backup) {
      let draft: { savedAt: number; data: unknown; baseHash?: string } | undefined;
      try { draft = JSON.parse(backup); validateCanvas(draft?.data); }
      catch { draft = undefined; ElMessage.warning("本地画布备份无法读取，已打开磁盘版本"); }
      if (draft) {
        const restore = await ElMessageBox.confirm(`发现 ${new Date(draft.savedAt).toLocaleString()} 的未保存修改，是否恢复？`, "恢复画布", { confirmButtonText: "恢复修改", cancelButtonText: "使用磁盘版本", type: "warning", showClose: false, closeOnClickModal: false, closeOnPressEscape: false }).then(() => true, () => false);
        checkCanvasDirectory(directory, signal);
        // 比较完整内容，恢复写入再校验摘要，避免确认期间或读取后的并发覆盖。
        const latest = await files.readJsonInfo<Partial<NonNullable<Canvas["flow"]>> & { toonflowCanvas?: boolean }>(nextCanvas.id);
        checkCanvasDirectory(directory, signal);
        const changed = latest.text !== disk.text;
        const baseChanged = independentId && draft.baseHash !== await workspaceContentHash(latest.text);
        if (restore && (changed || baseChanged)) {
          // 此时写入会覆盖其他窗口刚保存的结果，因此保留本地备份，改用最新磁盘版本打开。
          ElMessage.warning("该画布已被其他窗口保存，本地备份未恢复，已改用磁盘版本");
        } else {
          if (restore) {
            validateCanvas(draft.data);
            await files.writeJson(nextCanvas.id, draft.data, false, signal, latest.text, independentId);
            nextCanvas.diskText = `${JSON.stringify(draft.data, null, 2)}\n`;
            data = draft.data;
          }
          clearCanvasDraft(directory, nextCanvas.id, backup, independentId);
        }
        if (changed) { data = latest.data; nextCanvas.diskText = latest.text; }
      }
    }
    validateCanvas(data);
    nextCanvas.flow = loadedCanvasFlow(data);
  }
  await props.flushSave();
  checkCanvasDirectory(directory, signal);
  if (currentCanvas) currentCanvas.flow = toObject();
  await applyLoadedCanvas(nextCanvas, directory, signal);
}

function loadedCanvasFlow(data: CanvasDocument) {
  // 旧画布可能保存了临时导出进度，重新打开时任务已不存在。
  for (const node of data.nodes) if (node.type === "remote-videoNode" && node.data) delete node.data.exportProgress;
  return { nodes: data.nodes, edges: data.edges, viewport: data.viewport };
}

async function applyLoadedCanvas(nextCanvas: Canvas, directory: string, signal?: AbortSignal, replaceElements = false) {
  if (!nextCanvas.flow || nextCanvas.diskText === undefined) throw new Error("画布内容尚未载入");
  // 应用画布数据时暂时清空文件名，避免初始化触发自动保存。
  activeCanvasId.value = "";
  if (replaceElements) {
    // Vue Flow 会合并同 ID 的运行对象，重载时先移除旧对象，保留磁盘文件中字段的实际状态。
    setEdges([]);
    setNodes([]);
  }
  setNodes(nextCanvas.flow.nodes);
  // 命中宽度由画布统一配置，不使用旧文件中的覆盖值。
  setEdges(nextCanvas.flow.edges.map(({ interactionWidth, ...edge }) => edge));
  await setViewport(nextCanvas.flow.viewport);
  await nextTick();
  checkCanvasDirectory(directory);
  emit("loaded", nextCanvas.diskText);
  boundCanvas.value = nextCanvas;
  activeCanvasId.value = nextCanvas.id;
  signal?.throwIfAborted();
}

async function reloadSavedCanvas(directory: string, id: string, data: CanvasDocument, text: string) {
  checkCanvasDirectory(directory);
  const canvas = boundCanvas.value;
  if (!canvas || canvas.id !== id || activeCanvasId.value !== id) throw new Error("当前画布已切换");
  canvas.diskText = text;
  canvas.flow = loadedCanvasFlow(data);
  // 冲突发生在保存队列中，这里只应用已读取的新内容，避免回等同一个保存任务。
  await applyLoadedCanvas(canvas, directory, undefined, true);
}

async function switchCanvas(canvasId: string, signal?: AbortSignal) {
  const directory = getCanvasDirectory(signal);
  canvasListVisible.value = false;
  busy.value = true;
  try {
    if (props.activateCanvas) await props.activateCanvas(canvasId, signal);
    else await applyCanvas(canvasId, directory, signal);
    checkCanvasDirectory(directory, signal);
  } finally {
    if (props.directory === directory) busy.value = false;
  }
}

async function handleSwitchCanvas(canvasId: string) {
  const directory = props.directory;
  try {
    await switchCanvas(canvasId);
  } catch (err) {
    if (props.directory === directory) ElMessage.error(errorMessage(err, "切换画布失败"));
  }
}

async function removeCanvas(canvas: Canvas) {
  const directory = props.directory;
  if (!directory || busy.value || editingId.value !== null || canvases.value.length <= 1) return;
  const id = canvas.id;
  busy.value = true;
  canvasListVisible.value = false;
  try {
    const folder = canvasTrashFolder(await projectLayoutVersion(directory));
    checkCanvasDirectory(directory);
    const confirmed = await ElMessageBox.confirm(`将删除“${canvas.name}”的画布文件，并移入工作空间内的 ${folder}。素材文件会保留。`, "删除画布", {
      type: "warning", confirmButtonText: "删除", cancelButtonText: "取消", closeOnClickModal: false,
    }).then(() => true, () => false);
    if (!confirmed) return;

    checkCanvasDirectory(directory);
    const nextCanvas = canvases.value.find(item => item.id !== id);
    if (!nextCanvas) throw new Error("至少保留一个画布");
    if (activeCanvasId.value === id) await applyCanvas(nextCanvas.id, directory);
    await props.flushSave(async () => {
      checkCanvasDirectory(directory);
      const storedCanvases = await listCanvases(directory);
      if (canvas.id !== id || !storedCanvases.some(item => item.id === id)) throw new Error("画布已变更，请重新选择");
      if (storedCanvases.length <= 1) throw new Error("至少保留一个画布");
      checkCanvasDirectory(directory);
      await trashCanvasFile(useWorkspaceFiles(directory), id);
      checkCanvasDirectory(directory);
      canvases.value = canvases.value.filter(item => item.id !== id);
      await nextTick();
    });
    if (props.directory === directory) ElMessage.success("画布已移入回收站，可在无限画布页面恢复");
  } catch (error) {
    if (props.directory === directory) ElMessage.error(errorMessage(error, "删除画布失败"));
  } finally {
    if (props.directory === directory) busy.value = false;
  }
}

async function createCanvasFile(directory: string, name?: string, signal?: AbortSignal) {
  if (name === undefined) return createNumberedCanvas(directory, signal);
  name = normalizeCanvasName(name);
  const files = useWorkspaceFiles(directory);
  const flow = { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
  checkCanvasDirectory(directory, signal);
  const { folder, folderCanvas } = await canvasLayout(directory);
  const diskText = `${JSON.stringify({ toonflowCanvas: true, ...flow }, null, 2)}\n`;
  if (folderCanvas) {
    const id = `${folder}/${name}/${canvasContentName}`;
    await files.mkdir(`${folder}/${name}`, signal);
    try {
      await files.write(id, diskText, true, signal);
      await writeCanvasInfo(files, id, { nodeCount: 0, edgeCount: 0 });
    } catch (error) {
      await files.remove(`${folder}/${name}`, true).catch(() => {});
      throw error;
    }
    return { id, name, flow, diskText };
  }
  const id = `${folder ? folder + "/" : ""}${name}.json`;
  await files.write(id, diskText, true, signal);
  return { id, name, flow, diskText };
}

async function listCanvases(directory: string): Promise<Canvas[]> {
  const files = useWorkspaceFiles(directory);
  const { folder, folderCanvas, recursive } = await canvasLayout(directory);
  const entries = await listCanvasEntries(files, folder, recursive);
  const loaded = await Promise.all(entries.map(async entry => {
    if (folderCanvas && entry.type === "directory") {
      const id = `${folder}/${entry.name}/${canvasContentName}`;
      if (!await isCanvasFile(files, id)) return null;
      return { id, name: entry.name };
    }
    if (entry.type !== "file" || !/\.json$/i.test(entry.name)) return null;
    if (!await isCanvasFile(files, entry.path)) return null;
    return { id: entry.path, name: entry.name.slice(0, -5) };
  }));
  return loaded.filter((canvas): canvas is Canvas => canvas !== null).sort((left, right) => left.name.localeCompare(right.name, "zh-CN", { numeric: true }));
}

async function addCanvas(name?: string, signal?: AbortSignal): Promise<string> {
  if (props.independentCanvas) throw new Error("请从首页或画布仓库新建独立画布");
  const directory = getCanvasDirectory(signal);
  busy.value = true;
  try {
    const canvas = await createCanvasFile(directory, name, signal);
    checkCanvasDirectory(directory);
    canvases.value = [...canvases.value, canvas];
    signal?.throwIfAborted();
    await applyCanvas(canvas.id, directory, signal);
    canvasListVisible.value = false;
    return canvas.id;
  } finally {
    if (props.directory === directory) busy.value = false;
  }
}

async function handleAddCanvas() {
  if (busy.value || editingId.value !== null || !props.directory) return;
  const directory = props.directory;
  try {
    await addCanvas();
  } catch (err) {
    if (props.directory === directory) ElMessage.error(errorMessage(err, "新增画布失败"));
  } finally {
    if (props.directory === directory) busy.value = false;
  }
}

async function editCanvas(canvas: { id: string; name: string }) {
  if (busy.value || editingId.value !== null) return;
  editingId.value = canvas.id;
  canvasName.value = canvas.name;
  renameError.value = "";
  await nextTick();
  nameInputs.value[0]?.focus();
  nameInputs.value[0]?.select();
}

async function finishEdit() {
  if (busy.value) return;
  editingId.value = null;
  renameError.value = "";
  const createdId = newCanvasId.value;
  newCanvasId.value = null;
  if (createdId) await handleSwitchCanvas(createdId);
}

function normalizeCanvasName(name: string) {
  name = name.trim();
  if (!validCanvasName(name)) {
    throw new Error("画布名称不是有效文件名");
  }
  return name;
}

async function renameCanvasFile(id: string, name: string, directory: string, signal?: AbortSignal) {
  checkCanvasDirectory(directory, signal);
  const canvas = canvases.value.find(item => item.id === id);
  if (!canvas) throw new Error("画布不存在，请重新获取画布列表");
  const independent = props.independentCanvas;
  if (independent) {
    await props.flushSave(async () => {
      checkCanvasDirectory(directory, signal);
      const updated = await renameIndependentCanvas(independent, name.trim());
      checkCanvasDirectory(directory, signal);
      if (workspaceStore.independentCanvas?.canvasId === updated.canvasId) workspaceStore.setIndependentCanvas(updated);
      canvas.name = updated.name;
      canvases.value = [...canvases.value];
    });
    return;
  }
  name = normalizeCanvasName(name);
  if (name === canvas.name) return;
  await props.flushSave(async () => {
    checkCanvasDirectory(directory, signal);
    // v4 文件夹画布重命名整个文件夹并同步信息文件；平铺画布改名 JSON 文件。
    const folderRename = isFolderCanvasId(id) && (await canvasLayout(directory)).folderCanvas;
    checkCanvasDirectory(directory, signal);
    const target = folderRename
      ? `${canvasFolderOf(id).replace(/[^/]+$/, name)}/${canvasContentName}`
      : id.replace(/[^/]+$/, `${name}.json`);
    const files = useWorkspaceFiles(directory);
    await files.rename(folderRename ? canvasFolderOf(id) : id, folderRename ? canvasFolderOf(target) : target);
    checkCanvasDirectory(directory);
    // 文件已改名时先更新保存路径，再响应取消，避免自动保存重新创建旧文件。
    if (activeCanvasId.value === id) activeCanvasId.value = target;
    if (newCanvasId.value === id) newCanvasId.value = target;
    if (editingId.value === id) editingId.value = target;
    if (folderRename) {
      const info = await readCanvasInfo(files, target).catch(() => null);
      if (info) await files.writeJson(`${canvasFolderOf(target)}/${canvasInfoName}`, { ...info, canvasId: target, name, updatedAt: Date.now() });
    }
    Object.assign(canvas, { id: target, name });
    canvases.value = [...canvases.value];
    signal?.throwIfAborted();
  });
  checkCanvasDirectory(directory, signal);
}

async function renameCanvas(canvasId: string, name: string, signal?: AbortSignal) {
  const directory = getCanvasDirectory(signal);
  busy.value = true;
  try {
    await renameCanvasFile(canvasId, name, directory, signal);
  } finally {
    if (props.directory === directory) busy.value = false;
  }
}

async function saveCanvas(event?: Event) {
  if (event instanceof KeyboardEvent && event.isComposing) return;
  const id = editingId.value;
  if (busy.value || !props.directory || id === null) return;
  const directory = props.directory;
  const canvas = canvases.value.find(item => item.id === id);
  if (!canvasName.value.trim() || canvasName.value.trim() === canvas?.name) {
    await finishEdit();
    return;
  }
  busy.value = true;
  renameError.value = "";
  try {
    await renameCanvasFile(id, canvasName.value, directory);
    busy.value = false;
    await finishEdit();
  } catch (err) {
    if (props.directory === directory) {
      renameError.value = errorMessage(err, "重命名画布失败");
      canvasListVisible.value = true;
    }
  } finally {
    if (props.directory === directory) busy.value = false;
  }
}

defineExpose({ getCanvases, addCanvas, switchCanvas, renameCanvas, reloadSavedCanvas, loadError,
  rememberSavedText(id: string, text: string) {
    const canvas = canvases.value.find(item => item.id === id);
    if (canvas) canvas.diskText = text;
  },
  async openOverview(id = activeCanvasId.value) {
    if (!canvases.value.some(canvas => canvas.id === id)) throw new Error("画布不存在");
    overviewVisible.value = true;
    canvasListVisible.value = true;
    void nextTick(() => pickerBack.value?.focus());
    await previewCanvas(id);
    if (previewError.value) throw new Error(previewError.value);
    return { visible: canvasListVisible.value && overviewVisible.value, canvasId: activeCanvasId.value, previewId: previewId.value, nodes: previewDocument.value?.nodes.length, edges: previewDocument.value?.edges.length };
  },
});
</script>

<style lang="scss" scoped>
.canvasOverview {
  display: grid; gap: 12px;
  > strong { margin: 0 4px; color: var(--el-text-color-primary); }
  footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 12px; color: var(--el-text-color-secondary); }
  nav { display: flex; gap: 8px; overflow: auto; max-height: 120px; flex-wrap: wrap;
    button { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border: 1px solid var(--el-border-color); border-radius: 999px; padding: 7px 13px; color: var(--el-text-color-regular); background: var(--el-bg-color); cursor: pointer;
      &[aria-pressed='true'] { color: var(--el-color-primary); border-color: currentColor; }
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
    }
  }
  .overviewFlow { height: min(32vh, 260px); min-height: 180px; }
}
.canvasMenuPanel.vue-flow__panel {
  top: var(--canvasHeaderTop, 15px);
  left: var(--canvasMenuLeft, 88px);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 7px;
  max-width: max(0px, calc(100% - var(--canvasMenuLeft, 88px) - 12px));
  margin: 0;

  .saveWarning {
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: min(100%, 360px);
    padding: 6px 8px;
    border: 1px solid var(--el-color-danger-light-7);
    border-radius: var(--ui-radius, 8px);
    background: var(--el-bg-color-overlay);
    color: var(--el-color-danger);
    font-size: 12px;
    line-height: 1.4;

    svg, button { flex-shrink: 0; }
    span { min-width: 0; overflow-wrap: anywhere; }
    button {
      padding: 2px;
      border: 0;
      border-radius: 4px;
      background: transparent;
      color: inherit;
      font: inherit;
      text-decoration: underline;
      text-underline-offset: 3px;
      cursor: pointer;

      &:focus-visible { outline: 2px solid var(--el-color-primary); }
    }
  }
}

.canvasPicker {
  max-height: calc(100dvh - 120px);
  overflow: auto;
  scrollbar-width: thin;
  .iconButton { width: 26px; height: 28px; padding: 0; margin: 0; }

  .pickerHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 3px 8px;
    font-size: 14px;
    font-weight: 600;
    color: var(--el-text-color-regular);
    .addCanvasButton { width: 29px; height: 29px; padding: 0; margin: 0; color: var(--el-text-color-primary); }
  }

  .canvasItem {
    display: flex;
    align-items: center;
    min-height: 34px;
    border-radius: var(--ui-radius-large, 12px);

    .nameEditor {
      width: 100%;
      padding: 2px 0;
    }

    &:hover, &:focus-within { background: var(--el-fill-color); }

    .canvasChoice {
      display: flex;
      flex: 1;
      align-items: center;
      gap: 5px;
      min-width: 0;
      padding: 6px 8px;
      border: 0;
      background: transparent;
      color: var(--el-text-color-primary);
      font: inherit;
      font-size: 14px;
      text-align: left;
      cursor: pointer;

      .canvasChoiceName { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .selectedIcon { flex-shrink: 0; color: var(--el-text-color-secondary); }
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; border-radius: inherit; }
    }

    .itemAction {
      display: flex;
      flex-shrink: 0;
      align-items: center;
      gap: 1px;
      margin-right: 4px;

      .iconButton:not(:disabled) { color: var(--el-text-color-secondary); }
      .deleteButton:not(:disabled) {
        &:hover, &:focus-visible { color: var(--el-color-danger); background: var(--el-color-danger-light-9); }
      }
    }
  }

  .pickerSummary {
    margin-top: 4px;
    padding-top: 4px;
    border-top: 1px solid var(--el-border-color-lighter);
  }

  .pickerBack {
    display: flex;
    align-items: center;
    gap: 7px;
    min-height: 33px;
    padding: 5px 9px;
    border: 0;
    border-radius: var(--ui-radius, 8px);
    background: transparent;
    color: var(--el-text-color-primary);
    font: inherit;
    text-align: left;
    cursor: pointer;

    svg { flex-shrink: 0; color: var(--el-text-color-secondary); }
    &:hover:not(:disabled), &:focus-visible { background: var(--el-fill-color-light); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
    &:disabled { color: var(--el-text-color-disabled); cursor: not-allowed; }
  }

  .pickerBack { margin-bottom: 6px; color: var(--el-text-color-regular); }
  .pickerStatus { margin: 4px 0 0; padding: 3px 9px; color: var(--el-text-color-secondary); font-size: 12px; }

}

.canvasMenu {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
  height: var(--canvasHeaderHeight, 34px);
  box-sizing: border-box;
  padding: 2px 5px 2px 9px;
  border: 1px solid var(--canvasHeaderBorder, var(--el-border-color-light));
  border-radius: var(--canvasHeaderRadius, 14px);
  background: var(--canvasHeaderSurface, var(--el-bg-color-overlay));
  color: var(--el-text-color-regular);

  .workspaceName {
    min-width: 0;
    max-width: 180px;
    padding: 0 9px 0 2px;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 13px;
    font-weight: 500;
  }

  .nameDivider { flex: 0 0 1px; height: 16px; margin: 0 3px; background: var(--el-border-color); }

  .canvasTrigger {
    display: flex;
    align-items: center;
    min-width: 0;
    max-width: 185px;
    height: 100%;
    padding: 0 9px 0 4px;
    border: 0;
    border-radius: var(--ui-radius, 8px);
    color: var(--el-text-color-primary);
    font-size: 13px;
    font-weight: 600;

    :deep(> span) { display: flex; align-items: center; gap: 6px; min-width: 0; }
    :deep(svg) { flex-shrink: 0; }
    .canvasName { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
  }
}
</style>

<style lang="scss">
.canvasPickerPopover.el-popover { max-width: calc(100vw - 24px); padding: 8px; border-radius: var(--ui-radius-large, 12px); }
</style>
