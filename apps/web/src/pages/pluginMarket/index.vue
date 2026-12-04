<template>
  <libraryShell aria-label="插件市场">
    <section class="pluginMarket" aria-labelledby="pluginMarketTitle">
      <header class="indexPageHeader">
        <div class="indexPageHeading"><h1 id="pluginMarketTitle">插件市场</h1></div>
        <div class="indexPageActions">
          <a class="marketLink" href="https://api.toonflow.net/console/plugIn" target="_blank" rel="noopener noreferrer"><icon-external-link :size="16" aria-hidden="true" />打开网页版</a>
          <el-button v-if="token" :disabled="!!installingId" @click="setToken('')">退出登录</el-button>
        </div>
      </header>

      <nav class="marketToolbar" aria-label="插件列表">
        <button type="button" :aria-pressed="tab === 'online'" @click="changeTab('online')">浏览市场</button>
        <button type="button" :aria-pressed="tab === 'installed'" @click="changeTab('installed')">已安装</button>
      </nav>

      <localExtensions v-show="tab === 'installed'" ref="extensions" />

      <template v-if="tab === 'online'">
        <el-form v-if="!token" class="loginForm" labelPosition="top" autocomplete="off" @submit.prevent="login">
          <h2>登录 Toonflow 账号</h2>
          <el-form-item label="手机号或邮箱">
            <el-input v-model="credentials.userName" :maxlength="320" autocomplete="username" :disabled="authBusy" />
          </el-form-item>
          <el-form-item label="密码">
            <el-input v-model="credentials.password" type="password" :maxlength="4096" autocomplete="current-password" :disabled="authBusy" showPassword />
          </el-form-item>
          <el-form-item label="图形验证码">
            <div class="captchaRow">
              <el-input v-model="credentials.captcha" :maxlength="128" :disabled="authBusy" aria-label="图形验证码" />
              <button class="captchaButton" type="button" :disabled="authBusy" aria-label="刷新图形验证码" @click="refreshCaptcha">
                <img v-if="captchaImage" :src="captchaImage" alt="" />
                <span v-else>获取验证码</span>
              </button>
            </div>
          </el-form-item>
          <p v-if="loginError || captchaError" class="marketError" role="alert">{{ loginError || captchaError }}</p>
          <el-button type="primary" nativeType="submit" :loading="authBusy" :disabled="!captcha || !credentials.userName.trim() || !credentials.password || !credentials.captcha.trim()">登录</el-button>
        </el-form>

        <template v-else>
          <div class="catalogToolbar">
            <div class="marketToolbar" role="group" aria-label="插件类型">
              <button v-for="item in categories" :key="item.type" type="button" :aria-pressed="category === item.type" @click="category = item.type; page = 1">{{ item.label }}</button>
            </div>
            <form class="catalogSearch" role="search" @submit.prevent="applySearch">
              <el-input v-model="query" :maxlength="200" placeholder="搜索插件" aria-label="搜索插件" :prefixIcon="IconSearch" clearable @clear="applySearch" />
              <el-button nativeType="submit">搜索</el-button>
            </form>
          </div>
          <div v-if="catalogError" class="marketStatus" role="alert"><p>{{ catalogError }}</p><el-button @click="refreshKey++">重试</el-button></div>
          <p v-else-if="loading" class="marketStatus" role="status">正在加载插件…</p>
          <p v-else-if="!plugins.length" class="marketStatus" role="status">未找到相关插件</p>

          <div v-if="plugins.length" class="pluginGrid">
            <article v-for="plugin in plugins" :key="plugin.id" class="pluginCard">
              <div class="pluginCover">
                <img v-if="plugin.cover && !failedCovers.has(plugin.cover)" :src="plugin.cover" alt="" loading="lazy" referrerpolicy="no-referrer" @error="failedCovers.add(plugin.cover)" />
                <icon-puzzle v-else :size="32" :strokeWidth="1.5" aria-hidden="true" />
              </div>
              <div class="pluginDetails">
                <h2 :title="plugin.name">{{ plugin.name }}</h2>
                <p class="pluginMeta">{{ translate(typeLabels[plugin.type]) }}<template v-if="plugin.author"> · {{ plugin.author }}</template><template v-if="plugin.version"> · {{ plugin.version }}</template></p>
                <p v-if="plugin.description" class="pluginDescription" :title="plugin.description">{{ plugin.description }}</p>
                <div class="pluginActions">
                  <span v-if="isInstalled(plugin)">已安装</span>
                  <el-button v-else-if="canInstall(plugin)" type="primary" size="small" :disabled="!!installingId" :loading="installingId === plugin.id" @click="installPlugin(plugin)">安装</el-button>
                  <span v-else>暂不支持安装</span>
                </div>
              </div>
            </article>
          </div>
          <div v-if="!catalogError && total > pageSize" class="marketPagination">
            <el-pagination v-model:currentPage="page" :disabled="loading" :total="total" :pageSize="pageSize" :pagerCount="5" layout="prev, pager, next" />
          </div>
        </template>
      </template>
    </section>
  </libraryShell>
</template>

<script lang="ts">
// 市场会话只在当前客户端页面进程中复用。
let marketSession = "";
</script>

<script setup lang="ts">
import axios from "axios";
import { computed, h, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { onBeforeRouteLeave } from "vue-router";
import { ElMessage, ElMessageBox } from "element-plus";
import { IconExternalLink, IconPuzzle, IconSearch } from "@tabler/icons-vue";
import { translate } from "@toonflow/i18n/vue";
import type { MarketPlugin, PluginMarketPage } from "@toonflow/server/pluginMarket";
import libraryShell from "@/components/libraryShell.vue";
import localExtensions from "@/components/settings/panels/localExtensions/index.vue";

type Tab = "online" | "installed";
type Category = "all" | "node" | "tool" | "skill" | "agent";
type InstallablePlugin = MarketPlugin & { type: Exclude<Category, "all">; url: string; fileName: string };
const headers = { "x-toonflow-workspace": "1" };
const categories = [
  { type: "all", get label() { return translate("全部"); } },
  { type: "node", get label() { return translate("节点"); } },
  { type: "tool", get label() { return translate("工具"); } },
  { type: "skill", get label() { return translate("技能"); } },
  { type: "agent", get label() { return translate("Agent 团队"); } },
] as const;
const typeLabels = { node: "节点", tool: "工具", skill: "技能", agent: "Agent 团队", ext: "扩展" };
const fileSuffixes = { node: ".umd.js", tool: ".tool.js", agent: ".agent.zip" };
const pageSize = 12;
const tab = ref<Tab>("online");
const token = ref(marketSession);
const extensions = ref<InstanceType<typeof localExtensions>>();
const credentials = reactive({ userName: "", password: "", captcha: "" });
const captcha = ref<{ svg: string; captcha: string }>();
const captchaImage = computed(() => captcha.value ? "data:image/svg+xml;charset=utf-8," + encodeURIComponent(captcha.value.svg) : "");
const authRequest = new AbortController();
const authBusy = ref(false);
const captchaError = ref("");
const loginError = ref("");
const catalogError = ref("");
const loading = ref(false);
const plugins = ref<MarketPlugin[]>([]);
const failedCovers = reactive(new Set<string>());
const page = ref(1);
const total = ref(0);
const query = ref("");
const search = ref("");
const category = ref<Category>("all");
const refreshKey = ref(0);
const installingId = ref<number>();

function errorText(error: unknown, fallback: string) {
  return axios.isAxiosError(error) && typeof error.response?.data?.message === "string" ? error.response.data.message : fallback;
}

async function refreshCaptcha() {
  if (authBusy.value) return;
  authBusy.value = true;
  captcha.value = undefined;
  captchaError.value = "";
  credentials.captcha = "";
  try {
    const { data } = await axios.get("/api/pluginMarket/captcha", { headers, signal: authRequest.signal });
    captcha.value = data.data;
  } catch (error) {
    if (!authRequest.signal.aborted) captchaError.value = errorText(error, translate("无法获取 Toonflow 验证码，请重试"));
  } finally { authBusy.value = false; }
}

function setToken(value: string) {
  marketSession = token.value = value;
  page.value = 1;
  loginError.value = "";
  credentials.password = credentials.captcha = "";
  if (!value) void refreshCaptcha();
}

async function login() {
  if (authBusy.value || !captcha.value || !credentials.userName.trim() || !credentials.password || !credentials.captcha.trim()) return;
  loginError.value = "";
  authBusy.value = true;
  try {
    const { data } = await axios.post("/api/pluginMarket/login", { ...credentials, originalCaptcha: captcha.value.captcha }, { headers, signal: authRequest.signal });
    setToken(data.data.token);
  } catch (error) {
    if (!authRequest.signal.aborted) loginError.value = errorText(error, translate("Toonflow 登录失败，请核对账号、密码和验证码"));
  } finally {
    credentials.password = "";
    authBusy.value = false;
    if (!token.value && !authRequest.signal.aborted) void refreshCaptcha();
  }
}

function applySearch() {
  search.value = query.value.trim();
  page.value = 1;
  refreshKey.value++;
}

watch([tab, token, category, page, search, refreshKey], async ([activeTab, currentToken, type, currentPage, keyword], _, cleanup) => {
  const controller = new AbortController();
  cleanup(() => controller.abort());
  plugins.value = [];
  total.value = 0;
  failedCovers.clear();
  catalogError.value = "";
  loading.value = activeTab === "online" && !!currentToken;
  if (!loading.value) return;
  try {
    const { data } = await axios.post<{ data: PluginMarketPage }>("/api/pluginMarket/list", {
      page: currentPage, limit: pageSize, type, searchKeyword: keyword,
    }, { headers: { ...headers, Authorization: `Bearer ${currentToken}` }, signal: controller.signal });
    if (controller.signal.aborted) return;
    total.value = data.data.total;
    const lastPage = Math.max(1, Math.ceil(total.value / pageSize));
    if (currentPage > lastPage) page.value = lastPage;
    else plugins.value = data.data.list;
  } catch (error) {
    if (controller.signal.aborted) return;
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      setToken("");
      loginError.value = translate("登录已失效，请重新登录 Toonflow");
    } else catalogError.value = errorText(error, translate("无法读取 Toonflow 插件目录，请重试"));
  } finally {
    if (!controller.signal.aborted) loading.value = false;
  }
}, { immediate: true });

function canInstall(plugin: MarketPlugin): plugin is InstallablePlugin {
  return plugin.type !== "ext" && !!plugin.url && !!plugin.fileName;
}

function isInstalled(plugin: MarketPlugin) {
  const { type, identifier, fileName } = plugin;
  if (type === "ext" || !extensions.value) return false;
  if (extensions.value.hasInstalled(type, identifier)) return true;
  const suffix = type === "skill" ? undefined : fileSuffixes[type];
  return !!(suffix && fileName?.endsWith(suffix) && extensions.value.hasInstalled(type, fileName.slice(0, -suffix.length)));
}

async function installPlugin(plugin: InstallablePlugin) {
  if (installingId.value || isInstalled(plugin)) return;
  installingId.value = plugin.id;
  const { type, url, fileName } = plugin;
  try {
    const confirmed = await ElMessageBox.confirm(h("div", [
      h("p", fileName),
      h("p", new URL(url).hostname),
      h("p", translate("插件可能执行代码并访问本地文件，请仅安装信任来源的插件。")),
    ]), translate("安装插件"), { confirmButtonText: translate("确认安装"), cancelButtonText: translate("取消"), type: "warning" }).then(() => true, () => false);
    if (!confirmed) return;
    const { data } = await axios.post(`/api/${type}s/install`, { url, fileName }, { headers, timeout: 60000 });
    if (data.code !== 200 || typeof data.data?.name !== "string") throw new Error(translate("安装接口未返回有效的插件名称"));
    window.dispatchEvent(new CustomEvent("toonflow:plugin-installed", { detail: { type, name: data.data.name } }));
    ElMessage.success(translate("插件已安装"));
  } catch (error) {
    ElMessage.error(errorText(error, error instanceof Error ? error.message : translate("安装插件失败")));
  } finally { installingId.value = undefined; }
}

async function canLeave() {
  return !installingId.value && (await extensions.value?.canLeave() ?? true);
}

async function changeTab(value: Tab) {
  if (value !== tab.value && await canLeave()) tab.value = value;
}

onMounted(() => { if (!token.value) void refreshCaptcha(); });
onBeforeUnmount(() => authRequest.abort());
onBeforeRouteLeave(canLeave);
</script>

<style scoped lang="scss">
.pluginMarket {
  min-width: 0;

  .marketLink {
    display: inline-flex; align-items: center; gap: 6px; min-height: var(--indexControlHeight); padding: 0 10px;
    border: 1px solid var(--homeLine); border-radius: var(--indexControlRadius); color: var(--homeText);
    background: var(--homeSurface); font-size: 13px; text-decoration: none;
    &:hover { background: var(--homeRaised); }
  }

  .marketToolbar {
    display: flex; flex-wrap: wrap; gap: 6px;
    button {
      min-height: 32px; padding: 0 10px; border: 1px solid transparent; border-radius: var(--indexControlRadius);
      color: var(--homeMuted); background: transparent; font-size: 13px;
      &:hover, &[aria-pressed=true] { color: var(--homeText); background: var(--homeRaised); }
      &[aria-pressed=true] { font-weight: 600; }
    }
  }
  > .marketToolbar { margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid var(--homeLine); }

  .loginForm {
    width: min(100%, 390px); padding: 20px; border: 1px solid var(--homeLine);
    border-radius: var(--indexCardRadius); background: var(--homeSurface);
    h2 { margin: 0 0 16px; font-size: 17px; font-weight: 600; }
    .captchaRow {
      display: flex; align-items: center; gap: 8px; width: 100%;
      .el-input { min-width: 0; }
      .captchaButton {
        display: grid; place-items: center; flex: 0 0 100px; height: 34px; padding: 0; overflow: hidden;
        border: 1px solid var(--homeLine); border-radius: var(--indexControlRadius); color: var(--homeText);
        background: var(--homeRaised); font-size: 12px;
        img { width: 100%; height: 100%; object-fit: contain; background: #fff; }
      }
    }
    .marketError { color: var(--el-color-danger); font-size: 13px; }
  }

  .catalogToolbar {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 14px;
    .catalogSearch { display: flex; gap: 6px; width: min(100%, 300px); }
  }
  .marketStatus { padding: 32px 16px; color: var(--homeMuted); text-align: center; }
  .pluginGrid {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(min(var(--indexCardMin), 100%), 1fr)); gap: 14px;
    .pluginCard {
      display: flex; flex-direction: column; min-width: 0; overflow: hidden;
      border: 1px solid var(--homeLine); border-radius: var(--indexCardRadius); background: var(--homeSurface);
      .pluginCover {
        display: grid; place-items: center; width: 100%; aspect-ratio: 16 / 9; color: var(--homeMuted); background: var(--homeRaised);
        img { width: 100%; height: 100%; object-fit: cover; }
      }
      .pluginDetails {
        display: flex; flex: 1; flex-direction: column; gap: 7px; padding: 11px;
        h2 { margin: 0; overflow: hidden; font-size: 14px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
        p { margin: 0; color: var(--homeMuted); font-size: 12px; }
        .pluginMeta { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
        .pluginDescription { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; line-height: 1.55; overflow-wrap: anywhere; }
        .pluginActions { min-height: 24px; margin-top: auto; color: var(--homeMuted); font-size: 12px; }
      }
    }
  }
  .marketPagination { display: flex; justify-content: center; padding: 18px 0; }
}
</style>
