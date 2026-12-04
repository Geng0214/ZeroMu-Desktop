<template>
  <libraryShell aria-label="技能仓库">
    <localExtensions ref="extensions" type="skill">
      <template #heading>
        <div class="indexPageHeading">
          <h1>技能仓库</h1>
          <p>在画布的 Agent 对话框输入 /，即可选择技能。</p>
        </div>
      </template>
    </localExtensions>
  </libraryShell>
</template>

<script setup lang="ts">
import { ref } from "vue";
import { onBeforeRouteLeave } from "vue-router";
import libraryShell from "@/components/libraryShell.vue";
import localExtensions from "@/components/settings/panels/localExtensions/index.vue";

const extensions = ref<InstanceType<typeof localExtensions>>();
onBeforeRouteLeave(() => extensions.value?.canLeave() ?? true);
</script>
