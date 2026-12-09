<template>
  <section class="accountPanel">
    <p v-if="loading" role="status">正在读取账号状态…</p>
    <template v-else-if="gateway">
      <div v-if="gateway.account || gateway.origin" class="accountSummary">
        <div>
          <strong>{{ gateway.account?.username || "New API 中转站" }}</strong>
          <a :href="gateway.account?.origin || gateway.origin" target="_blank" rel="noopener noreferrer">{{ gateway.account?.origin || gateway.origin }}</a>
        </div>
        <span v-if="gateway.account" class="connectionState" :class="{ connected: gateway.account.connected }">{{ gateway.account.connected ? "已登录" : "需要重新登录" }}</span>
      </div>

      <div v-if="gateway.account" class="accountActions">
        <p aria-live="polite">{{ gateway.account.connected ? `已同步 ${gateway.account.modelCount} 个创作模型` : "请退出后重新登录以恢复模型访问。" }}</p>
        <div class="buttons">
          <el-button v-if="gateway.account.connected && gateway.account.origin === gateway.origin" :loading="working === 'refreshModels'" :disabled="!!working" @click="run('refreshModels')">同步模型</el-button>
          <el-button :loading="working === 'logout'" :disabled="!!working" @click="run('logout')">退出登录</el-button>
        </div>
      </div>

      <form v-else-if="gateway.origin" class="loginForm" @submit.prevent="submit">
        <template v-if="flowToken">
          <label for="zeroMuAccountCode">双重验证</label>
          <el-input id="zeroMuAccountCode" v-model="code" autocomplete="one-time-code" aria-label="验证器动态码或恢复码" placeholder="验证器动态码或恢复码" :maxlength="32" :disabled="!!working" />
        </template>
        <template v-else>
          <label for="zeroMuAccountUsername">用户名</label>
          <el-input id="zeroMuAccountUsername" v-model="username" autocomplete="username" :maxlength="128" :disabled="!!working" required />
          <label for="zeroMuAccountPassword">密码</label>
          <el-input id="zeroMuAccountPassword" v-model="password" type="password" autocomplete="current-password" :maxlength="512" :disabled="!!working" showPassword required />
        </template>
        <div class="buttons">
          <el-button nativeType="submit" type="primary" :loading="working === 'login' || working === 'verify'" :disabled="!!working || (flowToken ? !code.trim() : !username.trim() || !password)">{{ flowToken ? "验证并登录" : "登录" }}</el-button>
          <el-button v-if="flowToken" :disabled="!!working" @click="resetVerification">返回</el-button>
        </div>
      </form>
      <p v-else>此客户端尚未配置零幕中转站地址。</p>
      <p v-if="!gateway.account" class="personalChannel">使用自己的厂商 Key 时，可直接在「模型配置」添加渠道。</p>
    </template>
    <p v-if="error" class="errorMessage" role="alert">{{ error }}</p>
    <el-button v-if="!loading && !gateway" @click="load">重试</el-button>
  </section>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import axios from "axios";
import { invalidateNodeModels } from "@toonflow/nodes-scaffold/modelCatalog";
import { syncSettings } from "@/stores/settings";

type AccountStatus = { origin: string; account: { username: string; origin: string; modelCount: number; connected: boolean } | null };
type AccountChange = AccountStatus & { settings: Record<string, unknown> };
type AccountAction = "login" | "verify" | "refreshModels" | "logout";

const props = defineProps<{ visible?: boolean }>();
const gateway = ref<AccountStatus>();
const loading = ref(false);
const working = ref<AccountAction>();
const error = ref("");
const username = ref("");
const password = ref("");
const flowToken = ref("");
const code = ref("");
const headers = { "x-toonflow-workspace": "1" };

function message(cause: unknown) {
  if (axios.isAxiosError(cause)) return cause.response?.data?.message || "无法访问零幕账号服务，请稍后重试";
  return cause instanceof Error ? cause.message : "账号操作失败，请稍后重试";
}

async function load() {
  if (loading.value) return;
  loading.value = true;
  error.value = "";
  try {
    const { data } = await axios.get<{ code: number; data: AccountStatus; message: string }>("/api/zeroMuAccount/get", { headers, timeout: 12000 });
    if (data.code !== 200) throw new Error(data.message);
    gateway.value = data.data;
  } catch (cause) { error.value = message(cause); }
  finally { loading.value = false; }
}

function resetVerification() {
  password.value = "";
  flowToken.value = "";
  code.value = "";
  error.value = "";
}

async function run(action: AccountAction, body?: Record<string, string>) {
  if (working.value) return;
  working.value = action;
  error.value = "";
  try {
    await syncSettings(async () => {
      const { data } = await axios.post<{ code: number; data: AccountChange | { flowToken: string }; message: string }>(`/api/zeroMuAccount/${action}`, body ?? {}, { headers, timeout: 85000 });
      if (data.code !== 200) throw new Error(data.message);
      if ("flowToken" in data.data) {
        flowToken.value = data.data.flowToken;
        return;
      }
      const { settings, ...status } = data.data;
      gateway.value = status;
      resetVerification();
      return settings;
    });
    if (!flowToken.value) invalidateNodeModels("media");
  } catch (cause) { error.value = message(cause); }
  finally {
    password.value = "";
    code.value = "";
    working.value = undefined;
  }
}

function submit() {
  if (flowToken.value && code.value.trim()) return run("verify", { flowToken: flowToken.value, code: code.value.trim() });
  if (username.value.trim() && password.value) return run("login", { username: username.value.trim(), password: password.value });
}

defineExpose({ canLeave: async () => !working.value });
watch(() => props.visible, visible => {
  if (visible) void load();
  else resetVerification();
}, { immediate: true });
</script>

<style lang="scss" scoped>
.accountPanel {
  max-width: 440px;
  color: var(--el-text-color-regular);
  line-height: 1.5;

  .accountSummary {
    display: flex;
    justify-content: space-between;
    align-items: start;
    gap: 16px;
    padding: 0 0 18px;
    border-bottom: 1px solid var(--el-border-color-lighter);

    strong { display: block; font-size: 16px; color: var(--el-text-color-primary); overflow-wrap: anywhere; }
    a { display: inline-block; margin-top: 4px; color: var(--el-color-primary); overflow-wrap: anywhere; }
    .connectionState { flex-shrink: 0; color: var(--el-text-color-secondary); }
    .connected { color: var(--el-color-success-dark-2); }
  }

  .loginForm {
    display: grid;
    margin-top: 18px;
    gap: 8px;

    label { color: var(--el-text-color-primary); font-weight: 600; }
    label:not(:first-child) { margin-top: 8px; }
    .buttons { margin-top: 10px; }
  }

  .buttons { display: flex; flex-wrap: wrap; gap: 8px; }
  .buttons :deep(.el-button + .el-button) { margin-left: 0; }
  .personalChannel { margin-top: 20px; color: var(--el-text-color-secondary); }
  .errorMessage { color: var(--el-color-danger-dark-2); margin-top: 16px; overflow-wrap: anywhere; }
}
</style>
