<template>
  <el-popover
    v-model:visible="visible"
    :trigger="['hover', 'focus', 'click']"
    placement="top-end"
    :width="260"
    :offset="8"
    :showArrow="false"
    popperClass="agentContextPopover">
    <template #reference>
      <el-button class="composerAction" text circle :aria-label="percent == null ? '查看上下文用量，暂无数据' : `查看上下文用量，已使用 ${percent.toFixed(1)}%`" title="查看上下文用量">
        <el-progress type="circle" :width="15" :strokeWidth="2" :percentage="progress" :color="contextColor" :showText="false" aria-hidden="true" />
      </el-button>
    </template>
    <div class="contextUsage">
      <div class="contextLine"><strong>上下文用量</strong><span class="contextHint">估算</span></div>
      <template v-if="usage?.tokens != null && percent != null">
        <div class="contextLine"><span>{{ usage.tokens.toLocaleString() }} / {{ tokenLimit?.toLocaleString() }} tok</span><span>{{ percent.toFixed(1) }}%</span></div>
        <el-progress :percentage="progress" :color="contextColor" :showText="false" />
      </template>
      <span v-else class="contextHint">{{ usage ? "等待下一次回复更新用量" : "尚无用量数据" }}</span>
      <div v-if="stats" class="contextStats">
        <strong>对话累计用量</strong>
        <div class="contextLine"><span>输入</span><span>{{ inputTokens.toLocaleString() }} tok</span></div>
        <div class="contextLine"><span>输出</span><span>{{ stats.tokens.output.toLocaleString() }} tok</span></div>
        <div v-if="inputTokens > 0" class="contextLine"><span>缓存命中</span><span>{{ (stats.tokens.cacheRead / inputTokens * 100).toFixed(1) }}%</span></div>
        <div v-if="stats.tokensPerSecond !== undefined" class="contextLine"><span>生成速度</span><span>{{ stats.tokensPerSecond.toFixed(1) }} tok/s</span></div>
      </div>
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { AgentContext, AgentStats } from "@toonflow/server/agent/types";

const props = defineProps<{ active: boolean; usage?: AgentContext; stats?: AgentStats; contextWindow?: number }>();
const visible = ref(false);
const tokenLimit = computed(() => props.usage?.contextWindow || props.contextWindow);
const percent = computed(() => props.usage?.percent ?? (props.usage?.tokens != null && tokenLimit.value ? props.usage.tokens / tokenLimit.value * 100 : null));
const progress = computed(() => Math.min(100, Math.max(0, percent.value ?? 0)));
const contextColor = computed(() => progress.value >= 90 ? "var(--el-color-danger)" : progress.value >= 75 ? "var(--el-color-warning)" : "var(--el-color-primary)");
const inputTokens = computed(() => props.stats ? props.stats.tokens.input + props.stats.tokens.cacheRead + props.stats.tokens.cacheWrite : 0);
watch(() => props.active, active => { if (!active) visible.value = false; });
</script>

<style lang="scss">
.agentContextPopover {
  .contextUsage {
    display: flex;
    flex-direction: column;
    gap: 10px;
    font-size: 12px;

    strong { color: var(--el-text-color-primary); font-weight: 600; }
    .contextHint { color: var(--el-text-color-secondary); }
    .contextLine { display: flex; justify-content: space-between; gap: 8px; font-variant-numeric: tabular-nums; }
    .contextStats { display: flex; flex-direction: column; gap: 7px; padding-top: 10px; border-top: 1px solid var(--el-border-color-lighter); }
  }
}
</style>
