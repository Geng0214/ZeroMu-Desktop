<template>
  <el-card v-if="visible" class="assetLibrary" shadow="never" :bodyStyle="{ padding: '8px' }" role="region" :aria-label="mediaSelection ? '选择素材' : '素材库'" @dblclick.stop>
    <div class="libraryToolbar">
      <el-input ref="searchInput" v-model="searchQuery" class="searchInput" :prefixIcon="IconSearch" placeholder="搜索素材" aria-label="搜索素材" clearable @keydown.esc.stop="mediaSelection ? closeMediaSelection() : (searchQuery = '')" />
      <el-button v-if="!mediaSelection" class="toolbarButton" text :icon="IconFolderPlus" title="新建文件夹" aria-label="新建文件夹" :disabled="newFolderParent !== undefined" @click="startFolder" />
      <el-button class="toolbarButton" text :icon="IconX" title="关闭素材库" aria-label="关闭素材库" @click="visible = false" />
    </div>
    <el-scrollbar class="libraryScroll" maxHeight="min(440px, calc(100dvh - 198px))">
      <section v-if="filteredCanvasTexts.length" class="canvasTextAssets" aria-label="画布文本">
        <h4>画布文本</h4>
        <div v-for="text in filteredCanvasTexts" :key="JSON.stringify([text.canvasId, text.nodeId])" class="textEntry" @dblclick.stop="openTextPreview(text)">
          <icon-file-text :size="21" aria-hidden="true" />
          <div class="textInfo">
            <span :title="text.name">{{ text.name }}</span>
            <small :title="text.canvasName">{{ text.canvasName }}</small>
          </div>
          <el-button text :icon="IconEye" :aria-label="'预览 ' + text.name" @click.stop="openTextPreview(text)" />
          <el-button text :aria-label="'带入画布 ' + text.name" :disabled="!libraryDirectory" @click.stop="importCanvasText(text)">带入画布</el-button>
        </div>
      </section>
      <el-tree v-if="displayEntries.length || !filteredCanvasTexts.length" ref="assetTree" class="assetTree" :data="displayEntries" nodeKey="path" :props="{ label: 'name', children: 'treeChildren' }" :currentNodeKey="folder === '.' ? undefined : folder" :filterNodeMethod="filterEntry" defaultExpandAll highlightCurrent emptyText="暂无素材" @nodeClick="selectFolder">
        <template #default="{ data }">
          <div class="assetEntry" :title="data.metadata?.title || data.name" :draggable="!mediaSelection && !!importablePath(data)" @dragstart.stop="startAssetDrag($event, mediaSelection ? undefined : importablePath(data), libraryDirectory)" @dblclick.stop="openPreview(data)" @contextmenu="openItemMenu($event, data)">
            <icon-folder-filled v-if="data.type === 'directory'" class="folderIcon" :size="30" />
            <el-image v-else-if="mediaKind(data) === 'image'" class="assetThumbnail" :src="assetUrl(data.path)" fit="cover" loading="lazy" draggable="false" @click.stop="openPreview(data)">
              <template #error><icon-photo :size="22" /></template>
            </el-image>
            <span v-else class="fileIcon">
              <icon-music v-if="mediaKind(data) === 'audio'" :size="24" />
              <icon-video v-else-if="mediaKind(data) === 'video'" :size="24" />
              <icon-file v-else :size="24" />
            </span>
            <el-input v-if="data.draft" ref="folderInput" v-model="newFolderName" class="folderNameInput" size="small" aria-label="文件夹名称" :disabled="folderSaving" @click.stop @keydown.stop @keydown.enter.prevent="saveFolder" @keydown.esc.prevent="cancelFolder" @blur="saveFolder" />
            <span v-else class="assetName">{{ data.metadata?.title || data.name }}</span>
            <el-button v-if="importablePath(data)" class="importButton" text :aria-label="importLabel(data) + ' ' + data.name" :disabled="!libraryDirectory" @click.stop="importAsset(data)">{{ importLabel(data) }}</el-button>
            <el-button v-if="mediaKind(data)" class="moreButton" text :icon="IconEye" :aria-label="'预览 ' + data.name" title="预览（也可双击素材）" @click.stop="openPreview(data)" />
            <el-button v-if="!mediaSelection && !data.draft" class="moreButton" text :icon="IconDots" :aria-label="'更多 ' + data.name" title="更多" @click.stop="openItemMenu($event, data)" />
          </div>
        </template>
      </el-tree>
    </el-scrollbar>
    <div v-if="previewAsset?.kind === 'audio'" class="audioPreview">
      <div class="audioHeader">
        <span :title="previewAsset.name">{{ previewAsset.name }}</span>
        <el-button text :icon="IconX" aria-label="关闭音频预览" @click="previewAsset = undefined" />
      </div>
      <el-alert v-if="previewError" :title="previewError" type="error" :closable="false" showIcon />
      <audio v-else :key="previewAsset.url" :src="previewAsset.url" :aria-label="previewAsset.name" controls preload="metadata" @error="previewError = '音频无法播放，文件可能已损坏或当前浏览器不支持其编码。'" />
    </div>
  </el-card>

  <libraryImportDialog v-model="libraryVisible" :sourcePath="libraryPath" :initialDirectory="directory" :sourceDirectory="libraryDirectory" />
  <assetMenu v-if="visible && !mediaSelection" ref="assetMenuRef" :entries="folders" :directory="libraryDirectory" @changed="refreshAssets" />

  <el-image-viewer v-if="previewAsset?.kind === 'image'" :urlList="[previewAsset.url]" teleported @close="previewAsset = undefined" />

  <el-dialog :modelValue="previewAsset?.kind === 'video'" :title="previewAsset?.name" width="min(800px, calc(100vw - 32px))" alignCenter appendToBody destroyOnClose @update:modelValue="previewAsset = undefined">
    <div v-if="previewAsset?.kind === 'video'" class="assetPreview">
      <el-alert v-if="previewError" :title="previewError" type="error" :closable="false" showIcon />
      <video v-else :key="previewAsset.url" class="previewVideo" :src="previewAsset.url" :aria-label="previewAsset.name" controls playsinline preload="metadata" @error="previewError = '视频无法播放，文件可能已损坏或当前浏览器不支持其编码。'" />
    </div>
  </el-dialog>

  <el-dialog :modelValue="!!textPreview" :title="textPreview?.entry.name" width="min(700px, 94vw)" appendToBody destroyOnClose @update:modelValue="opened => { if (!opened) textPreview = undefined; }">
    <div v-if="textPreview" class="canvasTextPreview">
      <p>来自画布 {{ textPreview.entry.canvasName }}</p>
      <el-alert v-if="textPreviewResult?.error" :title="textPreviewResult.error" type="error" :closable="false" showIcon />
      <template v-else-if="textPreviewResult">
        <pre>{{ textPreviewResult.content }}</pre>
        <p v-if="textPreviewResult.truncated">这里只显示文本开头，带入画布会复制完整正文。</p>
      </template>
      <p v-else role="status">正在读取文本…</p>
    </div>
    <template #footer>
      <el-button v-if="textPreview" type="primary" @click="importCanvasText(textPreview.entry)">带入画布</el-button>
    </template>
  </el-dialog>

  <el-dialog :modelValue="!!modelSelection" title="从素材库选择 GLB" width="min(520px, 94vw)" appendToBody destroyOnClose @opened="modelSearchInput?.focus()" @update:modelValue="opened => { if (!opened) modelSelection?.finish(); }">
    <el-input ref="modelSearchInput" v-model="modelSearch" :prefixIcon="IconSearch" placeholder="搜索 GLB 模型" aria-label="搜索 GLB 模型" clearable />
    <p v-if="modelSelectionLoading" role="status">正在读取模型…</p>
    <el-alert v-else-if="modelSelectionError" :title="modelSelectionError" type="error" :closable="false" showIcon />
    <el-empty v-else-if="!libraryModels.length" description="暂无匹配的 GLB 模型" :imageSize="60" />
    <el-scrollbar v-else class="modelSelectionList" maxHeight="min(380px, 55dvh)">
      <div v-for="model in libraryModels" :key="model.path" class="modelSelectionEntry">
        <icon-cube :size="22" aria-hidden="true" />
        <div class="modelSelectionInfo">
          <span>{{ model.metadata?.title || model.name }}</span>
          <small :title="model.path">{{ model.path }}</small>
        </div>
        <el-button text :aria-label="'选择 ' + (model.metadata?.title || model.name)" @click="selectLibraryModel(model)">选择</el-button>
      </div>
    </el-scrollbar>
  </el-dialog>

  <el-dialog v-model="saveVisible" title="保存到素材库" width="460px" alignCenter appendToBody :closeOnClickModal="false" @opened="assetNameInput?.select()">
    <el-form class="saveForm" labelPosition="top" @submit.prevent="saveAsset">
      <el-form-item :label="folderSelection ? '导出文件夹名称' : '素材名称'">
        <el-input ref="assetNameInput" v-model="assetName" :aria-label="folderSelection ? '导出文件夹名称' : '素材名称'" :placeholder="folderSelection ? '输入文件夹名称' : '输入完整文件名'" :disabled="saving" @keydown.enter.prevent="saveAsset" />
      </el-form-item>
      <el-form-item v-if="outputs.length > 1" label="节点输出">
        <el-select v-model="selectedOutput" aria-label="节点输出" :disabled="saving">
          <el-option v-for="(item, index) in outputs" :key="index" :label="item.label" :value="index" />
        </el-select>
      </el-form-item>
      <div class="saveLocation">
        <div class="locationHeader">
          <span>保存位置</span>
          <el-button text :icon="IconFolderPlus" :disabled="saving || saveFolderName !== undefined" @click="startSaveFolder">新建文件夹</el-button>
        </div>
        <div class="locationPath" :title="saveLocationLabel">{{ saveLocationLabel }}</div>
        <el-scrollbar class="saveFolderScroll" maxHeight="220px">
          <el-tree class="saveFolderTree" :data="folders" nodeKey="path" :props="{ label: 'name' }" :currentNodeKey="saveDirectory" :expandOnClickNode="false" defaultExpandAll highlightCurrent @nodeClick="(entry: AssetEntry) => { if (!saving && saveFolderName === undefined) saveDirectory = entry.path; }">
            <template #default="{ data }">
              <span class="saveFolderEntry"><icon-folder-filled :size="20" /><span>{{ data.metadata?.title || data.name }}</span></span>
            </template>
          </el-tree>
        </el-scrollbar>
        <div v-if="saveFolderName !== undefined" class="createFolderRow">
          <el-input ref="saveFolderInput" v-model="saveFolderName" aria-label="新文件夹名称" :disabled="folderSaving" @keydown.enter.prevent="createFolder" @keydown.esc.stop="saveFolderName = undefined" />
          <el-button :loading="folderSaving" :disabled="!saveFolderName.trim()" @click="createFolder">创建</el-button>
          <el-button text :disabled="folderSaving" @click="saveFolderName = undefined">取消</el-button>
        </div>
      </div>
    </el-form>
    <template #footer>
      <el-button :disabled="saving" @click="saveVisible = false">取消</el-button>
      <el-button type="primary" :loading="saving" :disabled="!validAssetName || saveFolderName !== undefined" @click="saveAsset">保存</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import axios from "axios";
import assetClient, { readCanvasTextAsset, type CanvasTextAsset } from "@/lib/assetClient";
import libraryImportDialog from "@/components/libraryImportDialog.vue";
const libraryVisible = ref(false); const libraryPath = ref("");
import { ElMessage, ElTree, type InputInstance, type TreeNodeData } from "element-plus";
import { IconDots, IconEye, IconFile, IconFolderFilled, IconFolderPlus, IconMusic, IconPhoto, IconSearch, IconVideo, IconX } from "@tabler/icons-vue";
import { sceneAssetManifestName } from "@toonflow/node-truman-map/sceneAsset";
import type { NodeOutput } from "@toonflow/nodes-scaffold/values";
import { isGlbAssetPath, startAssetDrag } from "../canvasDrop";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import assetMenu from "./assetMenu.vue";

type AssetEntry = { name: string; path: string; type: "file" | "directory"; children?: AssetEntry[]; draft?: boolean; metadata?: { title?: string; tags?: string[]; category?: string; description?: string } };
type AssetOutput = { label: string; output: NodeOutput };

const props = defineProps<{ directory?: string; independent?: boolean; workspaceDirectory?: string }>();
const emit = defineEmits<{ addToCanvas: [directory: string, path: string]; addCanvasText: [directory: string, entry: CanvasTextAsset] }>();
const visible = defineModel<boolean>({ default: false });
const saveVisible = ref(false);
type AssetLocation = { directory: string; path: string };
type AssetMediaKind = "image" | "video" | "audio";
let finishFolderSelection: ((folder?: AssetLocation) => void) | undefined;
const folderSelection = ref(false);
const mediaSelection = shallowRef<{ kind: AssetMediaKind; finish: (result?: AssetLocation) => void }>();
const modelSelection = shallowRef<{ finish: (result?: AssetLocation) => void }>();
const modelSelectionLoading = ref(false);
const modelSelectionError = ref("");
const modelSearch = ref("");
const modelSearchInput = ref<InputInstance>();
const saving = ref(false);
const entries = ref<AssetEntry[]>([]);
const canvasTexts = ref<CanvasTextAsset[]>([]);
const libraryDirectory = ref("");
function scenePackagePath(entry: AssetEntry) {
  return entry.children?.find(item => item.type === "file" && item.name === sceneAssetManifestName)?.path;
}
function importablePath(entry: AssetEntry) {
  const selection = mediaSelection.value;
  if (selection) return mediaKind(entry) === selection.kind ? entry.path : undefined;
  return entry.type === "file" ? entry.path : scenePackagePath(entry);
}
function importLabel(entry: AssetEntry) {
  if (mediaSelection.value) return "选择";
  if (isGlbAssetPath(entry.path) && entry.type === "file") return "带入白模预演";
  return props.independent || importablePath(entry)?.split("/").at(-1) === sceneAssetManifestName ? "带入画布" : "带入工作空间";
}
function importAsset(entry: AssetEntry) {
  const path = importablePath(entry);
  if (!path || !libraryDirectory.value) return;
  if (mediaSelection.value) {
    closeMediaSelection({ directory: libraryDirectory.value, path });
    return;
  }
  if (props.independent || isGlbAssetPath(path) || path.split("/").at(-1) === sceneAssetManifestName) emit("addToCanvas", libraryDirectory.value, path);
  else { libraryPath.value = path; libraryVisible.value = true; }
}
const folder = ref(".");
const assetName = ref("");
const validAssetName = computed(() => {
  const name = assetName.value.trim();
  return !!name && !/[\\/]/.test(name) && (!folderSelection.value || !/[<>:"|?*]|\.$/.test(name));
});
const assetNameInput = ref<InputInstance>();
const saveDirectory = ref(".");
const saveFolderName = ref<string>();
const saveFolderInput = ref<InputInstance>();
const saveLocationLabel = computed(() => saveDirectory.value === "." ? "素材库" : `素材库 / ${saveDirectory.value.split("/").join(" / ")}`);
const searchQuery = ref("");
const searchInput = ref<InputInstance>();
const assetTree = ref<InstanceType<typeof ElTree>>();
const folderInput = ref<InputInstance>();
const newFolderParent = ref<string>();
const newFolderName = ref("");
const folderSaving = ref(false);
const assetMenuRef = ref<InstanceType<typeof assetMenu>>();
const previewAsset = ref<{ name: string; url: string; kind: AssetMediaKind }>();
const previewError = ref("");
const textPreview = shallowRef<{ entry: CanvasTextAsset; directory: string }>();
const textPreviewResult = shallowRef<{ content?: string; truncated?: boolean; error?: string }>();
let loadRequest = 0;
onBeforeUnmount(() => { loadRequest++; finishFolderSelection?.(); mediaSelection.value?.finish(); modelSelection.value?.finish(); });
watch(saveVisible, visible => { if (!visible) finishFolderSelection?.(); });

function assetUrl(path: string) {
  return `/api/assets/read?directory=${encodeURIComponent(libraryDirectory.value)}&path=${encodeURIComponent(path)}`;
}

function mediaKind(entry: AssetEntry): AssetMediaKind | undefined {
  if (entry.type !== "file" || entry.draft) return;
  if (/\.(avif|apng|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(entry.name)) return "image";
  if (/\.(mp3|wav|ogg|opus|flac|m4a|aac)$/i.test(entry.name)) return "audio";
  if (/\.(mp4|m4v|webm|mov|mkv|avi|ogv)$/i.test(entry.name)) return "video";
}

function openPreview(entry: AssetEntry) {
  const kind = mediaKind(entry);
  if (!kind) return;
  previewError.value = "";
  previewAsset.value = { name: entry.metadata?.title || entry.name, url: assetUrl(entry.path), kind };
}

function importCanvasText(entry: CanvasTextAsset) {
  if (libraryDirectory.value) emit("addCanvasText", libraryDirectory.value, entry);
  textPreview.value = undefined;
}

function openTextPreview(entry: CanvasTextAsset) {
  if (libraryDirectory.value) textPreview.value = { entry, directory: libraryDirectory.value };
}

watch(textPreview, async (target, _previous, onCleanup) => {
  textPreviewResult.value = undefined;
  if (!target) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  try {
    const result = await readCanvasTextAsset(target.directory, target.entry, controller.signal, true);
    if (!controller.signal.aborted) textPreviewResult.value = result;
  } catch (error) {
    if (!controller.signal.aborted) textPreviewResult.value = { error: errorText(error) };
  }
});

function openItemMenu(event: MouseEvent, entry: AssetEntry) {
  if (entry.draft || mediaSelection.value) return;
  event.preventDefault();
  event.stopPropagation();
  assetMenuRef.value?.openMenu(event, entry);
}

async function refreshAssets(path?: string, target?: string) {
  if (path && (folder.value === path || folder.value.startsWith(path + "/"))) {
    folder.value = target ? target + folder.value.slice(path.length) : ".";
  }
  try { await loadEntries(); } catch (error) { showError(error); }
}
const displayEntries = computed(() => {
  type TreeEntry = AssetEntry & { treeChildren?: TreeEntry[] };
  const kind = mediaSelection.value?.kind;
  function treeEntries(items: AssetEntry[], parent: string): TreeEntry[] {
    const children = items.flatMap<TreeEntry>(item => {
      const treeChildren = item.children && !scenePackagePath(item) ? treeEntries(item.children, item.path) : undefined;
      if (kind && (item.type === "file" ? mediaKind(item) !== kind : !treeChildren?.length)) return [];
      return [{ ...item, treeChildren }];
    });
    if (!kind && newFolderParent.value === parent) children.push({ name: "新建文件夹", path: `${parent}/:newFolder`, type: "directory", draft: true });
    return children;
  }
  return treeEntries(entries.value, ".");
});

function filterEntry(query: string, entry: TreeNodeData) {
  return !!entry.draft || [entry.name, entry.metadata?.title, entry.metadata?.category, entry.metadata?.description, ...(entry.metadata?.tags ?? [])].filter(Boolean).join(" ").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}

const filteredCanvasTexts = computed(() => {
  if (mediaSelection.value) return [];
  const query = searchQuery.value.trim().toLocaleLowerCase();
  return query ? canvasTexts.value.filter(text => [text.name, text.canvasName, text.content].join(" ").toLocaleLowerCase().includes(query)) : canvasTexts.value;
});

const libraryModels = computed(() => {
  const query = modelSearch.value.trim().toLocaleLowerCase();
  function modelsFrom(items: AssetEntry[]): AssetEntry[] {
    return items.flatMap(entry => entry.type === "directory" ? modelsFrom(entry.children ?? [])
      : isGlbAssetPath(entry.path) && (filterEntry(query, entry) || entry.path.toLocaleLowerCase().includes(query)) ? [entry] : []);
  }
  return modelsFrom(entries.value);
});

watch(searchQuery, query => assetTree.value?.filter(query));

async function startFolder() {
  searchQuery.value = "";
  newFolderParent.value = folder.value;
  newFolderName.value = "新建文件夹";
  await nextTick();
  assetTree.value?.getNode(folder.value)?.expand();
  await nextTick();
  folderInput.value?.select();
}

function cancelFolder() {
  newFolderParent.value = undefined;
}

async function saveFolder() {
  if (newFolderParent.value === undefined || folderSaving.value) return;
  const name = newFolderName.value.trim();
  if (!name) return cancelFolder();
  const parent = newFolderParent.value;
  folderSaving.value = true;
  try {
    await createAssetFolder(parent, name);
    cancelFolder();
    await loadEntries();
    folder.value = parent;
  } catch (error) {
    showError(error);
    await nextTick();
    folderInput.value?.focus();
  } finally {
    folderSaving.value = false;
  }
}

const outputs = ref<AssetOutput[]>([]);
const selectedOutput = ref(0);
let sourceDirectory: string | undefined;
const folders = computed(() => directoryEntries(entries.value));
const extension = computed(() => {
  const output = outputs.value[selectedOutput.value]?.output;
  if (!output) return "";
  if (typeof output.value !== "object") return output.dataType === "STRING" ? ".txt" : ".json";
  return output.value.url.match(/\.[^./\\]+$/)?.[0] ?? "";
});

function directoryEntries(items: AssetEntry[]): AssetEntry[] {
  return items.filter(item => item.type === "directory" && !scenePackagePath(item)).map(item => ({ ...item, children: directoryEntries(item.children ?? []) }));
}

async function loadEntries() {
  const request = ++loadRequest;
  const directory = props.workspaceDirectory;
  const includeCanvasText = !!directory && visible.value && !mediaSelection.value && !modelSelection.value;
  try {
    const { data } = await assetClient.get<{ data: { directory: string; entries: AssetEntry[]; canvasTexts?: CanvasTextAsset[] } }>("/api/assets/list", {
      params: { directory, includeCanvasText: includeCanvasText ? true : undefined },
    });
    if (request !== loadRequest) return;
    libraryDirectory.value = data.data.directory;
    entries.value = data.data.entries;
    if (includeCanvasText) canvasTexts.value = data.data.canvasTexts ?? [];
    await nextTick();
    if (request === loadRequest) assetTree.value?.filter(searchQuery.value);
  } catch (error) {
    if (request === loadRequest) throw error;
  }
}

function errorText(error: unknown) {
  return axios.isAxiosError<{ message: string }>(error) ? error.response?.data.message || error.message : error instanceof Error ? error.message : "无法读取素材";
}

function showError(error: unknown) {
  ElMessage.error(errorText(error));
}

watch(visible, opened => {
  if (opened) loadEntries().catch(showError);
  else {
    mediaSelection.value?.finish();
    cancelFolder();
    previewAsset.value = undefined;
    textPreview.value = undefined;
  }
});
watch(() => props.directory, () => {
  closeMediaSelection();
  textPreview.value = undefined;
  modelSelection.value?.finish();
}, { flush: "sync" });
watch(() => props.workspaceDirectory, () => {
  loadRequest++;
  entries.value = [];
  canvasTexts.value = [];
  libraryDirectory.value = "";
  previewAsset.value = undefined;
  textPreview.value = undefined;
  closeMediaSelection();
  modelSelection.value?.finish();
  if (visible.value) void loadEntries().catch(showError);
}, { flush: "sync" });

function closeMediaSelection(result?: AssetLocation) {
  if (!mediaSelection.value) return;
  mediaSelection.value.finish(result);
  visible.value = false;
}

function selectMedia(kind: AssetMediaKind, signal?: AbortSignal): Promise<AssetLocation | undefined> {
  if (signal?.aborted) return Promise.resolve(undefined);
  mediaSelection.value?.finish();
  modelSelection.value?.finish();
  cancelFolder();
  previewAsset.value = undefined;
  textPreview.value = undefined;
  searchQuery.value = "";
  return new Promise(resolve => {
    const abort = () => {
      if (mediaSelection.value === request) closeMediaSelection();
    };
    const request = {
      kind,
      finish(result?: AssetLocation) {
        signal?.removeEventListener("abort", abort);
        if (mediaSelection.value === request) mediaSelection.value = undefined;
        resolve(result);
      },
    };
    mediaSelection.value = request;
    signal?.addEventListener("abort", abort, { once: true });
    visible.value = true;
    void nextTick(() => {
      if (mediaSelection.value === request) searchInput.value?.focus();
    });
  });
}

function chooseModel(signal?: AbortSignal): Promise<AssetLocation | undefined> {
  if (signal?.aborted) return Promise.resolve(undefined);
  modelSelection.value?.finish();
  closeMediaSelection();
  visible.value = false;
  modelSearch.value = "";
  modelSelectionError.value = "";
  modelSelectionLoading.value = true;
  return new Promise(resolve => {
    const abort = () => request.finish();
    const request = {
      finish(result?: AssetLocation) {
        signal?.removeEventListener("abort", abort);
        if (modelSelection.value === request) modelSelection.value = undefined;
        resolve(result);
      },
    };
    modelSelection.value = request;
    signal?.addEventListener("abort", abort, { once: true });
    void loadEntries().catch(error => {
      if (modelSelection.value === request) modelSelectionError.value = errorText(error);
    }).finally(() => {
      if (modelSelection.value === request) modelSelectionLoading.value = false;
    });
  });
}

function selectLibraryModel(entry: AssetEntry) {
  if (libraryDirectory.value) modelSelection.value?.finish({ directory: libraryDirectory.value, path: entry.path });
}

function selectFolder(entry: AssetEntry) {
  if (entry.draft || scenePackagePath(entry)) return;
  const path = entry.type === "directory" ? entry.path : entry.path.split("/").slice(0, -1).join("/") || ".";
  folder.value = folder.value === path ? "." : path;
}

async function startSaveFolder() {
  saveFolderName.value = "新建文件夹";
  await nextTick();
  saveFolderInput.value?.select();
}

async function createFolder() {
  const name = saveFolderName.value?.trim();
  if (!name || folderSaving.value) return;
  folderSaving.value = true;
  try {
    const path = await createAssetFolder(saveDirectory.value, name);
    await loadEntries();
    saveDirectory.value = path;
    saveFolderName.value = undefined;
  } catch (error) {
    showError(error);
  } finally {
    folderSaving.value = false;
  }
}

async function createAssetFolder(parent: string, name: string) {
  if (/[\\/]/.test(name)) throw new Error("文件夹名称不能包含斜杠");
  const path = parent === "." ? name : `${parent}/${name}`;
  await assetClient.post("/api/assets/mkdir", { directory: libraryDirectory.value, path });
  return path;
}

async function openSave(label: string, items: AssetOutput[]) {
  finishFolderSelection?.();
  outputs.value = items;
  selectedOutput.value = 0;
  assetName.value = label.endsWith(extension.value) ? label : `${label}${extension.value}`;
  saveDirectory.value = folder.value;
  saveFolderName.value = undefined;
  sourceDirectory = props.directory;
  saveVisible.value = true;
  try {
    await loadEntries();
  } catch (error) {
    showError(error);
  }
}

async function chooseFolder(name: string) {
  finishFolderSelection?.();
  await loadEntries();
  outputs.value = [];
  assetName.value = name;
  saveDirectory.value = folder.value;
  saveFolderName.value = undefined;
  folderSelection.value = true;
  saveVisible.value = true;
  return new Promise<AssetLocation | undefined>(resolve => {
    finishFolderSelection = selected => {
      finishFolderSelection = undefined;
      folderSelection.value = false;
      resolve(selected);
    };
  });
}

async function saveAsset() {
  const output = outputs.value[selectedOutput.value]?.output;
  const name = assetName.value.trim();
  if (!validAssetName.value || saving.value || saveFolderName.value !== undefined) return;
  const path = saveDirectory.value === "." ? name : `${saveDirectory.value}/${name}`;
  const directory = libraryDirectory.value;
  if (finishFolderSelection) {
    finishFolderSelection({ directory, path });
    saveVisible.value = false;
    return;
  }
  if (!output) return;
  const source = sourceDirectory;
  saving.value = true;
  try {
    if (typeof output.value === "object" && !source) throw new Error("素材来源工作区已关闭，请重新选择输出");
    const content = typeof output.value === "object"
      ? await useWorkspaceFiles(source).read(output.value.url)
      : new Blob([String(output.value)]);
    await assetClient.put("/api/assets/save", content, { params: { directory, path }, headers: { "Content-Type": "application/octet-stream" } });
    saveVisible.value = false;
    ElMessage.success("已保存到素材库");
    await loadEntries();
  } catch (error) {
    showError(error);
  } finally {
    saving.value = false;
  }
}

const interactionActive = computed(() => !!previewAsset.value || !!textPreview.value || !!modelSelection.value || saveVisible.value || !!assetMenuRef.value?.visible);
defineExpose({ openSave, chooseFolder, chooseModel, selectMedia, interactionActive });
</script>

<style lang="scss" scoped>
.assetLibrary {
  width: min(320px, calc(100vw - 30px));
  max-height: calc(100dvh - 140px);

  :deep(.el-card__body) {
    display: flex;
    flex-direction: column;
    max-height: inherit;
    box-sizing: border-box;
  }

  .libraryToolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-shrink: 0;
    gap: 8px;
    height: 32px;
    margin-bottom: 8px;

    .toolbarButton {
      flex-shrink: 0;
      width: 28px;
      height: 28px;
      margin: 0;
      padding: 0;
    }

    .searchInput {
      flex: 1;
      min-width: 0;
    }
  }

  .libraryScroll {
    min-height: 0;
    max-height: 440px;
  }

  .canvasTextAssets {
    margin-bottom: 8px;

    h4 { margin: 6px 8px; font-size: var(--el-font-size-small); color: var(--el-text-color-secondary); }

    .textEntry {
      display: flex;
      align-items: center;
      min-height: 44px;
      gap: 6px;
      padding: 0 6px;
      border-radius: var(--el-border-radius-base);

      &:hover { background: var(--el-fill-color-light); }
      svg { flex-shrink: 0; color: var(--el-text-color-secondary); }

      .textInfo {
        display: grid;
        flex: 1;
        min-width: 0;

        span, small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        small { color: var(--el-text-color-secondary); }
      }

      .el-button { flex-shrink: 0; margin: 0; padding: 4px; font-size: var(--el-font-size-small); }
    }
  }

  .audioPreview {
    flex-shrink: 0;
    margin-top: 8px;

    .audioHeader {
      display: flex;
      align-items: center;
      gap: 8px;

      span {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: var(--el-font-size-small);
      }
    }

    audio { display: block; width: 100%; }
  }

  .assetTree {
    :deep(.el-tree-node__content) {
      height: 44px;
      padding-right: 6px;
      border-radius: var(--el-border-radius-base);
    }

    .assetEntry {
      display: flex;
      flex: 1;
      align-items: center;
      gap: 8px;
      min-width: 0;
      overflow: hidden;

      &[draggable="true"] {
        cursor: grab;
      }

      .folderIcon {
        flex-shrink: 0;
        color: var(--el-text-color-secondary);
      }

      .assetThumbnail,
      .fileIcon {
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        width: 32px;
        height: 32px;
        border-radius: var(--el-border-radius-base);
        color: var(--el-text-color-secondary);
        background: var(--el-fill-color-light);
      }

      .importButton { flex-shrink: 0; padding: 4px; margin: 0; font-size: 12px; }

      .moreButton {
        flex-shrink: 0;
        width: 24px;
        height: 24px;
        margin: 0;
        padding: 0;
        color: var(--el-text-color-secondary);
      }

      .assetName {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: var(--el-font-size-base);
      }

      .folderNameInput {
        flex: 1;
        min-width: 0;
      }
    }
  }
}

.canvasTextPreview {
  p { color: var(--el-text-color-secondary); }
  pre {
    max-height: 55dvh;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font: inherit;
  }
}

.modelSelectionList {
  max-height: min(48dvh, 380px);
  margin-top: 12px;

  .modelSelectionEntry {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 4px;
    border-bottom: 1px solid var(--el-border-color-lighter);

    > div { display: grid; min-width: 0; flex: 1; }
    span, small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    small { color: var(--el-text-color-secondary); }
  }
}

.assetPreview {
  .previewVideo {
    display: block;
    width: 100%;
    max-height: 65dvh;
    background: #000;
  }

}

.saveForm {
  .saveLocation {
    .locationHeader {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: var(--el-font-size-base);
      color: var(--el-text-color-regular);
    }

    .locationPath {
      margin: 4px 0 10px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: var(--el-font-size-small);
      color: var(--el-text-color-secondary);
    }

    .saveFolderScroll {
      height: auto;
      max-height: 220px;
    }

    .saveFolderTree {
      :deep(.el-tree-node__content) {
        height: 34px;
        border-radius: var(--el-border-radius-base);
      }

      .saveFolderEntry {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;

        svg { flex-shrink: 0; color: var(--el-text-color-secondary); }
        span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      }
    }

    .createFolderRow {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 10px;

      .el-input { flex: 1; min-width: 0; }
      .el-button { margin: 0; }
    }
  }
}
</style>
