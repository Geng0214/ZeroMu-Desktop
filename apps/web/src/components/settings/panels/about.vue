<template>
  <div class="about">
    <div class="brand">
      <div class="brandMark"><img class="brandLogo" :src="logoUrl" alt="零幕徽标" /></div>
      <div class="brandInfo">
        <h3>零幕 · ZEROMU</h3>
        <p>从零开始，创造第一幕。</p>
        <div class="brandMeta">
          <span>v{{ currentVersion }}</span>
          <el-tag v-if="snapshot?.channel" type="info" size="small" round>{{ snapshot.channel }}</el-tag>
        </div>
      </div>
    </div>

    <el-card class="infoCard updateCard" shadow="never">
      <div class="cardHeader">
        <div class="updateCopy">
          <div class="cardLabel">
            <icon-refresh :size="18" aria-hidden="true" />
            <span>零幕版本更新</span>
          </div>
        </div>
        <div class="updateActions">
          <desktopUpdateButton plain :disabled="sourceSaving" />
        </div>
      </div>
      <p v-if="!isDesktop" class="cardDescription">版本检查和安装更新需在 Windows 桌面客户端中进行。</p>
      <details class="updateSettings">
        <summary>更新源设置</summary>
        <p>填写零幕发布方提供的 HTTPS 更新目录地址。保存后，版本检查使用此地址。</p>
        <form class="updateSourceForm" @submit.prevent="saveCustomUpdateUrl">
          <el-input v-model="updateUrlDraft" aria-label="更新源目录地址" placeholder="https://example.com/desktopUpdates" :disabled="sourceSaving || working" clearable />
          <el-button nativeType="submit" :loading="sourceSaving" :disabled="working">保存更新源</el-button>
        </form>
        <el-text v-if="updateUrlError" type="danger" role="alert">{{ updateUrlError }}</el-text>
      </details>
      <div v-if="snapshot?.hash" class="buildInfo">
        <span>构建标识</span>
        <code>{{ snapshot.hash }}</code>
      </div>
      <div v-if="snapshot?.installFailure" class="installFailureNotice" role="alert">
        <strong>上次更新未成功</strong>
        <p>{{ snapshot.installFailure.message }}</p>
        <p>请前往零幕发布页获取完整安装包，关闭客户端后重新安装。项目和素材请先备份。</p>
        <el-button tag="a" type="primary" size="small" :href="snapshot.installFailure.downloadUrl" target="_blank" rel="noopener noreferrer">前往下载页</el-button>
      </div>
    </el-card>

    <nav class="repositoryLinks" aria-label="项目信息">
      <a class="repositoryLink" href="https://github.com/Geng0214/ZeroMu-Desktop" target="_blank" rel="noopener noreferrer"><icon-brand-github class="repositoryIcon" :size="22" /><span class="repositoryTitle">零幕 · GitHub 项目</span><icon-external-link :size="16" /></a>
    </nav>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import axios from "axios";
import { ElMessage } from "element-plus";
import { IconRefresh, IconBrandGithub, IconExternalLink } from "@tabler/icons-vue";
import logoUrl from "@toonflow/assets/zeromuIcon.png";
import desktopUpdateButton from "@/components/desktopUpdateButton.vue";
import { saveSettings } from "@/stores/settings";
import {
  desktopUpdateCustomUrl as customUpdateUrl,
  desktopUpdateSnapshot as snapshot,
  desktopUpdateAction as action,
  runDesktopUpdate,
} from "@/stores/desktopUpdate";

const isDesktop = new URLSearchParams(window.location.search).get("desktop") === "1";
const currentVersion = computed(() => snapshot.value?.version || import.meta.env.appVersion);
const sourceSaving = ref(false);
const updateUrlDraft = ref(customUpdateUrl.value);
const updateUrlError = ref("");
const working = computed(() => !!action.value);
onMounted(async () => {
  if (!isDesktop) return;
  try {
    await runDesktopUpdate("read");
  } catch {
    // ACT: 状态读取失败仍显示构建版本；检查按钮会展示具体错误。
  }
});

async function saveCustomUpdateUrl() {
  if (sourceSaving.value || working.value) return;
  updateUrlError.value = "";
  const url = updateUrlDraft.value.trim();
  try {
    if (url) {
      if (!URL.canParse(url)) throw new Error("请输入有效的 HTTPS 更新目录地址");
      const parsed = new URL(url);
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
      if (!(parsed.protocol === "https:" || parsed.protocol === "http:" && local) || parsed.username || parsed.password || parsed.search || parsed.hash || url.length > 2048)
        throw new Error("请输入不含账号、查询参数或锚点的 HTTPS 地址；仅本机测试允许 HTTP");
    }
    sourceSaving.value = true;
    await saveSettings(() => ({ desktopUpdateCustomUrl: url, desktopUpdateSource: url ? "custom" : "official" }));
    updateUrlDraft.value = url;
    ElMessage.success("更新源已保存");
  } catch (error) { updateUrlError.value = error instanceof Error ? getUpdateError(error) : "保存更新源失败，请重试"; }
  finally { sourceSaving.value = false; }
}

function getUpdateError(error: unknown) {
  return axios.isAxiosError<{ message?: string }>(error) ? error.response?.data?.message || error.message : error instanceof Error ? error.message : String(error);
}
</script>

<style lang="scss" scoped>
.about {
  display: flex;
  flex-direction: column;
  gap: 24px;

  .cardDescription, .updateSettings p { margin: 12px 0; color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.7; }
  .updateSettings { margin-top: 16px; summary { cursor: pointer; font-size: 13px; color: var(--el-text-color-regular); } summary:focus-visible { outline: 2px solid var(--el-color-primary); } }
  .updateSourceForm { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; .el-input { flex: 1 1 240px; } }
  .brand {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 4px 0 12px;

    .brandMark {
      display: grid;
      place-items: center;
      flex-shrink: 0;
      width: 60px;
      height: 60px;
      border-radius: calc(var(--ui-radius) * 1.5);
      background: #e9f6f1;

      .brandLogo {
        width: 42px;
        height: 42px;
        object-fit: contain;

        .dark & {
          filter: none;
        }
      }
    }

    .brandInfo {
      min-width: 0;

      h3 {
        margin: 0 0 8px;
        color: var(--el-text-color-primary);
        font-size: 20px;
        font-weight: 600;
      }
      p { margin: 0 0 12px; color: var(--el-text-color-secondary); font-size: 13px; }

      .brandMeta {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        color: var(--el-text-color-secondary);
        font-size: 12px;
      }
    }
  }

  .infoCard {
    min-width: 0;
    border-radius: calc(var(--ui-radius) * 1);

    :deep(.el-card__body) {
      padding: 14px;
    }

    .cardHeader {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;

      .cardLabel {
        display: flex;
        align-items: center;
        gap: 8px;
        color: var(--el-text-color-primary);
        font-size: 14px;
        font-weight: 600;
      }
    }

    &.updateCard {
      .cardHeader {
        .updateCopy {
          flex: 1;
          min-width: 120px;

          .cardDescription {
            margin-top: 4px;
          }
        }

        .updateActions {
          display: flex;
          align-items: center;
          gap: 8px;

          :deep(.el-select) {
            width: 120px;
          }
        }
      }
    }

    .buildInfo {
      display: flex;
      align-items: baseline;
      flex-wrap: wrap;
      gap: 8px 12px;
      margin-top: 12px;
      color: var(--el-text-color-secondary);
      font-size: 12px;

      code {
        overflow-wrap: anywhere;
      }
    }

    .installFailureNotice {
      margin-top: 14px;
      padding: 12px;
      border-radius: var(--ui-radius);
      background: var(--el-color-danger-light-9);

      strong { color: var(--el-color-danger); }
      p { margin: 8px 0 12px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
    }

  }
    .repositoryLinks {
      display: grid;
      gap: 4px;
      .repositoryLink {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 10px 0;
        color: var(--el-text-color-regular);
        text-decoration: none;
        font-size: 13px;
        line-height: 1.6;
        &:hover { color: var(--el-color-primary); }
        .repositoryTitle, .repositoryInfo { flex: 1; }
        > svg { flex-shrink: 0; }

        &:focus-visible {
          outline: 2px solid var(--el-color-primary);
          outline-offset: -2px;
          border-radius: calc(var(--ui-radius) * 1);
        }

        .repositoryIcon,
        .externalIcon {
          flex-shrink: 0;
        }
        .externalIcon {
          color: var(--el-text-color-secondary);
        }

        .repositoryInfo {
          display: flex;
          flex: 1;
          flex-direction: column;
          gap: 6px;
          min-width: 0;

          .repositoryTitle {
            font-size: 13px;
            font-weight: 400;
          }
        }
      }
    }
}
</style>
