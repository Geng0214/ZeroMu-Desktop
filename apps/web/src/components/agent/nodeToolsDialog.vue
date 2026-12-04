<template>
  <el-dialog v-model="visible" title="节点工具控制" width="min(480px, 94vw)" appendToBody destroyOnClose :closeOnClickModal="false" :closeOnPressEscape="!saving" :showClose="!saving">
    <div class="nodeToolsControls">
      <p class="description">设置创作 Agent 可调用的媒体节点工具。保存后对所有对话生效，你仍可在画布中手动生成。</p>
      <el-form labelPosition="top" :disabled="saving">
        <div class="toolGroups">
          <div v-for="group in groups" :key="group.enabledKey" class="toolGroup">
            <label :for="`${controlId}-${group.enabledKey}`">{{ group.label }}</label>
            <el-switch :id="`${controlId}-${group.enabledKey}`" v-model="draft[group.enabledKey]" :aria-label="group.label" />
          </div>
        </div>
        <details :open="expanded" @toggle="expanded = ($event.target as HTMLDetailsElement).open">
          <summary>高级设置</summary>
          <p :id="`${controlId}-nameHint`" class="description">输入自定义节点注册的工具名称并按回车添加。支持粘贴带 node: 前缀的名称，名称区分大小写。</p>
          <el-form-item v-for="group in groups" :key="group.namesKey" :label="group.namesLabel" :error="fieldErrors[group.namesKey]">
            <div class="namesField">
              <el-input-tag :modelValue="draft[group.namesKey]" :max="100" :aria-label="group.namesLabel" :aria-describedby="`${controlId}-nameHint`" :aria-invalid="!!fieldErrors[group.namesKey]" @update:modelValue="updateToolNames(group, $event)" />
              <div class="builtInTool">内置工具 <code>{{ group.name }}</code></div>
            </div>
          </el-form-item>
          <p class="description">同一工具可以加入多个类别，调用前需要开启它所属的所有类别。</p>
        </details>
      </el-form>
    </div>
    <template #footer>
      <el-alert v-if="saveError" class="saveError" :title="saveError" type="error" :closable="false" showIcon />
      <el-button :disabled="saving" @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="saveConfig">保存</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import axios from "axios";
import { ref, useId, watch } from "vue";
import { ElMessage } from "element-plus";
import { nodeToolPermissionsSchema } from "@toonflow/tool-canvas/runtime";
import { agentNodeToolPermissions, saveSettings } from "@/stores/settings";

const visible = defineModel<boolean>({ default: false });
const controlId = useId();
const groups = [
  { enabledKey: "allowImage", namesKey: "imageToolNames", name: "generateImage", label: "图片生成", namesLabel: "追加图片工具" },
  { enabledKey: "allowVideo", namesKey: "videoToolNames", name: "generateVideo", label: "视频生成", namesLabel: "追加视频工具" },
  { enabledKey: "allowAudio", namesKey: "audioToolNames", name: "generateAudio", label: "音频生成", namesLabel: "追加音频工具" },
] as const;
type ToolGroup = typeof groups[number];
const draft = ref(nodeToolPermissionsSchema.parse({}));
const expanded = ref(false);
const saving = ref(false);
const saveError = ref("");
const fieldErrors = ref<Partial<Record<ToolGroup["namesKey"], string>>>({});

watch(visible, value => {
  if (!value) return;
  draft.value = nodeToolPermissionsSchema.parse(agentNodeToolPermissions.value);
  expanded.value = false;
  saveError.value = "";
  fieldErrors.value = {};
}, { immediate: true });

function updateToolNames(group: ToolGroup, values: string[] = []) {
  const names = [...new Set(values.map(value => value.trim().replace(/^node:/, "")))].filter(name => name !== group.name);
  draft.value[group.namesKey] = names;
  const result = nodeToolPermissionsSchema.shape[group.namesKey].safeParse(names);
  fieldErrors.value[group.namesKey] = result.success ? "" : result.error.issues[0]?.message;
  saveError.value = "";
}

async function saveConfig() {
  if (saving.value) return;
  saveError.value = "";
  const result = nodeToolPermissionsSchema.safeParse(draft.value);
  if (!result.success) {
    for (const group of groups) fieldErrors.value[group.namesKey] = result.error.issues.find(issue => issue.path[0] === group.namesKey)?.message;
    expanded.value = true;
    return;
  }
  saving.value = true;
  try {
    await saveSettings(() => ({ agentNodeTools: result.data }));
    visible.value = false;
    ElMessage.success("节点工具权限已保存");
  } catch (error) {
    saveError.value = axios.isAxiosError(error) && typeof error.response?.data?.message === "string"
      ? error.response.data.message : "保存失败，当前修改已保留，请重试";
  } finally { saving.value = false; }
}
</script>

<style scoped lang="scss">
.nodeToolsControls {
  max-height: calc(100dvh - 180px);
  padding: 0 2px;
  overflow: auto;
  overscroll-behavior: contain;

  .description { margin: 0 0 16px; color: var(--el-text-color-secondary); font-size: 13px; line-height: 1.6; }

  .toolGroups {
    display: grid;
    gap: 2px;
    padding: 6px 12px;
    border: 1px solid var(--el-border-color-light);
    border-radius: var(--el-border-radius-base);

    .toolGroup {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      min-height: 38px;

      label { cursor: pointer; }
    }
  }

  details {
    margin-top: 16px;

    summary { width: fit-content; margin-bottom: 12px; color: var(--el-text-color-regular); cursor: pointer; }
    summary:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }

    .namesField {
      width: 100%;
      min-width: 0;

      :deep(.el-input-tag) { width: 100%; }
      .builtInTool { margin-top: 4px; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.5; }
    }

    :deep(.el-form-item__error) { position: static; padding-top: 6px; }
  }
}
.saveError { margin-bottom: 12px; text-align: left; }
</style>
