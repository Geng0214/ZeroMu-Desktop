<template>
  <div class="localToolsPanel">
    <p class="introduction">这些模型在本机运行，不上传素材，也不需要模型渠道或 API Key。下载后会核对固定摘要，之后可直接在图片、视频、音频节点里使用。</p>
    <el-alert v-if="error" :title="error" type="error" :closable="false" showIcon />
    <el-card v-for="item in models" :key="item.model.id" class="modelCard" shadow="never">
      <div class="modelHeader">
        <div class="modelTitle">
          <h3>{{ item.model.label }}</h3>
          <el-tag :type="tagType(item)" effect="plain">{{ phaseLabel(item) }}</el-tag>
        </div>
        <span class="modelSize">{{ formatBytes(item.model.bytes) }}</span>
      </div>
      <p class="description">{{ item.model.description }}</p>
      <div class="modelActions">
        <el-button v-if="item.phase === 'ready'" disabled>已就绪</el-button>
        <el-button v-else-if="busy(item)" :loading="pending === item.model.id" @click="submit('cancel', item.model.id)">取消下载</el-button>
        <el-button v-else type="primary" :icon="IconDownload" :loading="pending === item.model.id" :disabled="!!pending" @click="submit('download', item.model.id)">
          {{ item.phase === 'failed' || item.phase === 'cancelled' ? '重新下载' : '下载模型' }}
        </el-button>
        <el-link :href="item.model.homepage" target="_blank" rel="noopener noreferrer" :underline="false">来源与授权</el-link>
      </div>
      <div v-if="busy(item) || item.phase === 'failed'" class="progress">
        <div class="progressHeader">
          <span>{{ phaseLabel(item) }}</span>
          <span>{{ formatBytes(item.received) }} / {{ formatBytes(item.model.bytes) }}</span>
        </div>
        <el-progress :percentage="percentage(item)" :status="item.phase === 'failed' ? 'exception' : undefined" />
      </div>
      <el-alert v-if="item.error" :title="item.error" type="error" :closable="false" showIcon />
    </el-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import axios from "axios";
import { ElMessage } from "element-plus";
import { IconDownload } from "@tabler/icons-vue";

type Phase = "idle" | "downloading" | "ready" | "cancelled" | "failed";
type LocalModel = { id: string; label: string; description: string; fileName: string; bytes: number; homepage: string; license: string };
type ModelStatus = { phase: Phase; received: number; error?: string; model: LocalModel };

const props = withDefaults(defineProps<{ visible?: boolean }>(), { visible: true });
const models = ref<ModelStatus[]>([]);
const error = ref("");
const pending = ref("");
let timer: ReturnType<typeof setTimeout> | undefined;
let controller = new AbortController();

const downloading = computed(() => models.value.some(item => item.phase === "downloading"));

function busy(item: ModelStatus) {
  return item.phase === "downloading";
}

function percentage(item: ModelStatus) {
  if (item.phase === "ready") return 100;
  return item.model.bytes ? Math.min(100, Math.round(item.received / item.model.bytes * 100)) : 0;
}

function phaseLabel(item: ModelStatus) {
  return { idle: "未下载", downloading: "下载中", ready: "已就绪", cancelled: "已取消", failed: "下载失败" }[item.phase];
}

function tagType(item: ModelStatus) {
  return item.phase === "ready" ? "success" : item.phase === "failed" ? "danger" : item.phase === "downloading" ? "warning" : "info";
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
    const { data } = await axios.get<{ code: number; data: ModelStatus[]; message?: string }>("/api/localModels/list", { signal });
    if (signal.aborted) return;
    if (data.code !== 200 || !Array.isArray(data.data)) throw new Error(data.message || "读取本机模型失败");
    models.value = data.data;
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

async function submit(action: "download" | "cancel", id: string) {
  if (pending.value) return;
  pending.value = id;
  try {
    const { data } = await axios.post<{ code: number; message?: string }>(`/api/localModels/${action}`, { id });
    if (data.code !== 200) throw new Error(data.message || "操作失败");
    if (action === "download") ElMessage.success("已开始下载模型");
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

<style lang="scss" scoped>
.localToolsPanel {
  display: flex;
  flex-direction: column;
  gap: 10px;

  .introduction {
    margin: 0;
    color: var(--el-text-color-regular);
    font-size: 13px;
    line-height: 1.6;
  }

  .modelCard {
    :deep(.el-card__body) { padding: 12px; }

    .modelHeader {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;

      .modelTitle {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;

        h3 { margin: 0; font-size: 14px; font-weight: 600; }
      }

      .modelSize { color: var(--el-text-color-secondary); font-size: 12px; }
    }

    .description {
      margin: 8px 0 0;
      color: var(--el-text-color-secondary);
      font-size: 12px;
      line-height: 1.6;
    }

    .modelActions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
      margin-top: 12px;

      .el-button { margin-left: 0; }
      .el-link { font-size: 12px; }
    }

    .progress {
      margin-top: 12px;

      .progressHeader {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 6px;
        color: var(--el-text-color-secondary);
        font-size: 12px;
      }
    }

    .el-alert { margin-top: 10px; }
  }
}
</style>
