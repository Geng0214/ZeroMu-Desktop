<template>
  <main class="libraryShell" :class="{ lightLibrary, sidebarCollapsed }">
    <aside class="libraryIndex">
      <div class="sidebarHeader">
        <router-link v-if="!sidebarCollapsed" class="sidebarBrand" to="/home" aria-label="零幕首页">
          <span class="sidebarMark" :style="{ maskImage: `url(${logoUrl})` }" aria-hidden="true"></span>
          <strong>零幕</strong>
        </router-link>
        <button class="sidebarToggle" type="button" :aria-label="sidebarAction" :title="sidebarAction" :aria-expanded="!sidebarCollapsed" aria-controls="libraryNavigation" @click="appSettings.librarySidebarCollapsed = !sidebarCollapsed">
          <icon-layout-sidebar-left-expand v-if="sidebarCollapsed" :size="17" aria-hidden="true" />
          <icon-layout-sidebar-left-collapse v-else :size="17" aria-hidden="true" />
        </button>
      </div>
      <nav id="libraryNavigation" aria-label="主导航">
        <router-link v-for="item in navigation" :key="item.path" class="sidebarItem" :to="item.path" :class="{ active: route.path === item.path }" :aria-current="route.path === item.path ? 'page' : undefined" :aria-label="item.label" :title="sidebarCollapsed ? item.label : undefined">
          <component :is="item.icon" :size="18" :strokeWidth="1.7" aria-hidden="true" />
          <span v-if="!sidebarCollapsed">{{ item.label }}</span>
        </router-link>
      </nav>
      <footer class="sidebarFooter">
        <button class="sidebarItem updateNotesEntry" type="button" aria-label="更新记录" title="更新记录" :aria-description="hasUnreadUpdateNotes ? translate('有未读更新记录') : undefined" @click="openUpdateNotes">
          <icon-bell :size="18" :strokeWidth="1.7" aria-hidden="true" />
          <span v-if="!sidebarCollapsed">更新记录</span>
          <span v-if="hasUnreadUpdateNotes" class="unreadDot" aria-hidden="true"></span>
        </button>
        <button class="sidebarItem workspaceSwitch" type="button" :disabled="openingWorkspace || workspaceSwitchDisabled" :aria-label="workspaceAction" :title="workspaceRoot?.directory || workspaceAction" @click="chooseWorkspace">
          <icon-folders :size="18" :strokeWidth="1.7" aria-hidden="true" />
          <span v-if="!sidebarCollapsed" class="workspaceIdentity"><span>工作空间</span><strong>{{ workspaceRoot?.name || translate('选择工作空间') }}</strong></span>
          <icon-chevron-down v-if="!sidebarCollapsed" :size="14" aria-hidden="true" />
        </button>
      </footer>
    </aside>
    <div class="libraryBody">
      <appHeader :light="lightLibrary" @settings="openSettings" />
      <div class="libraryMain">
        <libraryBackground />
        <div class="libraryContent"><slot /></div>
      </div>
    </div>
    <settings v-if="!settingsHandler" v-model="settingsVisible" :initialPanel="settingsPanel" />
    <workspacePicker ref="workspaceDirectoryPicker" hideTrigger />
  </main>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import axios from "axios";
import { IconBell, IconBuildingStore, IconChevronDown, IconCube, IconFolders, IconHome, IconLayoutGrid, IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand, IconLibraryPhoto, IconPuzzle } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import logoUrl from "@toonflow/assets/zeromuIcon.png";
import appHeader from "@/components/appHeader.vue";
import libraryBackground from "@/components/libraryBackground.vue";
import settings from "@/components/settings/index.vue";
import workspacePicker from "@/pages/home/workspacePicker.vue";
import { settings as appSettings } from "@/stores/settings";
import { hasUnreadUpdateNotes, openUpdateNotes } from "@/stores/updateNotes";
import { useWorkspaceStore } from "@/stores/workspace";
import { settingsOpenRequest } from "@/lib/mcpControl";

const props = defineProps<{ settingsHandler?: (panel: string) => void; workspaceSwitchDisabled?: boolean }>();
const lightLibrary = computed(() => appSettings.value.homeTheme === "light");
const sidebarCollapsed = computed(() => appSettings.value.librarySidebarCollapsed === true);
const sidebarAction = computed(() => sidebarCollapsed.value ? translate("展开侧边栏") : translate("收起侧边栏"));
const settingsVisible = ref(false);
const settingsPanel = ref("mediaChannel");
const route = useRoute();
const router = useRouter();
const workspace = useWorkspaceStore();
const workspaceRoot = computed(() => workspace.workspaceRoot);
const workspaceAction = computed(() => workspaceRoot.value ? `${translate("切换工作空间")} · ${workspaceRoot.value.name}` : translate("选择工作空间"));
const workspaceDirectoryPicker = ref<InstanceType<typeof workspacePicker>>();
const openingWorkspace = ref(false);
defineExpose({ chooseWorkspace, openingWorkspace });
const navigation = [
  { get label() { return translate("创作首页"); }, path: "/home", icon: IconHome },
  { get label() { return translate("无限画布"); }, path: "/canvas", icon: IconLayoutGrid },
  { get label() { return translate("技能仓库"); }, path: "/skills", icon: IconPuzzle },
  { get label() { return translate("我的素材"); }, path: "/assets", icon: IconLibraryPhoto },
  { get label() { return translate("插件市场"); }, path: "/pluginMarket", icon: IconBuildingStore },
  { get label() { return translate("白模预演"); }, path: "/previs", icon: IconCube },
];
async function chooseWorkspace() {
  const picker = workspaceDirectoryPicker.value;
  if (!picker || openingWorkspace.value || props.workspaceSwitchDisabled) return;
  openingWorkspace.value = true;
  try {
    const directory = await picker.chooseDirectory();
    if (directory && workspaceDirectoryPicker.value === picker && !props.workspaceSwitchDisabled && directory !== workspaceRoot.value?.directory) {
      await workspace.selectWorkspace(directory);
    }
  } catch (error) {
    const message = axios.isAxiosError(error) ? error.response?.data?.message : error instanceof Error ? error.message : undefined;
    ElMessage.error(message || "无法切换到该工作空间，请重试");
  } finally { openingWorkspace.value = false; }
}

watch([() => route.query.selectWorkspace, workspaceDirectoryPicker], async ([requested, picker]) => {
  if (requested !== "1" || !picker || route.path !== "/home") return;
  const query = { ...route.query };
  delete query.selectWorkspace;
  try {
    const failure = await router.replace({ path: "/home", query, hash: route.hash });
    if (!failure && route.path === "/home") await chooseWorkspace();
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "无法打开工作空间选择器，请重试");
  }
}, { immediate: true, flush: "post" });

onMounted(() => document.documentElement.classList.add("indexInterface"));
onBeforeUnmount(() => document.documentElement.classList.remove("indexInterface"));

function openSettings(panel: string) { if (props.settingsHandler) return props.settingsHandler(panel); settingsPanel.value = panel; settingsVisible.value = true; }
watch(settingsOpenRequest, () => openSettings("ui"));
</script>

<style scoped lang="scss">
.libraryShell {
  --librarySidebarWidth: 208px;
  --homeBg: var(--indexBg); --homeSurface: var(--indexSurface); --homeRaised: var(--indexRaised); --homeText: var(--indexText); --homeMuted: var(--indexMuted); --homeLine: var(--indexLine); --homeAccent: var(--indexAccent);
  --ui-radius: var(--indexControlRadius); --ui-radius-small: 4px; --ui-radius-large: var(--indexCardRadius);
  --el-bg-color: var(--homeSurface); --el-bg-color-overlay: var(--homeRaised); --el-fill-color-blank: var(--homeSurface); --el-fill-color-light: var(--homeRaised); --el-text-color-primary: var(--homeText); --el-text-color-regular: var(--homeMuted); --el-text-color-placeholder: var(--homeMuted); --el-border-color: var(--homeLine); --el-border-color-light: var(--homeLine); --el-color-primary: var(--homeAccent);
  height: 100vh; height: 100dvh; min-width: 0; display: grid; grid-template-columns: var(--librarySidebarWidth) minmax(0, 1fr); overflow: hidden; background: var(--homeBg); color: var(--homeText); color-scheme: dark;
  &.lightLibrary { color-scheme: light; }
  :deep(button), :deep(input), :deep(select) { font: inherit; }
  :deep(button) { cursor: pointer; }
  :deep(button:disabled) { cursor: not-allowed; opacity: .5; }
  :deep(button:focus-visible), :deep(a:focus-visible), :deep(input:focus-visible), :deep(select:focus-visible) { outline: 2px solid var(--homeAccent); outline-offset: 3px; }
  :deep(::selection) { background: var(--homeAccent); color: var(--homeBg); }
  :deep(input) { caret-color: var(--homeAccent); }
  :deep(.el-input__inner:focus-visible) { outline: none; }
  :deep(.el-input__wrapper.is-focus) { outline: 2px solid var(--homeAccent); outline-offset: 2px; box-shadow: none; }
  :deep(*) { scrollbar-width: thin; scrollbar-color: var(--homeLine) transparent; }
  .libraryIndex {
    display: flex;
    flex-direction: column;
    gap: 16px;
    min-width: 0;
    min-height: 0;
    padding: 12px 12px 10px;
    overflow: auto;
    border-right: 1px solid var(--homeLine);

    .sidebarHeader {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      min-height: 44px;
      padding: 0 4px;
      .sidebarBrand {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-height: 36px;
        color: var(--homeText);
        font-size: var(--el-font-size-extra-large);
        line-height: 1.25;
        text-decoration: none;
        white-space: nowrap;
        strong { font-weight: 700; }
        .sidebarMark { flex: 0 0 25px; height: 25px; background: currentColor; mask-position: center; mask-repeat: no-repeat; mask-size: contain; }
      }
      .sidebarToggle {
        display: grid;
        place-items: center;
        flex: 0 0 32px;
        height: 32px;
        padding: 0;
        border: 0;
        border-radius: var(--indexControlRadius);
        background: transparent;
        color: var(--homeMuted);
        &:hover { color: var(--homeText); background: var(--homeRaised); }
      }
    }

    nav, .sidebarFooter { display: grid; gap: 4px; }
    .sidebarItem {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      min-height: 44px;
      padding: 8px 10px;
      border: 0;
      border-radius: var(--indexCardRadius);
      background: transparent;
      color: var(--homeMuted);
      font-size: var(--el-font-size-base);
      font-weight: 500;
      line-height: 1.4;
      text-align: start;
      text-decoration: none;
      &:hover { color: var(--homeText); background: var(--homeRaised); }
      &.active {
        color: var(--homeAccent);
        background: color-mix(in srgb, var(--homeAccent) 12%, var(--homeBg));
        font-weight: 650;
      }
      > svg { flex-shrink: 0; }
      > span { min-width: 0; overflow-wrap: anywhere; }
    }

    .sidebarFooter {
      margin-top: auto;
      padding-top: 8px;
      border-top: 1px solid var(--homeLine);
      .updateNotesEntry {
        position: relative;
        .unreadDot {
          flex: 0 0 6px;
          height: 6px;
          margin-inline-start: -3px;
          border-radius: 50%;
          background: var(--el-color-danger);
        }
      }
      .workspaceSwitch {
        gap: 8px;
        .workspaceIdentity {
          display: grid;
          flex: 1;
          gap: 2px;
          font-size: var(--el-font-size-extra-small);
          line-height: 1.35;
          strong { overflow: hidden; color: var(--homeText); font-size: var(--el-font-size-small); font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
        }
      }
    }
  }

  .libraryBody {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
    .libraryMain {
      position: relative;
      isolation: isolate;
      display: grid;
      grid-template-rows: minmax(0, 1fr);
      flex: 1;
      min-width: 0;
      min-height: 0;
      overflow: hidden;

      .libraryContent {
        position: relative;
        display: flex;
        flex-direction: column;
        min-width: 0;
        min-height: 0;
        padding: 28px clamp(24px, 3vw, 48px);
        overflow: auto;
        scrollbar-gutter: stable;
      }
    }
  }

  @media(max-width:900px) {
    --librarySidebarWidth: 160px;
    .libraryBody .libraryMain .libraryContent { padding: 24px; }
  }
  &.sidebarCollapsed {
    --librarySidebarWidth: 60px;
    .libraryIndex {
      padding-inline: 8px;
      .sidebarHeader, .sidebarItem { justify-content: center; padding-inline: 0; }
      .sidebarFooter .updateNotesEntry .unreadDot {
        position: absolute;
        top: 10px;
        inset-inline-start: calc(50% + 5px);
        width: 6px;
        margin: 0;
      }
    }
  }
  @media(max-width:600px) {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    .libraryBody .libraryMain .libraryContent { padding: 20px 16px; }
    .libraryIndex {
      gap: 5px;
      padding: 6px 10px;
      border-right: 0;
      border-bottom: 1px solid var(--homeLine);
      nav {
        grid-auto-flow: column;
        grid-auto-columns: minmax(0, 1fr);
        .sidebarItem { flex-direction: column; justify-content: center; gap: 3px; padding: 6px 4px; font-size: 12px; text-align: center; }
      }
      .sidebarFooter { grid-template-columns: auto minmax(0, 1fr); gap: 8px; padding-top: 4px; }
    }
    &.sidebarCollapsed .libraryIndex .sidebarHeader { justify-content: flex-start; }
  }
  @media(max-height:700px) {
    .libraryBody .libraryMain .libraryContent { padding-block: 16px; }
  }
}
</style>
