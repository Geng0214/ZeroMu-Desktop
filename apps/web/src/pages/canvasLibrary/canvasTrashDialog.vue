<template>
  <el-dialog v-model="visible" title="画布回收站" width="min(500px, calc(100vw - 32px))" appendToBody
    :showClose="!operation" :closeOnClickModal="!operation" :closeOnPressEscape="!operation">
    <div class="trashBody" :aria-busy="loading || !!operation">
      <p v-if="loading" role="status">正在读取回收站…</p>
      <p v-else-if="loadError" role="alert">{{ loadError }}</p>
      <p v-else-if="!entries.length" role="status">回收站为空</p>
      <ul v-if="entries.length" class="trashList">
        <li v-for="item in entries" :key="item.key" class="trashRow">
          <div class="trashDetails">
            <strong :title="item.name">{{ item.name }}</strong>
            <span><time :datetime="new Date(item.deletedAt).toISOString()">{{ dateFormat.format(item.deletedAt) }}</time></span>
          </div>
          <div class="trashActions">
            <el-button v-if="canRestore(item)" size="small" :loading="operation?.kind === 'restore' && operation.key === item.key"
              :disabled="!!operation" :aria-label="`恢复 ${item.name}`" @click="restore(item)">恢复</el-button>
            <el-button size="small" type="danger" plain :loading="operation?.kind === 'purge' && operation.key === item.key"
              :disabled="!!operation" :aria-label="`彻底删除 ${item.name}`" @click="confirmPurge(item)">彻底删除</el-button>
          </div>
        </li>
      </ul>
    </div>
    <template #footer>
      <el-button size="small" type="danger" plain :loading="operation?.kind === 'purge' && !operation.key"
        :disabled="loading || !!operation || !!loadError || !entries.length" @click="confirmPurge()">清空回收站</el-button>
      <el-button size="small" type="primary" :loading="operation?.kind === 'restore' && !operation.key"
        :disabled="loading || !!operation || !!loadError || !restorableEntries.length" @click="restore()">全部恢复</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import axios from "axios";
import { ElMessage, ElMessageBox } from "element-plus";
import { t, translate } from "@toonflow/i18n/vue";
import { listIndependentCanvases, migrateIndependentCanvas, purgeIndependentCanvas, restoreIndependentCanvas, type TrashedIndependentCanvas } from "@/lib/independentCanvas";
import { listTrashedCanvases, purgeTrashedCanvas, restoreTrashedCanvas, type TrashedCanvas } from "./canvasTrash";
import { canvasNameKey } from "./canvasTransfer";

type TrashRow = (TrashedCanvas | TrashedIndependentCanvas) & { key: string };
const visible = defineModel<boolean>({ required: true });
const props = defineProps<{ activeNames: string[] }>();
const emit = defineEmits<{ changed: [] }>();
const entries = ref<TrashRow[]>([]);
const restorableEntries = computed(() => entries.value.filter(canRestore));
const loading = ref(false);
const loadError = ref("");
const operation = ref<{ kind: "restore" | "purge"; key?: string } | null>(null);
const dateFormat = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

function errorText(error: unknown) {
  return axios.isAxiosError(error) ? error.response?.data?.message || error.message : error instanceof Error ? error.message : String(error);
}

function canRestore(item: TrashRow) {
  return !("purging" in item && item.purging);
}

async function loadTrash(signal?: AbortSignal) {
  loadError.value = "";
  loading.value = true;
  try {
    const { trash, legacyDirectories } = await listIndependentCanvases(signal);
    const results = await Promise.allSettled(legacyDirectories.map(directory => listTrashedCanvases(directory, signal)));
    if (signal?.aborted) return;
    const rows: TrashRow[] = (trash ?? []).map(item => ({ ...item, key: item.canvasId }));
    const failures: string[] = [];
    for (const result of results) {
      if (result.status === "rejected") failures.push(errorText(result.reason));
      else for (const item of result.value) rows.push({ ...item, key: JSON.stringify([item.directory, item.path]) });
    }
    entries.value = rows.sort((left, right) => right.deletedAt - left.deletedAt);
    loadError.value = failures.join(" · ");
  } catch (error) {
    if (!signal?.aborted) loadError.value = errorText(error);
  } finally {
    if (!signal?.aborted) loading.value = false;
  }
}

watch(visible, async (open, _previous, onCleanup) => {
  if (!open) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  entries.value = [];
  await loadTrash(controller.signal);
});

async function restore(item?: TrashRow) {
  const items = item ? [item] : restorableEntries.value;
  if (operation.value || loading.value || !items.length || (item ? !canRestore(item) : loadError.value)) return;
  operation.value = { kind: "restore", key: item?.key };
  try {
    if (!item) {
      const title = translate("全部恢复");
      const confirmed = await ElMessageBox.confirm(t`将恢复回收站里的 ${items.length} 张画布。`, title, {
        confirmButtonText: title, cancelButtonText: translate("取消"), closeOnClickModal: false,
      }).then(() => true, () => false);
      if (!confirmed) return;
    }

    const failures: string[] = [];
    const occupiedNames = new Set(props.activeNames.map(canvasNameKey));
    let restored = 0;
    let changed = false;
    for (const entry of items) {
      try {
        let name: string;
        if ("canvasId" in entry) {
          name = (await restoreIndependentCanvas(entry.canvasId)).name;
        } else {
          const source = await restoreTrashedCanvas(entry, occupiedNames);
          changed = true;
          entries.value = entries.value.filter(row => row.key !== entry.key);
          occupiedNames.add(canvasNameKey(source.name));
          try {
            const { canvas, warnings } = await migrateIndependentCanvas({ directory: entry.directory, canvasPath: source.canvasPath });
            name = canvas.name;
            if (warnings.length) ElMessage.warning(warnings.join("；"));
          } catch (error) {
            throw new Error(t`已在原位置恢复“${source.name}”。迁入工作空间失败：${errorText(error)}`);
          }
        }
        occupiedNames.add(canvasNameKey(name));
        entries.value = entries.value.filter(row => row.key !== entry.key);
        changed = true;
        restored++;
        if (item) ElMessage.success(t`已恢复“${name}”`);
      } catch (error) {
        if (item) {
          if (changed) emit("changed");
          ElMessage.error(errorText(error));
          return;
        }
        failures.push(`${entry.name}：${errorText(error)}`);
      }
    }
    if (changed) emit("changed");
    if (failures.length) ElMessage.error(t`已恢复 ${restored} 张画布，${failures.length} 张未能恢复。${failures[0]}`);
    else if (!item) ElMessage.success(t`已恢复 ${restored} 张画布`);
  } finally {
    operation.value = null;
  }
}

async function confirmPurge(item?: TrashRow) {
  if (operation.value || loading.value || (!item && (loadError.value || !entries.value.length))) return;
  const items = item ? [item] : [...entries.value];
  operation.value = { kind: "purge", key: item?.key };
  try {
    const title = item ? translate("彻底删除") : translate("清空回收站");
    const message = item
      ? t`将彻底删除“${item.name}”及随它回收的素材。此操作无法撤销。`
      : t`将彻底删除回收站内的 ${items.length} 张画布及随它们回收的素材。此操作无法撤销。`;
    const confirmed = await ElMessageBox.confirm(message, title, {
      type: "warning", confirmButtonText: title, confirmButtonType: "danger", cancelButtonText: translate("取消"), closeOnClickModal: false,
    }).then(() => true, () => false);
    if (!confirmed) return;

    let removed = 0;
    const failures: string[] = [];
    for (const entry of items) {
      try {
        if ("canvasId" in entry) await purgeIndependentCanvas(entry.canvasId, entry.deletedAt);
        else await purgeTrashedCanvas(entry);
        entries.value = entries.value.filter(row => row.key !== entry.key);
        removed++;
      } catch (error) {
        failures.push(`${entry.name}：${errorText(error)}`);
      }
    }
    if (removed) emit("changed");
    if (failures.length) {
      await loadTrash();
      ElMessage.error(t`有 ${failures.length} 张画布未能彻底删除。${failures[0]}`);
      return;
    }
    ElMessage.success(item ? translate("画布已彻底删除") : translate("回收站已清空"));
  } finally {
    operation.value = null;
  }
}
</script>

<style scoped lang="scss">
.trashBody {
  > p {
    padding: 8px 0;
    margin: 0;
    color: var(--el-text-color-secondary);
    &[role="alert"] { color: var(--el-color-danger); }
  }

  .trashList {
    max-height: min(410px, 55dvh);
    padding: 0;
    margin: 0;
    overflow: auto;
    list-style: none;

    .trashRow {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 9px 4px;
      border-bottom: 1px solid var(--el-border-color-lighter);

      &:last-child { border-bottom: 0; }

      .trashDetails {
        display: grid;
        flex: 1;
        min-width: 0;
        gap: 3px;

        strong, span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        strong { color: var(--el-text-color-primary); font-size: 14px; font-weight: 600; }
        span { color: var(--el-text-color-secondary); font-size: 12px; }
      }

      .trashActions {
        display: flex;
        flex: none;
        gap: 6px;

        :deep(.el-button + .el-button) { margin-left: 0; }
      }
    }
  }
}
</style>
