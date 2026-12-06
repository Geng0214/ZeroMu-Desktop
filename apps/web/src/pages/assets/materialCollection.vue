<template>
  <section class="materials" aria-labelledby="materialTitle">
    <header class="materialHeading indexPageHeader">
      <div class="indexPageHeading"><h1 id="materialTitle">素材仓库</h1><span v-if="!loading">{{ files.length }} 项素材</span></div>
      <div class="materialActions indexPageActions">
        <form class="materialSearch indexPageSearch" role="search" @submit.prevent="page = 1">
          <icon-search :size="16" aria-hidden="true" />
          <input v-model="query" :disabled="saving" aria-label="搜索素材" placeholder="搜索素材" />
        </form>
        <button type="button" class="addMaterial" :disabled="saving || loading || !libraryDirectory" title="上传文件，支持批量选择和导入素材包" @click="beginImport"><icon-plus :size="16" aria-hidden="true" />添加素材</button>
      </div>
    </header>
    <div class="filterToolbar">
      <div class="filterTypes" role="group" aria-label="素材类型">
        <button v-for="item in kinds" :key="item.id" type="button" :disabled="saving" :aria-pressed="kind === item.id" @click="kind = item.id">{{ item.label }}</button>
      </div>
      <div class="filterOptions">
        <select v-if="tags.length" v-model="tag" :disabled="saving" aria-label="素材标签">
          <option value="">全部标签</option>
          <option v-for="value in tags" :key="value" :value="value">{{ value }}</option>
        </select>
        <div class="indexViewSwitch" role="group" aria-label="素材视图">
          <button type="button" :aria-pressed="view === 'grid'" aria-label="网格视图" title="网格视图" @click="view = 'grid'"><icon-layout-grid :size="16" aria-hidden="true" /></button>
          <button type="button" :aria-pressed="view === 'list'" aria-label="列表视图" title="列表视图" @click="view = 'list'"><icon-list :size="16" aria-hidden="true" /></button>
        </div>
      </div>
    </div>
    <p v-if="loading" class="materialState" role="status">正在读取素材…</p>
    <div v-else-if="loadError" class="materialState" role="alert"><p>{{ loadError }}</p><button @click="loadAssets">重新加载</button></div>
    <div v-else-if="!filtered.length" class="materialState" :class="{ uploadState: !files.length, dragging }" @dragover.prevent @dragenter.prevent="dragging = !files.length && !saving" @dragleave.self="dragging = false" @drop.prevent="dropAssets">
      <icon-photo v-if="files.length" :size="28" :strokeWidth="1.5" aria-hidden="true" />
      <icon-upload v-else :size="28" :strokeWidth="1.5" aria-hidden="true" />
      <h2>{{ files.length ? '没有找到匹配的素材' : '拖入文件，或添加素材' }}</h2>
      <button v-if="files.length" type="button" @click="query = ''; kind = 'all'; tag = ''">清除筛选</button>
      <button v-else type="button" :disabled="saving || loading || !libraryDirectory" @click="beginImport"><icon-plus :size="16" aria-hidden="true" />添加素材</button>
    </div>
    <div v-else class="materialGrid" :class="{ listView: view === 'list' }">
      <article v-for="entry in paged" :key="entryKey(entry)" class="materialCard">
        <button type="button" class="materialPreview" :aria-label="`预览 ${titleOf(entry)}`" :title="`预览 ${titleOf(entry)}`" @click="openPreview(entry)">
          <el-image v-if="mediaKind(entry) === 'image'" :src="entryUrl(entry)" fit="contain" loading="lazy" @load="readImageSize($event, entryKey(entry))"><template #error><icon-photo :size="38" /></template></el-image>
          <video v-else-if="mediaKind(entry) === 'video'" :src="entryUrl(entry)" muted playsinline preload="metadata" @loadedmetadata="readVideoSize($event, entryKey(entry))" />
          <pre v-else-if="mediaKind(entry) === 'text' && entry.content">{{ entry.content.slice(0, 600) }}</pre>
          <icon-music v-else-if="mediaKind(entry) === 'audio'" :size="42" :strokeWidth="1.5" aria-hidden="true" />
          <assetCover
            v-else-if="entry.type !== 'canvasText' && (mediaKind(entry) === 'model' || mediaKind(entry) === 'scene')"
            :directory="libraryDirectory" :path="entry.path" :kind="mediaKind(entry) === 'scene' ? 'scene' : 'model'" :revision="entry.revision">
            <icon-map-2 v-if="mediaKind(entry) === 'scene'" :size="42" :strokeWidth="1.5" aria-hidden="true" />
            <icon-cube v-else :size="42" :strokeWidth="1.5" aria-hidden="true" />
          </assetCover>
          <icon-file-text v-else-if="mediaKind(entry) === 'text'" :size="42" :strokeWidth="1.5" aria-hidden="true" />
          <icon-file v-else :size="42" :strokeWidth="1.5" aria-hidden="true" />
        </button>
        <div class="materialInfo">
          <div class="materialDetails">
            <h2 :title="titleOf(entry)">{{ titleOf(entry) }}</h2>
            <p class="materialFacts" :title="entry.type === 'canvasText' ? entry.canvasName : entry.metadata?.source || entry.path">{{ kindLabel(entry) }} · {{ extension(entry) }} · {{ formatSize(entry.size) }}<template v-if="view === 'list' && dimensions[entryKey(entry)]"> · {{ dimensions[entryKey(entry)] }}</template></p>
            <p v-if="entry.type === 'canvasText'" class="materialFacts" :title="entry.canvasName">来自画布 {{ entry.canvasName }}</p>
            <p v-else-if="view === 'list' && (entry.metadata?.source || categoryOf(entry) || entry.metadata?.tags?.length)" class="materialFacts">{{ [entry.metadata?.source, categoryOf(entry), ...(entry.metadata?.tags ?? [])].filter(Boolean).join(' · ') }}</p>
          </div>
          <el-dropdown trigger="click" placement="bottom-end">
            <button type="button" class="iconAction" :aria-label="'更多操作 ' + titleOf(entry)" title="更多操作"><icon-dots :size="17" aria-hidden="true" /></button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item @click="openPreview(entry)">预览素材</el-dropdown-item>
                <el-dropdown-item v-if="entry.type !== 'canvasText'" :disabled="saving" @click="libraryPath = entry.path; libraryVisible = true">带入工作空间</el-dropdown-item>
                <el-dropdown-item v-if="entry.type !== 'canvasText'" :disabled="saving" @click="openEditor(entry)">编辑</el-dropdown-item>
                <el-dropdown-item :disabled="saving" @click="download(entry)">下载素材</el-dropdown-item>
                <el-dropdown-item v-if="entry.type !== 'canvasText'" divided :disabled="saving" @click="removeAsset(entry)">删除素材</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </article>
    </div>
    <div v-if="filtered.length" class="materialPagination"><el-pagination v-model:currentPage="page" v-model:pageSize="pageSize" :total="filtered.length" :pageSizes="[12, 24, 48]" layout="prev, pager, next, sizes" :pagerCount="5" /></div>
    <p v-if="saving" class="operationStatus" role="status">{{ progress || '正在保存…' }}</p>
    <input ref="importInput" class="hiddenInput" type="file" aria-label="上传素材文件" multiple @change="importAssets" />
    <el-dialog v-model="editorVisible" title="编辑素材" width="min(620px, 94vw)" appendToBody :closeOnClickModal="false" :closeOnPressEscape="!saving" :showClose="!saving" :beforeClose="closeEditor">
      <el-form labelPosition="top" class="assetEditor" :disabled="saving" @submit.prevent="saveEditor">
        <el-form-item label="标题" required><el-input v-model="draft.title" aria-label="素材标题" :maxlength="200" placeholder="为素材起个容易找到的名字" /></el-form-item>
        <el-form-item v-if="editingText" label="文本内容" required><el-input v-model="draft.content" type="textarea" :rows="5" :maxlength="262144" aria-label="素材文本内容" /></el-form-item>
        <div class="editorColumns"><el-form-item label="分类"><el-input v-model="draft.category" aria-label="素材分类" :maxlength="100" placeholder="例如：角色、场景" /></el-form-item><el-form-item label="标签"><el-input v-model="draft.tags" aria-label="素材标签" :maxlength="1500" placeholder="用逗号分隔多个标签" /></el-form-item></div>
        <el-form-item label="来源"><el-input v-model="draft.source" aria-label="素材来源" :maxlength="1000" placeholder="例如：画布、拍摄、网址" /></el-form-item>
        <el-form-item label="描述"><el-input v-model="draft.description" type="textarea" :rows="2" aria-label="素材描述" :maxlength="4000" placeholder="补充用途或内容，方便搜索" /></el-form-item>
      </el-form>
      <template #footer><el-button :disabled="saving" @click="closeEditor(() => editorVisible = false)">取消</el-button><el-button type="primary" :loading="saving" @click="saveEditor">保存素材</el-button></template>
    </el-dialog>
    <el-dialog :modelValue="!!preview" :title="preview ? titleOf(preview) : ''" width="min(900px, 94vw)" appendToBody destroyOnClose @update:modelValue="preview = undefined">
      <div v-if="preview" class="mediaDetail">
        <img v-if="previewKind === 'image'" :src="entryUrl(preview, previewDirectory)" :alt="titleOf(preview)" />
        <video v-else-if="previewKind === 'video'" :src="entryUrl(preview, previewDirectory)" controls playsinline />
        <audio v-else-if="previewKind === 'audio'" :src="entryUrl(preview, previewDirectory)" controls />
        <assetPreview v-else-if="preview.type !== 'canvasText' && (previewKind === 'model' || previewKind === 'scene')" :directory="previewDirectory" :path="preview.path" :kind="previewKind" />
        <template v-else-if="previewKind === 'text'">
          <p v-if="preview.type === 'canvasText'" class="previewSource">来自画布 {{ preview.canvasName }}</p>
          <p v-if="!textPreview" role="status">正在读取文本…</p>
          <p v-else-if="'error' in textPreview" role="alert">{{ textPreview.error }}</p>
          <template v-else>
            <pre>{{ textPreview.content }}</pre>
            <p v-if="textPreview.truncated">预览前 256 KB，下载可查看完整文本。</p>
          </template>
        </template>
        <p v-else>此文件可以下载后打开。</p>
        <p v-if="preview.metadata?.description">{{ preview.metadata.description }}</p>
        <el-button @click="download(preview, previewDirectory)">下载素材</el-button>
      </div>
    </el-dialog>
    <libraryImportDialog v-model="libraryVisible" :sourcePath="libraryPath" :sourceDirectory="libraryDirectory" />
  </section>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import axios from "axios";
import assetClient, { assetReadUrl } from "@/lib/assetClient";
import { ElMessage, ElMessageBox } from 'element-plus';
import { IconSearch, IconPhoto, IconMusic, IconCube, IconMap2, IconFile, IconFileText, IconDots, IconPlus, IconUpload, IconLayoutGrid, IconList } from '@tabler/icons-vue';
import saveFile from '@/lib/saveFile';
import { onBeforeRouteLeave } from "vue-router";
import confirmDestructiveAction from "@/lib/confirmDestructiveAction";
import libraryImportDialog from '@/components/libraryImportDialog.vue';
import { useWorkspaceStore } from '@/stores/workspace';
const assetCover = defineAsyncComponent(() => import('./assetCover.vue'));
const assetPreview = defineAsyncComponent(() => import('./assetPreview.vue'));
const libraryVisible = ref(false); const libraryPath = ref('');

type Metadata = { title: string; category: string; tags: string[]; source: string; description: string };
type AssetKind = 'image' | 'video' | 'audio' | 'model' | 'scene' | 'text' | 'file';
type AssetEntry = { name: string; path: string; type: 'file' | 'directory'; kind?: 'scene'; children?: AssetEntry[]; size?: number; metadata?: Metadata; content?: string; modifiedAt?: string; revision?: string };
type CanvasText = { canvasId: string; nodeId: string; canvasName: string; name: string; size: number; modifiedAt?: string; content?: string };
type MaterialEntry = AssetEntry | (CanvasText & { type: 'canvasText'; metadata?: never });
const workspace = useWorkspaceStore();
const entries = ref<AssetEntry[]>([]);
const canvasTexts = ref<CanvasText[]>([]);
const libraryDirectory = ref("");
let editingDirectory = "";
let editorSnapshot = "";
const query = ref(''); const kind = ref<AssetKind | 'all'>('all'); const tag = ref('');
const page = ref(1); const pageSize = ref(12);
const view = ref('grid'); const dragging = ref(false);
const loading = ref(false); const saving = ref(false); const loadError = ref(''); const progress = ref('');
const importInput = ref<HTMLInputElement>(); const preview = ref<MaterialEntry>();
let importDirectory = '';
const previewDirectory = ref('');
const previewKind = computed(() => preview.value && mediaKind(preview.value));
const textPreview = ref<{ content: string; truncated?: boolean } | { error: string }>();
const editorVisible = ref(false); const editing = ref<AssetEntry>();
const editingText = computed(() => editing.value && mediaKind(editing.value) === 'text' && editing.value.content !== undefined);
const draft = reactive({ title: '', category: '', tags: '', source: '', description: '', content: '' });
const dimensions = ref<Record<string, string>>({});
let controller: AbortController | undefined;
const kinds = [
  { id: 'all', label: '全部' },
  { id: 'text', label: '文本' },
  { id: 'image', label: '图片' },
  { id: 'video', label: '视频' },
  { id: 'audio', label: '音频' },
  { id: 'model', label: '3D 模型' },
  { id: 'scene', label: '白模场景' },
  { id: 'file', label: '其他' },
] as const satisfies readonly { id: AssetKind | 'all'; label: string }[];
function flatten(items: AssetEntry[]): AssetEntry[] { return items.flatMap(item => item.type === 'directory' ? flatten(item.children ?? []) : [item]); }
const files = computed<MaterialEntry[]>(() => [...flatten(entries.value), ...canvasTexts.value.map(entry => ({ ...entry, type: 'canvasText' as const }))]);
const titleOf = (entry: MaterialEntry) => entry.metadata?.title || entry.name;
const categoryOf = (entry: AssetEntry) => entry.metadata?.category ?? entry.path.split('/').slice(0, -1).join('/');
const tags = computed(() => [...new Set(files.value.flatMap(entry => entry.metadata?.tags ?? []))].sort());
const filtered = computed(() => {
  const search = query.value.trim().toLowerCase();
  return files.value.filter(entry => (kind.value === 'all' || mediaKind(entry) === kind.value)
    && (!tag.value || entry.metadata?.tags.includes(tag.value))
    && (!search || [titleOf(entry), entry.content, entry.metadata?.description, entry.type === 'canvasText' ? entry.canvasName : categoryOf(entry), ...(entry.metadata?.tags ?? []), entry.metadata?.source, entry.name].join(' ').toLowerCase().includes(search)));
});
const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value));
watch([query, kind, tag, pageSize], () => { page.value = 1; });
watch(() => filtered.value.length, count => { page.value = Math.max(1, Math.min(page.value, Math.ceil(count / pageSize.value))); });
function entryKey(entry: MaterialEntry) {
  return entry.type === 'canvasText' ? JSON.stringify([entry.type, entry.canvasId, entry.nodeId]) : JSON.stringify(['asset', entry.path]);
}
function entryUrl(entry: MaterialEntry, directory = libraryDirectory.value, preview = false) {
  if (entry.type !== 'canvasText') return assetReadUrl(directory, entry.path);
  const { canvasId, nodeId } = entry;
  const params = new URLSearchParams({ directory, canvasId, nodeId });
  if (preview) params.set('preview', 'true');
  return '/api/assets/readCanvasText?' + params;
}
function extension(entry: MaterialEntry) { return entry.type === 'canvasText' ? 'MD' : entry.name.split('.').at(-1)?.toUpperCase() || '文件'; }
function mediaKind(entry: MaterialEntry): AssetKind {
  if (entry.type === 'canvasText') return 'text';
  if (entry.kind === 'scene') return 'scene';
  if (/\.(avif|apng|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(entry.name)) return 'image';
  if (/\.(mp4|m4v|webm|mov|mkv|avi|ogv)$/i.test(entry.name)) return 'video';
  if (/\.(mp3|wav|ogg|opus|flac|m4a|aac)$/i.test(entry.name)) return 'audio';
  if (/\.glb$/i.test(entry.name)) return 'model';
  if (/\.(txt|md|markdown|csv|json)$/i.test(entry.name)) return 'text';
  return 'file';
}
function kindLabel(entry: MaterialEntry) { return kinds.find(item => item.id === mediaKind(entry))!.label; }
function formatSize(size?: number) { return size === undefined ? '大小未知' : size < 1024 ? `${size} B` : size < 1048576 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1048576).toFixed(1)} MB`; }
function readImageSize(event: Event, key: string) { const image = event.target as HTMLImageElement; if (image.naturalWidth) dimensions.value[key] = `${image.naturalWidth} × ${image.naturalHeight}`; }
function readVideoSize(event: Event, key: string) { const video = event.target as HTMLVideoElement; if (video.videoWidth) dimensions.value[key] = `${video.videoWidth} × ${video.videoHeight}`; }
function errorText(error: unknown) { return axios.isAxiosError(error) ? error.response?.data?.message || error.message : error instanceof Error ? error.message : '操作失败，请重试'; }
async function loadAssets() {
  controller?.abort(); const current = controller = new AbortController(); loading.value = true; loadError.value = '';
  try {
    const { data } = await assetClient.get<{ data: { directory: string; entries: AssetEntry[]; canvasTexts?: CanvasText[] } }>('/api/assets/list', {
      params: { directory: workspace.workspaceRoot?.directory, includeCanvasText: true },
      signal: current.signal,
    });
    if (!current.signal.aborted) {
      libraryDirectory.value = data.data.directory;
      entries.value = data.data.entries;
      canvasTexts.value = data.data.canvasTexts ?? [];
    }
  }
  catch (error) { if (!current.signal.aborted) loadError.value = errorText(error); }
  finally { if (!current.signal.aborted) loading.value = false; }
}
function openPreview(entry: MaterialEntry) {
  previewDirectory.value = libraryDirectory.value;
  preview.value = entry;
}
watch(preview, async (entry, _previous, onCleanup) => {
  textPreview.value = undefined;
  if (!entry || mediaKind(entry) !== 'text') return;
  if (entry.type !== 'canvasText' && entry.content !== undefined) {
    textPreview.value = { content: entry.content };
    return;
  }
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  const maxBytes = 256 * 1024;
  try {
    const { data, headers } = await assetClient.get<string>(entryUrl(entry, previewDirectory.value, true), {
      responseType: 'text',
      transformResponse: [],
      signal: controller.signal,
      headers: entry.type === 'canvasText' ? undefined : { Range: `bytes=0-${maxBytes - 1}` },
    });
    const size = Number(headers['content-range']?.split('/').at(-1) ?? entry.size);
    const truncated = String(headers['x-toonflow-text-truncated'] ?? '').toLowerCase();
    if (!controller.signal.aborted) textPreview.value = { content: data, truncated: truncated ? truncated === 'true' || truncated === '1' : size > maxBytes };
  } catch (error) {
    if (!controller.signal.aborted) textPreview.value = { error: errorText(error) };
  }
});
function openEditor(entry: AssetEntry) {
  editing.value = entry;
  editingDirectory = libraryDirectory.value;
  Object.assign(draft, { title: titleOf(entry), category: categoryOf(entry), tags: entry.metadata?.tags?.join(', ') ?? '', source: entry.metadata?.source ?? '', description: entry.metadata?.description ?? '', content: entry.content ?? '' });
  editorSnapshot = JSON.stringify(draft);
  editorVisible.value = true;
}
function normalizedTags(value: string) { const result = [...new Set(value.split(/[,，]/).map(value => value.trim()).filter(Boolean))]; if (result.length > 30 || result.some(value => value.length > 50)) throw new Error('最多添加 30 个标签，每个标签不超过 50 字'); return result; }
async function upload(directory: string, blob: Blob, name: string, metadata: Metadata) {
  const ext = name.match(/\.[a-z0-9]{1,12}$/i)?.[0] ?? '';
  const path = `material${crypto.randomUUID().replaceAll('-', '')}${ext}`;
  await assetClient.put('/api/assets/save', blob, { params: { directory, path }, headers: { 'Content-Type': 'application/octet-stream' } });
  try { await assetClient.post('/api/assets/metadata', { directory, path, ...metadata }); }
  catch (error) { throw new Error(`文件已保存，但标题和标签保存失败：${errorText(error)}。请在列表中编辑补全。`); }
}
async function saveEditor() {
  if (saving.value || !editing.value) return;
  if (!draft.title.trim()) return ElMessage.warning('请输入素材标题');
  if (editingText.value && !draft.content.trim()) return ElMessage.warning('请输入文本内容');
  saving.value = true;
  try {
    const metadata = { title: draft.title.trim(), category: draft.category.trim(), tags: normalizedTags(draft.tags), source: draft.source.trim(), description: draft.description };
    await assetClient.post('/api/assets/metadata', { directory: editingDirectory, path: editing.value.path, revision: editing.value.revision, ...metadata, ...(editingText.value ? { content: draft.content } : {}) });
    editorVisible.value = false; ElMessage.success('素材已保存');
  } catch (error) { ElMessage.error(errorText(error)); }
  finally { saving.value = false; await loadAssets(); }
}
async function download(entry: MaterialEntry, directory = libraryDirectory.value) {
  try {
    const suffix = entry.type === 'canvasText' ? '.md' : entry.name.match(/\.[a-z0-9]{1,12}$/i)?.[0] ?? '';
    let name = titleOf(entry).replace(/[<>:"/\\|?*]/g, '_');
    if (suffix && !name.toLowerCase().endsWith(suffix.toLowerCase())) name += suffix;
    await saveFile(() => assetClient.get<Blob>(entryUrl(entry, directory), { responseType: 'blob' }).then(result => result.data), name);
  } catch (error) { ElMessage.error(errorText(error)); }
}
async function removeAsset(entry: AssetEntry) {
  if (saving.value) return;
  const directory = libraryDirectory.value;
  const confirmed = await ElMessageBox.confirm(`确定删除“${titleOf(entry)}”？素材文件将被删除，此操作不可撤销。`, '删除素材', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }).then(() => true, () => false);
  if (!confirmed) return;
  saving.value = true;
  try { await assetClient.delete('/api/assets/remove', { data: { directory, path: entry.path } }); await loadAssets(); }
  catch (error) { ElMessage.error(errorText(error)); }
  finally { saving.value = false; }
}
function validMetadata(value: unknown): value is Metadata {
  if (!value || typeof value !== 'object') return false;
  const data = value as Metadata;
  return typeof data.title === 'string' && !!data.title.trim() && data.title.length <= 200
    && typeof data.description === 'string' && data.description.length <= 4000
    && typeof data.category === 'string' && data.category.length <= 100
    && typeof data.source === 'string' && data.source.length <= 1000
    && Array.isArray(data.tags) && data.tags.length <= 30 && data.tags.every(tag => typeof tag === 'string' && tag.length > 0 && tag.length <= 50);
}
function beginImport() {
  if (saving.value || loading.value || !libraryDirectory.value) return;
  importDirectory = libraryDirectory.value;
  importInput.value?.click();
}
async function importAssets(event: Event) {
  const input = event.target as HTMLInputElement; const selected = Array.from(input.files ?? []); input.value = '';
  const directory = importDirectory;
  importDirectory = '';
  if (!selected.length || !directory) return;
  if (directory !== libraryDirectory.value) return ElMessage.warning('工作空间已切换，请重新选择素材');
  await importSelected(selected, directory);
}
async function dropAssets(event: DragEvent) {
  dragging.value = false;
  if (loading.value || files.value.length || !libraryDirectory.value) return;
  await importSelected(Array.from(event.dataTransfer?.files ?? []), libraryDirectory.value);
}
async function importSelected(selected: File[], directory: string) {
  if (!selected.length || saving.value) return;
  saving.value = true; let imported = 0; const failures: string[] = [];
  for (const file of selected) {
    try {
      progress.value = `正在导入 ${file.name}`;
      let bundle: unknown;
      if (/\.json$/i.test(file.name)) { try { bundle = JSON.parse(await file.text()); } catch { failures.push(`${file.name}：JSON 解析失败，未按普通素材导入`); continue; } }
      if (bundle && typeof bundle === 'object' && 'zeromuAssets' in bundle) {
        const data = bundle as { zeromuAssets: number; items: { name: string; metadata: Metadata; base64: string }[] };
        if (data.zeromuAssets !== 1 || !Array.isArray(data.items) || data.items.some(item => !item || typeof item.name !== 'string' || typeof item.base64 !== 'string' || !validMetadata(item.metadata) || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(item.base64))) throw new Error('素材包格式无效');
        for (const item of data.items) {
          const binary = atob(item.base64); const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
          await upload(directory, new Blob([bytes]), item.name, item.metadata); imported++;
        }
      } else { await upload(directory, file, file.name, { title: file.name, category: '', tags: [], source: '本地导入', description: '' }); imported++; }
    } catch (error) { failures.push(`${file.name}：${errorText(error)}`); }
  }
  saving.value = false; progress.value = ''; await loadAssets();
  if (imported) ElMessage.success(`已导入 ${imported} 个素材`);
  if (failures.length) ElMessage.error({ message: failures.join('；'), duration: 8000 });
}
const editorDirty = computed(() => editorVisible.value && JSON.stringify(draft) !== editorSnapshot);
async function canLeave() {
  if (saving.value) { ElMessage.warning("请等待素材操作完成"); return false; }
  return !editorDirty.value || confirmDestructiveAction("放弃修改", "素材还有未保存的修改，确定放弃？", "放弃修改");
}
async function closeEditor(done: () => void) { if (await canLeave()) done(); }
function protectEditor(event: BeforeUnloadEvent) { if (editorDirty.value || saving.value) { event.preventDefault(); event.returnValue = ""; } }
onBeforeRouteLeave(canLeave);
watch(() => workspace.workspaceRoot?.directory, () => {
  libraryDirectory.value = '';
  entries.value = [];
  canvasTexts.value = [];
  preview.value = undefined;
  tag.value = '';
  dimensions.value = {};
  void loadAssets();
});
onMounted(() => { void loadAssets(); window.addEventListener("beforeunload", protectEditor); });
onBeforeUnmount(() => { controller?.abort(); window.removeEventListener("beforeunload", protectEditor); });
</script>

<style scoped lang="scss">
.materials {
  width: 100%;
  min-width: 0;
  color: var(--homeText);

  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: var(--indexControlHeight);
    padding: 0 10px;
    color: inherit;
    background: transparent;
    border: 1px solid var(--homeLine);
    border-radius: var(--indexControlRadius);
    font-size: 13px;
    &:hover:not(:disabled) { background: var(--homeRaised); }
    svg { flex-shrink: 0; }
  }
}

.materialHeading {
  .materialActions {
    .materialSearch {
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: 34px;
      padding-inline: 10px;
      color: var(--homeMuted);
      background: var(--homeSurface);
      border: 1px solid var(--homeLine);
      border-radius: var(--indexControlRadius);
      &:focus-within { outline: 2px solid var(--homeAccent); outline-offset: 2px; }
      > svg { flex-shrink: 0; }
      input {
        width: 100%;
        min-width: 0;
        padding: 6px 0;
        color: var(--homeText);
        background: transparent;
        border: 0;
        font-size: 13px;
        &::placeholder { color: var(--homeMuted); }
        &:focus-visible { outline: none; }
      }
    }

    button { white-space: nowrap; }
    .addMaterial {
      font-weight: 600;
      color: #fff;
      background: var(--indexAction);
      border-color: transparent;
      &:hover:not(:disabled) { background: var(--indexActionHover); }
    }
  }
}

.filterToolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
  padding-bottom: 12px;
  margin-bottom: 16px;
  border-bottom: 1px solid var(--homeLine);

  .filterTypes, .filterOptions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .filterTypes button {
    min-height: 32px;
    border-color: transparent;
    color: var(--homeMuted);
    &[aria-pressed=true] {
      color: var(--homeText);
      background: var(--homeRaised);
      font-weight: 600;
    }
  }

  .filterOptions {
    select {
      width: 124px;
      max-width: 100%;
      height: 32px;
      padding: 0 7px;
      color: var(--homeText);
      background: var(--homeSurface);
      border: 1px solid var(--homeLine);
      border-radius: var(--indexControlRadius);
      font-size: 12px;
    }

  }
}

.materialGrid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(var(--indexCardMin), 100%), 1fr));
  gap: 14px;
  align-items: start;

  .materialCard {
    min-width: 0;
    border: 1px solid var(--homeLine);
    border-radius: var(--indexCardRadius);
    background: var(--homeSurface);
    &:hover, &:focus-within { border-color: color-mix(in srgb, var(--homeMuted) 52%, var(--homeLine)); }
    .materialPreview {
      position: relative;
      overflow: hidden;
      width: 100%;
      aspect-ratio: 4 / 3;
      padding: 0;
      border: 0;
      border-radius: 7px 7px 0 0;
      color: var(--homeMuted);
      background: color-mix(in srgb, var(--homeBg) 72%, var(--homeLine));
      &:focus-visible { outline-offset: -3px; }
      :deep(.el-image), video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
      :deep(.el-image) { display: grid; place-items: center; }
      pre { position: absolute; inset: 0; overflow: hidden; margin: 0; padding: 12px; font: inherit; line-height: 1.6; text-align: left; white-space: pre-wrap; overflow-wrap: anywhere; }
    }

    .materialInfo {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      min-width: 0;
      padding: 9px 8px 9px 11px;

      .materialDetails {
        min-width: 0;
        h2, .materialFacts { overflow: hidden; margin: 0; white-space: nowrap; text-overflow: ellipsis; }
        h2 { font-size: 14px; font-weight: 600; line-height: 1.45; }
        .materialFacts { margin-top: 3px; color: var(--homeMuted); font-size: 11px; line-height: 1.4; font-variant-numeric: tabular-nums; }
      }

      .iconAction { width: 32px; min-height: 32px; padding: 0; border: 0; color: var(--homeMuted); }
    }
  }

  &.listView {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;

    .materialCard {
      display: grid;
      grid-template-columns: 96px minmax(0, 1fr);
      align-items: center;
      gap: 12px;
      padding: 8px;
      border: 0;
      border-bottom: 1px solid var(--homeLine);
      border-radius: 0;
      background: transparent;

      &:hover, &:focus-within { background: var(--homeSurface); }
      .materialPreview { border-radius: 5px; }
      .materialInfo { padding: 0; }
    }
  }
}

.materialPagination { display: flex; justify-content: center; padding: 20px 0 12px; :deep(.el-pagination) { --el-pagination-bg-color: var(--homeBg); --el-pagination-text-color: var(--homeText); --el-pagination-button-disabled-bg-color: transparent; flex-wrap: wrap; gap: 6px; } }

.materialState {
  padding: 50px 16px;
  color: var(--homeMuted);
  text-align: center;
  h2 { margin: 12px 0 16px; color: var(--homeText); font-size: 16px; font-weight: 600; }
  &.uploadState {
    border: 1px dashed var(--homeLine);
    border-radius: 8px;
    &.dragging { background: var(--homeSurface); border-color: var(--homeAccent); }
  }
}

.operationStatus { font-size: 12px; color: var(--homeMuted); text-align: center; }
.hiddenInput { display: none; }
.assetEditor .editorColumns { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.mediaDetail {
  display: grid;
  gap: 20px;
  img, video { width: 100%; max-height: 60dvh; object-fit: contain; }
  audio { width: 100%; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 60dvh; overflow: auto; font: inherit; line-height: 1.8; }
  .previewSource { margin: 0; color: var(--el-text-color-secondary); font-size: 13px; }
  .el-button { justify-self: start; }
}

@media (max-width: 590px) {
  .materialGrid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .materialGrid.listView .materialCard { grid-template-columns: 76px minmax(0, 1fr); }
  .assetEditor .editorColumns { grid-template-columns: 1fr; gap: 0; }
}

@media (max-width: 330px) {
  .materialGrid { grid-template-columns: minmax(0, 1fr); }
}
</style>
