<template>
  <section v-show="visible" class="agent">
    <agentMenu
      :key="conversationKey"
      :name="name"
      :history="history"
      :sessionFile="sessionFile"
      :parentFile="selectedConversation?.parentFile"
      :subAgents="selectedConversation?.subAgents"
      :loading="loading || historyLoading"
      @open-sub-agent="selectConversation"
      @back="backToParent"
      @history="loadHistory(!initialized)"
      @new-chat="newConversation"
      @select="selectConversation"
      @rename="renameConversation"
      @remove="removeConversation"
      @close="visible = false">
      <template #actions>
        <el-button text circle :icon="IconAdjustmentsHorizontal" aria-label="节点工具控制" title="节点工具控制" @click="nodeToolsVisible = true" />
        <el-button v-if="!selectedConversation?.parentFile" text circle :icon="IconCalendarClock" :disabled="!directory" aria-label="自动化任务" title="自动化任务" @click="openAutomation()" />
        <slot name="menuActions" />
      </template>
    </agentMenu>
    <conversation
      v-for="item in conversations"
      v-show="item.key === conversationKey"
      :key="item.key"
      :ref="instance => setConversationRef(item, instance)"
      :active="visible && item.key === conversationKey"
      :initialSession="item.session"
      :sessionFile="item.file"
      :disabled="loading || !initialized"
      :homeDraft="item.homeDraft"
      :ensureSession="ensureSession"
      @homeDraftReady="consumeHomeDraft(item)"
      @session="setSessionFile(item, $event)"
      @event="receiveAgentEvent"
      @automation="openAutomation($event)"
      @branch="branchConversation(item, $event)"
      @sent="updateConversationName(item, $event)" />
    <nodeToolsDialog v-model="nodeToolsVisible" />
    <automationDialog v-if="automationVisible && directory" :directory="directory" :sourceFile="sessionFile"
      :allowCurrent="!selectedConversation?.parentFile" :ensureSession="ensureSession" :timer="automationTimer" :initialPrompt="automationPrompt"
      @close="automationVisible = false" @result="showAutomationResult" />
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, type ComponentPublicInstance } from "vue";
import axios from "axios";
import { translate } from "@toonflow/i18n/vue";
import { ElMessage } from "element-plus";
import { IconAdjustmentsHorizontal, IconCalendarClock } from "@tabler/icons-vue";
import confirmDestructiveAction from "@/lib/confirmDestructiveAction";
import { useWorkspaceStore } from "@/stores/workspace";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import type { AgentConversation, AgentHistory } from "./types";
import { homeAgentDraft, type HomeAgentDraft } from "./homeAgentDraft";
import type { AgentEvent, AgentSubAgent } from "@toonflow/server/agent/types";
import agentMenu from "./menu.vue";
import conversation from "./conversation.vue";
import nodeToolsDialog from "./nodeToolsDialog.vue";
import automationDialog from "./automationDialog.vue";

const visible = defineModel<boolean>({ default: false });
const props = defineProps<{ homeDraft?: HomeAgentDraft }>();
type OpenConversation = { key: number; name: string; file?: string; parentFile?: string; subAgents: AgentSubAgent[]; session: AgentConversation | null; homeDraft?: HomeAgentDraft };
// ACT: 会话实例保留到工作区关闭，让切换后的回复继续接收流式内容。
const conversations = ref<OpenConversation[]>([]);
const conversationKey = ref(0);
const selectedConversation = computed(() => conversations.value.find(item => item.key === conversationKey.value));
// ACT: 新对话是现有自动命名逻辑使用的保留值；仅翻译显示，不改变存储或比较值。
const name = computed(() => {
  const value = selectedConversation.value?.name;
  return value && value !== "新对话" ? value : translate("新对话");
});
const sessionFile = computed(() => selectedConversation.value?.file);
const workspaceStore = useWorkspaceStore();
const directory = computed(() => workspaceStore.project?.directory);
const nodeToolsVisible = ref(false);
const automationVisible = ref(false);
const automationTimer = ref(false);
const automationPrompt = ref("");
const history = ref<AgentHistory[]>([]);
const loading = ref(false);
const historyLoading = ref(false);
const initialized = ref(false);
let requestId = 0;
let nextConversationKey = 0;
const conversationRefs = new Map<number, InstanceType<typeof conversation>>();
const pendingEvents = new Map<number, AgentEvent[]>();
const workspaceHeaders = { "x-toonflow-workspace": "1" };

function showConversation(session: AgentConversation | null, activate = true, draft?: HomeAgentDraft) {
  const existing = session && conversations.value.find(item => item.file === session.file);
  if (existing) {
    if (activate) conversationKey.value = existing.key;
    return existing;
  }
  const key = ++nextConversationKey;
  const item = { key, name: session?.name || "新对话", file: session?.file, parentFile: session?.parentFile, subAgents: session?.subAgents ?? [], session, homeDraft: draft };
  conversations.value.push(item);
  if (activate) conversationKey.value = key;
  return conversations.value[conversations.value.length - 1]!;
}

function consumeHomeDraft(item: OpenConversation) {
  if (item.homeDraft && homeAgentDraft.value?.id === item.homeDraft.id) homeAgentDraft.value = undefined;
  item.homeDraft = undefined;
}

function setConversationRef(item: OpenConversation, instance: Element | ComponentPublicInstance | null) {
  if (!instance) { conversationRefs.delete(item.key); return; }
  const view = instance as InstanceType<typeof conversation>;
  conversationRefs.set(item.key, view);
  for (const event of pendingEvents.get(item.key) ?? []) view.receiveEvent(event);
  pendingEvents.delete(item.key);
}

function deliverEvent(item: OpenConversation, event: AgentEvent) {
  const view = conversationRefs.get(item.key);
  if (view) view.receiveEvent(event);
  else {
    const events = pendingEvents.get(item.key) ?? [];
    events.push(event);
    pendingEvents.set(item.key, events);
  }
}

function receiveAgentEvent(event: AgentEvent) {
  if (event.type === "subAgent") {
    const parent = conversations.value.find(item => item.file === event.agent.parentFile);
    if (!parent) return;
    const current = parent.subAgents.find(agent => agent.file === event.agent.file);
    if (current) Object.assign(current, event.agent);
    else parent.subAgents.push(event.agent);
    if (event.agent.status === "running" && !conversations.value.some(item => item.file === event.agent.file)) {
      showConversation({ ...event.agent, parentFile: parent.file, messages: [], running: true }, false);
    }
    return;
  }
  if (event.type === "subAgentEvent") {
    const child = conversations.value.find(item => item.file === event.file);
    if (event.event.type === "error") {
      const agent = conversations.value.find(item => item.file === child?.parentFile)?.subAgents.find(agent => agent.file === event.file);
      if (agent?.status === "running") Object.assign(agent, { status: "cancelled", result: event.event.message });
    }
    if (child) deliverEvent(child, event.event);
    return;
  }
  if (event.type === "report") {
    const parent = conversations.value.find(item => item.file === event.parentFile);
    if (parent) deliverEvent(parent, event);
  }
}

function backToParent() {
  const file = selectedConversation.value?.parentFile;
  if (file) void selectConversation(file);
}

function updateConversationName(item: OpenConversation, prompt: string) {
  if (item.name !== "新对话") return;
  item.name = prompt.slice(0, 80);
  const entry = history.value.find(entry => entry.file === item.file);
  if (entry) entry.name = item.name;
}

function setSessionFile(item: OpenConversation, file: string) {
  item.file = file;
  if (item.parentFile) return;
  if (!history.value.some(entry => entry.file === file)) {
    history.value.unshift({ file, name: item.name, modified: new Date().toISOString(), messageCount: 0 });
  }
}

async function readConversation(directory: string, file: string) {
  const { data } = await axios.get<{ code: number; data: AgentConversation; message?: string }>("/api/agent/get", {
    params: { directory, sessionFile: file }, headers: { "x-toonflow-workspace": "1" },
  });
  if (data.code !== 200) throw new Error(data.message || "读取对话失败");
  return data.data;
}

async function startConversation(path: "create" | "branch", payload: { directory: string; sessionFile?: string; entryId?: string; replyTo?: string }) {
  const { data } = await axios.post<{ code: number; data: AgentConversation; message?: string }>(`/api/agent/${path}`, payload, { headers: workspaceHeaders });
  if (data.code !== 200) throw new Error(data.message || "创建对话失败");
  return data.data;
}

function conversationError(error: unknown) {
  return axios.isAxiosError(error) ? error.response?.data?.message || "处理对话失败" : error instanceof Error ? error.message : "处理对话失败";
}

async function openCreatedConversation(path: "create" | "branch", sessionFile?: string, anchor?: { entryId?: string; replyTo?: string }) {
  const cwd = directory.value;
  if (!cwd || loading.value || historyLoading.value) return;
  const currentRequest = ++requestId;
  loading.value = true;
  try {
    const session = await startConversation(path, { directory: cwd, sessionFile, ...anchor });
    if (currentRequest !== requestId) return;
    const item = showConversation(session);
    setSessionFile(item, session.file);
    initialized.value = true;
  } catch (error) {
    if (currentRequest === requestId) ElMessage.error(conversationError(error));
  } finally {
    if (currentRequest === requestId) loading.value = false;
  }
}

function newConversation() {
  return openCreatedConversation("create");
}

function branchConversation(item: OpenConversation, anchor: { entryId?: string; replyTo?: string }) {
  if (item.file) return openCreatedConversation("branch", item.file, anchor);
}

async function ensureSession() {
  const cwd = directory.value;
  const item = selectedConversation.value;
  if (!cwd || !item || item.parentFile || loading.value || historyLoading.value) throw new Error("请打开一个主对话");
  if (item.file) return item.file;
  const currentRequest = ++requestId;
  loading.value = true;
  try {
    const session = await startConversation("create", { directory: cwd });
    if (currentRequest !== requestId || selectedConversation.value !== item) throw new Error("对话已切换，请重新选择");
    if (!item.file) setSessionFile(item, session.file);
    return item.file!;
  } finally {
    if (currentRequest === requestId) loading.value = false;
  }
}

function openAutomation(command?: { timer: boolean; prompt?: string }) {
  automationTimer.value = command?.timer ?? false;
  automationPrompt.value = command?.prompt ?? "";
  automationVisible.value = true;
}

async function showAutomationResult(file: string) {
  const cwd = directory.value;
  if (!cwd || loading.value || historyLoading.value) return;
  const currentRequest = ++requestId;
  loading.value = true;
  try {
    const session = await readConversation(cwd, file);
    if (currentRequest !== requestId) return;
    const item = showConversation(session);
    const view = conversationRefs.get(item.key);
    if (view && !view.refreshSession(session)) {
      ElMessage.warning("请先完成当前消息的编辑或回复，再查看自动化结果");
      return;
    }
    item.name = session.name;
    item.subAgents = session.subAgents ?? [];
    setSessionFile(item, session.file);
    automationVisible.value = false;
  } catch (error) {
    if (currentRequest === requestId) ElMessage.error(conversationError(error));
  } finally {
    if (currentRequest === requestId) loading.value = false;
  }
}

async function loadHistory(openLatest = false) {
  const directory = workspaceStore.project?.directory;
  if (!directory || loading.value || historyLoading.value) return;
  const currentRequest = ++requestId;
  historyLoading.value = true;
  loading.value = openLatest;
  try {
    const { data } = await axios.get<{ code: number; data: AgentHistory[]; message?: string }>("/api/agent/list", {
      params: { directory }, headers: { "x-toonflow-workspace": "1" },
    });
    if (data.code !== 200) throw new Error(data.message || "读取历史对话失败");
    if (currentRequest !== requestId) return;
    history.value = data.data;
    // 首条回复结束前会话可能尚未落盘，仍允许从历史菜单切回。
    for (const item of conversations.value) if (item.file) setSessionFile(item, item.file);
    if (openLatest) {
      const session = data.data[0] ? await readConversation(directory, data.data[0].file) : null;
      if (currentRequest !== requestId) return;
      showConversation(session);
      initialized.value = true;
    }
  } catch (error) {
    if (currentRequest === requestId) ElMessage.error(error instanceof Error ? error.message : "读取历史对话失败");
  } finally {
    if (currentRequest === requestId) {
      historyLoading.value = false;
      loading.value = false;
    }
  }
}

async function selectConversation(file: string) {
  const directory = workspaceStore.project?.directory;
  if (!directory || loading.value || historyLoading.value || file === sessionFile.value) return;
  const existing = conversations.value.find(item => item.file === file);
  if (existing) {
    conversationKey.value = existing.key;
    return;
  }
  const currentRequest = ++requestId;
  loading.value = true;
  try {
    const session = await readConversation(directory, file);
    if (currentRequest !== requestId) return;
    showConversation(session);
    initialized.value = true;
  } catch (error) {
    if (currentRequest === requestId) ElMessage.error(error instanceof Error ? error.message : "读取对话失败");
  } finally {
    if (currentRequest === requestId) loading.value = false;
  }
}

async function renameConversation(file: string, value: string) {
  const directory = workspaceStore.project?.directory;
  const item = history.value.find(item => item.file === file);
  const nextName = value.trim();
  if (!directory || loading.value || historyLoading.value || (!item && file !== sessionFile.value)) return;
  if (!nextName || nextName.length > 80) return ElMessage.warning("请输入 1–80 个字符的对话名称");
  if (nextName === (file === sessionFile.value ? name.value : item?.name)) return;
  const currentRequest = ++requestId;
  loading.value = true;
  try {
    const { data } = await axios.patch<{ code: number; data: { name: string }; message?: string }>("/api/agent/rename", {
      directory, sessionFile: file, name: nextName,
    }, { headers: { "x-toonflow-workspace": "1" } });
    if (data.code !== 200) throw new Error(data.message || "重命名对话失败");
    if (currentRequest !== requestId) return;
    if (item) item.name = data.data.name;
    const opened = conversations.value.find(item => item.file === file);
    if (opened) opened.name = data.data.name;
  } catch (error) {
    if (currentRequest === requestId) ElMessage.error(axios.isAxiosError(error)
      ? error.response?.data?.message || "重命名对话失败"
      : error instanceof Error ? error.message : "重命名对话失败");
  } finally {
    if (currentRequest === requestId) loading.value = false;
  }
}

async function removeConversation(file: string) {
  const directory = workspaceStore.project?.directory;
  if (!directory || loading.value || historyLoading.value || history.value.length <= 1 || !history.value.some(item => item.file === file)) return;
  if (!/^[\w-]+\.jsonl$/.test(file)) return ElMessage.error("对话文件名无效");
  // 按钮写的是“移除”，实际会连对话文件一起删掉；单次点击就永久删除提示词与整理结果，先要一次确认。
  const name = history.value.find(entry => entry.file === file)?.name ?? file;
  const confirmationRequest = requestId;
  const confirmed = await confirmDestructiveAction("删除历史对话", `将删除“${name}”及对话文件 ${file}，其中的提示词与整理结果无法找回。`, "删除对话");
  if (!confirmed) return;
  // 确认框可以挂起任意久：期间可能切换工作空间或刷新列表，动手前重新核对目标还在原处。
  if (requestId !== confirmationRequest || workspaceStore.project?.directory !== directory || !history.value.some(entry => entry.file === file)) return;
  const currentRequest = ++requestId;
  loading.value = true;
  try {
    await useWorkspaceFiles(directory).remove(`.agent/sessions/${file}`);
    if (currentRequest !== requestId) return;
    history.value = history.value.filter(item => item.file !== file);
    if (file === sessionFile.value) {
      showConversation(null);
      initialized.value = true;
    }
    conversations.value = conversations.value.filter(item => item.file !== file);
  } catch (error) {
    if (currentRequest === requestId) ElMessage.error(axios.isAxiosError(error)
      ? error.response?.data?.message || "移除历史对话失败"
      : error instanceof Error ? error.message : "移除历史对话失败");
  } finally {
    if (currentRequest === requestId) loading.value = false;
  }
}

watch(directory, directory => {
  requestId++;
  automationVisible.value = false;
  history.value = [];
  conversations.value = [];
  conversationRefs.clear();
  pendingEvents.clear();
  initialized.value = false;
  loading.value = false;
  historyLoading.value = false;
  const draft = props.homeDraft?.directory === directory ? props.homeDraft : undefined;
  showConversation(null, true, draft);
  if (draft) initialized.value = true;
  if (directory && (visible.value || draft)) void loadHistory(!draft);
}, { immediate: true });
watch(visible, active => {
  if (active && !initialized.value) void loadHistory(true);
});
onBeforeUnmount(() => { requestId++; });

</script>

<style scoped lang="scss">
.agent {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  container-type: inline-size;
  container-name: agentPanelLayout;
  --agentSurface: var(--el-bg-color);
  --agentBubble: var(--el-fill-color-light);
  --agentUserBubble: var(--el-fill-color-dark);
  --agentBorder: var(--el-border-color-light);
  --agentText: var(--el-text-color-primary);
  --agentMuted: var(--el-text-color-regular);
  background: var(--agentSurface);
  color: var(--agentText);
  padding-bottom: 0;
  overflow: hidden;
  font-size: 13px;
}

</style>
