<template>
  <el-dialog
    v-model="visible"
    class="updateBox"
    width="min(460px, calc(100vw - 32px))"
    alignCenter
    appendToBody
    destroyOnClose
    :showClose="false"
    :closeOnClickModal="false"
    @opened="emit('opened')">
    <template #header="{ titleId, close }">
      <div class="updateHeader">
        <h2 :id="titleId" class="updateTitle">更新记录</h2>
        <button class="closeButton" type="button" aria-label="关闭更新说明" @click="close">
          <icon-x :size="20" aria-hidden="true" />
        </button>
      </div>
    </template>

    <section class="releaseSection">
      <div class="releaseContent" tabindex="0" role="region" :aria-label="translate('更新内容')">
        <h3 v-if="latestRelease" class="releaseVersion">v{{ latestRelease.version }}</h3>
        <messageMarkdown v-if="latestRelease?.summary" :content="latestRelease.summary" />
        <p v-else>此版本暂无更新记录</p>
      </div>
    </section>

    <template v-if="isDesktop" #footer>
      <desktopUpdateButton />
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent } from "vue";
import { translate } from "@toonflow/i18n/vue";
import desktopUpdateButton from "./desktopUpdateButton.vue";
import updateNotes from "./updateBox.md?raw";

const visible = defineModel<boolean>({ default: false });
const emit = defineEmits<{ opened: [] }>();
const props = defineProps<{ version: string }>();
const messageMarkdown = defineAsyncComponent(() => import("./messageMarkdown.vue"));
const isDesktop = new URLSearchParams(window.location.search).get("desktop") === "1";
const versionOrder = new Intl.Collator("en", { numeric: true });
const releaseHistory = updateNotes.split(/^## (?=\d+\.\d+\.\d+[ \t]*\r?$)/m).slice(1).map(section => {
  const [version = "", ...lines] = section.trim().split(/\r?\n/);
  const [summary = ""] = lines.join("\n").split(/^<!-- details -->$/m, 1);
  return { version: version.trim(), summary: summary.trim() };
}).sort((first, second) => versionOrder.compare(second.version, first.version));
const latestRelease = computed(() => releaseHistory.find(release => !props.version || versionOrder.compare(release.version, props.version) <= 0));
</script>

<style lang="scss">
.el-dialog.updateBox {
  --el-dialog-padding-primary: 0;
  --updatePadding: 22px;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--ui-radius-large);
  background: var(--el-bg-color-overlay);
  box-shadow: 0 24px 80px #0003;

  .el-dialog__header {
    margin: 0;
    padding: 18px var(--updatePadding) 10px;

    .updateHeader {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;

      .updateTitle {
        min-width: 0;
        margin: 0;
        color: var(--el-text-color-primary);
        font-size: 18px;
        line-height: 1.4;
        font-weight: 600;
      }

      .closeButton {
        display: grid;
        place-items: center;
        flex-shrink: 0;
        width: 32px;
        height: 32px;
        padding: 0;
        border: 0;
        border-radius: var(--ui-radius-small);
        color: var(--el-text-color-secondary);
        background: transparent;
        cursor: pointer;

        &:hover { color: var(--el-text-color-primary); background: var(--el-fill-color); }
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
      }
    }
  }

  .el-dialog__body {
    padding: 0;

    .releaseSection {
      padding-bottom: 18px;

      .releaseContent {
        max-height: min(50dvh, 410px);
        overflow: auto;
        overscroll-behavior: contain;
        padding: 0 var(--updatePadding);
        color: var(--el-text-color-regular);
        font-size: 13px;
        line-height: 1.65;

        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }

        .releaseVersion {
          margin: 0 0 8px;
          color: var(--el-text-color-secondary);
          font-size: 13px;
          font-weight: 600;
        }

        .messageMarkdown {
          h1, h2, h3, h4 { font-size: 14px; line-height: 1.7; }
          p, ul, ol { margin-top: 8px; margin-bottom: 8px; }
          ul, ol {
            li {
              padding: 3px 0 3px 2px;

              p { margin: 0; }
            }
          }
          a { overflow-wrap: anywhere; }
          img { max-width: 100%; }
        }
      }
    }
  }

  .el-dialog__footer {
    padding: 12px var(--updatePadding) 16px;
    border-top: 1px solid var(--el-border-color-lighter);
  }

  @media (max-width: 480px) { --updatePadding: 16px; }
}
</style>
