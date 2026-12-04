<template>
  <main class="workspacePage" :class="{ hasDirectorReferences }" :style="{ '--agentWidth': `${agentVisible ? agentWidth : 0}px` }">
    <canvasPanel
      :key="JSON.stringify([workspaceStore.project?.directory, workspaceStore.independentCanvas?.canvasId])"
      ref="canvasPanelRef"
      class="canvasPanel"
      :settingsVisible="settingsVisible" />
    <div class="workspaceActions" role="group" aria-label="工作区操作">
      <el-button class="workspaceAction" text :aria-label="exitLabel" :title="exitLabel" aria-haspopup="dialog" @click="exitVisible = true">
        <icon-logout :size="18" aria-hidden="true" />
      </el-button>
      <el-button class="workspaceAction" text :aria-label="hasDesktopUpdate ? '设置，有新版本可用' : '设置'" title="设置" aria-haspopup="dialog" @click="openSettings()">
        <el-badge isDot :hidden="!hasDesktopUpdate"><icon-settings :size="18" aria-hidden="true" /></el-badge>
      </el-button>
      <el-button v-if="hasDirectorReferences" class="workspaceAction" text aria-label="机位参考" title="机位参考" aria-haspopup="dialog" @click="production.open('references')">
        <icon-camera :size="18" aria-hidden="true" />
      </el-button>
    </div>
    <el-dialog v-model="exitVisible" :title="exitLabel" width="min(360px, calc(100vw - 24px))" alignCenter appendToBody
      :closeOnClickModal="!leaving" :closeOnPressEscape="!leaving" :showClose="!leaving">
      <span>{{ workspaceStore.independentCanvas ? '是否退出当前画布并返回画布仓库？' : '是否退出当前项目并返回首页？' }}</span>
      <template #footer>
        <el-button :disabled="leaving" @click="exitVisible = false">取消</el-button>
        <el-button type="primary" :loading="leaving" @click="exitProject">{{ exitLabel }}</el-button>
      </template>
    </el-dialog>
    <component :is="floatingAgent" v-if="floatingAgent" :key="agentScope" v-model="agentVisible" :homeDraft="pendingHomeDraft" @resize="agentWidth = $event" />
    <settings v-model="settingsVisible" :initialPanel="settingsPanel" />
    <productionPanel />
    <smartEditDock />
  </main>
</template>

<script setup lang="ts">
import { homeAgentDraft } from "@/components/agent/homeAgentDraft";
import { IconCamera, IconLogout, IconSettings } from "@tabler/icons-vue";
import { computed, markRaw, onMounted, onScopeDispose, provide, ref, shallowRef, watch } from "vue";
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from "vue-router";
import axios from "axios";
import { ElMessage, ElMessageBox } from "element-plus";
import settings from "@/components/settings/index.vue";
import { useWorkspaceStore } from "@/stores/workspace";
import { hasDesktopUpdate } from "@/stores/desktopUpdate";
import { registerWorkspaceControl, waitForControlValue, settingsOpenRequest } from "@/lib/mcpControl";
import canvasPanel from "./panels/canvas/canvasHost.vue";
import { useTaskCenterStore } from "@/stores/taskCenter";
import { useProductionStore, productionError } from "@/stores/production";
import productionPanel from "./components/productionPanel.vue";
import smartEditDock from "./components/smartEditDock.vue";

const workspaceStore = useWorkspaceStore();
const taskCenter = useTaskCenterStore();
const production = useProductionStore();
const hasDirectorReferences = computed(() => !!production.project?.directorShots.some(item => item.status === "completed"));
const route = useRoute();
const router = useRouter();
const exitVisible = ref(false);
const leaving = ref(false);
const exitLabel = computed(() => workspaceStore.independentCanvas ? "退出画布" : "退出项目");

async function exitProject() {
  if (leaving.value) return;
  leaving.value = true;
  try {
    await router.push(workspaceStore.independentCanvas ? "/canvas" : "/home");
    exitVisible.value = false;
  } finally {
    leaving.value = false;
  }
}

provide("openProductionProject", async (path: string) => { await flushSave(); await workspaceStore.openProject(path); await router.replace({ path: "/workspace", query: {} }); });
provide("flushProductionProject", flushSave);
const agentVisible = ref(false);
const agentLoading = ref(false);
const floatingAgent = shallowRef<typeof import("./components/floatingAgent.vue")["default"]>();
const agentWidth = ref(0);
const agentScope = computed(() => {
  const canvas = workspaceStore.independentCanvas;
  return canvas ? JSON.stringify([canvas.canvasId, canvas.directory]) : "workspace";
});
const pendingHomeDraft = computed(() => {
  const draft = homeAgentDraft.value;
  if (draft && route.query.homeAgent === draft.id && workspaceStore.project?.directory === draft.directory) return draft;
});
const settingsVisible = ref(false);
const settingsPanel = ref<string>();
function openSettings(panel?: string) {
  settingsPanel.value = panel;
  settingsVisible.value = true;
}
provide("openModelSettings", () => openSettings("mediaChannel"));
provide("canvasAgentControl", { visible: agentVisible, loading: agentLoading, open: openAgent });
watch(settingsOpenRequest, () => openSettings());
const canvasPanelRef = ref<InstanceType<typeof canvasPanel>>();
provide("canvas", () => canvasPanelRef.value?.getCanvasContext());
provide("mentionCanvas", () => canvasPanelRef.value?.mentionSource);
const controlLifetime = new AbortController();
provide("waitForHomeAgentCanvas", async () => {
  await waitForControlValue(() => canvasPanelRef.value?.canvasReady || undefined,
    AbortSignal.any([controlLifetime.signal, AbortSignal.timeout(15000)]));
});
const projectionJobs = new Map<string, Promise<void>>();
const projectionAttempts = new Set<string>();
provide("applyProductionSelection", applyProductionSelection);
provide("openDirectorSource", async (captureId: string, editCurrent?: boolean) => {
  const panel = canvasPanelRef.value;
  if (!panel) throw new Error("画布尚未就绪，请重新打开机位参考");
  await panel.openDirectorSource(captureId, editCurrent);
  production.visible = false;
});
function applyProductionSelection(shotId: string, path: string) {
  const key = JSON.stringify([path, shotId]);
  const prior = projectionJobs.get(key); if (prior) return prior;
  const job = Promise.resolve().then(async () => {
    let release: (() => void) | undefined;
    try { release = production.startProjection(path);
      const panel = await waitForControlValue(() => canvasPanelRef.value, controlLifetime.signal); const selection = await panel.applyProductionSelection(shotId, path); projectionAttempts.delete(JSON.stringify([path, selection.canvasId, selection.nodeId, selection.candidateId])); if (production.directory === path) delete production.projectionErrors[shotId]; }
    catch (cause) { if (production.directory === path) production.projectionErrors[shotId] = productionError(cause); throw cause; }
    finally { release?.(); projectionJobs.delete(key); }
  });
  projectionJobs.set(key, job); return job;
}
watch(() => [production.project?.revision, canvasPanelRef.value?.canvasId, canvasPanelRef.value?.canvasReady], async () => {
  const panel = canvasPanelRef.value; const path = production.directory; const canvasId = panel?.canvasId;
  if (!panel?.canvasReady || !canvasId || production.busy) return;
  for (const shot of production.project?.shots || []) {
    if (shot.archived || shot.canvasId !== canvasId || !shot.nodeId || !shot.adoptedCandidateId || panel.hasProductionSelection(canvasId, shot.nodeId, shot.adoptedCandidateId)) continue;
    const key = JSON.stringify([path, canvasId, shot.nodeId, shot.adoptedCandidateId]); if (projectionAttempts.has(key)) continue;
    projectionAttempts.add(key);
    await applyProductionSelection(shot.shotId, path).catch(() => {});
    if (production.directory !== path || panel.canvasId !== canvasId) break;
  }
}, { flush: "post" });
const sideButtonEvents = ["mousedown", "mouseup", "auxclick"] as const;
// 鼠标侧键会直接触发原生历史导航，需在 DOM 事件阶段拦截，避免生成中的工作区被误关闭。
function preventSideButtonNavigation(event: MouseEvent) {
  if (event.button === 3 || event.button === 4) event.preventDefault();
}
onMounted(() => {
  for (const eventName of sideButtonEvents) window.addEventListener(eventName, preventSideButtonNavigation, true);
});
onScopeDispose(() => {
  for (const eventName of sideButtonEvents) window.removeEventListener(eventName, preventSideButtonNavigation, true);
  controlLifetime.abort(new Error("工作区已关闭")); production.visible = false;
});
watch(() => taskCenter.location, async location => {
  if (!location || location.directory !== workspaceStore.project?.directory) return;
  try {
    const panel = await waitForControlValue(() => canvasPanelRef.value, controlLifetime.signal);
    await panel.locateTask(location.canvasId, location.nodeId);
    if (taskCenter.location === location) taskCenter.location = undefined;
  } catch (cause) { ElMessage.error(cause instanceof Error ? cause.message : "任务原位置无法打开，请在画布仓库重新选择"); }
}, { flush: "post", immediate: true });

async function openAgent() {
  if (agentLoading.value) return;
  agentLoading.value = true;
  try {
    // 首次打开才下载对话界面；关闭后保留实例，让进行中的对话继续运行。
    floatingAgent.value ??= markRaw((await import("./components/floatingAgent.vue")).default);
    if (!controlLifetime.signal.aborted) agentVisible.value = true;
  } catch {
    if (!controlLifetime.signal.aborted) ElMessage.error("AI 对话加载失败，请重新打开");
  } finally {
    agentLoading.value = false;
  }
}
watch(pendingHomeDraft, draft => { if (draft) void openAgent(); }, { immediate: true });
registerWorkspaceControl({
  getState: () => ({
    directory: workspaceStore.project?.directory ?? null,
    canvasId: canvasPanelRef.value?.canvasId ? workspaceStore.independentCanvas?.canvasId ?? canvasPanelRef.value.canvasId : null,
    panel: "canvas",
    tools: canvasPanelRef.value?.canvasReady ? canvasPanelRef.value.getCanvasContext()?.tools ?? [] : [],
  }),
  flushSave,
  openOverview: canvasId => canvasPanelRef.value!.openOverview(canvasId === workspaceStore.independentCanvas?.canvasId ? undefined : canvasId),
  async call(request, signal) {
    const directory = workspaceStore.project?.directory;
    if (!directory) throw new Error("请先打开工作区");
    const callSignal = AbortSignal.any([signal, controlLifetime.signal]);
    const checkDirectory = () => {
      callSignal.throwIfAborted();
      if (directory !== workspaceStore.project?.directory) throw new Error("工作区已切换，本次调用已停止");
    };
    checkDirectory();
    const context = await waitForControlValue(
      () => (canvasPanelRef.value?.canvasReady ? canvasPanelRef.value.getCanvasContext() : undefined),
      callSignal
    );
    checkDirectory();
    return context.call({ name: request.name, args: request.args }, callSignal);
  },
});

async function flushSave() {
  await canvasPanelRef.value?.flushSave();
}

onBeforeRouteLeave(confirmCanvasLeave);
onBeforeRouteUpdate((to, from) => to.query.canvasId === from.query.canvasId || confirmCanvasLeave());

async function confirmCanvasLeave() {
  if (production.projectionCounts.get(production.directory)) { ElMessage.warning("采用结果正在同步到画布，请稍后退出"); return false; }
  if (canvasPanelRef.value?.saveBusy) {
    ElMessage.warning("工作区操作尚未完成，请稍后退出");
    return false;
  }
  try {
    await flushSave();
    return true;
  } catch (error) {
    const message = axios.isAxiosError<{ message?: string }>(error)
      ? error.response?.data?.message || error.message
      : error instanceof Error
      ? error.message
      : "工作区保存失败";
    const leave = await ElMessageBox.confirm(`无法保存工作区：${message}。仍然退出将丢弃尚未保存的修改。`, "工作区未保存", {
      type: "warning",
      confirmButtonText: "仍然退出",
      cancelButtonText: "继续编辑",
      closeOnClickModal: false,
    }).then(
      () => true,
      () => false
    );
    if (leave) {
      canvasPanelRef.value?.cancelSave();
    }
    return leave;
  }
}

</script>

<style scoped lang="scss">
.workspacePage {
  --canvasHeaderTop: 15px;
  --canvasHeaderButtonSize: 28px;
  --canvasHeaderHeight: calc(var(--canvasHeaderButtonSize) + 6px);
  --canvasHeaderRadius: 14px;
  --canvasHeaderSurface: color-mix(in srgb, var(--el-bg-color-overlay) 70%, transparent);
  --canvasHeaderBorder: var(--el-border-color-light);
  --canvasMenuLeft: calc(2 * var(--canvasHeaderButtonSize) + 32px);
  &.hasDirectorReferences { --canvasMenuLeft: calc(3 * var(--canvasHeaderButtonSize) + 32px); }
  position: relative;
  width: 100%;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  background-color: var(--el-bg-color);

  .canvasPanel {
    position: absolute;
    inset: 0;
    width: calc(100% - var(--agentWidth, 0px));
  }
  .workspaceActions {
    position: absolute;
    top: var(--canvasHeaderTop);
    left: 12px;
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 2px;
    height: var(--canvasHeaderHeight);
    box-sizing: border-box;
    padding: 2px 4px;
    border: 1px solid var(--canvasHeaderBorder);
    border-radius: var(--canvasHeaderRadius);
    background: var(--canvasHeaderSurface);
    backdrop-filter: blur(6px);
    box-shadow: var(--el-box-shadow-light);

    .workspaceAction {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: var(--canvasHeaderButtonSize);
      height: var(--canvasHeaderButtonSize);
      margin: 0;
      padding: 0;
      border: 0;
      border-radius: 9px;
      color: var(--el-text-color-regular);
      &:hover { background: var(--el-fill-color); color: var(--el-text-color-primary); }
      &:active { background: var(--el-fill-color-dark); }
      &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 1px; }
      :deep(.el-badge) { display: inline-flex; }
    }
  }

  @media (pointer: coarse) {
    --canvasHeaderButtonSize: 38px;
  }

  @media (max-width: 640px) {
    .canvasPanel { width: 100%; }
  }
}
</style>
