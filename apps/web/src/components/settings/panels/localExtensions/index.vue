<template>
  <div class="localExtensions">
    <div :class="{ indexPageHeader: $slots.heading }">
      <slot name="heading" />
      <div class="extensionToolbar" :class="{ indexPageActions: $slots.heading }">
        <el-input v-model="query" clearable :class="{ indexPageSearch: $slots.heading }" :prefixIcon="$slots.heading ? IconSearch : undefined" :placeholder="skillOnly ? '搜索技能名称、指令或用途' : '搜索本地技能与扩展'" :aria-label="skillOnly ? '搜索技能' : '搜索本地技能与扩展'" />
        <el-button :icon="$slots.heading ? IconRefresh : undefined" :loading="loading" :disabled="busy" @click="loadExtensions">刷新</el-button>
        <el-button type="primary" :icon="$slots.heading ? IconPlus : undefined" :loading="installing" :disabled="loading || busy || !canInstall" @click="fileInput?.click()">{{ skillOnly ? '安装技能' : '安装本地文件' }}</el-button>
        <input ref="fileInput" type="file" :accept="skillOnly ? skillFileTypes : `.umd.js,.tool.js,.agent.zip,${skillFileTypes}`" hidden @change="installFile" />
        <input v-if="skillOnly" ref="coverInput" type="file" accept=".png,.jpg,.jpeg,.webp,.gif" hidden @change="uploadCover" />
      </div>
    </div>
    <div v-if="!type" class="typeFilters" role="group" aria-label="扩展类型">
      <el-button :type="selectedType === 'all' ? 'primary' : undefined" :aria-pressed="selectedType === 'all'" @click="selectedType = 'all'">全部</el-button>
      <el-button v-for="(category, type) in pluginTypes" :key="type" :type="selectedType === type ? 'primary' : undefined" :aria-pressed="selectedType === type" @click="selectedType = type">{{ category.label }}</el-button>
    </div>
    <el-alert v-for="message in loadErrors" :key="message" :title="message" type="error" :closable="false" showIcon />
    <p v-if="loading && !plugins.length" class="listStatus" role="status">{{ skillOnly ? '正在加载技能…' : '正在加载本地扩展…' }}</p>
    <p v-else-if="!filteredPlugins.length && !loadErrors.length" class="listStatus" role="status">{{ emptyStatusText }}</p>
    <div class="extensionList" :class="{ skillCards: skillOnly }">
      <el-card v-for="{ plugin, atlas, coverUrl } in filteredPlugins" :key="plugin.key" class="extensionCard" shadow="never">
        <div v-if="skillOnly" class="extensionCover" :class="{ extensionCoverFallback: !atlas && !coverUrl }" :style="atlas">
          <icon-puzzle v-if="!atlas && !coverUrl" :size="44" :strokeWidth="1.35" aria-hidden="true" />
          <img v-if="coverUrl" :key="coverUrl" class="extensionCoverImage" :src="coverUrl" loading="lazy" alt="" @error="hideUnavailableCover" />
          <template v-if="canEditCover(plugin)">
            <button type="button" class="extensionCoverChange" :disabled="loading || busy" :aria-label="`更换“${plugin.displayName}”的封面`" title="更换封面" @click="chooseCover(plugin)">
              <icon-photo-edit class="extensionCoverIcon" :size="18" aria-hidden="true" />
            </button>
            <button v-if="plugin.customCover" type="button" class="extensionCoverRestore" :disabled="loading || busy" :aria-label="`恢复“${plugin.displayName}”的原封面`" title="恢复原封面" @click="saveCover(plugin, null)">
              <icon-restore class="extensionCoverIcon" :size="18" aria-hidden="true" />
            </button>
          </template>
        </div>
        <div class="extensionHeading">
          <strong :title="skillOnly ? plugin.displayName : undefined">{{ plugin.displayName }}</strong>
          <el-button v-if="skillOnly" class="extensionRename" text size="small" :disabled="loading || busy || !canEdit(plugin)" :aria-label="`修改“${plugin.displayName}”的中文名称`" title="修改中文名称" @click="renameSkill(plugin)"><icon-pencil :size="16" aria-hidden="true" /></el-button>
          <el-tag v-else size="small">{{ pluginTypes[plugin.type].label }}</el-tag>
        </div>
        <div v-if="skillOnly" class="extensionMeta">{{ plugin.version }}</div>
        <div v-else class="extensionMeta">{{ plugin.type === 'skill' ? `/skill:${plugin.name}` : plugin.name }}<span v-if="plugin.version"> · {{ plugin.version }}</span></div>
        <p v-if="skillOnly || plugin.description" class="extensionDescription" :title="skillOnly ? plugin.description : undefined">{{ plugin.description }}</p>
        <el-alert v-if="plugin.loadError" :title="plugin.loadError" type="error" :closable="false" showIcon />
        <div class="extensionActions">
          <el-switch v-if="plugin.type !== 'skill'" :modelValue="plugin.enabled === true" :disabled="loading || busy || !canEdit(plugin)" :loading="pendingKey === plugin.key" :aria-label="`启用 ${plugin.displayName}`" @change="updatePlugin(plugin, 'setEnabled', $event === true)" />
          <el-button v-if="plugin.type === 'skill'" size="small" :disabled="loading || busy || !canEdit(plugin)" @click="selectedSkill = plugin">查看 / 编辑</el-button>
          <el-button v-if="plugin.type === 'agent'" size="small" :disabled="loading || busy || !canEdit(plugin)" @click="selectedAgent = plugin">查看 / 编辑</el-button>
          <el-button v-if="(plugin.type === 'tool' || plugin.type === 'node') && plugin.configRules?.length" size="small" :disabled="loading || busy || !canEdit(plugin)" @click="selectedConfig = plugin; configVisible = true">配置</el-button>
          <el-button v-if="plugin.type !== 'skill' || (skillOnly ? plugin.canUninstall : !plugin.builtIn)" size="small" type="danger" plain :disabled="loading || busy || !canEdit(plugin)" @click="updatePlugin(plugin, 'uninstall')">卸载</el-button>
        </div>
      </el-card>
    </div>
    <pluginConfigDialog v-if="selectedConfig" ref="configDialog" v-model="configVisible" :plugin="selectedConfig" :canManage="canEdit(selectedConfig)" />
    <skillEditorDialog v-if="selectedSkill" ref="skillDialog" :key="selectedSkill.key" :skill="selectedSkill" @saved="loadExtensions" @closed="selectedSkill = undefined" />
    <agentEditorDialog v-if="selectedAgent" ref="agentDialog" :key="selectedAgent.key" :agent="selectedAgent" :canManage="canManage.agent" @saved="loadExtensions" @closed="selectedAgent = undefined" />
  </div>
</template>

<script setup lang="ts">
import { computed, markRaw, onBeforeUnmount, onMounted, ref, watch } from "vue";
import axios from "axios";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconPencil, IconPhotoEdit, IconPlus, IconPuzzle, IconRefresh, IconRestore, IconSearch } from "@tabler/icons-vue";
import skillCoversOne from "@/assets/skillCovers/skillCoversOne.webp";
import skillCoversTwo from "@/assets/skillCovers/skillCoversTwo.webp";
import skillCoversThree from "@/assets/skillCovers/skillCoversThree.webp";
import pluginConfigDialog from "./pluginConfigDialog.vue";
import skillEditorDialog from "./skillEditorDialog.vue";
import agentEditorDialog from "./agentEditorDialog.vue";
import { installPluginFile, readFileBase64 } from "./installPluginFile";
import type { Plugin, PluginType } from "./types";

const props = withDefaults(defineProps<{ visible?: boolean; type?: PluginType }>(), { visible: true });
const pluginTypes = { node: { label: "节点", path: "nodes" }, tool: { label: "工具", path: "tools" }, skill: { label: "技能", path: "skills" }, agent: { label: "Agent", path: "agents" } };
const headers = { "x-toonflow-workspace": "1" };
const skillFileTypes = ".zip,.md,.tar,.tar.gz,.tgz";
// 每张图集为 1672 × 940，按 4 × 4 等分（每格 418 × 235）后从左到右、从上到下对应 16 个封面。
const coverAtlases = [
  { image: skillCoversOne, names: [
    "animeAdaptation", "biologyLesson", "blockingPrevis", "brandFilm",
    "brandIdentity", "bulletTimeFilm", "characterCasting", "cinematicCamera",
    "cinematicLighting", "comicStoryboard", "creativePoster", "cursorOutfit",
    "designerToy", "drawnLiveAction", "ecommerceVisuals", "englishStoryAnimation",
  ] },
  { image: skillCoversTwo, names: [
    "englishWordAnimation", "fantasyActionDirection", "fashionLookbook", "feltAnimation",
    "fpvFlythrough", "geographyLesson", "glowingSprite", "handDrawnFantasy",
    "industrialPromo", "jewelryCampaign", "logoApplications", "lyricMusicVideo",
    "minimalProductAd", "neoChineseCommercial", "objectMorph", "paperCollageExplainer",
  ] },
  { image: skillCoversThree, names: [
    "poeticWuxia", "productPresenter", "referenceVideoAdaptation", "romanceShortDrama",
    "romanticKDrama", "screenBreakAd", "silkScarfIllustration", "stickFigureAnimation",
    "stillImageFilm", "storyDrivenVideo", "stylized3dAd", "surrealPhotoCollage",
    "symmetricalRetroShort", "talkingHeadBroll", "unboxingAd", "worldbuildingArt",
  ] },
];
// 与 412% 的背景尺寸配合，居中裁去图集各格的接缝。
const coverOffsets = ["0.48%", "33.49%", "66.51%", "99.52%"];
const skillCovers = new Map(coverAtlases.flatMap(({ image, names }) => names.map((name, index) => [name, {
  backgroundImage: `url("${image}")`,
  backgroundPosition: `${coverOffsets[index % 4]} ${coverOffsets[Math.floor(index / 4)]}`,
}] as const)));
const skillOnly = computed(() => props.type === "skill");
const plugins = ref<Plugin[]>([]);
const canManage = ref({ tool: false, agent: false, skill: false });
const canInstall = computed(() => skillOnly.value ? canManage.value.skill : canManage.value.tool);
const loading = ref(false);
const loadErrors = ref<string[]>([]);
const query = ref("");
const emptyStatusText = computed(() => skillOnly.value
  ? query.value.trim() ? "没有匹配的技能" : "暂无已安装的技能"
  : query.value.trim() ? "没有匹配的本地扩展" : "暂无已安装的本地扩展");
const selectedType = ref<PluginType | "all">(props.type ?? "all");
const fileInput = ref<HTMLInputElement>();
const coverInput = ref<HTMLInputElement>();
const coverTarget = ref<Plugin>();
const installing = ref(false);
const pendingKey = ref("");
const busy = computed(() => installing.value || !!pendingKey.value);
const selectedSkill = ref<Plugin>();
const selectedAgent = ref<Plugin>();
const selectedConfig = ref<Plugin>();
const configVisible = ref(false);
const configDialog = ref<InstanceType<typeof pluginConfigDialog>>();
const skillDialog = ref<InstanceType<typeof skillEditorDialog>>();
const agentDialog = ref<InstanceType<typeof agentEditorDialog>>();
const filteredPlugins = computed(() => {
  const keyword = query.value.trim().toLocaleLowerCase();
  return plugins.value.filter(plugin => {
    const name = plugin.type === "skill" ? `/skill:${plugin.name}` : plugin.name;
    return (selectedType.value === "all" || plugin.type === selectedType.value)
      && (!skillOnly.value || !plugin.bundled || plugin.userSelectable === true)
      && `${name} ${plugin.displayName} ${plugin.description ?? ""}`.toLocaleLowerCase().includes(keyword);
  }).map(plugin => ({
    plugin,
    atlas: skillOnly.value && plugin.bundled ? skillCovers.get(plugin.name) : undefined,
    coverUrl: skillOnly.value && plugin.coverRevision ? `/api/skills/cover?${new URLSearchParams({ name: plugin.name, revision: plugin.coverRevision })}` : undefined,
  }));
});
let controller: AbortController | undefined;

function errorMessage(error: unknown, fallback: string) {
  return axios.isAxiosError(error) ? error.response?.data?.message || error.message || fallback : error instanceof Error ? error.message : fallback;
}

function canEdit(plugin: Plugin) {
  return plugin.type === "node" ? plugin.canConfigure === true : canManage.value[plugin.type];
}

function canEditCover(plugin: Plugin) {
  return plugin.type === "skill" && !plugin.bundled && canManage.value.skill;
}

function hideUnavailableCover(event: Event) {
  (event.currentTarget as HTMLImageElement).hidden = true;
}

function chooseCover(plugin: Plugin) {
  coverTarget.value = plugin;
  coverInput.value?.click();
}

function uploadCover(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  const plugin = coverTarget.value;
  input.value = "";
  coverTarget.value = undefined;
  if (file && plugin) void saveCover(plugin, file);
}

async function saveCover(plugin: Plugin, file: File | null) {
  if (loading.value || busy.value || !canEditCover(plugin)) return;
  if (file && (!file.size || file.size > 5 * 1024 * 1024)) return ElMessage.error("请选择非空且不超过 5 MB 的封面图片");
  pendingKey.value = plugin.key;
  try {
    const { data } = await axios.put("/api/skills/setCover", { name: plugin.name, data: file ? await readFileBase64(file) : null }, { headers });
    if (data.code !== 200) throw new Error(data.message || "保存封面失败");
    ElMessage.success(file ? "封面已更换" : "已恢复原封面");
    await loadExtensions();
  } catch (error) {
    ElMessage.error(errorMessage(error, "保存封面失败，请重试"));
  } finally { pendingKey.value = ""; }
}

async function loadExtensions() {
  controller?.abort();
  const request = new AbortController();
  controller = request;
  loading.value = true;
  loadErrors.value = [];
  canManage.value = { tool: false, agent: false, skill: false };
  const types: PluginType[] = skillOnly.value ? ["skill"] : ["node", "tool", "skill", "agent"];
  const results = await Promise.allSettled(types.map(async type => {
    const { data, headers: responseHeaders } = await axios.get(`/api/${pluginTypes[type].path}/get`, { headers, signal: request.signal });
    const items = type === "tool" ? data.data?.tools : type === "agent" ? data.data?.agents : data.data;
    if (data.code !== 200 || !Array.isArray(items) || items.some(item => !item || typeof item.name !== "string")) throw new Error(data.message || "列表格式错误");
    if (request.signal.aborted) return [];
    if (type === "tool" || type === "agent") canManage.value[type] = data.data.canManage === true;
    if (type === "skill") canManage.value.skill = responseHeaders["x-toonflow-can-manage"] === "true";
    return items.filter(item => type !== "agent" || item.kind === "local").map(item => ({ ...item, type, key: `${type}:${item.name}`, displayName: item.displayName || item.name, configRules: markRaw(Array.isArray(item.configRules) ? item.configRules : []) } as Plugin));
  }));
  if (request.signal.aborted) return;
  plugins.value = results.flatMap(result => result.status === "fulfilled" ? result.value : []);
  loadErrors.value = results.flatMap((result, index) => result.status === "rejected" ? [`${pluginTypes[types[index]!].label}：${errorMessage(result.reason, "加载失败，请刷新重试")}`] : []);
  loading.value = false;
}

async function installFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || loading.value || busy.value || !canInstall.value) return;
  const type: PluginType | undefined = /\.agent\.zip$/i.test(file.name) ? "agent" : /\.umd\.js$/i.test(file.name) ? "node" : /\.tool\.js$/i.test(file.name) ? "tool" : /\.(zip|md|tar|tar\.gz|tgz)$/i.test(file.name) ? "skill" : undefined;
  if (skillOnly.value && type !== "skill") return ElMessage.error("请选择 .zip、.md、.tar、.tar.gz 或 .tgz 技能文件");
  if (!type) return ElMessage.error("请选择节点 .umd.js、工具 .tool.js、Agent .agent.zip 或技能 .zip、.md、.tar、.tar.gz、.tgz 文件");
  if (props.type && type !== props.type) return ElMessage.error("请在当前分类安装对应类型的文件");
  if (!file.size || file.size > 20 * 1024 * 1024) return ElMessage.error("请选择非空且不超过 20 MB 的扩展文件");
  installing.value = true;
  try {
    const confirmed = await ElMessageBox.confirm(`安装“${file.name}”？扩展可能执行代码并访问本地文件，请仅安装信任的文件。同名扩展更新会替换本地文件，请先备份需要保留的修改。`, skillOnly.value ? "安装技能" : "安装本地扩展", { confirmButtonText: "安装", cancelButtonText: "取消", closeOnClickModal: false, type: "warning" }).then(() => true, () => false);
    if (!confirmed) return;
    await installPluginFile(type, file);
    ElMessage.success(`${pluginTypes[type].label}已安装`);
    await loadExtensions();
  } catch (error) {
    ElMessage.error(errorMessage(error, "安装失败，请重试"));
  } finally { installing.value = false; }
}

async function renameSkill(plugin: Plugin) {
  if (loading.value || busy.value || !canEdit(plugin)) return;
  pendingKey.value = plugin.key;
  try {
    const result = await ElMessageBox.prompt("请输入技能的中文名称", "修改中文名称", {
      inputValue: plugin.displayName,
      confirmButtonText: "保存",
      cancelButtonText: "取消",
      inputValidator: value => !!value?.trim() && value.trim().length <= 80 && !/[\r\n]/.test(value) || "请输入 1–80 个字符的单行名称",
    }).catch(() => null);
    if (!result) return;
    const displayName = result.value.trim();
    if (displayName === plugin.displayName) return;
    const { data } = await axios.put("/api/skills/rename", { name: plugin.name, displayName }, { headers });
    if (data.code !== 200) throw new Error(data.message || "修改名称失败");
    window.dispatchEvent(new CustomEvent("toonflow:plugin-installed", { detail: { type: plugin.type, name: plugin.name } }));
    ElMessage.success("技能名称已修改");
    await loadExtensions();
  } catch (error) {
    ElMessage.error(errorMessage(error, "修改名称失败，请重试"));
  } finally { pendingKey.value = ""; }
}

async function updatePlugin(plugin: Plugin, action: "setEnabled" | "uninstall", enabled?: boolean) {
  if (loading.value || busy.value || !canEdit(plugin) || (plugin.type === "skill" && action === "setEnabled")) return;
  pendingKey.value = plugin.key;
  try {
    if (action === "uninstall") {
      const skill = plugin.type === "skill";
      const message = skill
        ? plugin.bundled ? "卸载后将从技能仓库和 Agent 的技能列表中移除。" : "卸载后将删除本地技能文件和自定义封面。"
        : "其本地文件和配置将被删除。";
      const confirmed = await ElMessageBox.confirm(`确定卸载“${plugin.displayName}”？${message}`, skill ? "卸载技能" : "卸载本地扩展", { confirmButtonText: "卸载", cancelButtonText: "取消", type: "warning" }).then(() => true, () => false);
      if (!confirmed) return;
    }
    const url = `/api/${pluginTypes[plugin.type].path}/${action}`;
    const { data } = action === "uninstall" ? await axios.delete(url, { data: { name: plugin.name }, headers }) : await axios.put(url, { name: plugin.name, enabled }, { headers });
    if (data.code !== 200) throw new Error(data.message || "操作失败");
    window.dispatchEvent(new CustomEvent("toonflow:plugin-installed", { detail: { type: plugin.type, name: plugin.name } }));
    ElMessage.success(action === "uninstall" ? "扩展已卸载" : enabled ? "扩展已启用" : "扩展已停用");
    await loadExtensions();
  } catch (error) {
    ElMessage.error(errorMessage(error, "操作失败，请重试"));
  } finally { pendingKey.value = ""; }
}

function refreshInstalled() {
  if (props.visible && !busy.value) void loadExtensions();
}

async function canLeave() {
  if (busy.value) return false;
  for (const dialog of [skillDialog.value, agentDialog.value, configVisible.value ? configDialog.value : undefined]) {
    if (dialog && !await dialog.close()) return false;
  }
  return true;
}

function hasInstalled(type: PluginType, name: string) {
  return plugins.value.some(plugin => plugin.type === type && plugin.name === name);
}

defineExpose({ canLeave, hasInstalled });

watch(() => props.visible, visible => { if (visible) void loadExtensions(); }, { immediate: true });
onMounted(() => window.addEventListener("toonflow:plugin-installed", refreshInstalled));
onBeforeUnmount(() => {
  controller?.abort();
  window.removeEventListener("toonflow:plugin-installed", refreshInstalled);
});
</script>

<style scoped lang="scss">
.localExtensions {
  display: flex;
  flex-direction: column;
  gap: 12px;

  .extensionToolbar:not(.indexPageActions) { display: flex; flex-wrap: wrap; gap: 8px; .el-input { flex: 1; min-width: 160px; } .el-button { margin-left: 0; } }
  .indexPageHeader {
    margin-bottom: 4px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--indexLine);
  }

  .indexPageHeader ~ .extensionList.skillCards {
    grid-template-columns: repeat(auto-fill, minmax(min(var(--indexCardMin), 100%), 1fr));
    gap: 14px;

    .extensionCard {
      --skillCardPadding: 11px;
      border-color: var(--indexLine);
      border-radius: var(--indexCardRadius);
      background: var(--indexSurface);
      &:hover, &:focus-within { border-color: color-mix(in srgb, var(--indexMuted) 52%, var(--indexLine)); }
      :deep(.el-card__body) { gap: 6px; padding: var(--skillCardPadding); }

      .extensionCover { margin: calc(-1 * var(--skillCardPadding)) calc(-1 * var(--skillCardPadding)) 1px; }
      .extensionHeading strong { font-size: 14px; line-height: 1.45; }
      .extensionMeta { color: var(--indexMuted); font-size: 11px; }
      .extensionDescription { block-size: 2lh; -webkit-line-clamp: 2; color: var(--indexMuted); font-size: 12px; }
    }
  }
  .typeFilters { display: flex; flex-wrap: wrap; gap: 6px; .el-button { margin-left: 0; } }
  .listStatus { color: var(--el-text-color-secondary); text-align: center; }
  .extensionList {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 260px), 1fr));
    gap: 12px;
    &.skillCards {
      grid-auto-rows: 1fr;
      .extensionCard {
        .extensionHeading {
          align-items: center;
          min-block-size: 24px;
          .extensionRename {
            flex: none;
            width: 24px;
            padding: 0;
            color: var(--el-text-color-secondary);
            &:hover, &:focus-visible { color: var(--el-color-primary); }
          }
        }
        .extensionMeta { min-block-size: 1lh; }
        .extensionHeading strong, .extensionMeta {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .extensionDescription {
          display: -webkit-box;
          flex: none;
          block-size: 3lh;
          overflow: hidden;
          -webkit-box-orient: vertical;
          -webkit-line-clamp: 3;
        }
      }
    }
    .extensionCard {
      min-width: 0;
      :deep(.el-card__body) { display: flex; flex-direction: column; gap: 10px; height: 100%; box-sizing: border-box; padding: 14px; }
      .extensionCover {
        position: relative;
        flex-shrink: 0;
        aspect-ratio: 16 / 9;
        margin: -14px -14px 2px;
        background-color: var(--el-fill-color-light);
        background-repeat: no-repeat;
        background-size: 412% 412%;
        &.extensionCoverFallback {
          display: grid;
          place-items: center;
          color: var(--el-color-primary);
          background-image: radial-gradient(ellipse at center, color-mix(in srgb, var(--el-color-primary) 18%, transparent), transparent 68%),
            linear-gradient(145deg, var(--el-fill-color-light), var(--el-bg-color));
          background-size: 100% 100%;
        }
        .extensionCoverImage {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          object-fit: cover;
          background-color: var(--el-fill-color-light);
        }
        .extensionCoverChange, .extensionCoverRestore {
          position: absolute;
          border: 0;
          padding: 0;
          background: transparent;
          cursor: pointer;
          &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }
          &:disabled { cursor: progress; }
          &:not(:disabled):is(:hover, :focus-visible) .extensionCoverIcon { background-color: rgb(0 0 0 / 85%); }
          .extensionCoverIcon {
            box-sizing: content-box;
            display: block;
            padding: 7px;
            border-radius: 6px;
            background-color: rgb(0 0 0 / 60%);
            color: white;
          }
        }
        .extensionCoverChange {
          inset: 0;
          .extensionCoverIcon { position: absolute; right: 8px; bottom: 8px; }
        }
        .extensionCoverRestore { right: 46px; bottom: 8px; }
      }
      .extensionHeading { display: flex; justify-content: space-between; gap: 8px; strong { overflow-wrap: anywhere; } .el-tag { flex-shrink: 0; } }
      .extensionMeta { color: var(--el-text-color-secondary); font-size: 12px; overflow-wrap: anywhere; }
      .extensionDescription { margin: 0; font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
      .extensionActions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: auto; .el-button { margin-left: 0; } .el-switch { margin-right: auto; } }
    }
  }
}
</style>
