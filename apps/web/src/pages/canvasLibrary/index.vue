<template>
  <libraryShell>
    <section class="canvasLibrary" aria-labelledby="canvasLibraryTitle">
      <header class="indexPageHeader">
        <div class="indexPageHeading"><h1 id="canvasLibraryTitle">无限画布</h1><span v-if="!loading">{{ canvases.length }} 个画布</span></div>
        <div class="indexPageActions">
          <el-input v-model="query" class="indexPageSearch" aria-label="搜索画布" placeholder="查找画布" :prefixIcon="IconSearch" clearable />
          <button type="button" :disabled="busy || loading" @click="beginImport"><icon-file-import :size="16" aria-hidden="true" />导入画布</button>
          <button type="button" :disabled="busy || loading || !!editingCanvas" @click="trashVisible = true"><icon-trash :size="16" aria-hidden="true" />回收站</button>
          <button type="button" class="primaryAction" :disabled="busy || loading" @click="createCanvas"><icon-plus :size="16" aria-hidden="true" />新建画布</button>
        </div>
      </header>
      <div class="libraryToolbar">
        <div class="indexViewSwitch" role="group" aria-label="画布视图">
          <button type="button" :aria-pressed="view === 'grid'" aria-label="网格视图" title="网格视图" @click="view = 'grid'"><icon-layout-grid :size="16" aria-hidden="true" /></button>
          <button type="button" :aria-pressed="view === 'list'" aria-label="列表视图" title="列表视图" @click="view = 'list'"><icon-list :size="16" aria-hidden="true" /></button>
        </div>
      </div>
      <div v-if="selectedItems.length" class="managementToolbar" aria-label="批量管理画布">
        <span role="status">已选择 {{ selectedItems.length }} 张画布</span>
        <button class="deleteAction" :disabled="busy || !!editingCanvas" @click="deleteCanvases(selectedItems)"><icon-trash :size="16" aria-hidden="true" />删除所选</button>
        <button :disabled="busy" @click="selected = []">清空选择</button>
      </div>
      <div class="canvasColumns" :class="{ gridColumns: view === 'grid' }"><input v-if="visibleCanvases.length" type="checkbox" :checked="allVisibleSelected" :indeterminate="someVisibleSelected && !allVisibleSelected" :disabled="busy" aria-label="选择当前画布列表" @change="toggleSelection" /><span v-else class="selectionSpace" aria-hidden="true" /><span>{{ view === 'grid' ? visibleCanvases.length ? '全选' : '' : '名称' }}</span><template v-if="view === 'list'"><span>修改时间</span><span class="actionsLabel">操作</span></template></div>
      <p v-if="loading" class="libraryStatus" role="status">正在读取画布…</p>
      <div v-if="loadError" class="libraryStatus" role="alert"><p>{{ loadError }}</p><button @click="loadCanvases">重新读取</button></div>
      <div v-if="!loading && !loadError && !canvases.length" class="emptyLibrary"><icon-layout-grid :size="32" :strokeWidth="1.5" /><h2>创建你的第一张画布</h2><p>在画布里组织想法、素材和创作流程。</p><button :disabled="busy" @click="createCanvas"><icon-plus :size="16" />新建画布</button></div>
      <div v-if="!loading && canvases.length && !visibleCanvases.length" class="libraryStatus" role="status"><p>{{ query ? '没有找到“' + query + '”' : '工作空间里还没有画布' }}</p><button @click="query = ''">显示全部画布</button></div>
      <div v-if="visibleCanvases.length" class="canvasGrid" :class="{ cardView: view === 'grid' }">
        <article v-for="item in visibleCanvases" :key="item.key" class="canvasCard" :class="{ selected: selected.includes(item.key) }">
          <input v-model="selected" class="cardCheckbox" type="checkbox" :value="item.key" :aria-label="`选择画布 ${item.name}`" :disabled="busy" />
          <div v-if="editingCanvas?.key === item.key" class="canvasEntry canvasNameEditor">
            <input ref="renameInputs" v-model="renameValue" class="canvasNameInput" aria-label="画布名称" :aria-invalid="!!renameError" aria-describedby="canvasRenameFeedback" :readonly="busy" maxlength="120" @input="renameError = ''" @keydown="handleRenameKeydown" @blur="saveRename" />
            <p v-if="item.nodes !== undefined">{{ item.nodes }} 个节点 · {{ item.edges }} 条连线</p>
            <p id="canvasRenameFeedback" class="renameFeedback" :class="{ renameInvalid: renameError }" :role="renameError ? 'alert' : 'status'">{{ renameError || (busy ? '正在保存…' : '回车保存 · Esc 取消') }}</p>
          </div>
          <button v-else class="canvasEntry" :aria-label="`打开画布 ${item.name}`" :disabled="busy" @click="openCanvas(item)"><img v-if="item.coverUrl" class="canvasCover" :src="item.coverUrl" alt="" loading="lazy" @error="item.coverUrl = undefined" /><h2 :title="item.name">{{ item.name }}</h2><p v-if="item.nodes !== undefined">{{ item.nodes }} 个节点 · {{ item.edges }} 条连线</p></button>
          <div class="cardFooter"><time v-if="item.modifiedAt" :datetime="item.modifiedAt" :title="new Date(item.modifiedAt).toLocaleString()">更新于 {{ formatTime(item.modifiedAt) }}</time><span v-else>已保存</span><div class="cardActions">
            <template v-if="editingCanvas?.key === item.key">
              <button :disabled="busy" aria-label="保存画布名称" title="保存名称" @pointerdown.prevent @click="saveRename"><icon-check :size="17" /></button>
              <button :disabled="busy" aria-label="取消重命名" title="取消重命名" @pointerdown.prevent @click="finishRename(true)"><icon-x :size="17" /></button>
            </template>
            <template v-else>
              <button :disabled="busy" :aria-label="`预览画布 ${item.name}`" title="预览流程" @click="previewFlow(item)"><icon-eye :size="17" /></button>
              <button :disabled="busy" :aria-label="`复制画布 ${item.name}`" title="复制画布（包含本地素材）" @click="copyCanvas(item)"><icon-copy :size="17" /></button>
              <button :disabled="busy" :aria-label="`导出画布 ${item.name}`" title="导出画布（包含本地素材）" @click="downloadCanvas(item)"><icon-download :size="17" /></button>
              <button ref="renameButtons" :data-canvas-key="item.key" :disabled="busy" :aria-label="`重命名画布 ${item.name}`" title="重命名" @click="renameCanvas(item)"><icon-pencil :size="17" /></button>
              <button class="deleteAction" :disabled="busy" :aria-label="`删除画布 ${item.name}`" title="删除画布" @click="deleteCanvases([item])"><icon-trash :size="17" /></button>
            </template>
          </div></div>
        </article>
      </div>
      <p v-if="busy" class="operationStatus" role="status">正在处理，请稍候…</p>
    </section>
    <el-dialog v-model="previewVisible" width="min(1100px, 94vw)" appendToBody @closed="previewCanvas = null">
      <template #header><div class="previewHeading"><strong>{{ previewCanvas?.name }}</strong><span>{{ previewCanvas?.document.nodes.length ?? 0 }} 个节点 · {{ previewCanvas?.document.edges.length ?? 0 }} 条连线</span></div></template>
      <canvasPreview v-if="previewCanvas" :canvasDocument="previewCanvas.document" />
    </el-dialog>
    <canvasTrashDialog v-model="trashVisible" :activeNames="canvases.map(item => item.name)" @changed="loadCanvases" />
    <input ref="importInput" class="importInput" type="file" accept=".json,application/json" aria-label="导入画布文件" @change="importFile" />
  </libraryShell>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import axios from 'axios';
import { ElMessage, ElMessageBox } from 'element-plus';
import { IconPlus, IconFileImport, IconEye, IconCopy, IconDownload, IconPencil, IconTrash, IconLayoutGrid, IconList, IconSearch, IconCheck, IconX } from '@tabler/icons-vue';
import libraryShell from '@/components/libraryShell.vue';
import canvasPreview from './canvasPreview.vue';
import canvasTrashDialog from './canvasTrashDialog.vue';
import { canvasProjects, canvasLayout, ensureCanvasDirectory, listCanvasEntries } from '@/lib/canvasStorage';
import { copyIndependentCanvas, createIndependentCanvas, listIndependentCanvases, renameIndependentCanvas, trashIndependentCanvas, type IndependentCanvas } from '@/lib/independentCanvas';
import { useWorkspaceStore } from '@/stores/workspace';
import { settings } from '@/stores/settings';
import useWorkspaceFiles from '@/lib/workspaceFiles';
import { projectLayoutVersion } from '@/lib/projectPaths';
import { isCanvasFile, readCanvasInfo, canvasContentName, canvasCoverName, canvasInfoName, isFolderCanvasId, canvasFolderOf } from '@/pages/workspace/canvasFile';
import { canvasNameKey, canvasTrashFolder, copyCanvasFile, exportCanvas, importCanvasAssets, trashCanvasFile, validateCanvas, validCanvasName, type CanvasDocument } from './canvasTransfer';

type CanvasItem = { key: string; directory: string; path: string; name: string; nodes?: number; edges?: number; modifiedAt?: string; coverUrl?: string; projectName?: string; independent?: IndependentCanvas };
function sourceKey(directory: string, path: string) {
  const normalized = directory.replaceAll('\\', '/').replace(/\/+$/, '');
  return JSON.stringify([/^[a-z]:/i.test(normalized) ? normalized.toLowerCase() : normalized, /^[a-z]:/i.test(normalized) ? path.toLowerCase() : path]);
}
const router = useRouter();
const workspace = useWorkspaceStore();
const directory = ref('');
const canvases = ref<CanvasItem[]>([]);
const selected = ref<string[]>([]);
const query = ref('');
const view = computed<'grid' | 'list'>({ get: () => settings.value.canvasLibraryView === 'grid' ? 'grid' : 'list', set: value => { settings.value.canvasLibraryView = value; } });
const editingCanvas = ref<CanvasItem | null>(null);
const renameValue = ref('');
const renameError = ref('');
const renameInputs = ref<HTMLInputElement[]>([]);
const renameButtons = ref<HTMLButtonElement[]>([]);
const selectedItems = computed(() => canvases.value.filter(item => selected.value.includes(item.key)));
const visibleCanvases = computed(() => canvases.value.filter(item => item.key === editingCanvas.value?.key
  || (item.name + ' ' + (item.projectName ?? '')).toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase())).sort((a, b) => (Date.parse(b.modifiedAt ?? '') || 0) - (Date.parse(a.modifiedAt ?? '') || 0) || a.name.localeCompare(b.name, 'zh-CN', { numeric: true })));
const someVisibleSelected = computed(() => visibleCanvases.value.some(item => selected.value.includes(item.key)));
const allVisibleSelected = computed(() => visibleCanvases.value.length > 0 && visibleCanvases.value.every(item => selected.value.includes(item.key)));
function toggleSelection() {
  const visibleKeys = new Set(visibleCanvases.value.map(item => item.key));
  selected.value = allVisibleSelected.value ? selected.value.filter(key => !visibleKeys.has(key)) : [...new Set([...selected.value, ...visibleKeys])];
}
const loading = ref(false);
const busy = ref(false);
const loadError = ref('');
const importInput = ref<HTMLInputElement>();
const previewVisible = ref(false);
const trashVisible = ref(false);
const previewCanvas = ref<{ name: string; document: CanvasDocument } | null>(null);
let loadVersion = 0;
let loadController: AbortController | undefined;
onBeforeUnmount(() => { loadVersion++; loadController?.abort(); });

function errorText(error: unknown) { return axios.isAxiosError(error) ? error.response?.data?.message || error.message : error instanceof Error ? error.message : '操作失败，请重试'; }
function formatTime(value: string) { return new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }); }
function assertAvailableName(name: string, exceptKey?: string) {
  const key = canvasNameKey(name);
  if (canvases.value.some(item => item.key !== exceptKey && canvasNameKey(item.name) === key)) {
    throw new Error('已存在同名画布，请更换名称');
  }
}
async function loadCanvases() {
  const version = ++loadVersion;
  loadController?.abort();
  loadController = new AbortController();
  const signal = loadController.signal;
  selected.value = [];
  canvases.value = [];
  loadError.value = '';
  loading.value = true;
  try {
    const [independent, legacy] = await Promise.allSettled([listIndependentCanvases(signal), workspace.initialize()]);
    if (version !== loadVersion) return;
    const result: CanvasItem[] = [];
    const failures: string[] = [];
    const upgraded = new Set<string>();
    if (independent.status === 'fulfilled') {
      for (const source of independent.value.purgedLegacySources ?? []) upgraded.add(sourceKey(source.directory, source.canvasPath));
      for (const canvas of independent.value.trash ?? []) {
        if (canvas.legacySource) upgraded.add(sourceKey(canvas.legacySource.directory, canvas.legacySource.canvasPath));
      }
      for (const canvas of independent.value.canvases) {
        const item: CanvasItem = { key: canvas.canvasId, directory: canvas.directory, path: canvasContentName, name: canvas.name, modifiedAt: new Date(canvas.updatedAt).toISOString(), independent: canvas };
        result.push(item);
        if (canvas.legacySource) upgraded.add(sourceKey(canvas.legacySource.directory, canvas.legacySource.canvasPath));
        try {
          const files = useWorkspaceFiles(item.directory);
          const data = await files.readJson(item.path, signal);
          validateCanvas(data);
          item.nodes = data.nodes.length;
          item.edges = data.edges.length;
        } catch (error) {
          if (signal.aborted) throw error;
          failures.push(`${item.name}：${errorText(error)}`);
        }
      }
    } else {
      failures.push(`独立画布：${errorText(independent.reason)}`);
    }
    if (legacy.status === 'rejected') failures.push(`工作空间：${errorText(legacy.reason)}`);
    for (const project of legacy.status === 'fulfilled' ? canvasProjects() : []) {
      if (version !== loadVersion) return;
      const path = project.directory;
      try {
        const files = useWorkspaceFiles(path);
        const { folder, folderCanvas, recursive } = await canvasLayout(path);
        const entries = await listCanvasEntries(files, folder, recursive, signal);
        for (const item of entries) {
          if (version !== loadVersion) return;
          try {
          // v4 文件夹画布：优先读信息文件，封面直接给预览地址，不再整份解析画布 JSON。
          if (folderCanvas && item.type === 'directory') {
            const canvasId = `${folder}/${item.name}/${canvasContentName}`;
            if (upgraded.has(sourceKey(path, canvasId))) continue;
            const canvasEntries = (await files.list(`${folder}/${item.name}`, signal)).entries;
            if (!canvasEntries.some(file => file.type === 'file' && file.name === canvasContentName)) continue;
            const info = await readCanvasInfo(files, canvasId, signal);
            let entry: CanvasItem;
            if (info && info.canvasId === canvasId) {
              entry = { key: JSON.stringify([path, canvasId]), directory: path, projectName: project.name, path: canvasId, name: info.name || item.name, nodes: info.nodeCount, edges: info.edgeCount, modifiedAt: new Date(info.updatedAt).toISOString() };
            } else {
              if (!await isCanvasFile(files, canvasId, signal)) continue;
              const { data, modifiedAt } = await files.readJsonInfo<CanvasDocument>(canvasId, signal);
              validateCanvas(data);
              entry = { key: JSON.stringify([path, canvasId]), directory: path, projectName: project.name, path: canvasId, name: item.name, nodes: data.nodes.length, edges: data.edges.length, modifiedAt };
            }
            if (canvasEntries.some(file => file.type === 'file' && file.name === canvasCoverName)) {
              entry.coverUrl = await files.previewUrl(`${folder}/${item.name}/${canvasCoverName}`, 'image/webp');
            }
            result.push(entry);
            continue;
          }
          if (item.type !== 'file' || !/\.json$/i.test(item.name)) continue;
          if (upgraded.has(sourceKey(path, item.path))) continue;
          if (!await isCanvasFile(files, item.path, signal)) continue;
          const { data, modifiedAt } = await files.readJsonInfo<CanvasDocument>(item.path, signal);
          validateCanvas(data);
          result.push({ key: JSON.stringify([path, item.path]), directory: path, projectName: project.name, path: item.path, name: item.name.slice(0, -5), nodes: data.nodes.length, edges: data.edges.length, modifiedAt });
          } catch (error) { if (signal.aborted) throw error; failures.push(`${path}/${item.name}：${errorText(error)}`); }
        }
      } catch (error) { if (signal.aborted) throw error; failures.push(`${path}：${errorText(error)}`); }
    }
    if (version === loadVersion && failures.length) loadError.value = `部分画布未能读取：${failures.join('；')}`;
    if (version === loadVersion) canvases.value = result.sort((a, b) => Date.parse(b.modifiedAt ?? '') - Date.parse(a.modifiedAt ?? '') || a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
  } catch (error) { if (version === loadVersion) loadError.value = errorText(error); }
  finally { if (version === loadVersion) loading.value = false; }
}
// 一级工作空间后只剩一个容器，这里仍按容器集合变化触发重读。
const projects = computed(canvasProjects);
watch(() => projects.value.map(project => project.directory), () => {
  editingCanvas.value = null;
  void loadCanvases();
}, { immediate: true });

async function ensureDirectory() { directory.value = await ensureCanvasDirectory(); return directory.value; }
async function pickWorkspace() { await router.push({ path: "/home", query: { selectWorkspace: "1" } }); }
async function goToIndependentCanvas(canvas: IndependentCanvas) {
  await router.push({ path: '/workspace', query: { canvasId: canvas.canvasId } });
}
async function openCanvas(item: CanvasItem) {
  if (busy.value) return;
  busy.value = true;
  try {
    if (item.independent) return await goToIndependentCanvas(item.independent);
    const path = item.directory;
    await workspace.openProject(path);
    // v3 项目首次打开会迁移成 v4 文件夹画布；列表拿到的是迁移前旧路径时探测新路径再跳转。
    let canvasId = item.path;
    if ((await canvasLayout(path)).folderCanvas && !isFolderCanvasId(canvasId)) {
      const mapped = `${canvasId.replace(/\.json$/i, "")}/${canvasContentName}`;
      if (await isCanvasFile(useWorkspaceFiles(path), mapped)) canvasId = mapped;
    }
    await router.push({ path: '/workspace', query: { canvas: canvasId } });
  }
  catch (error) { ElMessage.error(errorText(error)); }
  finally { busy.value = false; }
}
async function requestName(title: string, name: string) {
  return ElMessageBox.prompt('请输入画布名称', title, { inputValue: name, confirmButtonText: '保存', cancelButtonText: '取消', inputValidator: value => validCanvasName(value ?? '') || '请输入有效名称，不能包含 /、\\ 等文件名特殊字符' }).then(result => result.value.trim(), () => null);
}
async function createCanvas() {
  if (busy.value) return;
  busy.value = true;
  try {
    await goToIndependentCanvas(await createIndependentCanvas());
  } catch (error) { ElMessage.error(errorText(error)); await loadCanvases(); }
  finally { busy.value = false; }
}
async function renameCanvas(item: CanvasItem) {
  if (busy.value) return;
  if (editingCanvas.value && editingCanvas.value.key !== item.key) {
    await saveRename();
    if (editingCanvas.value) return;
  }
  editingCanvas.value = item;
  renameValue.value = item.name;
  renameError.value = '';
  await nextTick();
  renameInputs.value[0]?.focus();
  renameInputs.value[0]?.select();
}
async function finishRename(restoreFocus = false) {
  const key = editingCanvas.value?.key;
  editingCanvas.value = null;
  renameError.value = '';
  if (restoreFocus) {
    await nextTick();
    renameButtons.value.find(button => button.dataset.canvasKey === key)?.focus();
  }
}
function handleRenameKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || busy.value) return;
  if (event.key === 'Enter' || event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Enter') void saveRename();
    else void finishRename(true);
  }
}
async function saveRename() {
  const item = editingCanvas.value;
  if (busy.value || !item) return;
  const restoreFocus = renameInputs.value.some(input => input === document.activeElement);
  const name = renameValue.value.trim();
  if (name === item.name) return finishRename(restoreFocus);
  if (item.independent ? !name : !validCanvasName(name)) {
    renameError.value = item.independent ? '请输入画布名称' : '请输入有效名称，不能包含 /、\\ 等文件名特殊字符';
    return;
  }
  busy.value = true;
  renameError.value = '';
  try {
    assertAvailableName(name, item.key);
    if (item.independent) {
      const canvas = await renameIndependentCanvas(item.independent, name);
      item.independent = canvas;
      item.name = canvas.name;
      item.modifiedAt = new Date(canvas.updatedAt).toISOString();
    } else {
      // 文件夹画布重命名整个文件夹并同步信息文件；平铺画布改名 JSON 文件。
      const files = useWorkspaceFiles(item.directory);
      const folderRename = (await canvasLayout(item.directory)).folderCanvas && isFolderCanvasId(item.path);
      const target = folderRename
        ? `${canvasFolderOf(item.path).replace(/[^/]+$/, name)}/${canvasContentName}`
        : item.path.replace(/[^/]+$/, `${name}.json`);
      await files.rename(folderRename ? canvasFolderOf(item.path) : item.path, folderRename ? canvasFolderOf(target) : target);
      if (folderRename) {
        const info = await readCanvasInfo(files, target);
        if (info) await files.writeJson(`${canvasFolderOf(target)}/${canvasInfoName}`, { ...info, canvasId: target, name, updatedAt: Date.now() });
      }
      const previousKey = item.key;
      item.name = name;
      item.path = target;
      item.coverUrl = undefined;
      item.key = JSON.stringify([item.directory, item.path]);
      selected.value = selected.value.map(key => key === previousKey ? item.key : key);
    }
    // 清除编辑状态前更新卡片，避免重新加载整页打断焦点和选择。
    busy.value = false;
    await finishRename(restoreFocus);
    ElMessage.success('画布已重命名');
  } catch (error) { renameError.value = errorText(error); }
  finally { busy.value = false; }
}
async function deleteCanvases(items: CanvasItem[]) {
  if (busy.value || !items.length) return;
  busy.value = true;
  try {
    const directories = [...new Set(items.flatMap(item => item.independent ? [] : [item.directory]))];
    const folders = await Promise.all(directories.map(async directory => canvasTrashFolder(await projectLayoutVersion(directory))));
    const trash = [...new Set(folders)].join('、');
    const names = items.length === 1 ? `“${items[0]!.name}”` : `这 ${items.length} 张画布`;
    const message = !trash ? `将${names}移入画布回收站，可连同素材一起恢复。`
      : items.some(item => item.independent) ? `将${names}移入各自的回收站。独立画布随素材一起移入，工作空间画布的共享素材保留在原处。`
        : `将${names}移入对应工作空间内的 ${trash}。素材文件会保留。`;
    const confirmed = await ElMessageBox.confirm(message, '删除画布', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消', closeOnClickModal: false }).then(() => true, () => false);
    if (!confirmed) return;
    for (const item of items) {
      if (item.independent) {
        await trashIndependentCanvas(item.independent.canvasId);
      } else {
        const files = useWorkspaceFiles(item.directory);
        if (!await isCanvasFile(files, item.path)) throw new Error(`${item.name} 已变更，请刷新后重试`);
        await trashCanvasFile(files, item.path);
      }
    }
    ElMessage.success('画布已移入回收站');
  } catch (error) { ElMessage.error(errorText(error)); }
  finally { await loadCanvases(); busy.value = false; }
}
async function downloadCanvas(item: CanvasItem) {
  if (busy.value) return;
  busy.value = true;
  try { await exportCanvas(item.directory, item.path, `${validCanvasName(item.name) ? item.name : '画布'}.json`); }
  catch (error) { ElMessage.error(errorText(error)); }
  finally { busy.value = false; }
}
async function previewFlow(item: CanvasItem) {
  if (busy.value) return;
  busy.value = true;
  try {
    const document = await useWorkspaceFiles(item.directory).readJson<CanvasDocument>(item.path);
    validateCanvas(document);
    previewCanvas.value = { name: item.name, document };
    previewVisible.value = true;
  } catch (error) { ElMessage.error(errorText(error)); }
  finally { busy.value = false; }
}
async function copyCanvas(item: CanvasItem) {
  if (busy.value) return;
  busy.value = true;
  try {
    const name = await requestName("复制画布", `${item.name} 副本`);
    if (!name) return;
    assertAvailableName(name);
    if (item.independent) {
      await copyIndependentCanvas(item.independent.canvasId, name);
    } else {
      const files = useWorkspaceFiles(item.directory);
      const { folder, folderCanvas } = await canvasLayout(item.directory);
      const target = folderCanvas ? `${folder}/${name}/${canvasContentName}` : `${folder ? `${folder}/` : ""}${name}.json`;
      if ((await files.list(folder)).entries.some(entry => entry.name.toLocaleLowerCase() === (folderCanvas ? name : `${name}.json`).toLocaleLowerCase())) {
        throw new Error("已存在同名画布，请更换名称后重试");
      }
      await copyCanvasFile(item.directory, item.path, target);
    }
    await loadCanvases();
    ElMessage.success("画布已复制，素材已独立保存");
  } catch (error) { ElMessage.error(errorText(error)); }
  finally { busy.value = false; }
}
async function beginImport() {
  if (busy.value) return;
  if (!workspace.project) return pickWorkspace();
  busy.value = true;
  try { await ensureDirectory(); importInput.value?.click(); }
  catch (error) { ElMessage.error(errorText(error)); }
  finally { busy.value = false; }
}
async function importFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || busy.value) return;
  const path = directory.value;
  busy.value = true;
  try {
    const data: unknown = JSON.parse(await file.text());
    validateCanvas(data);
    const name = await requestName('导入画布', file.name.replace(/\.json$/i, ''));
    if (!name) return;
    assertAvailableName(name);
    const files = useWorkspaceFiles(path);
    const { folder, folderCanvas } = await canvasLayout(path);
    const target = folderCanvas ? `${folder}/${name}/${canvasContentName}` : `${folder ? folder + '/' : ''}${name}.json`;
    if ((await files.list(folder)).entries.some(item => item.name.toLowerCase() === (folderCanvas ? name : `${name}.json`).toLowerCase())) throw new Error('已存在同名画布，请更换名称后重新导入');
    await importCanvasAssets(path, data, target);
    await loadCanvases();
    ElMessage.success('画布已导入');
  } catch (error) { ElMessage.error(errorText(error)); }
  finally { busy.value = false; }
}
</script>

<style scoped lang="scss">
.canvasLibrary {
  width: 100%; margin: 0 auto;
  button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: var(--indexControlHeight); padding: 0 10px; border: 1px solid var(--homeLine); border-radius: var(--indexControlRadius); background: transparent; color: var(--homeText); font-size: 13px; &:hover:not(:disabled) { background: var(--homeRaised); } }
  .indexPageActions {
    button { white-space: nowrap; }
    .primaryAction {
      color: #fff;
      background: var(--indexAction);
      border-color: transparent;
      font-weight: 600;
      &:hover:not(:disabled) { background: var(--indexActionHover); }
    }
  }
  .managementToolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; padding: 12px 14px; margin-bottom: 16px; border: 1px solid var(--homeLine); border-radius: var(--indexControlRadius); background: var(--homeSurface); > span { flex: 1 1 160px; font-size: 13px; color: var(--homeText); } .deleteAction { color: var(--el-color-danger); } }
  .libraryToolbar {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 6px;
    padding-bottom: 12px;
    margin-bottom: 8px;
    border-bottom: 1px solid var(--homeLine);
  }
  .canvasColumns, .canvasCard { display: grid; grid-template-columns: 24px minmax(0, 1fr) 152px 176px; align-items: center; gap: 16px; }
  .canvasColumns { padding: 12px 8px; border-bottom: 1px solid var(--homeLine); color: var(--homeMuted); font-size: 12px; input { width: 15px; height: 15px; margin: 0; accent-color: var(--homeAccent); } .actionsLabel { text-align: center; } &.gridColumns { grid-template-columns: 24px minmax(0, 1fr); } }
  .canvasColumns.gridColumns:has(.selectionSpace) { display: none; }
  .canvasGrid { display: grid; }
  .canvasCard { position: relative; min-width: 0; min-height: 84px; padding: 16px 8px; border-bottom: 1px solid var(--homeLine); &:hover, &:focus-within, &.selected { background: var(--homeSurface); } }
  .cardCheckbox { position: relative; z-index: 1; width: 15px; height: 15px; accent-color: var(--homeAccent); cursor: pointer; margin: 0; }
  .canvasEntry { display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 0; width: 100%; min-width: 0; padding: 0; border: 0; text-align: left; border-radius: 0; &:hover:not(:disabled) { background: transparent; } h2 { max-width: 100%; margin: 0 0 4px; font-size: 14px; line-height: 1.5; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } p { margin: 0; color: var(--homeMuted); font-size: 12px; } }
  button.canvasEntry:not(:disabled) {
    &::after { position: absolute; inset: 0; border-radius: inherit; cursor: pointer; content: ""; }
    &:focus-visible {
      outline: none;
      &::after { outline: 2px solid var(--homeAccent); outline-offset: -2px; }
    }
  }
  .canvasNameEditor {
    .canvasNameInput { box-sizing: border-box; width: 100%; min-width: 0; height: 24px; margin: 0 0 12px; padding: 0; border: 0; border-radius: calc(var(--ui-radius, 8px) * 0.25); background: transparent; color: var(--homeText); font: inherit; font-size: 17px; font-weight: 600; line-height: 24px; caret-color: var(--homeAccent); outline: 2px solid var(--homeAccent); outline-offset: 4px; &[aria-invalid="true"] { outline-color: var(--el-color-danger); } &[readonly] { opacity: .65; } }
    .renameFeedback { margin-top: 8px; font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; &.renameInvalid { color: var(--el-color-danger); } }
  }
  .cardFooter { display: contents; color: var(--homeMuted); font-size: 12px; font-variant-numeric: tabular-nums; }
  .cardActions { position: relative; z-index: 1; display: flex; flex-wrap: wrap; gap: 2px; flex-shrink: 0; button { width: 30px; min-height: 30px; border: 0; padding: 0; color: var(--homeMuted); } .deleteAction:hover:not(:disabled), .deleteAction:focus-visible { color: var(--el-color-danger); } }
  .canvasGrid.cardView {
    grid-template-columns: repeat(auto-fill, minmax(min(264px, 100%), 1fr));
    gap: 16px;
    margin-top: 16px;
    .canvasCard {
      --canvasCardInset: 16px;
      --canvasTitleInset: var(--canvasCardInset);
      grid-template-columns: minmax(0, 1fr);
      align-content: space-between;
      align-items: start;
      gap: 14px;
      min-height: 132px;
      padding: 0;
      border: 1px solid var(--homeLine);
      border-radius: var(--indexCardRadius);
      background: var(--homeSurface);
      &:hover, &:focus-within { border-color: color-mix(in srgb, var(--homeMuted) 52%, var(--homeLine)); }
      &.selected { border-color: var(--homeAccent); }
      &:has(.cardCheckbox) { --canvasTitleInset: 42px; }

      .cardCheckbox { position: absolute; inset: 22px auto auto var(--canvasCardInset); box-shadow: 0 0 0 4px var(--homeSurface); border-radius: 2px; }
      .canvasEntry {
        border-radius: var(--indexCardRadius);
        &:not(:has(.canvasCover)) { padding: 18px var(--canvasCardInset) 0 var(--canvasTitleInset); }
        &:has(.canvasCover) {
          h2, p { box-sizing: border-box; padding-inline: var(--canvasCardInset); }
        }
        h2 { margin-bottom: 0; font-size: 15px; }
        p { margin-top: 4px; }
        .canvasCover { width: 100%; aspect-ratio: 16 / 9; margin-bottom: 12px; object-fit: cover; border-radius: 7px 7px 0 0; background: var(--homeBg); }
      }
      .cardFooter {
        display: flex;
        grid-column: 1;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px 8px;
        padding: 0 12px 10px var(--canvasCardInset);

        .cardActions { max-width: 100%; justify-content: flex-end; margin-inline-start: auto; }
      }
    }
  }
  .canvasGrid:not(.cardView) .canvasCover { display: none; }
  .libraryStatus, .emptyLibrary { text-align: center; padding: 50px 16px; color: var(--homeMuted); h2 { font-size: 16px; font-weight: 600; color: var(--homeText); margin: 12px 0 8px; } p { font-size: 13px; margin-bottom: 16px; } }
  .emptyLibrary { margin-top: 14px; border: 1px dashed var(--homeLine); border-radius: var(--indexCardRadius); }
  .operationStatus { font-size: 12px; color: var(--homeMuted); margin-top: 18px; }
  @media(max-width: 1000px) { .canvasColumns, .canvasCard { grid-template-columns: 20px minmax(0, 1fr) 112px 176px; gap: 8px; } }
  @media(max-width: 720px) { .canvasColumns { grid-template-columns: 20px minmax(0, 1fr); .actionsLabel { display: none; } >span:nth-of-type(2) { display: none; } } .canvasCard { grid-template-columns: 20px minmax(0, 1fr); .cardFooter { display: flex; grid-column: 2; flex-wrap: wrap; align-items: center; gap: 8px; } } }
}
.previewHeading { display: flex; align-items: baseline; flex-wrap: wrap; gap: 10px; strong { font-size: 16px; } span { color: var(--el-text-color-secondary); font-size: 12px; } }
.importInput { display: none; }
</style>
