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
      <select v-model="selectedVersion" class="versionPicker" aria-label="版本">
        <option v-if="version && !hasCurrentRelease" :value="version">{{ `v${version} · ${translate('当前版本')}` }}</option>
        <option v-for="release in releaseHistory" :key="release.version" :value="release.version">
          {{ release.version === version ? `v${release.version} · ${translate('当前版本')}` : `v${release.version}` }}
        </option>
      </select>
      <div ref="releaseContent" class="releaseContent" tabindex="0" role="region" :aria-label="`${translate('更新内容')} v${selectedVersion}`">
        <messageMarkdown v-if="selectedRelease?.summary" :content="selectedRelease.summary" />
        <p v-else>此版本暂无更新记录</p>
        <details v-if="selectedRelease?.details" :key="selectedVersion" class="releaseDetails">
          <summary>完整说明</summary>
          <messageMarkdown :content="selectedRelease.details" />
        </details>
      </div>
    </section>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from "vue";
import { translate } from "@toonflow/i18n/vue";
import updateNotes from "./updateBox.md?raw";

const visible = defineModel<boolean>({ default: false });
const emit = defineEmits<{ opened: [] }>();
const props = defineProps<{ version: string }>();
const messageMarkdown = defineAsyncComponent(() => import("./messageMarkdown.vue"));
const versionOrder = new Intl.Collator("en", { numeric: true });
const releaseHistory = updateNotes.split(/^## (?=\d+\.\d+\.\d+[ \t]*\r?$)/m).slice(1).map(section => {
  const [version = "", ...lines] = section.trim().split(/\r?\n/);
  const [summary = "", details = ""] = lines.join("\n").split(/^<!-- details -->$/m, 2);
  return { version: version.trim(), summary: summary.trim(), details: details.trim() };
}).sort((first, second) => versionOrder.compare(second.version, first.version));
const selectedVersion = ref("");
const releaseContent = ref<HTMLElement>();
const hasCurrentRelease = computed(() => releaseHistory.some(release => release.version === props.version));
const selectedRelease = computed(() => releaseHistory.find(release => release.version === selectedVersion.value));

watch([visible, () => props.version], ([open, version]) => {
  if (open) selectedVersion.value = version || releaseHistory[0]?.version || "";
}, { immediate: true });

watch(selectedVersion, () => { if (releaseContent.value) releaseContent.value.scrollTop = 0; });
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

      .versionPicker {
        max-width: calc(100% - 2 * var(--updatePadding));
        min-height: 32px;
        margin: 0 var(--updatePadding) 10px;
        padding: 0 8px;
        border: 1px solid var(--el-border-color);
        border-radius: var(--ui-radius-small);
        color: var(--el-text-color-primary);
        background: var(--el-bg-color);
        font: inherit;
        font-size: 13px;
        cursor: pointer;
        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
      }

      .releaseContent {
        max-height: min(50dvh, 410px);
        overflow: auto;
        overscroll-behavior: contain;
        padding: 0 var(--updatePadding);
        color: var(--el-text-color-regular);
        font-size: 13px;
        line-height: 1.65;

        &:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: -2px; }

        .releaseDetails {
          margin-top: 8px;
          > summary {
            width: fit-content;
            min-height: 30px;
            padding: 4px 0;
            color: var(--el-text-color-secondary);
            cursor: pointer;
            &:hover { color: var(--el-text-color-primary); }
            &:focus-visible { outline: 2px solid var(--el-color-primary); }
          }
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

  @media (max-width: 480px) { --updatePadding: 16px; }
}
</style>
