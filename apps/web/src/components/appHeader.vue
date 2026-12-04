<template>
  <header class="appHeader" aria-label="界面设置">
    <button type="button" aria-label="设置" title="设置" @click="emit('settings', 'ui')"><icon-settings :size="18" :strokeWidth="1.7" aria-hidden="true" /></button>
    <button type="button" :disabled="themeChanging" :aria-label="light ? '切换幕黑夜间主题' : '切换护眼日间主题'" :title="light ? '切换幕黑夜间主题' : '切换护眼日间主题'" @click="toggleTheme">
      <icon-moon v-if="light" :size="18" :strokeWidth="1.7" aria-hidden="true" />
      <icon-sun v-else :size="18" :strokeWidth="1.7" aria-hidden="true" />
    </button>
  </header>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { ElMessage } from "element-plus";
import { IconMoon, IconSettings, IconSun } from "@tabler/icons-vue";
import { saveSettings } from "@/stores/settings";
import transitionTheme from "@/lib/themeTransition";

const props = defineProps<{ light: boolean }>();
const emit = defineEmits<{ settings: [panel: string] }>();
const themeChanging = ref(false);

async function toggleTheme(event: MouseEvent) {
  if (themeChanging.value) return;
  themeChanging.value = true;
  const next = props.light ? "dark" : "light";
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const point = event.detail ? { x: event.clientX, y: event.clientY } : { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  try {
    await transitionTheme(async () => {
      await saveSettings(() => ({ homeTheme: next }));
    }, point);
  } catch { ElMessage.error("外观保存失败，请重试"); }
  finally { themeChanging.value = false; }
}
</script>

<style scoped lang="scss">
.appHeader {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  min-height: 56px;
  padding: 0 clamp(12px, 2vw, 24px);
  border-bottom: 1px solid var(--indexLine);
  background: var(--indexBg);
  button {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    padding: 0;
    border: 0;
    border-radius: var(--indexControlRadius);
    background: transparent;
    color: var(--indexMuted);
    &:hover { background: var(--indexRaised); color: var(--indexText); }
  }
  @media (max-width: 600px) { min-height: 44px; }
  @media (pointer: coarse) { button { width: 44px; height: 44px; } }
}
</style>
