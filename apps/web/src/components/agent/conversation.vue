<template>
  <div class="agentConversation">
    <div class="messageViewport t-chat t-chat--normal">
      <div ref="messageList" class="messageList t-chat__list" role="region" aria-label="对话消息" tabindex="0">
        <section v-if="!messages.length && !disabled" class="welcomeMessage" aria-label="开始新对话">
          <div class="welcomeHeading">
            <img class="welcomeIcon" :src="logoUrl" alt="" />
            <div><h3>你好，我是零幕助手</h3><p>从一个想法开始</p></div>
          </div>
          <p class="welcomeDescription">聊聊你的故事、画面或镜头，让我们一起把想法落到画布上。</p>
          <div class="welcomeSuggestions">
            <button v-for="suggestion in welcomeSuggestions" :key="suggestion.label" type="button" :disabled="locked" @click="appendPrompt(suggestion.prompt)">
              <span class="suggestionIcon" aria-hidden="true"><component :is="suggestion.icon" :size="19" :strokeWidth="1.6" /></span>
              <span class="suggestionBody"><strong>{{ suggestion.label }}</strong><small>{{ suggestion.description }}</small></span>
              <icon-arrow-up-right class="suggestionArrow" :size="16" aria-hidden="true" />
            </button>
          </div>
          <p class="welcomeHint">点击填入提示，或直接输入并添加参考素材。</p>
        </section>
        <div class="messageSpace" :style="{ height: `${messageVirtualizer.getTotalSize()}px` }">
          <div
            v-for="{ item, row } in visibleMessages"
            :key="item.id"
            :ref="measureMessage"
            :data-index="row.index"
            :data-message-id="item.id"
            class="messageRow"
            :style="{ transform: `translateY(${row.start}px)` }"
            :class="{ userMessage: item.role === 'user', editingMessage: editingId === item.id }">
            <chatBubble :role="item.role" :textLoading="!!item.streaming && !compacting && !item.parts?.some(part => part.type === 'tool' || part.content)">
              <template #content>
                <div class="messageContent">
                  <div v-if="item.report" class="reportHeader"><icon-users-group :size="14" />{{ item.report.name }} 上报</div>
                  <template v-for="part in item.parts" :key="part.id">
                    <chat-reasoning v-if="part.type === 'thinking' && part.content" class="messageReasoning" :collapsed="part.collapsed ?? true" expandIconPlacement="left" @update:collapsed="part.collapsed = $event">
                      <template #header>
                        <span class="reasoningHeader">
                          <icon-atom :size="14" />
                          <span>思考</span>
                          <span v-if="part.duration !== undefined" class="thinkingDuration">{{ part.duration.toFixed(1) }} 秒</span>
                        </span>
                      </template>
                      <messageMarkdown v-if="!(part.collapsed ?? true)" :content="part.content" :streaming="!!item.streaming" :directory="directory" />
                    </chat-reasoning>
                    <toolMessage v-else-if="part.type === 'tool'" v-model:collapsed="part.collapsed" :tool="part.tool" :directory="directory" @copy="copyMessage" />
                    <messageMarkdown v-else-if="part.type === 'text' && part.content" :content="part.content" :streaming="!!item.streaming" :directory="directory" />
                  </template>
                  <attachmentList v-if="item.attachments?.length" :attachments="item.attachments" :directory="directory" />
                  <div v-if="item.role === 'user'" class="messageText"><mentionContent :content="item.content" :mentions="item.mentions" :directory="directory" /></div>
                  <div v-if="item.error" class="messageError" role="alert">{{ item.error }}</div>
                </div>
              </template>
            </chatBubble>
            <div v-if="!item.streaming" class="messageActions">
              <template v-if="editingId === item.id">
                <el-button text size="small" :disabled="busy || deletingId !== undefined" @click="cancelEdit"><icon-x :size="14" />取消</el-button>
                <span class="editingHint">正在下方编辑</span>
              </template>
              <template v-else>
                <el-button v-if="item.content" class="messageAction" text circle aria-label="复制消息" title="复制消息" @click="copyMessage(mentionPlainText(item.content, item.mentions))"><icon-copy :size="14" /></el-button>
                <el-button v-if="item.role === 'user' && item.entryId" class="messageAction" text circle :disabled="locked || busy || remoteRunning" aria-label="编辑消息" title="编辑消息" @click="editMessage(item)"><icon-pencil :size="14" :strokeWidth="1.6" /></el-button>
                <el-button v-if="!item.report && (item.role === 'user' ? item.entryId : item.replyTo && item.content)" class="messageAction" text circle :disabled="locked || busy || remoteRunning || !!editingId" aria-label="从此消息分支" title="从此消息分支"
                  @click="emit('branch', item.role === 'user' ? { entryId: item.entryId } : { replyTo: item.replyTo })"><icon-git-branch :size="14" :strokeWidth="1.6" /></el-button>
                <el-button v-if="item.role === 'assistant' && !item.report && item === lastAssistant" class="messageAction" text circle :disabled="locked || busy || remoteRunning || !!editingId" aria-label="重新生成回复" title="重新生成" @click="retryMessage(item)"><icon-restore :size="14" :strokeWidth="1.6" /></el-button>
                <el-button v-if="!item.report && (item.entryId || item.replyTo || item.error)" class="messageAction deleteAction" text circle :disabled="locked || busy || remoteRunning || !!editingId" aria-label="删除消息" title="删除消息" @click="deleteMessage(item)"><icon-trash :size="14" :strokeWidth="1.6" /></el-button>
              </template>
            </div>
          </div>
        </div>
      </div>
      <el-button v-if="messages.length && !atLatestMessage" class="scrollBottom" circle aria-label="回到最新消息" title="回到最新消息" @click="messageVirtualizer.scrollToEnd()"><icon-arrow-down :size="18" /></el-button>
    </div>
    <div v-if="compacting" class="compactionStatus" role="status">
      <el-icon class="is-loading" aria-hidden="true"><icon-loader-2 :size="14" /></el-icon>
      <span>正在压缩上下文…</span>
    </div>
    <goalBar v-if="goal && goal.status !== 'completed'" :goal="goal" :busy="busy || remoteRunning" :disabled="disabled || changingGoal || planMode" @command="applyGoal" />
    <div v-if="queuedMessages.length || canQueue" class="queueBar">
      <ul v-if="queuedMessages.length" aria-label="待处理消息">
        <li v-for="message in queuedMessages" :key="message.id"><small>{{ message.mode === "steer" ? "引导" : "排队" }}</small><span :title="message.content">{{ message.content }}</span></li>
      </ul>
      <div v-if="canQueue" class="queueActions">
        <el-button text size="small" :disabled="locked || queueSending" title="在当前回复中补充方向" @click="sendQueued('steer')">引导</el-button>
        <el-button text size="small" :disabled="locked || queueSending" title="在当前回复结束后发送" @click="sendQueued('followUp')">排队发送</el-button>
      </div>
    </div>
    <div class="messageInput" :class="{ attachmentDragging }" @dragenter.capture="handleAttachmentDragEnter" @dragover.capture="handleAttachmentDragOver" @dragleave.capture="handleAttachmentDragLeave" @drop.capture="handleAttachmentDrop">
      <div v-if="editingId" class="editingBanner"><span>编辑消息</span><el-button text size="small" :disabled="busy" @click="cancelEdit">取消</el-button></div>
      <div
        class="senderResizeHandle"
        role="separator"
        aria-orientation="horizontal"
        aria-label="调整输入框高度"
        aria-valuemin="44"
        :aria-valuemax="senderMaxHeight"
        :aria-valuenow="senderHeight"
        tabindex="0"
        title="拖动调整输入框高度"
        @focus="senderHeight = sender?.chatElement.rollBox.clientHeight ?? 44"
        @pointerdown="startSenderResize"
        @pointermove="moveSenderResize"
        @pointerup="stopSenderResize"
        @pointercancel="stopSenderResize"
        @lostpointercapture="stopSenderResize"
        @keydown.up.prevent="setSenderHeight((sender?.chatElement.rollBox.clientHeight ?? 44) + 16)"
        @keydown.down.prevent="setSenderHeight((sender?.chatElement.rollBox.clientHeight ?? 44) - 16)" />
      <attachmentList v-if="draftAttachments.length" class="draftAttachments" :attachments="draftAttachments" :directory="directory" removable restorable :disabled="locked" @remove="draftAttachments.splice($event, 1)" @restore="restoreTextAttachment" />
      <div class="senderInput">
        <div ref="senderElement" class="senderEditor" @keydown.capture="handleSenderKeydown" @pointerdown="voiceInput.beginHold"></div>
        <div v-if="voiceActive" class="voiceStatus" role="status">
          <icon-microphone :size="19" />
          <span>{{ voiceTranscript || (voicePhase === 'starting' ? '正在打开麦克风…' : voicePhase === 'stopping' ? '正在识别语音…' : '正在录音…') }}</span>
          <small v-if="voicePhase === 'listening'">{{ voiceHolding ? '松开完成' : '再次点击麦克风完成' }}</small>
        </div>
      </div>
      <teleport v-for="target in draftMentionTargets" :key="target.key" :to="target.element"><mentionThumbnail v-bind="mentionThumbnailProps(target.mention)" :directory="directory"><icon-photo :size="14" /></mentionThumbnail></teleport>
      <mentionContent ref="draftMentionPreview" :mentions="draftMentions" :directory="directory" removable @remove="removeDraftMention" />
      <div class="senderActions">
        <modelPopover ref="modelControl" v-model="selectedModel" :legacySelection="legacySelection" syncModelSelection agentLayout :active="active" :disabled="disabled || preparingHomeDraft" @openSettings="openModelSettings?.()" />
        <el-button v-if="planMode" class="planButton" text size="small" :loading="changingPlan" :disabled="locked || remoteRunning || !!editingId" title="退出计划模式（/plan off）" aria-label="退出计划模式" @click="changePlanMode(false)">计划<icon-x :size="12" aria-hidden="true" /></el-button>
        <input ref="attachmentInput" type="file" accept="image/*,video/*,text/plain,.txt" multiple hidden @change="selectAttachments" />
        <el-button class="composerAction" text circle :disabled="locked || busy" aria-label="添加附件" title="添加图片、视频或文本" @click="attachmentInput?.click()"><icon-paperclip :size="17" /></el-button>
        <mentionMenu ref="mentionMenuRef" :directory="directory" :active="active" :disabled="locked || busy || !directory" :query="mentionQuery" :editor="senderElement" :currentCanvasId="createCanvasContext?.()?.id" @open="captureMentionPosition" @select="insertMentions" @dismiss="mentionQuery = undefined" />
        <skillMenu ref="skillMenuRef" :directory="directory" :active="active" :disabled="locked || busy || !directory" :commandsEnabled="!initialSession?.parentFile && !editingId" :query="skillQuery" :editor="senderElement" @open="mentionMenuRef?.closeMenu()" @select="selectSkill" @command="executeComposerCommand($event, '', true)" @dismiss="skillQuery = undefined" />
        <el-button class="composerAction voiceAction" :class="{ voiceRecording: voiceActive }" text circle :disabled="locked && !voiceActive" :title="voiceSupported ? (voiceActive ? '结束语音输入（Esc 取消）' : '语音输入（也可长按输入框）') : '当前环境不支持语音输入'" :aria-label="voiceActive ? '结束语音输入' : '语音输入'" :aria-pressed="voiceActive" @click="voiceInput.toggle"><icon-microphone :size="17" /></el-button>
        <contextUsagePopover :active="active" :usage="contextUsage" :stats="stats" :contextWindow="selectedModelChoice?.contextWindow" />
        <el-button class="sendButton" type="primary" circle :disabled="!busy && locked" :aria-label="busy ? '停止生成' : editingId ? '重发消息' : '发送消息'" :title="busy ? '停止生成' : editingId ? '重发消息' : '发送消息'" @click="busy ? stopMessage() : submitMessage()">
          <icon-player-stop-filled v-if="busy" :size="14" />
          <icon-arrow-up v-else :size="16" />
        </el-button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import logoUrl from "@toonflow/assets/zeromuIcon.png";
import { locale, t, translate } from "@toonflow/i18n/vue";
import { computed, inject, nextTick, reactive, ref, shallowRef, watch, type ComponentPublicInstance } from "vue";
import { defaultRangeExtractor, observeElementRect, useVirtualizer } from "@tanstack/vue-virtual";
import axios from "axios";
import {
  IconArrowUp, IconArrowDown, IconAtom, IconCopy,
  IconPencil, IconPlayerStopFilled, IconX, IconLoader2,
  IconTrash, IconPhoto, IconUsersGroup, IconRestore, IconArrowUpRight, IconVector,
  IconMovie, IconPaperclip, IconMicrophone, IconGitBranch,
} from "@tabler/icons-vue";
import { ElMessage, ElMessageBox } from "element-plus";
import modelPopover from "@/components/modelPopover.vue";
import mentionMenu from "./mentionMenu.vue";
import skillMenu from "./skillMenu.vue";
import contextUsagePopover from "./contextUsage.vue";
import { useVoiceInput } from "./useVoiceInput";
import mentionContent from "./mentionContent.vue";
import mentionThumbnail from "./mentionThumbnail.vue";
import { mentionName, mentionParts, mentionPlainText, mentionThumbnailProps } from "./mentionText";
import toolMessage from "./toolMessage.vue";
import goalBar from "./goalBar.vue";
import attachmentList from "./attachmentList.vue";
import { appendDraftAttachments } from "./draftAttachments";
import { createPastedTextFile, readTextAttachment } from "./textAttachments";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import confirmDestructiveAction from "@/lib/confirmDestructiveAction";
import { writeClipboardText } from "@/lib/clipboard";
import { modelChoices, agentPreferences } from "@/stores/settings";
import { useWorkspaceStore } from "@/stores/workspace";
import type { AgentAttachment, AgentComposerCommand, AgentConversation, AgentMessage } from "./types";
import type { HomeAgentDraft } from "./homeAgentDraft";
import type { AgentDeliveryMode, AgentEvent, AgentGoal, AgentGoalCommand, AgentGoalRef, AgentMention } from "@toonflow/server/agent/types";
import { createConversationStream, readAgentEvents } from "./replyStream";
import type { CanvasContext } from "@toonflow/tool-canvas/runtime";
import chatBubble from "./chatBubble.vue";
import chatReasoning from "@tdesign-vue-next/chat/es/chat-reasoning";
import messageMarkdown from "@/components/messageMarkdown.vue";
import xSender, { type AnyTagProps } from "x-sender";
import "tdesign-vue-next/es/style/index.css";
import "@tdesign-vue-next/chat/es/style/index.css";
import "x-sender/lib/XSender.css";

const props = defineProps<{ active: boolean; initialSession: AgentConversation | null; sessionFile?: string; disabled: boolean; ensureSession: () => Promise<string>; homeDraft?: HomeAgentDraft }>();
const emit = defineEmits<{ session: [file: string]; sent: [prompt: string]; event: [event: AgentEvent]; homeDraftReady: []; branch: [anchor: { entryId?: string; replyTo?: string }]; automation: [request: { timer: boolean; prompt: string }] }>();
const workspaceStore = useWorkspaceStore();
const directory = workspaceStore.activeDirectory;
const attachmentDirectory = workspaceStore.independentCanvas ? ".agent/attachments" : "assets/chat";
let initialHomeDraft = props.homeDraft;
const preparingHomeDraft = ref(!!initialHomeDraft);
const draftAttachments = ref<AgentAttachment[]>(initialHomeDraft?.attachments.map(item => ({ ...item })) ?? []);
const createCanvasContext = inject<(() => CanvasContext | undefined) | undefined>("canvas", undefined);
const waitForHomeAgentCanvas = inject<() => Promise<void>>("waitForHomeAgentCanvas");
const openModelSettings = inject<(() => void) | undefined>("openModelSettings", undefined);
const messages = ref<AgentMessage[]>((props.initialSession?.messages ?? []).map(message => ({ ...message })));
const stream = createConversationStream(messages, () => agentPreferences.value.streamResponses);
const lastAssistant = computed(() => messages.value.findLast(item => item.role === "assistant" && !item.report));
const remoteRunning = ref(props.initialSession?.running ?? false);
const contextUsage = ref(props.initialSession?.contextUsage);
const stats = ref(props.initialSession?.stats);
const planMode = ref(props.initialSession?.planMode ?? false);
const goal = ref(props.initialSession?.goal ?? null);
const changingGoal = ref(false);
const queue = ref(props.initialSession?.queue);
const queueSending = ref(false);
const changingPlan = ref(false);
const busy = ref(false);
const compacting = ref(false);
const deletingId = ref<string>();
const restoringAttachment = ref(false);
let sender: xSender | undefined;
const canQueue = computed(() => !!queue.value?.runId && !!props.sessionFile && (busy.value || remoteRunning.value) && !planMode.value && !goal.value?.running && !compacting.value);
const queuedMessages = computed(() => !queue.value ? [] : [
  ...queue.value.steering.map(message => ({ ...message, mode: "steer" })),
  ...queue.value.followUp.map(message => ({ ...message, mode: "followUp" })),
]);
const composerUnavailable = computed(() => props.disabled || (busy.value && !canQueue.value) || changingGoal.value || changingPlan.value ||
  deletingId.value !== undefined || restoringAttachment.value || preparingHomeDraft.value);
const voiceInput = useVoiceInput(() => props.active && !composerUnavailable.value, () => !!sender && !sender.chatEditor.isComposition, appendPrompt);
const { active: voiceActive, phase: voicePhase, transcript: voiceTranscript, holding: voiceHolding, supported: voiceSupported } = voiceInput;
const locked = computed(() => composerUnavailable.value || voiceActive.value);
const welcomeSuggestions = [
  { label: "搭建创作画布", description: "把创意串成清晰的节点流程", icon: IconVector, prompt: "帮我搭建一个创作画布，先和我确认需要的节点与流程。" },
  { label: "梳理故事分镜", description: "拆解故事，安排画面与镜头", icon: IconMovie, prompt: "帮我把故事整理成分镜，先和我确认故事内容、时长和画面风格。" },
  { label: "生成图片素材", description: "为角色和场景寻找视觉方向", icon: IconPhoto, prompt: "帮我生成图片素材，先和我确认画面内容、风格和使用的模型。" },
];
const composerCommand = /^[/／、](plan|goal|compact|automations|timer)(?:[ \t]+([\s\S]*))?$/i;
const commandQuery = /^\s*[/／、]([^\s/／、]*)$/;
const editingId = ref<string>();
const draftMentions = ref<AgentMention[]>([]);
const draftMentionTargets = shallowRef<{ key: symbol; element: HTMLElement; mention: AgentMention }[]>([]);
const draftMentionPreview = ref<InstanceType<typeof mentionContent>>();
let editDraft: { model: AnyTagProps[][]; mentions: AgentMention[]; attachments: AgentAttachment[] } | undefined;
const messageList = ref<HTMLDivElement>();
const atLatestMessage = ref(true);
let messageListInitialized = false;
let messageScrollOffset = 0;
const messageKeys = computed(() => messages.value.map(item => item.id));
const retainedMessages = computed(() => messages.value.flatMap((item, index) => item.streaming || item.id === editingId.value ? [index] : []));
const messageVirtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>(computed(() => {
  const keys = messageKeys.value;
  const retained = retainedMessages.value;
  return {
    count: keys.length,
    getScrollElement: () => messageList.value ?? null,
    getItemKey: (index: number) => keys[index]!,
    estimateSize: () => 240,
    overscan: 3,
    paddingStart: 12,
    anchorTo: "end" as const,
    followOnAppend: true,
    scrollEndThreshold: 48,
    useAnimationFrameWithResizeObserver: true,
    useCachedMeasurements: !props.active,
    // ACT: v-show 隐藏时保留视口与行高，避免零尺寸清空正在输入的工具表单。
    observeElementRect: (instance, onChange) => observeElementRect(instance, rect => { if (rect.height) onChange(rect); }),
    rangeExtractor: range => [...new Set([...defaultRangeExtractor(range), ...retained])].sort((left, right) => left - right),
    onChange(instance) {
      if (!messageListInitialized || !props.active || !messageList.value?.clientHeight) return;
      atLatestMessage.value = instance.isAtEnd();
      messageScrollOffset = instance.scrollOffset ?? 0;
    },
  };
}));
const visibleMessages = computed(() => messageVirtualizer.value.getVirtualItems().map(row => ({ row, item: messages.value[row.index]! })));

function measureMessage(element: Element | ComponentPublicInstance | null) {
  messageVirtualizer.value.measureElement(element instanceof HTMLDivElement ? element : null);
}

watch([() => props.active, messageList], async ([active, element]) => {
  if (!active || !element) return;
  await nextTick();
  if (!props.active) return;
  if (!messageListInitialized || atLatestMessage.value) messageVirtualizer.value.scrollToEnd();
  else messageVirtualizer.value.scrollToOffset(messageScrollOffset);
  messageListInitialized = true;
}, { immediate: true, flush: "post" });
watch(locale, () => {
  if (!sender) return;
  sender.updateConfig({ placeholder: senderPlaceholder() });
  sender.chatElement.richText.setAttribute("aria-label", translate("消息"));
  for (const line of sender.chatEditor.NODES) for (const tag of line.children) {
    if (tag.type === "Mention") tag.$el.setAttribute("aria-label", t`预览 ${tag.name}`);
  }
});
let controller: AbortController | undefined;
const senderElement = ref<HTMLElement>();
const attachmentInput = ref<HTMLInputElement>();
const attachmentDragging = ref(false);
let attachmentDragDepth = 0;
const skillMenuRef = ref<InstanceType<typeof skillMenu>>();
const skillQuery = ref<string>();
const mentionMenuRef = ref<InstanceType<typeof mentionMenu>>();
const mentionQuery = ref<string>();
let mentionPosition: { node: ReturnType<xSender["getCurrentNode"]>; remove: number } | undefined;
let insertingMentions = false;
const senderHeight = ref(44);
const senderMaxHeight = ref(Math.max(44, window.innerHeight / 2));
let senderResize: { pointerId: number; y: number; height: number } | undefined;
const legacySelection = initialHomeDraft ?? {
  model: props.initialSession?.providerId && props.initialSession.modelId ? JSON.stringify([props.initialSession.providerId, props.initialSession.modelId]) : "",
  reasoningEffort: props.initialSession?.thinkingLevel,
};
const selectedModel = ref(legacySelection.model);
const modelControl = ref<InstanceType<typeof modelPopover>>();
const selectedModelChoice = computed(() => modelChoices.value.find(item => item.value === selectedModel.value));
watch([locked, () => props.active], ([locked, active]) => {
  if (!active || locked) {
    sender?.disable();
    clearAttachmentDrag();
  }
  else sender?.enable();
});
watch(planMode, () => sender?.updateConfig({ placeholder: senderPlaceholder() }));

function senderPlaceholder() {
  return translate(planMode.value ? "描述任务以生成计划…" : "描述创作目标，或让我继续操作画布");
}

function applyEvent(event: AgentEvent) {
  switch (event.type) {
    case "subAgent":
    case "subAgentEvent": emit("event", event); break;
    case "report":
      if (event.parentFile !== props.sessionFile) { emit("event", event); break; }
      if (!messages.value.some(message => message.id === event.id)) messages.value.push({
        id: event.id, role: "assistant", content: event.content,
        parts: [{ id: event.id, type: "text", content: event.content }], report: { file: event.file, name: event.name },
      });
      break;
    case "compaction": compacting.value = event.active; break;
    case "thinkingLevelFallback": ElMessage.warning(event.message); break;
    case "session": emit("session", event.file); break;
    case "plan": planMode.value = event.active; break;
    case "goal": goal.value = event.goal; break;
    case "queue": queue.value = event.queue; break;
    case "stats":
      stats.value = event.stats;
      contextUsage.value = event.contextUsage;
      break;
    default: stream.receive(event);
  }
}

function receiveEvent(event: AgentEvent) {
  if (event.type === "done" || event.type === "error") {
    remoteRunning.value = false;
    compacting.value = false;
    queue.value = undefined;
  } else if (["userMessage", "text", "thinking", "tool"].includes(event.type)) remoteRunning.value = true;
  applyEvent(event);
}

function refreshSession(session: AgentConversation) {
  if (session.file !== props.sessionFile || busy.value || editingId.value || voiceActive.value || changingPlan.value || changingGoal.value ||
      deletingId.value !== undefined || restoringAttachment.value || preparingHomeDraft.value) return false;
  stream.finish();
  messages.value = session.messages.map(message => ({ ...message }));
  stats.value = session.stats;
  contextUsage.value = session.contextUsage;
  planMode.value = session.planMode ?? false;
  goal.value = session.goal ?? null;
  queue.value = session.queue;
  remoteRunning.value = session.running ?? false;
  atLatestMessage.value = true;
  void nextTick(() => { if (props.active) messageVirtualizer.value.scrollToEnd(); });
  return true;
}

defineExpose({ receiveEvent, refreshSession });

function getDraftContent() {
  if (!sender) return "";
  const editor = sender.chatElement.richText;
  const lines = sender.chatEditor.NODES;
  if (lines.length <= 1 && editor.childElementCount <= 1 && !lines[0]?.children.some(tag => tag.type !== "Write")) {
    return (editor.textContent ?? "").replace(/[\ufeff\u200b]/g, "");
  }
  return lines.map(line => line.children.map(tag => {
    if (tag.type === "Mention") return `{{mention:${tag.id}}}`;
    return tag.$el.textContent ?? "";
  }).join("")).join("\n").replace(/[\ufeff\u200b]/g, "");
}

function captureMentionPosition() {
  skillMenuRef.value?.closeMenu();
  const node = sender?.getCurrentNode();
  mentionPosition = node?.instance?.$el.isConnected ? { node: { ...node }, remove: mentionQuery.value === undefined ? 0 : mentionQuery.value.length + 1 } : undefined;
}

function updateMentionQuery() {
  if (!sender || insertingMentions || sender.chatEditor.isComposition || !sender.chatElement.richText.contains(sender.getSelection().anchorNode)) return;
  const current = sender.getCurrentNode();
  const before = current?.instance?.type === "Write" ? current.instance.text.slice(0, current.offset) : "";
  mentionQuery.value = /(?:^|[^\w@])@([^\s@]*)$/.exec(before)?.[1];
  if (mentionQuery.value !== undefined) captureMentionPosition();
}

function updateSkillQuery() {
  if (!sender?.chatEditor.isComposition) skillQuery.value = commandQuery.exec(getDraftContent())?.[1];
}

function handleSenderKeydown(event: KeyboardEvent) {
  const id = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-agent-mention]")?.dataset.agentMention : undefined;
  if (id && ["Enter", " "].includes(event.key)) {
    event.preventDefault();
    event.stopPropagation();
    draftMentionPreview.value?.preview(id);
    return;
  }
  if (mentionMenuRef.value?.handleKeydown(event)) return;
  skillMenuRef.value?.handleKeydown(event);
}

async function insertMentions(mentions: AgentMention[]) {
  const instance = sender;
  if (!instance || locked.value || !props.active) return;
  const currentIds = new Set(instance.getTagData().mention.map(item => item.id));
  if (currentIds.size + mentions.length > 20) return ElMessage.warning("每条消息最多提及 20 个输出或素材");
  insertingMentions = true;
  try {
    if (mentionPosition?.node.instance.$el.isConnected) mentionPosition.node.instance.focus(mentionPosition.node.offset);
    else instance.focus("last");
    if (mentionPosition?.remove) await instance.backspace(-mentionPosition.remove);
    for (const mention of mentions) {
      if (sender !== instance || !props.active) break;
      draftMentions.value.push(mention);
      await instance.setMention({ id: mention.id, name: mentionName(mention) });
    }
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "添加提及失败");
  } finally {
    mentionQuery.value = undefined;
    mentionPosition = undefined;
    insertingMentions = false;
  }
}

async function removeDraftMention(id: string) {
  if (!locked.value) await sender?.removeMention([id]);
}

async function selectSkill(name: string) {
  const instance = sender;
  if (!instance || locked.value || !props.active) return;
  const model = instance.getModel();
  const first = model[0]?.[0];
  if (first?.type === "Write") first.text = `/skill:${name} ${first.text.replace(skillQuery.value !== undefined ? /^\s*[/／、]\S*/ : /^\s*\/skill:\S+(?:\s+|$)/, "")}`;
  if (!model.length) model.push([]);
  if (first?.type !== "Write") model[0]!.unshift({ type: "Write", text: `/skill:${name} ` });
  skillQuery.value = undefined;
  mentionMenuRef.value?.closeMenu();
  try {
    await instance.reset({ clearHistory: false, chatNode: model });
    if (sender === instance) instance.focus("last");
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "插入技能指令失败");
  }
}

function submitMessage() {
  if (canQueue.value) return sendQueued("followUp");
  if (!editingId.value && !draftAttachments.value.length) {
    const match = composerCommand.exec(getDraftContent().trim());
    if (match) return executeComposerCommand(match[1]!.toLowerCase() as AgentComposerCommand, match[2]?.trim() ?? "", false);
  }
  return sendMessage(editingId.value ? messages.value.find(item => item.id === editingId.value) : undefined);
}

async function executeComposerCommand(name: AgentComposerCommand, argument: string, fromMenu: boolean) {
  const instance = sender;
  if (!instance || locked.value || !props.active || editingId.value) return;
  if (props.initialSession?.parentFile) return ElMessage.info("该命令仅在主对话中可用");
  const draft = getDraftContent().trim();
  if (name === "plan") {
    const value = argument.toLowerCase();
    if (!await changePlanMode(value ? value !== "off" : !planMode.value)) return;
    if (value && value !== "on" && value !== "off") {
      await nextTick();
      void sendMessage(undefined, { actionPrompt: argument });
    }
  } else if (name === "goal") {
    if (!await executeGoalCommand(argument, fromMenu)) return;
  } else if (name === "compact") {
    if (!await compactConversation(argument)) return;
  }
  else emit("automation", { timer: name === "timer", prompt: argument });
  if (sender === instance && (!fromMenu || commandQuery.test(draft)) && getDraftContent().trim() === draft) await instance.reset({ clearHistory: false });
}

async function compactConversation(instructions: string) {
  const model = selectedModelChoice.value;
  const picker = modelControl.value;
  if (busy.value || remoteRunning.value || !picker) return false;
  if (!directory || !model || !props.sessionFile || !messages.value.length) {
    ElMessage.info("请先选择模型并打开有历史消息的对话");
    return false;
  }
  const requestController = new AbortController();
  controller = requestController;
  busy.value = true;
  compacting.value = true;
  try {
    const thinkingLevel = await picker.getThinkingLevel(model, requestController.signal);
    const response = await fetch("/api/agent", {
      method: "POST", headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ directory, prompt: "", providerId: model.providerId, modelId: model.modelId, thinkingLevel, sessionFile: props.sessionFile, compact: instructions }),
      signal: requestController.signal,
    });
    for await (const event of readAgentEvents(response, requestController.signal)) applyEvent(event);
    ElMessage.success("上下文已压缩");
    return true;
  } catch (error) {
    if (!requestController.signal.aborted) ElMessage.error(error instanceof Error ? error.message : "压缩失败");
    return false;
  } finally {
    busy.value = false;
    compacting.value = false;
    queue.value = undefined;
    controller = undefined;
  }
}

async function executeGoalCommand(argument: string, fromMenu: boolean) {
  const current = goal.value;
  const reference = current ? { id: current.id, revision: current.revision } : undefined;
  const action = argument.toLowerCase();
  if (action === "pause" || action === "resume" || action === "clear") {
    if (!reference) return ElMessage.info("当前对话没有目标");
    return applyGoal({ ...reference, action });
  }
  if (action.startsWith("edit ") && reference) return applyGoal({ ...reference, action: "edit", objective: argument.slice(5).trim() });
  if (!argument && current && !fromMenu) return ElMessage.info(current.objective);
  if (!argument) {
    try {
      const { value } = await ElMessageBox.prompt("描述要由 Agent 持续推进的创作目标", "设定目标", {
        inputType: "textarea", confirmButtonText: "保存并启动", cancelButtonText: "取消",
        inputValidator: value => !!value?.trim() && value.trim().length <= 8000 || "请填写 1–8000 个字符",
      });
      argument = value.trim();
    } catch { return false; }
    if (!props.active) return false;
  }
  return applyGoal({ action: "create", objective: argument });
}

async function applyGoal(command: AgentGoalCommand) {
  if (!directory || changingGoal.value || planMode.value || props.initialSession?.parentFile || !props.active) return false;
  const starts = command.action === "create" || command.action === "resume";
  if (starts && (busy.value || remoteRunning.value)) return false;
  const model = selectedModelChoice.value;
  if (command.action === "resume" && !model) { openModelSettings?.(); return false; }
  changingGoal.value = true;
  let next: AgentGoal | null;
  try {
    const sessionFile = props.sessionFile ?? await props.ensureSession();
    const { data } = await axios.post<{ code: number; data: AgentGoal | null; message?: string }>("/api/agent/goal", {
      directory, sessionFile, command,
    }, { headers: { "x-toonflow-workspace": "1" } });
    if (data.code !== 200) throw new Error(data.message || "目标更新失败");
    next = data.data;
    if (!next || !goal.value || goal.value.id !== next.id || goal.value.revision <= next.revision) goal.value = next;
  } catch (error) {
    ElMessage.error(axios.isAxiosError(error) ? error.response?.data?.message || "目标更新失败" : error instanceof Error ? error.message : "目标更新失败");
    return false;
  } finally {
    changingGoal.value = false;
  }
  if (starts && next) {
    if (!model) ElMessage.info("目标已保存，选择模型后可以启动");
    else {
      await nextTick();
      if (props.active) void sendMessage(undefined, { actionPrompt: next.objective, goalStart: { id: next.id, revision: next.revision } });
    }
  }
  return true;
}

async function sendQueued(mode: AgentDeliveryMode) {
  const instance = sender;
  const model = selectedModelChoice.value;
  const prompt = getDraftContent().trim();
  const runId = queue.value?.runId;
  if (!canQueue.value || !instance || !model || !directory || !props.sessionFile || !runId || !prompt || queueSending.value) return;
  if (draftAttachments.value.length || draftMentions.value.length || composerCommand.test(prompt)) {
    return ElMessage.info("请在当前回复结束后发送附件、提及或命令");
  }
  queueSending.value = true;
  try {
    const sendController = new AbortController();
    const response = await fetch("/api/agent", {
      method: "POST", headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ directory, prompt, providerId: model.providerId, modelId: model.modelId, sessionFile: props.sessionFile, delivery: { mode, runId } }),
      signal: sendController.signal,
    });
    let accepted = false;
    for await (const event of readAgentEvents(response, sendController.signal)) accepted ||= event.type === "accepted";
    if (!accepted) throw new Error("未收到入队确认");
    if (sender === instance && !draftAttachments.value.length && !draftMentions.value.length && getDraftContent().trim() === prompt) await instance.reset({ clearHistory: false });
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "排队发送失败");
  } finally {
    queueSending.value = false;
  }
}

async function changePlanMode(active: boolean) {
  if (locked.value || remoteRunning.value || editingId.value || props.initialSession?.parentFile) return false;
  if (planMode.value === active) return true;
  if (!directory) return false;
  changingPlan.value = true;
  try {
    const sessionFile = props.sessionFile ?? await props.ensureSession();
    const { data } = await axios.post<{ code: number; data: { planMode: boolean }; message?: string }>("/api/agent/plan", {
      directory, sessionFile, active,
    }, { headers: { "x-toonflow-workspace": "1" } });
    if (data.code !== 200 || typeof data.data?.planMode !== "boolean") throw new Error(data.message || "无法切换计划模式");
    planMode.value = data.data.planMode;
    return true;
  } catch (error) {
    const responseMessage = axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : undefined;
    ElMessage.error(responseMessage || (error instanceof Error ? error.message : "无法切换计划模式"));
    return false;
  } finally {
    changingPlan.value = false;
  }
}

function plainTextNodes(text: string): AnyTagProps[][] {
  return text.replaceAll("\r\n", "\n").split("\n").map(line => [{ type: "Write", text: line }]);
}

async function appendPrompt(text: string) {
  const instance = sender;
  if (!instance || !props.active || locked.value) return;
  instance.enable();
  instance.focus("last");
  try {
    await instance.setText(`${instance.isEmpty(false) ? "" : "\n"}${text}`);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "无法填入提示");
  }
}

async function prepareHomeDraft(instance: xSender, draft: HomeAgentDraft) {
  try {
    await instance.reset({ chatNode: plainTextNodes(draft.text) });
  } catch {
    if (sender === instance) {
      preparingHomeDraft.value = false;
      ElMessage.error("无法载入创作指令，返回首页后可以重试");
    }
    return;
  }
  const canvasReady = await (waitForHomeAgentCanvas?.().then(() => true, () => false) ?? true);
  if (sender !== instance || workspaceStore.activeDirectory !== directory) return;
  preparingHomeDraft.value = false;
  emit("homeDraftReady");
  if (!props.active) return;
  if (!canvasReady) {
    ElMessage.warning("画布尚未就绪，创作指令已保留，可稍后发送");
    return;
  }
  await sendMessage(undefined, { homeDraft: draft });
}

async function copyMessage(content: string) {
  try {
    await writeClipboardText(content);
    ElMessage.success("已复制");
  } catch {
    ElMessage.error("复制失败，请重试");
  }
}

async function retryMessage(item: AgentMessage) {
  if (locked.value || remoteRunning.value || editingId.value || !sender) return;
  const index = messages.value.indexOf(item);
  const source = messages.value.slice(0, index).findLast(message => message.role === "user" && (!item.replyTo || message.entryId === item.replyTo));
  if (!source) return ElMessage.warning("找不到对应的提问，请重新输入");
  editDraft = { model: sender.getModel(), mentions: [...draftMentions.value], attachments: [...draftAttachments.value] };
  await sendMessage(source);
}

async function editMessage(item: AgentMessage) {
  const instance = sender;
  if (!instance || locked.value || remoteRunning.value || !item.entryId || item.role !== "user") return;
  if (!editingId.value) editDraft = { model: instance.getModel(), mentions: [...draftMentions.value], attachments: [...draftAttachments.value] };
  editingId.value = item.id;
  draftMentions.value = [...item.mentions ?? []];
  draftAttachments.value = [...item.attachments ?? []];
  mentionMenuRef.value?.closeMenu();
  const model: AnyTagProps[][] = item.content.split("\n").map(line => mentionParts(line, item.mentions).map(part => part.mention
    ? { type: "Mention", id: part.mention.id, name: mentionName(part.mention) } : { type: "Write", text: part.text }));
  await instance.reset({ chatNode: model });
  if (sender === instance) instance.focus("last");
}

async function restoreEditingDraft() {
  const draft = editDraft;
  editDraft = undefined;
  editingId.value = undefined;
  draftMentions.value = draft?.mentions ?? [];
  draftAttachments.value = draft?.attachments ?? [];
  await sender?.reset({ chatNode: draft?.model });
}

async function cancelEdit() {
  if (busy.value || deletingId.value !== undefined) return;
  await restoreEditingDraft();
}

async function deleteMessage(item: AgentMessage) {
  if (locked.value || remoteRunning.value || editingId.value || item.streaming || item.report) return;
  deletingId.value = item.id;
  try {
    if (!await confirmDestructiveAction("删除消息", "此操作会从当前对话中移除这条消息。", "删除消息")) return;
    if (remoteRunning.value || !props.active) return;
    if (item.entryId || item.replyTo) {
      if (!directory || !props.sessionFile) throw new Error("请重新打开对话后再删除");
      const { data } = await axios.delete<{ code: number; data: AgentConversation; message?: string }>("/api/agent/message", {
        data: {
          directory, sessionFile: props.sessionFile,
          ...(item.replyTo ? { replyTo: item.replyTo } : { entryIds: [item.entryId!] }),
        },
        headers: { "x-toonflow-workspace": "1" },
      });
      if (data.code !== 200) throw new Error(data.message || "删除消息失败");
      stats.value = data.data.stats;
      contextUsage.value = data.data.contextUsage;
    }
    messages.value = messages.value.filter(message => message.id !== item.id &&
      !(item.replyTo && message.role === "assistant" && !message.report && message.replyTo === item.replyTo));
  } catch (error) {
    const message = axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message : undefined;
    ElMessage.error(message || (error instanceof Error ? error.message : "删除消息失败"));
  } finally {
    deletingId.value = undefined;
  }
}

function setSenderHeight(height: number) {
  if (!sender) return;
  senderMaxHeight.value = Math.max(44, window.innerHeight / 2);
  senderHeight.value = Math.max(44, Math.min(senderMaxHeight.value, Math.round(height)));
  sender.chatElement.rollBox.style.height = `${senderHeight.value}px`;
}

function startSenderResize(event: PointerEvent) {
  if (event.button !== 0 || senderResize || !sender) return;
  event.preventDefault();
  senderResize = { pointerId: event.pointerId, y: event.clientY, height: sender.chatElement.rollBox.getBoundingClientRect().height };
  senderHeight.value = senderResize.height;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function moveSenderResize(event: PointerEvent) {
  if (senderResize?.pointerId !== event.pointerId) return;
  setSenderHeight(senderResize.height + senderResize.y - event.clientY);
}

function stopSenderResize(event: PointerEvent) {
  if (senderResize?.pointerId === event.pointerId) senderResize = undefined;
}

function stopMessage() {
  if (goal.value?.running) return applyGoal({ action: "pause", id: goal.value.id, revision: goal.value.revision });
  controller?.abort();
}

async function uploadAttachments(attachments: AgentAttachment[], directory: string, signal: AbortSignal) {
  if (!attachments.some(item => item.file)) return;
  const files = useWorkspaceFiles(directory);
  for (const path of [attachmentDirectory.split("/")[0]!, attachmentDirectory]) {
    await files.mkdir(path, signal).catch(error => {
      if (error?.response?.data?.data?.code !== "EEXIST") throw error;
    });
    signal.throwIfAborted();
  }
  for (const attachment of attachments) {
    if (!attachment.file) continue;
    const extension = attachment.name.match(/\.[a-zA-Z0-9]{1,10}$/)?.[0].toLowerCase() ?? "";
    const path = `${attachmentDirectory}/${crypto.randomUUID()}${extension}`;
    await files.write(path, attachment.file, true, signal);
    attachment.path = path;
    attachment.file = undefined;
    signal.throwIfAborted();
  }
}

async function sendCanvasResult(event: Extract<AgentEvent, { type: "canvasCall" }>, canvasContext: CanvasContext | undefined, signal: AbortSignal) {
  let body: string;
  try {
    if (!canvasContext) throw new Error("当前页面没有激活的画布");
    const result = await canvasContext.call(event, signal);
    body = JSON.stringify({ directory, callId: event.callId, result: result ?? null });
  } catch (error) {
    body = JSON.stringify({ directory, callId: event.callId, error: (error instanceof Error && error.message ? error.message : translate("画布操作失败")).slice(0, 8000) });
  }
  const cancelled = signal.aborted;
  if (cancelled) body = JSON.stringify({ directory, callId: event.callId, error: translate("画布操作已取消") });
  const response = await fetch("/api/agent/canvasResult", {
    method: "POST",
    headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-toonflow-workspace": "1" },
    body,
    keepalive: cancelled,
    signal: cancelled ? AbortSignal.timeout(5000) : signal,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.message || "画布操作结果回传失败");
  }
}

async function sendMessage(source?: AgentMessage, { homeDraft, actionPrompt, goalStart }: { homeDraft?: HomeAgentDraft; actionPrompt?: string; goalStart?: AgentGoalRef } = {}) {
  const instance = sender;
  const editing = source && editingId.value === source.id;
  const prompt = (actionPrompt ?? (source && !editing ? source.content : getDraftContent())).trim();
  const attachments = reactive((actionPrompt ? [] : source && !editing ? source.attachments ?? [] : draftAttachments.value).map(item => ({ ...item })));
  const mentionedIds = actionPrompt ? [] : source && !editing ? (source.mentions ?? []).filter(mention => prompt.includes(`{{mention:${mention.id}}}`)).map(mention => mention.id)
    : instance?.getTagData().mention.map(mention => mention.id) ?? [];
  const references = source && !editing ? source.mentions ?? [] : draftMentions.value;
  const mentions = references.filter(mention => mentionedIds.includes(mention.id)).map(mention => ({ ...mention }));
  if (mentionedIds.some(id => !mentions.some(mention => mention.id === id))) return ElMessage.warning("存在无法读取的提及，请删除后重新选择");
  if (!source && editingId.value !== undefined) return;
  const resendIndex = source ? messages.value.findIndex(item => item.id === source.id) : -1;
  if (source && (source.role !== "user" || resendIndex < 0)) return;
  const resendFrom = source ? source.entryId ?? messages.value.slice(resendIndex + 1).find(item => item.role === "user" && item.entryId)?.entryId : undefined;
  if (locked.value || busy.value || !instance || (!prompt && !attachments.length)) return;
  const model = homeDraft ? modelChoices.value.find(item => item.value === homeDraft.model) : selectedModelChoice.value;
  if (!directory) return ElMessage.warning("请先选择工作空间");
  if (homeDraft && !model) return ElMessage.warning("草稿中选择的模型已不可用，请重新选择后发送");
  if (!model && !modelChoices.value.length && openModelSettings) return openModelSettings();
  if (!model) return ElMessage.warning("请先选择模型");
  const picker = modelControl.value;
  if (!homeDraft && !picker) return;

  const requestController = new AbortController();
  const canvasContext = createCanvasContext?.();
  controller = requestController;
  busy.value = true;
  let thinkingLevel;
  try {
    thinkingLevel = homeDraft ? homeDraft.reasoningEffort : await picker?.getThinkingLevel(model, requestController.signal);
  } catch (error) {
    if (!requestController.signal.aborted) ElMessage.error(error instanceof Error ? error.message : "无法读取模型思考档位");
    busy.value = false;
    controller = undefined;
    return;
  }
  compacting.value = false;
  instance.disable();
  const reply = reactive<AgentMessage>({ id: crypto.randomUUID(), role: "assistant", content: "", parts: [], streaming: true });
  const userMessage = reactive<AgentMessage>({ id: crypto.randomUUID(), role: "user", content: prompt, attachments, mentions });
  let ownsStream = !remoteRunning.value;
  let forwarded = false;
  if (!source) {
    messages.value.push(userMessage);
    if (ownsStream) messages.value.push(reply);
    if (!actionPrompt) {
      draftAttachments.value = [];
      draftMentions.value = [];
    }
  }
  let accepted = false;
  let approvedPlan = false;
  let receivedReply = false;
  if (ownsStream) stream.begin(reply);
  const handledCanvasCalls = new Set<string>();
  const pendingQuestions = new Map<string, string>();
  const activeChildFiles = new Set<string>();
  try {
    if (!source && !actionPrompt) await instance.reset();
    requestController.signal.throwIfAborted();
    await uploadAttachments(attachments, directory, requestController.signal);
    const response = await fetch("/api/agent", {
      method: "POST",
      headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-toonflow-workspace": "1" },
      body: JSON.stringify({ prompt, mentions, attachments: attachments.map(({ name, path, mimeType }) => ({ name, path, mimeType })), directory, providerId: model.providerId, modelId: model.modelId, thinkingLevel, sessionFile: props.sessionFile, planMode: !props.sessionFile && planMode.value ? true : undefined, goalStart, resendFrom, canvas: canvasContext ? { id: canvasContext.id, tools: canvasContext.tools } : undefined }),
      signal: requestController.signal,
    });
    for await (const event of readAgentEvents(response, requestController.signal)) {
      // 子任务复用发起委派时的画布与取消通道，界面切换不改变工具执行目标。
      let toolEvent: AgentEvent = event;
      let scope = "";
      while (toolEvent.type === "subAgentEvent") {
        if (toolEvent.event.type === "done" || toolEvent.event.type === "error") activeChildFiles.delete(toolEvent.file);
        else activeChildFiles.add(toolEvent.file);
        scope += `${toolEvent.file}/`;
        toolEvent = toolEvent.event;
      }
      if (toolEvent.type === "question") pendingQuestions.set(`${scope}${toolEvent.toolCallId}`, toolEvent.callId);
      if (toolEvent.type === "tool" && toolEvent.tool.status !== "running") pendingQuestions.delete(`${scope}${toolEvent.tool.id}`);
      if (toolEvent.type === "canvasCall") {
        if (handledCanvasCalls.has(toolEvent.callId)) throw new Error("收到重复的画布调用");
        handledCanvasCalls.add(toolEvent.callId);
        await sendCanvasResult(toolEvent, canvasContext, requestController.signal);
        continue;
      }
      switch (event.type) {
        case "accepted":
          forwarded = true;
          if (ownsStream) {
            stream.finish();
            messages.value = messages.value.filter(message => message !== reply);
          }
          break;
        case "userMessage":
          if (accepted) { applyEvent(event); break; }
          if (!ownsStream) {
            messages.value.push(reply);
            stream.begin(reply);
          }
          userMessage.entryId = event.id;
          reply.replyTo = event.id;
          if (source && !accepted) {
            messages.value.splice(resendIndex, messages.value.length - resendIndex, userMessage, reply);
            await restoreEditingDraft();
          }
          accepted = true;
          ownsStream = true;
          applyEvent(event);
          break;
        case "stats":
          if (source && !accepted) break;
          applyEvent(event);
          break;
        case "plan":
          approvedPlan ||= event.approved === true;
          applyEvent(event);
          break;
        default: applyEvent(event);
      }
    }
    if (source && !accepted) throw new Error("服务端未确认重发，请重新打开对话后重试");
    if (homeDraft && !accepted && !forwarded) throw new Error("服务端未确认发送，请重试");
    receivedReply = accepted;
    emit("sent", mentionPlainText(prompt, mentions) || attachments[0]?.name || "新对话");
  } catch (error) {
    const responseMessage = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
    const message = requestController.signal.aborted ? "已停止生成" : responseMessage || (error instanceof Error ? error.message : "发送失败，请重试");
    const restored = homeDraft && !accepted && !forwarded && sender === instance
      && await instance.reset({ chatNode: plainTextNodes(prompt) }).then(() => sender === instance, () => false);
    if (restored) {
      messages.value = messages.value.filter(item => item !== userMessage && item !== reply);
      draftAttachments.value = attachments;
      ElMessage.error(message);
    } else if ((source && !accepted) || !ownsStream) { userMessage.error = message; ElMessage.error(message); }
    else reply.error = message;
    if (ownsStream && props.initialSession?.parentFile && props.sessionFile) {
      emit("event", { type: "subAgentEvent", file: props.sessionFile, event: { type: "error", message } });
    }
  } finally {
    for (const file of activeChildFiles) emit("event", { type: "subAgentEvent", file, event: { type: "error", message: "委派连接已结束，请重新打开子会话查看结果" } });
    // ACT: Bun 的流断开事件可能不触发；主动结束仍在等待的提问，不依赖断开通知。
    for (const callId of pendingQuestions.values()) {
      void fetch("/api/agent/answer", {
        method: "POST", headers: { "Accept-Language": locale.value, "Content-Type": "application/json", "x-toonflow-workspace": "1" },
        body: JSON.stringify({ directory, callId, cancelled: true }), keepalive: true,
      }).catch(() => {});
    }
    if (ownsStream && !forwarded) stream.finish();
    if (ownsStream) queue.value = undefined;
    compacting.value = false;
    busy.value = false;
    controller = undefined;
  }
  if (receivedReply && approvedPlan && !requestController.signal.aborted && props.active && props.sessionFile && createCanvasContext?.()?.id === canvasContext?.id) {
    await sendMessage(undefined, { actionPrompt: "请执行刚刚批准的计划。" });
  }
}

async function restoreTextAttachment(index: number) {
  const instance = sender;
  const attachment = draftAttachments.value[index];
  if (!instance || locked.value || !props.active || attachment?.mimeType !== "text/plain") return;
  restoringAttachment.value = true;
  try {
    const text = await readTextAttachment(attachment, directory);
    if (sender !== instance || !props.active || props.disabled || !draftAttachments.value.includes(attachment)) return;
    instance.focus("last");
    await instance.setText(`${instance.isEmpty(false) ? "" : "\n"}${text}`);
    if (sender === instance) draftAttachments.value = draftAttachments.value.filter(item => item !== attachment);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "还原文本附件失败，请重试");
  } finally {
    restoringAttachment.value = false;
  }
}

function pasteAttachments(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.files ?? []);
  if (!files.length) {
    try {
      const file = createPastedTextFile(event.clipboardData?.getData("text/plain") ?? "");
      if (file) files.push(file);
    } catch (error) {
      event.preventDefault();
      event.stopImmediatePropagation();
      ElMessage.warning(error instanceof Error ? error.message : "无法添加文本附件");
      return;
    }
  }
  if (!files.length) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (locked.value) return;
  appendDraftAttachments(files, draftAttachments.value);
}

function selectAttachments(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  if (props.active && !locked.value) appendDraftAttachments(Array.from(input.files ?? []), draftAttachments.value);
  input.value = "";
}

function clearAttachmentDrag() {
  attachmentDragDepth = 0;
  attachmentDragging.value = false;
}

function handleAttachmentDragEnter(event: DragEvent) {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.stopPropagation();
  if (!props.active || locked.value) return;
  attachmentDragDepth++;
  attachmentDragging.value = true;
}

function handleAttachmentDragOver(event: DragEvent) {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.stopPropagation();
  const canDrop = props.active && !locked.value;
  attachmentDragging.value = canDrop;
  if (canDrop) attachmentDragDepth = Math.max(1, attachmentDragDepth);
  event.dataTransfer.dropEffect = canDrop ? "copy" : "none";
}

function handleAttachmentDragLeave(event: DragEvent) {
  if (!attachmentDragDepth) return;
  event.stopPropagation();
  if (--attachmentDragDepth === 0) clearAttachmentDrag();
}

function handleAttachmentDrop(event: DragEvent) {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  event.stopPropagation();
  clearAttachmentDrag();
  if (props.active && !locked.value) appendDraftAttachments(Array.from(event.dataTransfer.files), draftAttachments.value);
}

watch(senderElement, (element, _previous, onCleanup) => {
  if (!element) return;
  const instance = new xSender(element, {
    autoFocus: props.active,
    placeholder: senderPlaceholder(),
    chatStyle: { minHeight: "44px", maxHeight: "50vh", fontSize: "14px", lineHeight: "24px" },
    keyboardSendFun: event => event.key === "Enter" && !event.shiftKey && !event.isComposing,
    keyboardWrapFun: event => event.key === "Enter" && event.shiftKey && !event.isComposing,
  });
  sender = instance;
  if (!props.active || locked.value) instance.disable();
  // ACT: 库的粘贴处理会把剪贴板里的 application/chat-nodes 原样交给 insertNodes，而 Custom 标签的 html
  // 是直接拼进 innerHTML 渲染的——粘贴一行就执行一次。这个输入框只产生 Write/Mention，从不产生 Custom，
  // 所以在这里丢掉 Custom 标签，其余标签原样保留；节点侧同名闸门见 nodeScaffold 的 promptInput.vue。
  const chatEditor = instance.chatEditor as typeof instance.chatEditor & { insertNodes(nodes: AnyTagProps[][]): Promise<void> };
  const insertNodes = chatEditor.insertNodes.bind(chatEditor);
  chatEditor.insertNodes = async nodes => {
    const safe = nodes.map(line => line.filter(tag => tag.type !== "Custom")).filter(line => line.length);
    if (safe.length) await insertNodes(safe);
  };
  instance.bus.on("agentConversation", xSender.EventSet.EVENT_COMMON_SEND, () => void submitMessage());
  instance.bus.on("agentConversation", xSender.EventSet.EVENT_COMMON_CHANGE, () => {
    updateSkillQuery();
    const targets: typeof draftMentionTargets.value = [];
    for (const line of instance.chatEditor.NODES) for (const tag of line.children) {
      if (tag.type !== "Mention") continue;
      tag.$el.dataset.agentMention = tag.id;
      tag.$el.setAttribute("role", "button");
      tag.$el.setAttribute("tabindex", "0");
      tag.$el.setAttribute("aria-label", t`预览 ${tag.name}`);
      const mention = draftMentions.value.find(item => item.id === tag.id);
      if (!mention || !mentionThumbnailProps(mention).thumbnail) continue;
      const content = tag.$el.querySelector<HTMLElement>(".chat-tag-mention");
      if (!content) continue;
      let element = content.querySelector<HTMLElement>(".agentMentionThumbnail");
      if (!element) {
        element = document.createElement("span");
        element.className = "agentMentionThumbnail";
        const label = document.createElement("span");
        label.className = "agentMentionLabel";
        label.textContent = content.textContent;
        content.replaceChildren(element, label);
      }
      targets.push({ key: draftMentionTargets.value.find(target => target.element === element)?.key ?? Symbol(), element, mention });
    }
    draftMentionTargets.value = targets;
    void instance.nextTick(() => { if (sender === instance) updateMentionQuery(); });
  });
  instance.bus.on("agentConversation", xSender.EventSet.EVENT_COMMON_TAG_CLICK, (tag: { type: string; id?: string }) => {
    if (tag.type === "Mention" && tag.id) draftMentionPreview.value?.preview(tag.id);
  });
  const editor = instance.chatElement.richText;
  editor.setAttribute("role", "textbox");
  editor.setAttribute("aria-label", translate("消息"));
  editor.setAttribute("aria-multiline", "true");
  element.addEventListener("paste", pasteAttachments, true);
  const updateCursor = (event: Event) => {
    if (event.type === "compositionend") updateSkillQuery();
    if (!(event instanceof KeyboardEvent) || event.key !== "Escape") updateMentionQuery();
  };
  editor.addEventListener("keyup", updateCursor);
  editor.addEventListener("compositionend", updateCursor);
  onCleanup(() => {
    controller?.abort();
    draftMentionTargets.value = [];
    sender = undefined;
    senderResize = undefined;
    element.removeEventListener("paste", pasteAttachments, true);
    editor.removeEventListener("keyup", updateCursor);
    editor.removeEventListener("compositionend", updateCursor);
    instance.destroy();
  });
  if (initialHomeDraft) {
    void prepareHomeDraft(instance, initialHomeDraft);
    initialHomeDraft = undefined;
  }
});

</script>

<style lang="scss">
.agentConversation {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;

  .messageViewport {
    position: relative;
    flex: 1;
    min-height: 0;

    .messageList {
      overflow-anchor: none;
      scrollbar-gutter: auto;
      padding-top: 8px;
    }

    .messageSpace {
      position: relative;
      width: 100%;
    }

    .scrollBottom {
      position: absolute;
      right: 16px;
      bottom: 12px;
      z-index: 1;
    }

    .welcomeMessage {
      display: flex;
      flex-direction: column;
      gap: 16px;
      max-width: 440px;
      margin: clamp(18px, 5vh, 48px) auto 16px;
      padding: 0 15px;
      color: var(--el-text-color-primary);

      .welcomeHeading {
        display: flex;
        align-items: center;
        gap: 12px;

        .welcomeIcon { width: 42px; height: 42px; object-fit: contain; border-radius: calc(var(--ui-radius, 8px) * 1.5); }
        h3 { margin: 0; font-size: 17px; font-weight: 600; line-height: 1.5; }
        p { margin: 2px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
      }

      .welcomeDescription { margin: 0; font-size: 13px; line-height: 1.7; color: var(--el-text-color-regular); }
      .welcomeHint { margin: 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.55; }

      .welcomeSuggestions {
        display: grid;
        gap: 8px;

        button {
          display: flex;
          align-items: center;
          gap: 10px;
          min-width: 0;
          min-height: 53px;
          padding: 8px 10px;
          border: 1px solid var(--el-border-color-lighter);
          border-radius: calc(var(--ui-radius, 8px) * 1.25);
          color: inherit;
          background: var(--el-fill-color-extra-light);
          text-align: left;
          font: inherit;
          cursor: pointer;

          &:hover:not(:disabled), &:focus-visible { border-color: var(--el-color-primary-light-5); background: var(--el-fill-color-light); }
          &:disabled { cursor: not-allowed; opacity: 0.65; }
          .suggestionIcon { display: grid; flex: 0 0 32px; height: 32px; place-items: center; border-radius: var(--ui-radius, 8px); background: var(--el-color-primary-light-9); color: var(--el-color-primary); }
          .suggestionBody { display: grid; gap: 3px; min-width: 0; }
          strong { font-size: 13px; font-weight: 600; }
          small { color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.4; }
          .suggestionArrow { flex-shrink: 0; margin-left: auto; color: var(--el-text-color-secondary); }
        }
      }
    }

    .messageRow {
      position: absolute;
      top: 0;
      left: 0;
      width: 100%;
      box-sizing: border-box;
      padding: 0 12px 12px;

      .messageActions {
        display: flex;
        align-items: center;
        gap: 4px;
        margin-top: 4px;

        .el-button {
          margin: 0;

          .tabler-icon {
            flex-shrink: 0;
          }
        }

        .messageAction {
          width: 24px;
          height: 24px;
          padding: 0;
          color: var(--el-text-color-secondary);

          &.deleteAction:hover:not(.is-disabled) { color: var(--el-color-danger); }
        }
      }

      @media (hover: hover) {
        &:not(:hover):not(:focus-within):not(.editingMessage) .messageActions { opacity: 0; pointer-events: none; }
      }

      &.userMessage .messageActions {
        justify-content: flex-end;
      }

      &.editingMessage .chatItem.user .chatContent .chatDetail {
        width: 100%;
        max-width: 100%;
        padding: 0;
        background: transparent;
      }
    }

    .chatItem {
      margin-bottom: 0;

      .chatContent {
        min-width: 0;
        padding-top: 0;

        .chatDetail {
          width: 100%;
          max-width: 100%;
          padding: 0;
        }
      }

      &.user .chatContent .chatDetail {
        width: auto;
        max-width: 86%;
        padding: 7px 10px;
        border-radius: calc(var(--ui-radius, 8px) * 1.5);
        background: color-mix(in srgb, var(--el-text-color-secondary) 12%, var(--agentSurface));
      }
    }

    .messageContent {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
      overflow-wrap: anywhere;
      color: var(--agentText);
      font-size: var(--el-font-size-base);
      line-height: 1.75;
      .messageMarkdown { color: inherit; font-size: inherit; line-height: inherit; }

      .messageReasoning {
        padding-top: 0;

        .t-collapse-panel__wrapper {
          background: transparent;

          .t-collapse-panel__header {
            padding: 2px 0;
            font-size: 13px;
            line-height: 20px;
          }

          .t-collapse-panel__icon {
            width: 16px;
            height: 20px;
            margin-right: 6px;

            .t-fake-arrow {
              transform: rotate(-90deg);
            }

            &.t-collapse-panel__icon--active .t-fake-arrow {
              transform: rotate(0deg);
            }
          }

          .t-collapse-panel__body {
            background: transparent;

            .t-collapse-panel__content {
              padding: 4px 0 4px 22px;
              background: transparent;
              color: var(--el-text-color-secondary);
            }
          }
        }
      }

      .reasoningHeader {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        color: var(--el-text-color-secondary);

        .thinkingDuration {
          font-variant-numeric: tabular-nums;
        }
      }

      .messageText {
        white-space: pre-wrap;
        font-size: 13px;
        line-height: 1.6;
      }

      .messageError {
        color: var(--el-color-danger);
        font-size: 12px;
      }

      .reportHeader {
        display: flex;
        align-items: center;
        gap: 6px;
        color: var(--el-text-color-secondary);
        font-size: 12px;
      }

      .messageMarkdown {
        display: block;
        min-width: 0;
        max-width: 100%;
        font-size: 13px;
        line-height: 1.6;
      }
    }
  }

  .compactionStatus {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 6px;
    margin: 0 12px 8px;
    color: var(--el-text-color-secondary);
    font-size: 12px;
  }

  .queueBar {
    flex-shrink: 0;
    margin: 0 12px 5px;
    font-size: 12px;
    ul {
      max-height: 6em;
      margin: 0;
      padding: 4px 8px;
      overflow: auto;
      list-style: none;
      background: var(--agentSurface);
      border: 1px solid var(--el-border-color-light);
      border-radius: 7px;
      li {
        display: flex;
        gap: 8px;
        align-items: baseline;
        min-width: 0;
        line-height: 1.7;
        small { flex: none; color: var(--el-color-primary); }
        span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      }
    }
    .queueActions { display: flex; justify-content: flex-end; }
  }

  .messageInput {
    --chat-text: var(--agentText);
    --chat-text-placeholder: var(--agentMuted);
    --chat-rect-padding: 12px;
    --chat-mention-text: var(--el-color-primary);
    position: relative;
    flex-shrink: 0;
    margin: 0 10px 8px;
    border: 1px solid var(--el-border-color-light);
    border-radius: calc(var(--ui-radius, 8px) * 2.75);
    background: var(--agentSurface);
    box-shadow: var(--el-box-shadow-lighter);

    &:focus-within {
      border-color: var(--el-color-primary-light-5);
    }

    &.attachmentDragging {
      border-color: var(--el-color-primary);
      outline: 2px solid var(--el-color-primary-light-7);
      background: var(--el-color-primary-light-9);
    }

    .senderResizeHandle {
      position: absolute;
      z-index: 12;
      top: -4px;
      right: 12px;
      left: 12px;
      height: 8px;
      border-radius: var(--ui-radius-small, 4px);
      cursor: ns-resize;
      touch-action: none;
      user-select: none;

      &:focus-visible {
        outline: 2px solid var(--el-color-primary);
        outline-offset: 2px;
      }
    }

    .draftAttachments {
      padding: 12px 12px 0;
    }

    .senderInput {
      position: relative;

      .senderEditor {
        min-height: 68px;

        .chat-placeholder-wrap { font-size: 14px; font-style: normal; line-height: 24px; }
      }

      .voiceStatus {
        position: absolute;
        inset: 5px 7px;
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 10px;
        overflow: hidden;
        border-radius: calc(var(--ui-radius, 8px) * 1.5);
        background: var(--agentSurface);
        color: var(--el-color-primary);
        pointer-events: none;

        svg { flex-shrink: 0; }
        span { flex: 1; min-width: 0; overflow: hidden; color: var(--el-text-color-primary); font-size: 13px; white-space: nowrap; text-overflow: ellipsis; }
        small { color: var(--el-text-color-secondary); font-size: 11px; }
      }
    }

    .editingBanner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 3px 12px;
      border-bottom: 1px solid var(--el-border-color-lighter);
      color: var(--el-text-color-secondary);
      font-size: 12px;
    }

    .senderEditor .chat-tag-mention {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      max-width: 100%;
      vertical-align: middle;
      border-radius: var(--el-border-radius-small);
      background: var(--el-color-primary-light-9);
      color: var(--el-color-primary);
      white-space: normal;
      overflow-wrap: anywhere;
      cursor: pointer;

      .agentMentionThumbnail {
        display: inline-flex;
        flex-shrink: 0;

        .mentionThumbnail { width: 24px; height: 24px; border-radius: calc(var(--ui-radius, 8px) * 0.375); }
      }
      .agentMentionLabel { min-width: 0; }
    }

    .senderActions {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 3px;
      padding: 1px 7px 6px;

      > .el-button {
        margin-left: 0;
      }

      .modelPopover {
        flex: 1;
        margin-right: auto;
      }

      .composerAction {
        flex-shrink: 0;
        width: 26px;
        height: 26px;
        padding: 0;
        color: var(--el-text-color-secondary);

        &.voiceRecording { color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
      }

      .planButton {
        flex-shrink: 0;
        gap: 3px;
        padding: 0 5px;
        color: var(--el-color-primary);

        .tabler-icon { margin-left: 3px; }
      }

      .sendButton {
        flex-shrink: 0;
        width: 34px;
        height: 34px;
        border: none;
      }
    }
  }

}
</style>
