import { ElMessage } from "element-plus";
import { computed, ref } from "vue";
import { desktopUpdateSnapshot } from "@/stores/desktopUpdate";
import { saveSettings, settings } from "@/stores/settings";

export const updateNotesVisible = ref(false);
export const updateNotesVersion = ref<string>();
const updateNotesRevision = import.meta.env.updateNotesRevision ?? "";
export const hasUnreadUpdateNotes = computed(() => !!updateNotesRevision && settings.value.updateNotesReadRevision !== updateNotesRevision);

export function openUpdateNotes() {
  updateNotesVersion.value = desktopUpdateSnapshot.value?.version || import.meta.env.appVersion || "";
  updateNotesVisible.value = true;
}

export function markUpdateNotesRead() {
  if (!hasUnreadUpdateNotes.value) return;
  void saveSettings(current => current.updateNotesReadRevision === updateNotesRevision ? undefined : { updateNotesReadRevision: updateNotesRevision })
    .catch(() => ElMessage.error("设置保存失败，请稍后重试"));
}
