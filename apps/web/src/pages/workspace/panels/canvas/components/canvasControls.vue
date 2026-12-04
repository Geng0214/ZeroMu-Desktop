<template>
  <mini-map v-if="showMap" class="canvasMiniMap" :style="{ bottom: `${dockHeight + 24}px` }" position="bottom-left" :pannable="true" :zoomable="true" nodeColor="var(--el-fill-color-dark)" maskColor="var(--el-mask-color-extra-light)" />
  <panel position="bottom-left" class="viewControlsPanel">
    <div ref="viewControlsRef" class="viewControls" role="group" aria-label="画布视图">
      <button :title="showMap ? '隐藏小地图' : '显示小地图'" aria-label="画布小地图" :aria-pressed="showMap" @click="showMap = !showMap"><icon-map-2 :size="16" /></button>
      <button :title="arranging ? '正在整理画布…' : '整理画布'" aria-label="整理画布" :disabled="!canArrange" :aria-busy="arranging" @click="arrangeNodes"><icon-layout-grid :size="16" /></button>
      <button :title="showEdges ? '隐藏连线' : '显示连线'" aria-label="隐藏连线" :aria-pressed="!showEdges" @click="showEdges = !showEdges"><icon-route :size="16" /></button>
      <button :title="snapEnabled ? '关闭网格吸附' : '开启网格吸附'" aria-label="网格吸附" :aria-pressed="snapEnabled" @click="snapEnabled = !snapEnabled"><icon-magnet :size="16" /></button>
      <button aria-label="适合屏幕" title="适合屏幕" @click="fitCanvasView"><icon-maximize :size="16" /></button>
      <el-popover v-model:visible="zoomMenuVisible" trigger="click" placement="top-start" :width="200" :showArrow="false">
        <template #reference><button class="zoomValue" title="缩放选项" :aria-label="`缩放选项，当前 ${zoomPercent}%`" :aria-expanded="zoomMenuVisible">{{ zoomPercent }}%</button></template>
        <div class="zoomMenu">
          <div class="zoomInput"><el-input-number :modelValue="zoomPercent" :min="20" :max="800" :controls="false" aria-label="缩放百分比" @change="applyZoom" /><span>%</span></div>
          <input class="zoomSlider" type="range" min="20" max="800" :value="zoomPercent" :aria-valuetext="`${zoomPercent}%`" aria-label="画布缩放" @input="applyZoom(Number(($event.target as HTMLInputElement).value))" />
          <el-button text @click="applyZoom(100); zoomMenuVisible = false">重置为 100%</el-button>
        </div>
      </el-popover>
    </div>
  </panel>
  <panel position="bottom-center" class="creationToolsPanel" :class="{ withAgentLauncher: showAgentLauncher }" :style="{ bottom: `${stackTools ? controlsSize.height + 28 : 15}px` }">
    <div ref="creationToolsRef" class="creationTools" role="toolbar" aria-label="画布工具栏">
      <button aria-label="选择工具" title="选择工具" :aria-pressed="selectedTool === 'move'" :class="{ active: selectedTool === 'move' }" @click="selectedTool = 'move'"><icon-pointer :size="18" /></button>
      <button aria-label="拖动画布" title="拖动画布（空格）" :aria-pressed="selectedTool === 'hand'" :class="{ active: selectedTool === 'hand' }" @click="selectedTool = 'hand'"><icon-hand-stop :size="18" /></button>
      <button aria-label="撤销" title="撤销" :disabled="!canUndo" @click="emit('undo')"><icon-arrow-back-up :size="18" /></button>
      <button aria-label="重做" title="重做" :disabled="!canRedo" @click="emit('redo')"><icon-arrow-forward-up :size="18" /></button>
      <span class="toolDivider"></span>
      <button v-for="item in quickNodes" :key="item.type" :aria-label="item.label" :title="item.label" :disabled="!canvasId || !remoteNodes.some(node => node.type === item.type)" @click="emit('addNode', item.type)"><component :is="item.icon" :size="18" /></button>
      <button aria-label="白模预演" title="添加白模预演" :disabled="!canvasId || !remoteNodes.some(node => node.type === 'remote-trumanMap')" @click="emit('addNode', 'remote-trumanMap')"><icon-cube-3d-sphere :size="18" /></button>
      <button aria-label="拆分图片" :title="canSplitImage ? '拆分选中的图片' : '选中一张图片后拆分'" :disabled="!canSplitImage" @click="emit('splitImage')"><icon-scissors :size="18" /></button>
      <span class="toolDivider"></span>
      <el-popover :visible="assetsVisible" trigger="click" placement="top-end" :width="340" :showArrow="false" :persistent="true" popperClass="canvasLibraryPopover"
        :popperOptions="{ strategy: 'fixed', modifiers: [{ name: 'preventOverflow', options: { rootBoundary: 'viewport', tether: false, altAxis: true, padding: 12 } }] }"
        @update:visible="updateAssetsVisibility">
        <template #reference><button aria-label="资产库" title="资产库" :aria-expanded="assetsVisible" :class="{ active: assetsVisible }" aria-haspopup="dialog" @keydown.esc.stop="assetsVisible = false"><icon-folders :size="18" /></button></template>
        <section class="libraryPanel" role="dialog" aria-label="资产库" @dblclick.stop @keydown.esc.capture.stop="assetsVisible = false">
          <header><h3>资产库</h3><el-button text :icon="IconX" aria-label="关闭资产库" @click="assetsVisible = false" /></header>
          <slot name="assets" />
        </section>
      </el-popover>
      <canvasAppearance />
    </div>
    <button
      v-if="showAgentLauncher && agentControl"
      class="agentLauncher"
      type="button"
      aria-label="打开 AI 对话"
      title="创作 Agent"
      :aria-busy="agentControl.loading.value"
      :disabled="agentControl.loading.value"
      @click="agentControl.open()" />
  </panel>
</template>

<script setup lang="ts">
import { textNodeIcon, imageNodeIcon, videoNodeIcon, audioNodeIcon } from "@toonflow/nodes-scaffold/nodeIcons";
import { computed, inject, onBeforeUnmount, reactive, ref, watch, type Ref } from "vue";
import { Panel, useVueFlow } from "@vue-flow/core";
import { MiniMap } from "@vue-flow/minimap";
import { IconMap2, IconMagnet, IconLayoutGrid, IconPointer, IconHandStop, IconArrowBackUp, IconArrowForwardUp, IconCube3dSphere, IconRoute, IconFolders, IconX, IconScissors, IconMaximize } from "@tabler/icons-vue";
import { ElMessage } from "element-plus";
import { arrangeCanvas } from "../arrangeCanvas";
import canvasAppearance from "./canvasAppearance.vue";

const props = defineProps<{
  canvasId: string;
  remoteNodes: { type: string; label: string }[];
  canUndo: boolean;
  canRedo: boolean;
  canSplitImage?: boolean;
  assetsInteractionActive?: boolean;
  directory: string | undefined;
  batchHistory: (action: () => Promise<void>) => Promise<void>;
}>();
const emit = defineEmits<{ undo: []; redo: []; addNode: [type: string]; splitImage: [] }>();
const agentControl = inject<{ visible: Ref<boolean>; loading: Ref<boolean>; open: () => void }>("canvasAgentControl");
const showAgentLauncher = computed(() => !!agentControl && !agentControl.visible.value);
const selectedTool = defineModel<'move' | 'hand'>('selectedTool', { default: 'move' });
const assetsVisible = defineModel<boolean>("assetsVisible", { default: false });
function updateAssetsVisibility(visible: boolean) {
  // 素材预览和操作菜单挂在 body 下，不能把它们的点击当作离开资产库。
  if (visible || !props.assetsInteractionActive) assetsVisible.value = visible;
}
const quickNodes = [
  { type: 'remote-textNode', label: '添加文本节点', icon: textNodeIcon },
  { type: 'remote-imageNode', label: '添加图片节点', icon: imageNodeIcon },
  { type: 'remote-videoNode', label: '添加视频节点', icon: videoNodeIcon },
  { type: 'remote-audioNode', label: '添加音频节点', icon: audioNodeIcon },
];
const snapEnabled = defineModel<boolean>("snapEnabled", { required: true });
const showEdges = defineModel<boolean>("showEdges", { required: true });
const showMap = ref(false);
const zoomMenuVisible = ref(false);
const viewControlsRef = ref<HTMLElement>();
const creationToolsRef = ref<HTMLElement>();
const controlsSize = reactive({ width: 201, height: 36, toolsWidth: 456, toolsHeight: 50 });
watch([viewControlsRef, creationToolsRef], ([controls, tools], _, onCleanup) => {
  if (!controls || !tools) return;
  const observer = new ResizeObserver(() => {
    controlsSize.width = controls.offsetWidth;
    controlsSize.height = controls.offsetHeight;
    controlsSize.toolsWidth = tools.scrollWidth;
    controlsSize.toolsHeight = tools.offsetHeight;
  });
  observer.observe(controls);
  observer.observe(tools);
  onCleanup(() => observer.disconnect());
}, { flush: "post" });
const flow = useVueFlow();
// ACT: 按真实控件宽度避让，兼容字体调整、浏览器缩放和左右侧栏伸缩。
const stackTools = computed(() => flow.dimensions.value.width < controlsSize.width * 2 + controlsSize.toolsWidth + 64);
const dockHeight = computed(() => stackTools.value ? controlsSize.height + controlsSize.toolsHeight + 28 : Math.max(controlsSize.height, controlsSize.toolsHeight) + 15);
const { viewport, zoomTo, fitView, getNodes } = flow;
const zoomPercent = computed(() => Math.round(viewport.value.zoom * 100));
const arranging = ref(false);
let arrangeController: AbortController | undefined;
const canArrange = computed(() => {
  const nodes = getNodes.value.filter((node) => !node.parentNode);
  return (
    !!props.canvasId &&
    !!props.directory &&
    !arranging.value &&
    nodes.length > 0 &&
    nodes.every((node) => node.dimensions.width > 0 && node.dimensions.height > 0)
  );
});
defineExpose({ arrangeNodes });

watch(
  () => [props.canvasId, props.directory],
  () => {
    arrangeController?.abort();
  },
  { flush: "sync" }
);
onBeforeUnmount(() => arrangeController?.abort());


function applyZoom(value: number | undefined) {
  if (value !== undefined && Number.isFinite(value)) void zoomTo(value / 100);
}

function fitCanvasView() {
  const bounds = flow.vueFlowRef.value?.getBoundingClientRect();
  // 为实际工具栏高度留出空间，避免节点的播放等操作被浮层遮住。
  const reserved = Math.max(64, ...[viewControlsRef.value, creationToolsRef.value].map(element =>
    bounds && element ? bounds.bottom - element.getBoundingClientRect().top : 0
  ));
  void fitView({ padding: { top: "32px", left: "32px", right: "32px", bottom: `${reserved + 16}px` }, duration: 0 });
  zoomMenuVisible.value = false;
}

async function arrangeNodes() {
  if (!canArrange.value) return;
  const controller = new AbortController();
  arrangeController = controller;
  arranging.value = true;
  try {
    await props.batchHistory(async () => {
      // 整理统一进入画布历史，可通过工具栏或快捷键撤销。
      await arrangeCanvas(flow, controller.signal);
      controller.signal.throwIfAborted();
    });
  } catch (error) {
    if (!controller.signal.aborted) ElMessage.error(error instanceof Error ? error.message : "整理画布失败");
  } finally {
    arrangeController = undefined;
    arranging.value = false;
  }
}

</script>

<style lang="scss" scoped>
.viewControls, .creationTools {
  display: flex; align-items: center;
  button { display: inline-flex; justify-content: center; align-items: center; width: 32px; height: 32px; flex-shrink: 0; padding: 0; border: 0; border-radius: calc(var(--ui-radius, 8px) * 0.75); background: none; color: var(--el-text-color-regular); cursor: pointer; font: inherit; &:hover, &.active { background: var(--el-fill-color); color: var(--el-text-color-primary); } &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; } &:disabled { opacity: .35; cursor: not-allowed; } }
}
.viewControlsPanel.vue-flow__panel { margin: 0; left: 12px; bottom: max(15px, env(safe-area-inset-bottom)); max-width: calc(100% - 24px); }
.canvasMiniMap.vue-flow__minimap { max-width: calc(100% - 24px); max-height: min(160px, 25dvh); }
.viewControls {
  gap: 1px;
  padding: 3px 5px;
  max-width: 100%;
  background: var(--el-bg-color-overlay);
  border: 1px solid var(--el-border-color);
  border-radius: 999px;
  box-shadow: var(--el-box-shadow-lighter);
  button {
    width: 29px;
    height: 28px;
    border-radius: 999px;
    &[aria-pressed="true"] { color: var(--el-color-primary); }
    &:focus-visible { outline-offset: -2px; }
  }
  .zoomValue { width: 39px; font-size: 12px; font-weight: 500; font-variant-numeric: tabular-nums; color: var(--el-text-color-primary); }
}
.creationToolsPanel.vue-flow__panel {
  --agentLauncherSize: 34px;
  width: max-content;
  max-width: calc(100% - 24px);
  margin: 0;

  &.withAgentLauncher { max-width: calc(100% - 2 * (var(--agentLauncherSize) + 20px)); }

  .agentLauncher {
    position: absolute;
    top: 50%;
    left: calc(100% + 8px);
    width: var(--agentLauncherSize);
    height: var(--agentLauncherSize);
    padding: 0;
    translate: 0 -50%;
    border: 1px solid color-mix(in srgb, #6edfdc 30%, var(--el-border-color-light));
    border-radius: 50%;
    background: linear-gradient(145deg, color-mix(in srgb, #96f9f0 15%, var(--el-bg-color-overlay)), var(--el-bg-color-overlay) 65%,
      color-mix(in srgb, #8588ff 18%, var(--el-bg-color-overlay)));
    box-shadow: inset 0 1px 0 #ffffff52;
    isolation: isolate;
    overflow: hidden;
    cursor: pointer;
    transition: transform 180ms ease, box-shadow 180ms ease, border-color 180ms ease;

    &::before, &::after {
      content: "";
      position: absolute;
      inset: 4px;
      border-radius: 50%;
      pointer-events: none;
    }

    &::before {
      z-index: -2;
      background: radial-gradient(ellipse at 22% 15%, #adfff0, transparent 50%), radial-gradient(ellipse at 85% 85%, #b29aff, transparent 55%),
        radial-gradient(ellipse at 85% 20%, #25dccc, transparent 50%), linear-gradient(150deg, #10aec1, #3765c6 60%, #765bd3);
      animation: agentFlow 5.4s linear infinite;
    }

    &::after {
      z-index: -1;
      background: radial-gradient(ellipse at 32% 18%, #ffffff99, transparent 42%), radial-gradient(ellipse at 65% 95%, #17246070, transparent 65%);
      box-shadow: inset 0 0 0 1px #ffffff52, inset 0 2px 3px #ffffff80, inset 0 -3px 6px #16305b73;
    }

    &:hover:not(:disabled) { transform: translateY(-1px); border-color: #87f2eb99; box-shadow: inset 0 1px 0 #ffffff70; }
    &:active:not(:disabled) { transform: scale(0.95); }
    &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 3px; }
    &:disabled { opacity: .6; cursor: wait; }
  }

  @media (pointer: coarse) { --agentLauncherSize: 44px; }
  @media (prefers-reduced-motion: reduce) {
    .agentLauncher { transition: none; &::before { animation: none; } }
  }
}
@keyframes agentFlow {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
.creationTools { max-width: 100%; overflow-x: auto; scrollbar-width: thin; gap: 3px; padding: 7px; background: var(--el-bg-color-overlay); border: 1px solid var(--el-border-color); border-radius: var(--ui-radius-large, 12px); .toolDivider { flex-shrink: 0; height: 20px; width: 1px; margin: 0 4px; background: var(--el-border-color); } }
.zoomMenu {
  display: flex; flex-direction: column; gap: 8px;
  .zoomInput { display: flex; align-items: center; gap: 8px; color: var(--el-text-color-regular); .el-input-number { flex: 1; min-width: 0; } }
  .zoomSlider { width: 100%; margin: 0; accent-color: var(--el-color-primary); }
  .el-button { margin: 0; }
}
.libraryPanel {
  max-height: calc(100dvh - 180px); overflow: auto; scrollbar-width: thin;
  header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; h3 { margin: 0; font-size: 14px; font-weight: 600; color: var(--el-text-color-primary); } .el-button { width: 28px; height: 28px; padding: 0; } }
  :deep(.assetLibrary) { width: 100%; max-height: none; border: 0; background: transparent; .el-card__body { padding: 0 !important; } .libraryToolbar .toolbarButton:last-child { display: none; } }
}
@media (pointer: coarse) { .creationTools button, .viewControls button { min-width: 44px; height: 44px; } }
</style>

<style lang="scss">
.canvasLibraryPopover.el-popover { max-width: calc(100vw - 24px); padding: 14px; border-radius: var(--ui-radius-large, 12px); }
</style>
