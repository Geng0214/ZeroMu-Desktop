<template>
  <libraryShell ref="shell" :settingsHandler="openSettings">
    <div class="homePage">
      <div class="homeContent">
        <section class="homeWelcome" aria-labelledby="homeTitle">
          <h1 id="homeTitle"><span class="homeMark" :style="{ maskImage: `url(${logoUrl})` }" aria-hidden="true"></span>今天想创作什么？</h1>
          <form class="homeComposer" aria-label="开始创作" @submit.prevent="sendPrompt" @dragover="allowFileDrop" @drop="dropAttachments">
            <textarea ref="promptInput" v-model="prompt" class="promptInput" aria-label="创作描述" placeholder="描述故事、画面，或从一个创作想法开始…" :disabled="submitting" @paste="pasteAttachments" @keydown.enter="submitWithKeyboard"></textarea>
            <attachmentList v-if="attachments.length" class="composerAttachments" :attachments="attachments" :disabled="submitting" removable @remove="attachments.splice($event, 1)" />
            <div class="composerToolbar">
              <div class="composerContext">
                <input ref="attachmentInput" type="file" accept="image/*,video/*,text/plain" multiple hidden @change="selectAttachments" />
                <button class="attachmentButton" type="button" aria-label="添加附件" title="添加附件" :disabled="submitting" @click="attachmentInput?.click()"><icon-paperclip :size="18" aria-hidden="true" /></button>
                <button class="workspaceButton" type="button" :aria-label="`选择工作空间 · ${workspaceName}`" :title="workspaceName" :disabled="submitting || shell?.openingWorkspace" @click="shell?.chooseWorkspace()">
                  <icon-folder :size="17" aria-hidden="true" /><span>{{ workspaceName }}</span><icon-chevron-down :size="13" aria-hidden="true" />
                </button>
              </div>
              <div class="composerActions">
                <modelPopover v-model="selectedModel" v-model:reasoningEffort="reasoningEffort" :disabled="submitting" @openSettings="openSettings('mediaChannel')" />
                <button class="sendButton" type="submit" aria-label="发送创作描述" title="发送创作描述" :disabled="submitting || (!prompt.trim() && !attachments.length)"><icon-arrow-up :size="19" aria-hidden="true" /></button>
              </div>
            </div>
          </form>
        </section>
        <section class="homeShortcuts" aria-labelledby="shortcutTitle">
          <h2 id="shortcutTitle">快捷创作</h2>
          <div class="shortcutList">
            <button class="shortcut" type="button" :disabled="creatingCanvas || submitting" @click="newCanvas">
              <icon-plus class="shortcutIcon" :size="17" :strokeWidth="1.7" aria-hidden="true" />
              <span>新建画布</span>
            </button>
            <button v-for="item in shortcuts" :key="item.title" class="shortcut" type="button" :disabled="submitting" @click="applyShortcut(item.prompt)">
              <component :is="item.icon" class="shortcutIcon" :size="17" :strokeWidth="1.7" aria-hidden="true" />
              <span>{{ item.title }}</span>
            </button>
          </div>
        </section>
        <homeGenerationActivity />
      </div>
    </div>
    <settings v-model="settingsVisible" :initialPanel="settingsPanel" />
  </libraryShell>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { useRouter } from "vue-router";
import { ElMessage } from "element-plus";
import { IconArrowUp, IconChevronDown, IconFileText, IconFolder, IconPaperclip, IconPlus, IconUserSquareRounded, IconVideo } from "@tabler/icons-vue";
import axios from "axios";
import logoUrl from "@toonflow/assets/zeromuIcon.png";
import attachmentList from "@/components/agent/attachmentList.vue";
import { appendDraftAttachments } from "@/components/agent/draftAttachments";
import { homeAgentDraft } from "@/components/agent/homeAgentDraft";
import type { AgentAttachment } from "@/components/agent/types";
import libraryShell from "@/components/libraryShell.vue";
import modelPopover from "@/components/modelPopover.vue";
import settings from "@/components/settings/index.vue";
import { modelChoices } from "@/stores/settings";
import { useWorkspaceStore } from "@/stores/workspace";
import { createIndependentCanvas } from "@/lib/independentCanvas";
import homeGenerationActivity from "./homeGenerationActivity.vue";

const router = useRouter();
const workspace = useWorkspaceStore();
const shell = ref<InstanceType<typeof libraryShell>>();
const settingsVisible = ref(false);
const settingsPanel = ref("ui");
const pendingDraft = homeAgentDraft.value?.directory === workspace.project?.directory ? homeAgentDraft.value : undefined;
if (pendingDraft) homeAgentDraft.value = undefined;
const prompt = ref(pendingDraft?.text ?? "");
const promptInput = ref<HTMLTextAreaElement>();
const attachmentInput = ref<HTMLInputElement>();
const attachments = ref<AgentAttachment[]>(pendingDraft?.attachments ?? []);
const selectedModel = ref(pendingDraft?.model ?? "");
const reasoningEffort = ref(pendingDraft?.reasoningEffort || "off");
const submitting = ref(false);
const creatingCanvas = ref(false);
const workspaceName = computed(() => workspace.project?.name || workspace.workspaceRoot?.name || "选择工作空间");
const shortcuts = [
  { title: "剧本转分镜", icon: IconFileText, prompt: "把我提供的剧本拆成可拍摄的分镜，逐镜列出景别、画面内容、运镜和建议时长。" },
  { title: "设计角色", icon: IconUserSquareRounded, prompt: "根据我的故事设定设计一个角色，明确外形、服装、性格和能辨认出角色的视觉特征。" },
  { title: "参考图做短片", icon: IconVideo, prompt: "根据我上传的参考图构思一段短片，保持主体特征，描述镜头运动、动作和节奏。" },
];

function openSettings(panel = "ui") { settingsPanel.value = panel; settingsVisible.value = true; }

async function newCanvas() {
  if (creatingCanvas.value || submitting.value) return;
  creatingCanvas.value = true;
  try {
    const canvas = await createIndependentCanvas();
    if (router.currentRoute.value.path === "/home") await router.push({ path: "/workspace", query: { canvasId: canvas.canvasId } });
  } catch (cause) {
    ElMessage.error(axios.isAxiosError(cause) ? cause.response?.data?.message || "无法新建画布" : "无法新建画布");
  } finally {
    creatingCanvas.value = false;
  }
}

async function applyShortcut(text: string) {
  const current = prompt.value.trimEnd();
  if (current !== text) prompt.value = !current || shortcuts.some(item => item.prompt === current) ? text : `${current}\n\n${text}`;
  await nextTick();
  const input = promptInput.value;
  input?.focus();
  input?.setSelectionRange(prompt.value.length, prompt.value.length);
}

function selectAttachments(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  if (!submitting.value) appendDraftAttachments(Array.from(input.files ?? []), attachments.value);
  input.value = "";
}

function allowFileDrop(event: DragEvent) {
  if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
}

function dropAttachments(event: DragEvent) {
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (!files.length) return;
  event.preventDefault();
  if (!submitting.value) appendDraftAttachments(files, attachments.value);
}

function pasteAttachments(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.files ?? []);
  if (!files.length) return;
  event.preventDefault();
  if (!submitting.value) appendDraftAttachments(files, attachments.value);
}

function submitWithKeyboard(event: KeyboardEvent) {
  if (event.isComposing || (!event.ctrlKey && !event.metaKey)) return;
  event.preventDefault();
  void sendPrompt();
}

async function sendPrompt() {
  const text = prompt.value.trim();
  if (submitting.value || shell.value?.openingWorkspace || (!text && !attachments.value.length)) return;
  if (!modelChoices.value.length) return openSettings("mediaChannel");
  if (!modelChoices.value.some(item => item.value === selectedModel.value)) return ElMessage.warning("请先选择模型");
  submitting.value = true;
  try {
    if (!workspace.project) await shell.value?.chooseWorkspace();
    const directory = workspace.project?.directory;
    if (!directory || router.currentRoute.value.path !== "/home") return;
    const draft = { id: crypto.randomUUID(), directory, text, attachments: [...attachments.value], model: selectedModel.value, reasoningEffort: reasoningEffort.value };
    homeAgentDraft.value = draft;
    try {
      const failure = await router.push({ path: "/workspace", query: { homeAgent: draft.id } });
      if (failure || !router.currentRoute.value.matched.some(record => record.path === "/workspace")) throw new Error("无法打开工作区");
    } catch (error) {
      if (homeAgentDraft.value === draft) homeAgentDraft.value = undefined;
      throw error;
    }
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "无法开始创作，请重试");
  } finally {
    submitting.value = false;
  }
}
</script>

<style scoped lang="scss">
.homePage {
  position: relative;
  isolation: isolate;
  flex: 1;
  min-width: 0;

  .homeContent {
    position: relative;
    width: min(100%, 924px);
    margin-inline: auto;
    padding: 0 0 40px;
  }

  .homeWelcome {
    h1 {
      display: flex;
      align-items: center;
      gap: 12px;
      margin: 0 0 clamp(18px, 3dvh, 28px);
      font-size: clamp(1.5rem, 1rem + 1.3vw, 2.125rem);
      font-weight: 700;
      line-height: 1.25;
    }

    .homeMark {
      flex: 0 0 36px;
      height: 36px;
      background: currentColor;
      mask-position: center;
      mask-repeat: no-repeat;
      mask-size: 158%;
    }

    .homeComposer {
      display: flex;
      flex-direction: column;
      min-height: 184px;
      padding: 18px 14px 14px;
      border: 1px solid var(--homeLine);
      border-radius: 24px;
      background: color-mix(in srgb, var(--homeSurface) 64%, transparent);
      transition: border-color 150ms ease;

      &:focus-within { border-color: color-mix(in srgb, var(--homeAccent) 62%, var(--homeLine)); }

      .promptInput {
        display: block;
        flex: 1;
        width: 100%;
        min-height: 94px;
        padding: 7px 8px;
        resize: none;
        border: 0;
        outline: 0;
        color: var(--homeText);
        background: transparent;
        font: inherit;
        font-size: 15px;
        line-height: 1.65;
        caret-color: var(--homeAccent);
        &::placeholder { color: var(--homeMuted); }
      }

      .composerAttachments { margin: 4px 8px 10px; }

      .composerToolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px 12px;

        .composerContext, .composerActions {
          display: flex;
          align-items: center;
          gap: 7px;
          min-width: 0;
          max-width: 100%;
        }
        .composerActions { margin-inline-start: auto; }

        .attachmentButton, .workspaceButton, .sendButton {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-height: 36px;
          border: 0;
          color: var(--homeMuted);
          background: transparent;
          svg { flex-shrink: 0; }
        }
        .attachmentButton, .sendButton {
          flex: 0 0 38px;
          width: 38px;
          height: 38px;
          padding: 0;
          border-radius: 50%;
        }
        .attachmentButton {
          background: color-mix(in srgb, var(--homeRaised) 84%, transparent);
          &:hover:not(:disabled) { color: var(--homeText); background: var(--homeRaised); }
        }
        .workspaceButton {
          gap: 6px;
          min-width: 0;
          padding: 0 8px;
          border-radius: 8px;
          font-size: 13px;
          &:hover:not(:disabled) { color: var(--homeText); background: var(--homeRaised); }
          span { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        }
        .sendButton {
          color: var(--el-color-primary-contrast);
          background: var(--homeAccent);
          &:hover:not(:disabled) { filter: brightness(1.1); }
          &:disabled { opacity: .62; }
        }
      }
    }
  }

  .homeShortcuts {
    margin-top: clamp(28px, 6dvh, 52px);

    h2 { margin: 0 0 14px; font-size: var(--el-font-size-large); font-weight: 650; line-height: 1.35; }
    .shortcutList {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;

      .shortcut {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-height: 38px;
        padding: 7px 12px;
        border: 1px solid var(--homeLine);
        border-radius: 8px;
        color: var(--homeText);
        background: color-mix(in srgb, var(--homeSurface) 65%, transparent);
        font-size: 13px;
        &:hover:not(:disabled) { background: var(--homeRaised); border-color: var(--homeAccent); }
        svg { flex-shrink: 0; }
        .shortcutIcon { color: var(--homeAccent); }
      }
    }
  }
}
</style>
