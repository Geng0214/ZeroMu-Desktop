<template>
  <div v-click-outside:[clickOutsideExclude]="closeMenu" class="skillMenu" @keydown.capture="handleKeydown">
    <el-button class="skillButton" :class="{ open: visible }" text circle :disabled="disabled" aria-haspopup="listbox" :aria-expanded="visible" :aria-controls="visible ? listId : undefined" aria-label="命令与技能" title="命令与技能（/）" @mousedown.prevent @click="toggleMenu"><icon-book :size="16" /></el-button>
    <teleport to="body">
      <div v-if="visible" ref="popupElement" class="skillOverlay" :style="popupStyle" @keydown.capture="handleKeydown">
        <div v-if="buttonVisible" class="skillSearch">
          <el-input ref="searchInput" v-model="search" clearable size="small" placeholder="搜索命令或技能" aria-label="搜索命令或技能" containerRole="combobox" aria-expanded="true" aria-autocomplete="list" :aria-controls="listId" :aria-activedescendant="activeId">
            <template #prefix><icon-search :size="14" aria-hidden="true" /></template>
          </el-input>
        </div>
        <div ref="listElement" class="skillScroll">
          <div :id="listId" role="listbox" aria-label="命令与技能">
            <div v-for="group in groups" :key="group.name" class="skillGroup" role="group" :aria-labelledby="`${listId}-${group.name}`">
              <div :id="`${listId}-${group.name}`" class="skillSectionTitle">{{ group.label }}</div>
              <button
                v-for="item in group.items" :id="itemId(item)" :key="item.command" class="skillEntry"
                :class="{ commandEntry: item.builtin, active: item.command === activeCommand }" type="button" role="option" tabindex="-1"
                :aria-selected="item.command === activeCommand" :title="`${item.label} ${item.command}${item.description ? `\n${item.description}` : ''}`"
                @pointermove="activeCommand = item.command" @mousedown.prevent @click="selectItem(item)">
                <component :is="item.icon" class="skillIcon" :size="15" :strokeWidth="1.7" aria-hidden="true" />
                <span class="skillBody">
                  <span class="skillHeading">
                    <span class="skillName">{{ item.label }}</span>
                    <span class="skillCommand">{{ item.command }}</span>
                  </span>
                  <span v-if="item.description" class="skillDescription">{{ item.description }}</span>
                </span>
              </button>
            </div>
          </div>
          <div v-if="statusText" class="skillStatus" :role="loadError ? 'alert' : 'status'">{{ statusText }}</div>
        </div>
      </div>
    </teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch, type Component, type CSSProperties } from "vue";
import axios from "axios";
import { IconArrowsMinimize, IconBook, IconCalendarTime, IconClock, IconListDetails, IconSearch, IconTarget } from "@tabler/icons-vue";
import { ClickOutside as vClickOutside, type InputInstance } from "element-plus";
import type { AgentComposerCommand } from "./types";

const props = defineProps<{ directory?: string; active: boolean; disabled: boolean; commandsEnabled?: boolean; query?: string; editor?: HTMLElement }>();
const emit = defineEmits<{ select: [name: string]; command: [name: AgentComposerCommand]; dismiss: []; open: [] }>();
const listId = useId();
const buttonVisible = ref(false);
const visible = computed(() => props.active && !props.disabled && (buttonVisible.value || props.query !== undefined));
type Skill = { name: string; displayName?: string; description: string };
type MenuItem = { name: string; label: string; command: string; description: string; icon: Component; builtin?: AgentComposerCommand };
const skills = ref<Skill[]>([]);
const commands: (Omit<MenuItem, "name" | "command"> & { builtin: AgentComposerCommand })[] = [
  { builtin: "plan", label: "计划模式", description: "评审计划后开始执行", icon: IconListDetails },
  { builtin: "goal", label: "目标模式", description: "持续推进创作目标", icon: IconTarget },
  { builtin: "compact", label: "压缩上下文", description: "总结对话，释放上下文空间", icon: IconArrowsMinimize },
  { builtin: "automations", label: "自动化任务", description: "管理工作区的定时任务", icon: IconCalendarTime },
  { builtin: "timer", label: "定时器", description: "预约在当前对话继续", icon: IconClock },
];
const search = ref("");
const searchInput = ref<InputInstance>();
const loading = ref(false);
const loadError = ref("");
const activeCommand = ref<string>();
const popupElement = ref<HTMLElement>();
const listElement = ref<HTMLElement>();
const popupStyle = ref<CSSProperties>({});
const clickOutsideExclude = computed(() => [props.editor, popupElement.value]);
const searchTerm = computed(() => (buttonVisible.value ? search.value : props.query ?? "").trim().replace(/^[/／、]/, "").toLocaleLowerCase());
const groups = computed(() => {
  const commandItems: MenuItem[] = props.commandsEnabled ? commands.map(item => ({ ...item, name: item.builtin, command: `/${item.builtin}` })) : [];
  const skillItems: MenuItem[] = skills.value.map(item => ({ ...item, label: item.displayName || item.name, command: `/skill:${item.name}`, icon: IconBook }));
  const keywords = searchTerm.value.split(/\s+/).filter(Boolean);
  return [
    { name: "commands", label: "命令", items: commandItems },
    { name: "skills", label: "技能", items: skillItems },
  ].map(group => ({ ...group, items: group.items.filter(item => {
    const content = `${item.command} ${item.label} ${item.description}`.toLocaleLowerCase();
    return keywords.every(keyword => content.includes(keyword));
  }) })).filter(group => group.items.length);
});
const filteredItems = computed(() => groups.value.flatMap(group => group.items));
const activeId = computed(() => activeCommand.value ? itemId({ command: activeCommand.value }) : undefined);
const statusText = computed(() => {
  if (loading.value) return "正在加载技能…";
  if (loadError.value) return loadError.value;
  if (filteredItems.value.length) return "";
  return searchTerm.value ? "没有匹配的命令或技能" : "暂无已安装的技能";
});
let previousFocus: HTMLElement | undefined;
let keyboardScrolling = false;

function itemId(item: { command: string }) {
  return `${listId}-${item.command}`;
}

async function toggleMenu() {
  if (buttonVisible.value) {
    closeMenu();
    return;
  }
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  search.value = props.query ?? "";
  buttonVisible.value = true;
  await nextTick();
  searchInput.value?.focus();
}

function closeMenu() {
  buttonVisible.value = false;
  previousFocus = undefined;
  emit("dismiss");
}

function selectItem(item: MenuItem) {
  if (item.builtin) emit("command", item.builtin);
  else emit("select", item.name);
  closeMenu();
}

function handleKeydown(event: KeyboardEvent) {
  if (!visible.value || event.isComposing || event.keyCode === 229) return false;
  const items = filteredItems.value;
  const activeIndex = items.findIndex(item => item.command === activeCommand.value);
  if (event.key === "Tab" && (event.shiftKey || !items.length || buttonVisible.value)) {
    const target = previousFocus;
    closeMenu();
    target?.focus();
    return false;
  }
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !["ArrowUp", "ArrowDown", "Enter", "Tab", "Escape"].includes(event.key)) return false;
  if (event.key === "Enter" && !items.length && !buttonVisible.value) {
    closeMenu();
    return false;
  }
  event.preventDefault();
  event.stopPropagation();
  if (event.key === "Escape") {
    const target = previousFocus;
    closeMenu();
    target?.focus();
  }
  else if (items.length) {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const nextIndex = (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      keyboardScrolling = true;
      activeCommand.value = items[nextIndex]?.command;
    } else selectItem(items[activeIndex] ?? items[0]!);
  }
  return true;
}

watch(searchTerm, () => {
  activeCommand.value = undefined;
  if (listElement.value) listElement.value.scrollTop = 0;
});
watch([visible, filteredItems], ([open, items]) => {
  if (!open) { activeCommand.value = undefined; return; }
  if (!items.some(item => item.command === activeCommand.value)) {
    activeCommand.value = (items.find(item => item.command.toLowerCase() === `/${searchTerm.value}`) ?? items[0])?.command;
  }
}, { immediate: true });
watch(visible, open => {
  if (open) emit("open");
  else { buttonVisible.value = false; previousFocus = undefined; keyboardScrolling = false; }
});
watch([visible, activeId, buttonVisible], async () => {
  await nextTick();
  const editor = props.editor?.querySelector('[role="textbox"]');
  if (visible.value && !buttonVisible.value) {
    editor?.setAttribute("aria-haspopup", "listbox");
    editor?.setAttribute("aria-expanded", "true");
    editor?.setAttribute("aria-controls", listId);
    if (activeId.value) editor?.setAttribute("aria-activedescendant", activeId.value);
    else editor?.removeAttribute("aria-activedescendant");
  } else if (editor?.getAttribute("aria-controls") === listId) {
    editor.setAttribute("aria-expanded", "false");
    editor.removeAttribute("aria-activedescendant");
    editor.removeAttribute("aria-controls");
    editor.removeAttribute("aria-haspopup");
  }
  if (keyboardScrolling && activeId.value) {
    keyboardScrolling = false;
    document.getElementById(activeId.value)?.scrollIntoView({ block: "nearest" });
  }
});
watch([visible, () => props.directory], async ([open, directory], previous, onCleanup) => {
  if (directory !== previous[1]) skills.value = [];
  if (!open || !directory) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  loading.value = true;
  loadError.value = "";
  try {
    const { data } = await axios.get("/api/agent/skills", { params: { directory }, signal: controller.signal, headers: { "x-toonflow-workspace": "1" } });
    if (controller.signal.aborted) return;
    if (data.code !== 200 || !Array.isArray(data.data) || !data.data.every((item: { name?: unknown; displayName?: unknown; description?: unknown }) => item && typeof item.name === "string" && (item.displayName === undefined || typeof item.displayName === "string") && typeof item.description === "string")) throw new Error(data.message || "技能列表格式错误");
    skills.value = data.data;
  } catch (error) {
    if (!controller.signal.aborted) loadError.value = axios.isAxiosError(error) ? error.response?.data?.message || "加载技能失败，请重新打开重试" : error instanceof Error ? error.message : "加载技能失败，请重新打开重试";
  } finally { if (!controller.signal.aborted) loading.value = false; }
});
watch([visible, () => props.editor], ([open, editor], _previous, onCleanup) => {
  if (!open || !editor) return;
  const input = editor.closest(".messageInput") ?? editor;
  function updatePosition() {
    const bounds = input.getBoundingClientRect();
    const gap = 6;
    const edge = 8;
    const above = Math.max(0, bounds.top - gap - edge);
    const below = Math.max(0, window.innerHeight - bounds.bottom - gap - edge);
    const openBelow = above < 220 && below > above;
    const width = Math.min(bounds.width, Math.max(0, window.innerWidth - 16));
    popupStyle.value = {
      width: `${width}px`, maxHeight: `${Math.min(360, openBelow ? below : above)}px`,
      left: `${Math.max(edge, Math.min(bounds.left, window.innerWidth - width - edge))}px`,
      top: openBelow ? `${bounds.bottom + gap}px` : "auto", bottom: openBelow ? "auto" : `${window.innerHeight - bounds.top + gap}px`,
    };
  }
  const observer = new ResizeObserver(updatePosition);
  for (const element of [input, editor.closest(".agentConversation"), editor.closest(".floatingAgent")]) if (element) observer.observe(element);
  window.addEventListener("resize", updatePosition);
  window.addEventListener("scroll", updatePosition, true);
  updatePosition();
  onCleanup(() => {
    observer.disconnect();
    window.removeEventListener("resize", updatePosition);
    window.removeEventListener("scroll", updatePosition, true);
  });
}, { flush: "post" });

defineExpose({ handleKeydown, closeMenu });
</script>

<style scoped lang="scss">
.skillMenu {
  flex-shrink: 0;

  .skillButton {
    width: 25px;
    height: 25px;
    padding: 0;
    color: var(--el-text-color-secondary);

    &.open { color: var(--el-text-color-primary); box-shadow: inset 0 0 0 1px var(--el-color-primary); }
  }
}

.skillOverlay {
  position: fixed;
  z-index: 3001;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  overflow: hidden;
  border: 1px solid var(--el-border-color-light);
  border-radius: calc(var(--ui-radius, 8px) * 1.5);
  background: var(--el-bg-color-overlay);
  box-shadow: var(--el-box-shadow-light);
  color: var(--el-text-color-primary);

  .skillSearch {
    flex-shrink: 0;
    padding: 6px 6px 4px;

    :deep(.el-input__wrapper) { min-height: 27px; }
  }

  .skillScroll {
    min-height: 0;
    overflow: auto;
    overscroll-behavior: contain;
    padding: 3px 4px 5px;
    scrollbar-width: thin;

    .skillStatus {
      padding: 8px 7px;
      color: var(--el-text-color-secondary);
      font-size: 12px;
      overflow-wrap: anywhere;
    }

    .skillGroup {
      & + .skillGroup { margin-top: 5px; }

      .skillSectionTitle {
        padding: 4px 6px 3px;
        color: var(--el-text-color-secondary);
        font-size: 11px;
        line-height: 15px;
      }

      .skillEntry {
        display: flex;
        align-items: flex-start;
        gap: 6px;
        width: 100%;
        min-height: 41px;
        padding: 5px 6px;
        border: 0;
        border-radius: calc(var(--ui-radius, 8px) * 0.625);
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;

        &.active, &:focus-visible { background: var(--el-fill-color-light); }
        &:focus-visible { outline: 1px solid var(--el-color-primary); outline-offset: -1px; }
        .skillIcon { flex: 0 0 15px; margin-top: 1px; color: var(--el-text-color-regular); }

        .skillBody {
          display: grid;
          flex: 1;
          gap: 2px;
          min-width: 0;

          .skillHeading {
            display: flex;
            align-items: baseline;
            justify-content: space-between;
            gap: 7px;
            min-width: 0;

            .skillName { min-width: 0; font-size: 13px; font-weight: 500; line-height: 17px; }
            .skillCommand { flex-shrink: 0; max-width: 46%; }
          }

          .skillName, .skillCommand, .skillDescription { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
          .skillCommand, .skillDescription { color: var(--el-text-color-secondary); font-size: 12px; line-height: 15px; }
        }

        &.commandEntry {
          min-height: 31px;
          align-items: center;

          .skillIcon { margin-top: 0; }
          .skillBody {
            display: flex;
            align-items: baseline;
            gap: 10px;

            .skillHeading { flex-shrink: 0; max-width: 100%; }
            .skillCommand { max-width: none; }
            .skillDescription { margin-left: auto; text-align: right; }
          }
        }
      }
    }
  }
}
</style>
