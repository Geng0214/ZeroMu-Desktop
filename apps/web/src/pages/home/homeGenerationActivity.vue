<template>
  <section v-if="activities.length" class="generationActivity" aria-labelledby="generationTitle">
    <header class="activityHeading">
      <h2 id="generationTitle">生成动态</h2>
      <button type="button" @click="center.open()">任务中心<icon-chevron-right :size="15" aria-hidden="true" /></button>
    </header>
    <ul class="activityList">
      <li v-for="item in activities" :key="item.task.id">
        <button type="button" class="activityItem" @click="center.open({ directory: item.task.directory, id: item.task.id })">
          <component :is="mediaIcons[item.task.mediaType]" class="activityIcon" :size="18" aria-hidden="true" />
          <span class="activityName" :title="item.task.request.prompt">{{ item.task.request.prompt.trim() || mediaLabels[item.task.mediaType] }}</span>
          <span class="activityStatus" :class="item.state">{{ item.label }}</span>
          <icon-chevron-right class="activityArrow" :size="16" aria-hidden="true" />
        </button>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { shallowRef, watch } from "vue";
import { IconMusic, IconPhoto, IconVideo } from "@tabler/icons-vue";
import axios from "axios";
import type { MediaTaskRecord } from "@toonflow/tools-scaffold/runtime";
import { useTaskCenterStore } from "@/stores/taskCenter";
import { useWorkspaceStore } from "@/stores/workspace";

type ActivityState = "active" | "attention" | "completed" | "cancelled";
type Activity = { task: MediaTaskRecord; state: ActivityState; label: string };

const workspace = useWorkspaceStore();
const center = useTaskCenterStore();
const activities = shallowRef<Activity[]>([]);
const mediaIcons = { image: IconPhoto, video: IconVideo, audio: IconMusic };
const mediaLabels = { image: "图片生成", video: "视频生成", audio: "音频生成" };
const statusDetails = {
  queued: ["active", "排队中"],
  submitting: ["active", "正在提交"],
  running: ["active", "生成中"],
  downloading: ["active", "保存结果中"],
  unknown: ["attention", "待核对"],
  interrupted: ["attention", "可恢复"],
  partial: ["attention", "部分完成"],
  failed: ["attention", "失败"],
  completed: ["completed", "已完成"],
  cancelled: ["cancelled", "已取消"],
} as const satisfies Record<MediaTaskRecord["status"], readonly [ActivityState, string]>;
const statusOrder = { active: 0, attention: 1, completed: 2, cancelled: 3 };
const recentCompletionWindow = 24 * 60 * 60 * 1000;

function describeTask(task: MediaTaskRecord): Activity {
  const [state, label] = task.collectionPending ? ["active", "登记结果中"] as const
    : task.collectionError ? ["attention", "候选待登记"] as const : statusDetails[task.status];
  return { task, state, label };
}

watch(() => workspace.project?.directory, (directory, _, onCleanup) => {
  activities.value = [];
  if (!directory) return;
  const lifetime = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let loading = false;

  async function refresh() {
    if (lifetime.signal.aborted || document.hidden || loading) return;
    clearTimeout(timer);
    loading = true;
    try {
      // ACT: 首页只读取最近 20 条记录。若需覆盖更早的活动任务，可给任务列表接口增加状态筛选。
      const { data } = await axios.get<{ data: { tasks: MediaTaskRecord[]; runningCount: number } }>("/api/ai/media/tasks/list", {
        params: { directory, limit: 20 },
        headers: { "x-toonflow-workspace": "1" },
        signal: lifetime.signal,
        timeout: 15000,
      });
      if (lifetime.signal.aborted) return;
      const cutoff = Date.now() - recentCompletionWindow;
      const { tasks, runningCount } = data.data;
      activities.value = tasks.filter(task => !task.archived).map(describeTask)
        .filter(item => item.state !== "cancelled" && (item.state !== "completed" || item.task.updatedAt >= cutoff))
        .sort((a, b) => statusOrder[a.state] - statusOrder[b.state] || b.task.updatedAt - a.task.updatedAt)
        .slice(0, 3);
      timer = setTimeout(refresh, runningCount || activities.value.some(item => item.state === "active") ? 5000 : 30000);
    } catch {
      if (!lifetime.signal.aborted) timer = setTimeout(refresh, 30000);
    } finally {
      loading = false;
    }
  }

  document.addEventListener("visibilitychange", refresh, { signal: lifetime.signal });
  onCleanup(() => { lifetime.abort(); clearTimeout(timer); });
  void refresh();
}, { immediate: true, flush: "sync" });
</script>

<style scoped lang="scss">
.generationActivity {
  margin-top: clamp(24px, 5dvh, 42px);

  .activityHeading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;

    h2 { margin: 0; font-size: 17px; font-weight: 600; }

    button {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      min-height: 32px;
      padding: 0 8px;
      border: 0;
      border-radius: var(--indexControlRadius);
      color: var(--homeAccent);
      background: transparent;
      font-size: 13px;

      &:hover { background: var(--homeRaised); }
    }
  }

  .activityList {
    display: grid;
    gap: 8px;
    padding: 0;
    margin: 0;
    list-style: none;

    .activityItem {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto auto;
      align-items: center;
      gap: 10px;
      min-height: 46px;
      width: 100%;
      padding: 8px 12px;
      border: 1px solid var(--homeLine);
      border-radius: var(--indexCardRadius);
      color: var(--homeText);
      background: color-mix(in srgb, var(--homeSurface) 80%, transparent);
      text-align: left;
      font-size: 13px;

      &:hover { background: var(--homeRaised); }

      .activityIcon { color: var(--homeAccent); }
      .activityName { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .activityStatus {
        color: var(--homeMuted);
        white-space: nowrap;

        &.active { color: var(--homeAccent); }
        &.attention { color: color-mix(in srgb, var(--el-color-warning) 50%, var(--homeText)); }
      }
      .activityArrow { color: var(--homeMuted); }
    }
  }
}
</style>
