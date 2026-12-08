<template>
  <mediaChannel ref="channel" :visible="visible" localOnly>
    <template #channelTools="{ busy }">
      <el-button v-if="isDesktop" type="primary" :icon="IconPlus" :disabled="busy || blocked" @click="openDialog">添加模型</el-button>
    </template>
  </mediaChannel>
  <el-dialog v-model="dialogVisible" title="添加本地模型" width="min(560px, calc(100vw - 32px))" alignCenter appendToBody :closeOnClickModal="false" :closeOnPressEscape="!blocked" :showClose="!blocked">
    <el-form class="localModelForm" labelPosition="top" @submit.prevent="addModel">
      <el-form-item label="模型类型">
        <el-radio-group v-model="modelType" aria-label="模型类型" :disabled="blocked" @change="clearSelection">
          <el-radio value="image">生图</el-radio>
          <el-radio value="video">视频</el-radio>
        </el-radio-group>
        <p class="formatHint">{{ modelType === 'image' ? '支持 Stable Diffusion 1.5 的 .safetensors 权重。' : '支持 Wan 2.1 T2V 1.3B 的 .gguf 或 .safetensors 权重，可复用已有文本编码器和 VAE。' }}</p>
      </el-form-item>
      <el-form-item v-for="field in modelFiles" :key="field.key" :label="field.label" :required="field.key === 'model'">
        <div class="fileRow">
          <span class="fileName" :title="selected[field.key]?.name">{{ selected[field.key]?.name || (field.key === 'model' ? '未选择文件' : '使用已有文件') }}</span>
          <el-button :loading="selecting === field.key" :disabled="blocked" :aria-label="`选择${field.label}`" @click="selectFile(field.key)">选择文件</el-button>
          <el-button v-if="field.key !== 'model' && selected[field.key]" text :disabled="blocked" :aria-label="`使用已有${field.label}`" @click="delete selected[field.key]">使用已有文件</el-button>
        </div>
      </el-form-item>
      <el-alert v-if="error" :title="error" type="error" :closable="false" showIcon />
    </el-form>
    <template #footer>
      <el-button :disabled="blocked" @click="dialogVisible = false">取消</el-button>
      <el-button type="primary" :loading="saving" :disabled="!selected.model || !!selecting" @click="addModel">添加模型</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import axios from "axios";
import { computed, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { IconPlus } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import { invalidateNodeModels } from "@toonflow/nodes-scaffold/modelCatalog";
import { syncSettings } from "@/stores/settings";
import mediaChannel from "./mediaChannel/index.vue";

type FileSelection = { id: string; name: string };
type ModelType = "image" | "video";
type FileField = "model" | "textEncoder" | "vae";

const props = withDefaults(defineProps<{ visible?: boolean }>(), { visible: true });
const isDesktop = new URLSearchParams(window.location.search).get("desktop") === "1";
const headers = { "x-toonflow-desktop": "1" };
const channel = ref<InstanceType<typeof mediaChannel>>();
const dialogVisible = ref(false);
const modelType = ref<ModelType>("image");
const selected = ref<Partial<Record<FileField, FileSelection>>>({});
const selecting = ref<FileField>();
const saving = ref(false);
const error = ref("");
const blocked = computed(() => !!selecting.value || saving.value);
const modelFiles = computed(() => {
  const weightFile = { key: "model", label: translate("模型文件") } as const;
  return modelType.value === "image" ? [weightFile] : [
    weightFile,
    { key: "textEncoder", label: translate("文本编码器") },
    { key: "vae", label: translate("VAE 文件") },
  ] as const;
});

defineExpose({ canLeave: () => !blocked.value });
watch(() => props.visible, visible => { if (!visible) dialogVisible.value = false; });

function clearSelection() {
  selected.value = {};
  error.value = "";
}

function openDialog() {
  modelType.value = "image";
  clearSelection();
  dialogVisible.value = true;
}

function errorMessage(cause: unknown, fallback: string) {
  return axios.isAxiosError<{ message?: string }>(cause) ? cause.response?.data?.message || fallback : cause instanceof Error ? cause.message : fallback;
}

async function selectFile(field: FileField) {
  if (blocked.value) return;
  selecting.value = field;
  error.value = "";
  try {
    const { data } = await axios.post<{ code: number; data: { selection: FileSelection | null } | null; message: string }>(
      "/api/desktop/localModels/select", { kind: field === "model" ? modelType.value : field }, { headers },
    );
    if (data.code !== 200 || !data.data) throw new Error(data.message || "无法选择模型文件");
    if (data.data.selection) selected.value[field] = data.data.selection;
  } catch (cause) { error.value = errorMessage(cause, "无法选择模型文件"); }
  finally { selecting.value = undefined; }
}

async function addModel() {
  const modelId = selected.value.model?.id;
  if (!modelId || blocked.value) return;
  const type = modelType.value;
  const textEncoderId = selected.value.textEncoder?.id;
  const vaeId = selected.value.vae?.id;
  saving.value = true;
  error.value = "";
  try {
    await syncSettings(async () => {
      const { data } = await axios.post<{ code: number; data: { settings: Record<string, unknown> } | null; message: string }>(
        "/api/desktop/localModels/add", { type, modelId, ...(type === "video" ? { textEncoderId, vaeId } : {}) }, { headers, timeout: 30000 },
      );
      if (data.code !== 200 || !data.data) throw new Error(data.message || "添加本地模型失败");
      return data.data.settings;
    });
    invalidateNodeModels("media");
    dialogVisible.value = false;
    await channel.value?.loadProviders();
    ElMessage.success("本地模型已添加");
  } catch (cause) { error.value = errorMessage(cause, "添加本地模型失败"); }
  finally { saving.value = false; }
}
</script>

<style scoped lang="scss">
.localModelForm {
  .formatHint { flex-basis: 100%; margin: 4px 0 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.55; }
  .fileRow {
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px; width: 100%;
    .fileName { flex: 1 1 160px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    :deep(.el-button) { margin: 0; }
  }
}
</style>
