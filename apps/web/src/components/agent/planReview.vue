<template>
  <section class="planReview" aria-label="计划评审">
    <strong class="planHeading"><icon-list-details :size="16" aria-hidden="true" /> 计划评审</strong>
    <messageMarkdown v-if="plan" class="planText" :content="plan" :directory="directory" />
    <template v-if="waiting">
      <el-input v-if="revising" v-model="feedback" type="textarea" aria-label="修改意见" placeholder="说明希望调整的内容" :maxlength="8000" :rows="3" />
      <div class="planActions">
        <template v-if="revising">
          <el-button type="primary" size="small" :disabled="!directory" :loading="submitting" @click="submit('reject')">提交修改意见</el-button>
          <el-button size="small" :disabled="submitting" @click="revising = false">返回</el-button>
        </template>
        <template v-else>
          <el-button type="primary" size="small" :disabled="!directory" :loading="submitting" @click="submit('approve')">批准并执行</el-button>
          <el-button size="small" :disabled="!directory || submitting" @click="revising = true">要求修改</el-button>
        </template>
      </div>
    </template>
    <span v-else-if="status" class="planStatus" role="status">{{ status }}</span>
    <span v-if="error" class="planError" role="alert">{{ error }}</span>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { IconListDetails } from "@tabler/icons-vue";
import axios from "axios";
import type { AgentToolCall } from "@toonflow/server/agent/types";
import messageMarkdown from "@/components/messageMarkdown.vue";

const props = defineProps<{ tool: AgentToolCall; directory?: string }>();
const revising = ref(false);
const submitting = ref(false);
const feedback = ref("");
const error = ref("");
const decision = ref<"approve" | "reject">();
const plan = computed(() => {
  const args = props.tool.args as { plan?: unknown } | undefined;
  return props.tool.question?.question || (typeof args?.plan === "string" ? args.plan : "");
});
const waiting = computed(() => props.tool.status === "running" && !!props.tool.question?.callId && !decision.value);
const status = computed(() => {
  if (decision.value === "approve" || typeof props.tool.result === "string" && props.tool.result.includes("用户已批准这份计划")) return "计划已批准";
  if (decision.value === "reject" || typeof props.tool.result === "string" && /用户要求修改计划|计划未获批准/.test(props.tool.result)) return "已提交修改请求";
  if (props.tool.status === "interrupted") return "评审已停止";
  if (props.tool.status === "error") return "评审未完成";
  return "";
});
watch(() => props.tool.question?.callId, callId => {
  if (!callId) return;
  decision.value = undefined;
  feedback.value = "";
  revising.value = false;
  error.value = "";
});

async function submit(value: "approve" | "reject") {
  const callId = props.tool.question?.callId;
  if (!callId || !props.directory || submitting.value || !waiting.value) return;
  submitting.value = true;
  error.value = "";
  try {
    const response = await axios.post("/api/agent/answer", {
      directory: props.directory, callId, values: { decision: value, ...(value === "reject" && feedback.value.trim() ? { feedback: feedback.value.trim() } : {}) },
    }, { headers: { "x-toonflow-workspace": "1" } });
    if (response.data.code !== 200) throw new Error(response.data.message || "提交失败，请重试");
    decision.value = value;
  } catch (cause) {
    error.value = axios.isAxiosError(cause) ? cause.response?.data?.message || "提交失败，请重试" : cause instanceof Error ? cause.message : "提交失败，请重试";
  } finally {
    submitting.value = false;
  }
}
</script>

<style scoped lang="scss">
.planReview {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 4px 0 8px;
  padding: 10px;
  border: 1px solid var(--el-border-color-light);
  border-radius: var(--ui-radius, 8px);
  background: var(--el-fill-color-extra-light);

  .planHeading { display: flex; align-items: center; gap: 6px; color: var(--el-text-color-primary); }
  .planText { max-height: 42vh; overflow: auto; }
  .planActions { display: flex; flex-wrap: wrap; gap: 8px; .el-button { margin: 0; } }
  .planStatus { color: var(--el-text-color-secondary); font-size: 12px; }
  .planError { color: var(--el-color-danger); font-size: 12px; }
}
</style>
