<template>
  <section v-if="store.visible" class="smartEditDock" role="dialog" aria-label="剪辑器">
    <header class="dockHeader">
      <span class="dockChip"><icon-scissors :size="13" aria-hidden="true" />{{ dockTitle }}</span>
      <span class="dockHint">拖动片段可排序，拖动边缘可裁切，分割按钮在播放头处切开片段</span>
      <el-button link aria-label="关闭剪辑器" class="dockClose" @click="store.visible = false"><icon-x :size="17" /></el-button>
    </header>
    <div class="dockBody"><filmPanel /></div>
  </section>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent } from "vue";
import { IconScissors, IconX } from "@tabler/icons-vue";
import { useProductionStore } from "@/stores/production";
const filmPanel = defineAsyncComponent(() => import("./filmPanel.vue"));
const store = useProductionStore();
const dockTitle = computed(() => store.project?.sequences.find(sequence => sequence.sequenceId === store.editSequenceId)?.name || "剪辑器");
</script>

<style scoped lang="scss">
.smartEditDock {
  position: fixed;
  left: 50%;
  bottom: 10px;
  z-index: 1900;
  display: flex;
  flex-direction: column;
  width: min(1120px, calc(100vw - 40px));
  height: clamp(320px, 52vh, 560px);
  overflow: hidden;
  border: 1px solid var(--el-border-color);
  border-radius: 10px;
  background: var(--el-bg-color-overlay);
  box-shadow: 0 10px 40px rgb(0 0 0 / 35%);
  transform: translateX(-50%);
}

.dockHeader {
  display: flex;
  flex: 0 0 40px;
  align-items: center;
  gap: 12px;
  padding: 0 10px 0 12px;
  border-bottom: 1px solid var(--el-border-color-light);

  .dockChip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    border-radius: 6px;
    background: var(--el-fill-color-light);
    color: var(--el-text-color-primary);
    font-size: 12px;
    white-space: nowrap;
  }

  .dockHint {
    overflow: hidden;
    flex: 1;
    color: var(--el-text-color-secondary);
    font-size: 11px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dockClose { color: var(--el-text-color-secondary); }
}

.dockBody {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 0 18px 14px;

  // 停靠模式压缩预览区，让时间轴尽量占满面板
  :deep(.filmPanel .filmHeader) { margin-bottom: 6px; h3 { font-size: 15px; } }
  :deep(.filmPanel .timelinePreviewFrame) { max-height: 22dvh; width: min(100%, 620px); }
  :deep(.filmPanel .filmToolbar) { margin: 8px 0; }
  :deep(.filmPanel .editTimeline) { margin: 6px 0 0; }
}
</style>
