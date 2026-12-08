<template>
  <div class="localToolsPanel">
    <p class="introduction">这些模型在本机运行，不上传素材，也不需要模型渠道或 API Key。下载后会核对固定摘要，之后可直接在图片、视频、音频节点里使用。</p>
    <el-alert v-if="error" :title="error" type="error" :closable="false" showIcon />
    <el-card v-for="item in models" :key="item.id" class="modelCard" shadow="never">
      <div class="modelHeader">
        <div class="modelTitle">
          <h3>{{ item.displayName || item.name }}</h3>
          <el-tag :type="tagType(item)" effect="plain">{{ phaseLabel(item) }}</el-tag>
          <span class="modelVersion">{{ item.version }}</span>
        </div>
        <span class="modelSize">{{ formatBytes(item.size) }}</span>
      </div>
      <div class="modelActions">
        <el-button v-if="item.installed" disabled>已就绪</el-button>
        <el-button v-else-if="item.installing" loading disabled>下载中</el-button>
        <el-dropdown v-else-if="item.sources.length > 1" trigger="click" @command="(source: string) => submit(item.id, source)">
          <el-button type="primary" :icon="IconDownload" :loading="pending === item.id" :disabled="!!pending">下载模型</el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item v-for="source in item.sources" :key="source.id" :command="source.id">{{ source.label }}</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
        <el-button v-else type="primary" :icon="IconDownload" :loading="pending === item.id" :disabled="!!pending"
          @click="submit(item.id, item.sources[0]?.id)">下载模型</el-button>
      </div>
      <div v-if="item.installing" class="progress">
        <div class="progressHeader">
          <span>下载中</span>
          <span>{{ formatBytes(item.progress?.received ?? 0) }} / {{ formatBytes(item.size) }}</span>
        </div>
        <el-progress :percentage="percentage(item)" />
      </div>
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import axios from "axios";
import { ElMessage } from "element-plus";
import { IconDownload } from "@tabler/icons-vue";

type LocalModelSource = { id: string; label: string };
type LocalModelItem = {
  id: string;
  name: string;
  displayName?: string;
  version: string;
  size: number;
  sources: LocalModelSource[];
  installed: boolean;
  installing: boolean;
  progress?: { phase: string; received: number; total: number };
};

const props = withDefaults(defineProps<{ visible?: boolean }>(), { visible: true });
const models = ref<LocalModelItem[]>([]);
const error = ref("");
const pending = ref("");
let timer: ReturnType<typeof setTimeout> | undefined;
let controller = new AbortController();

const downloading = computed(() => models.value.some(item => item.installing));

function phaseLabel(item: LocalModelItem) {
  return item.installed ? "已就绪" : item.installing ? "下载中" : "未下载";
}

function tagType(item: LocalModelItem) {
  return item.installed ? "success" : item.installing ? "warning" : "info";
}

function percentage(item: LocalModelItem) {
  return item.size ? Math.min(100, Math.round((item.progress?.received ?? 0) / item.size * 100)) : 0;
}

function formatBytes(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(0)} MB` : `${(bytes / 1024).toFixed(0)} KB`;
}

function errorMessage(cause: unknown) {
  return axios.isAxiosError<{ message?: string }>(cause) ? cause.response?.data?.message || cause.message : cause instanceof Error ? cause.message : "操作失败";
}

function stopPolling() {
  clearTimeout(timer);
  controller.abort();
}

async function refresh() {
  if (!props.visible) return;
  const signal = controller.signal;
  try {
    const { data } = await axios.get<{ code: number; data: { items: LocalModelItem[] }; message?: string }>("/api/localModels/status", {
      signal, headers: { "x-toonflow-workspace": "1" },
    });
    if (signal.aborted) return;
    if (data.code !== 200 || !Array.isArray(data.data?.items)) throw new Error(data.message || "读取本机模型失败");
    models.value = data.data.items;
    error.value = "";
  } catch (cause) {
    if (!signal.aborted) error.value = errorMessage(cause);
  } finally {
    if (!signal.aborted && downloading.value) {
      clearTimeout(timer);
      timer = setTimeout(refresh, 1200);
    }
  }
}

async function submit(id: string, source: string | undefined) {
  if (pending.value || !source) return;
  pending.value = id;
  try {
    const { data } = await axios.post<{ code: number; message?: string }>("/api/localModels/download", { id, source },
      { headers: { "x-toonflow-workspace": "1" } });
    if (data.code !== 200) throw new Error(data.message || "操作失败");
    ElMessage.success("已开始下载模型");
    await refresh();
  } catch (cause) {
    ElMessage.error(errorMessage(cause));
    await refresh();
  } finally {
    pending.value = "";
  }
}

watch(() => props.visible, visible => {
  if (!visible) return stopPolling();
  controller = new AbortController();
  void refresh();
}, { immediate: true });

onBeforeUnmount(stopPolling);
</script>

<style scoped>
.localToolsPanel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.introduction {
  margin: 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--el-text-color-secondary);
}

.modelCard :deep(.el-card__body) {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.modelHeader {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.modelTitle {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.modelTitle h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.modelVersion,
.modelSize {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  white-space: nowrap;
}

.modelActions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.progress {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.progressHeader {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
</style>
