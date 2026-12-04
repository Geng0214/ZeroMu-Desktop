<template>
  <libraryShell :settingsHandler="openSettings">
    <section class="previsPage" aria-labelledby="previsTitle">
      <shotStrip />
      <header class="previsIntro">
        <h1 id="previsTitle">白模预演 <span>TrumanMap</span></h1>
        <p>描述场景、人物走位和运镜，在开拍前预演整场戏。</p>
      </header>

      <div class="creationPanel">
        <form class="previsComposer" aria-label="生成白模预演" @submit.prevent="submit">
          <attachmentList v-if="attachments.length" class="referenceImages" :attachments="attachments" removable :disabled="busy" @remove="images.splice($event, 1)" />
          <textarea ref="promptInput" v-model="prompt" aria-label="预演描述" :disabled="busy" maxlength="7600" rows="3"
            placeholder="写下场景布局、人物走位和镜头运动，或直接粘贴剧本" @paste="pasteImages" />
          <input ref="imageInput" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden @change="chooseImages" />
          <div class="composerBar">
            <div class="composerTools">
              <el-button class="imagePill" :icon="IconPhotoPlus" text nativeType="button" :disabled="busy" aria-label="添加参考图" title="添加参考图" @click="imageInput?.click()" />
              <button class="folderPill" type="button" :disabled="busy" aria-label="选择工作目录" :title="destination || undefined" @click="choose('destination')">
                <icon-folder :size="15" aria-hidden="true" />
                <span>{{ folderName }}</span>
                <icon-chevron-down :size="13" aria-hidden="true" />
              </button>
              <modelPopover v-model="selectedModel" v-model:reasoningEffort="reasoningEffort" class="modelPill" :supportedReasoningLevels="supportedReasoningLevels" :disabled="busy" @openSettings="openSettings('mediaChannel')" />
              <el-select v-model="aspectRatio" class="formatPill" aria-label="画面比例" :disabled="busy">
                <template #prefix><icon-aspect-ratio :size="15" aria-hidden="true" /></template>
                <el-option v-for="ratio in aspectRatios" :key="ratio" :label="ratio" :value="ratio" />
              </el-select>
              <el-select v-model="duration" class="durationPill" aria-label="预演时长" :disabled="busy || !activeModel">
                <template #prefix><icon-clock-hour-4 :size="15" aria-hidden="true" /></template>
                <el-option v-for="option in durationOptions" :key="option.value" :label="option.label" :value="option.value" />
              </el-select>
            </div>
            <button v-if="!destination" class="submitButton" type="button" :disabled="busy" @click="choose('destination')">
              <icon-folder-open :size="15" aria-hidden="true" />选择文件夹
            </button>
            <button v-else class="submitButton" type="submit" :disabled="busy || (!prompt.trim() && !images.length)">
              <icon-player-play-filled :size="14" aria-hidden="true" />生成预演
            </button>
          </div>
        </form>
        <p v-if="!destination" class="composerHint">请选择一个空文件夹，白模场景将保存在这里。</p>
        <p v-else-if="!activeModel" class="composerHint">可直接粘贴带地点和对白的剧本。按描述或参考图生成需选择文本模型。</p>
      </div>

      <div class="promptSuggestions" role="group" aria-label="示例描述">
        <button v-for="suggestion in suggestions" :key="suggestion" type="button" :disabled="busy" @click="applySuggestion(suggestion)">
          {{ suggestion }} <icon-arrow-up-right :size="14" aria-hidden="true" />
        </button>
      </div>

      <section class="savedScenes" aria-labelledby="savedScenesTitle">
        <header class="savedHeader">
          <h2 id="savedScenesTitle">我的白模场景</h2>
          <el-button text :icon="IconFolderOpen" :disabled="busy" @click="choose('open')">打开场景</el-button>
        </header>
        <div class="sceneGrid">
          <button class="sceneCard createCard" type="button" :disabled="busy" @click="choose('new')">
            <span class="createIcon"><icon-plus :size="22" aria-hidden="true" /></span>
            <strong>新建场景</strong>
          </button>
          <div v-for="scene in workspace.previsScenes" :key="scene.directory" class="savedSceneCard">
            <button type="button" class="sceneCard" :disabled="busy" @click="opened = { directory: scene.directory, mode: 'open' }">
              <icon-cube :size="23" aria-hidden="true" />
              <strong>{{ scene.name }}</strong>
              <span class="scenePath" :title="scene.directory">{{ scene.directory }}</span>
            </button>
            <el-dropdown class="sceneMenu" trigger="click" :disabled="busy">
              <el-button text :icon="IconDots" :disabled="busy" :aria-label="t`管理场景 ${scene.name}`" />
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item :icon="IconEdit" @click="renameScene(scene)">重命名</el-dropdown-item>
                  <el-dropdown-item :icon="IconTrash" divided title="仅从列表移除" @click="removeScene(scene.directory)">移除场景</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </div>
      </section>
      <workspacePicker ref="picker" hideTrigger />
      <sceneProject v-if="opened" :directory="opened.directory" :mode="opened.mode" :request="opened.request" @opened="remember" @close="opened = null" />
      <settings v-model="settingsVisible" :initialPanel="settingsPanel" />
    </section>
  </libraryShell>
</template>

<script setup lang="ts">
import axios from "axios";
import { computed, defineAsyncComponent, nextTick, ref, shallowRef, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { onBeforeRouteLeave } from "vue-router";
import { IconArrowUpRight, IconAspectRatio, IconChevronDown, IconClockHour4, IconDots, IconEdit, IconFolder, IconFolderOpen, IconPhotoPlus, IconPlayerPlayFilled, IconPlus, IconTrash } from "@tabler/icons-vue";
import { imageTypes, validatePromptImages } from "@toonflow/node-truman-map/promptImages";
import type { NodeAiModel } from "@toonflow/nodes-scaffold/nodeAi";
import { t } from "@toonflow/i18n/vue";
import attachmentList from "@/components/agent/attachmentList.vue";
import libraryShell from "@/components/libraryShell.vue";
import modelPopover from "@/components/modelPopover.vue";
import settings from "@/components/settings/index.vue";
import workspacePicker from "@/pages/home/workspacePicker.vue";
import useWorkspaceFiles from "@/lib/workspaceFiles";
import { customProviders, modelChoices } from "@/stores/settings";
import { useWorkspaceStore } from "@/stores/workspace";
import shotStrip from "./shotStrip.vue";
import type { PrevisRequest, SceneOpenMode } from "./sceneProject.vue";

const sceneProject = defineAsyncComponent(() => import("./sceneProject.vue"));
const workspace = useWorkspaceStore();
const picker = ref<InstanceType<typeof workspacePicker>>();
const choosing = ref(false);
const opened = ref<{ directory: string; mode: SceneOpenMode; request?: PrevisRequest } | null>(null);
const busy = computed(() => choosing.value || !!opened.value);
const promptInput = ref<HTMLTextAreaElement>();
const imageInput = ref<HTMLInputElement>();
const prompt = ref("");
const images = ref<File[]>([]);
const attachments = computed(() => images.value.map(file => ({ name: file.name, path: "", mimeType: file.type, file })));
const destination = ref("");
const folderName = computed(() => destination.value.split(/[\\/]/).filter(Boolean).at(-1) || "工作目录");
const selectedModel = ref("");
const reasoningEffort = ref("");
const activeModel = computed(() => modelChoices.value.find(item => item.value === selectedModel.value));
const activeProtocol = computed(() => customProviders.value.find(provider => provider.id === activeModel.value?.providerId)?.protocol);
const supportedReasoningLevels = shallowRef<NonNullable<NodeAiModel["reasoningLevels"]>>([]);
watch([() => activeModel.value?.value, activeProtocol], async (_selection, _previous, onCleanup) => {
  const model = activeModel.value;
  supportedReasoningLevels.value = [];
  reasoningEffort.value = "";
  if (!model) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  try {
    const { data } = await axios.get<{ data: NodeAiModel[] }>("/api/ai/models", { signal: controller.signal });
    if (!controller.signal.aborted) {
      supportedReasoningLevels.value = data.data.find(item => item.providerId === model.providerId && item.modelId === model.modelId)?.reasoningLevels ?? [];
    }
  } catch (error) {
    if (!controller.signal.aborted) console.warn("无法读取白模预演模型的推理档位", error);
  }
}, { immediate: true });
const aspectRatio = ref("16:9");
const duration = ref("auto");
const settingsVisible = ref(false);
const settingsPanel = ref("mediaChannel");
const aspectRatios = ["16:9", "9:16", "2.39:1", "1.85:1", "4:3"];
const durationOptions = [{ value: "auto", label: "自动时长" }, ...[5, 10, 15].map(seconds => ({ value: String(seconds), label: `${seconds} 秒` }))];
const suggestions = [
  "雨夜巷口两人对峙，镜头从背后缓慢推近",
  "地铁站台追逐戏，手持跟拍穿过人群",
  "黄昏屋顶告别，镜头环绕后拉到全景",
];
onBeforeRouteLeave(() => !opened.value);

function openSettings(panel: string) {
  settingsPanel.value = panel;
  settingsVisible.value = true;
}

async function choose(action: "new" | "open" | "destination") {
  if (busy.value) return;
  choosing.value = true;
  try {
    const directory = await picker.value?.chooseDirectory();
    if (!directory) return;
    if (action !== "destination") {
      opened.value = { directory, mode: action };
      return;
    }
    const listing = await useWorkspaceFiles(directory).list();
    if (!listing.empty) return void ElMessage.warning("请选择空文件夹，已有场景可通过「打开场景」查看");
    destination.value = listing.directory;
  } catch (error) {
    ElMessage.error(axios.isAxiosError(error) ? error.response?.data?.message || "无法读取场景文件夹" : "无法读取场景文件夹");
  } finally {
    choosing.value = false;
  }
}

function submit() {
  const text = prompt.value.trim();
  if (busy.value || !destination.value || (!text && !images.value.length)) return;
  const model = activeModel.value?.value;
  if (!model && (images.value.length || !/^[^：:\r\n]{1,32}[：:]\s*\S/m.test(text))) {
    openSettings("mediaChannel");
    return;
  }
  const targetDuration = model && duration.value !== "auto" ? `\n\n预演目标时长：约 ${duration.value} 秒。` : "";
  opened.value = { directory: destination.value, mode: "generate", request: {
    prompt: (text || "请参考附图搭建白模场景。") + targetDuration, format: aspectRatio.value, model,
    images: [...images.value], thinking: supportedReasoningLevels.value.find(level => level === reasoningEffort.value),
  } };
}

function addImages(files: File[]) {
  try {
    const normalized = files.map(file => {
      const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
      const mimeType = file.type || imageTypes[extension];
      if (!mimeType || imageTypes[extension] === mimeType && file.type === mimeType) return file;
      const name = imageTypes[extension] === mimeType ? file.name : `${file.name || "image"}.${mimeType.split("/")[1]}`;
      return new File([file], name, { type: mimeType });
    });
    validatePromptImages(normalized, images.value.map(file => file.size));
    images.value.push(...normalized);
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : "添加参考图失败");
  }
}

function pasteImages(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.files ?? []).filter(file => file.type.startsWith("image/"));
  if (busy.value || !files.length) return;
  event.preventDefault();
  addImages(files);
}

function chooseImages(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  if (!busy.value) addImages(Array.from(input.files ?? []));
  input.value = "";
}

async function renameScene(scene: { directory: string; name: string }) {
  const name = await ElMessageBox.prompt("请输入场景名称", "重命名场景", {
    inputValue: scene.name, confirmButtonText: "保存", cancelButtonText: "取消",
    inputValidator: value => !!value?.trim() || "场景名称不能为空",
  }).then(result => result.value.trim(), () => undefined);
  if (name) {
    workspace.previsScenes = workspace.previsScenes.map(item => item.directory === scene.directory ? { ...item, name } : item);
  }
}

function removeScene(directory: string) {
  workspace.previsScenes = workspace.previsScenes.filter(scene => scene.directory !== directory);
}

async function applySuggestion(suggestion: string) {
  prompt.value = suggestion;
  await nextTick();
  promptInput.value?.focus();
}

function remember(directory: string) {
  const name = workspace.previsScenes.find(scene => scene.directory === directory)?.name ?? (directory.split(/[\\/]/).filter(Boolean).at(-1) || "白模场景");
  workspace.previsScenes = [{ directory, name }, ...workspace.previsScenes.filter(scene => scene.directory !== directory)];
  if (opened.value?.request) destination.value = "";
}
</script>

<style scoped lang="scss">
.previsPage {
  width: 100%;
  max-width: 1080px;
  margin: 0 auto;

  .previsIntro {
    margin: 0 0 25px;
    text-align: center;

    h1 {
      margin: 0;
      color: var(--homeText);
      font-size: clamp(25px, 3.3vw, 38px);
      font-weight: 700;
      line-height: 1.24;

      > span { color: var(--homeMuted); font-weight: 400; white-space: nowrap; }
    }

    p { margin: 9px 0 0; color: var(--homeMuted); font-size: 14px; line-height: 1.6; }
  }

  .creationPanel {
    max-width: 800px;
    margin: 0 auto;

    .previsComposer {
      border: 1px solid var(--homeLine);
      border-radius: 20px;
      background: var(--homeSurface);
      padding: 15px 17px 12px;

      &:focus-within { border-color: color-mix(in srgb, var(--homeAccent) 58%, var(--homeLine)); }

      .referenceImages { margin-bottom: 10px; }

      textarea {
        display: block;
        width: 100%;
        min-height: 84px;
        resize: vertical;
        padding: 3px 2px;
        border: 0;
        background: transparent;
        color: var(--homeText);
        font: inherit;
        font-size: 15px;
        line-height: 1.7;
        outline: none;

        &::placeholder { color: var(--homeMuted); }
      }

      .composerBar {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        justify-content: space-between;
        gap: 8px;
        margin-top: 10px;

        .composerTools {
          display: flex;
          flex: 1 1 auto;
          flex-wrap: wrap;
          align-items: center;
          gap: 6px;
          min-width: 0;

          .folderPill {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            max-width: 190px;
            min-height: 32px;
            padding: 0 11px;
            border: 0;
            border-radius: 99px;
            background: var(--homeRaised);
            color: var(--homeText);
            font: inherit;
            font-size: 13px;
            cursor: pointer;

            > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
            > svg { flex: none; }
          }

          .modelPill {
            max-width: 190px;
            min-width: 0;

            :deep(.modelButton) { max-width: 100%; height: 32px; border-radius: 99px; padding-inline: 10px; background: var(--homeRaised); }
          }

          .formatPill { width: 106px; }
          .durationPill { width: 136px; }
          .imagePill { min-width: 32px; height: 32px; margin: 0; padding: 0; border-radius: 99px; background: var(--homeRaised); }

          :deep(.el-select__wrapper) { min-height: 32px; border-radius: 99px; box-shadow: none; background: var(--homeRaised); }
        }

        .submitButton {
          display: inline-flex;
          flex: none;
          align-items: center;
          justify-content: center;
          gap: 7px;
          min-height: 38px;
          margin-inline-start: auto;
          padding: 0 16px;
          border: 0;
          border-radius: 99px;
          background: var(--homeText);
          color: var(--homeBg);
          font: inherit;
          font-size: 13px;
          font-weight: 650;
          cursor: pointer;

          &:disabled { opacity: .48; cursor: default; }
          &:hover:not(:disabled) { background: color-mix(in srgb, var(--homeText) 86%, var(--homeAccent)); }
        }
      }
    }

    .composerHint { margin: 10px 16px 0; color: var(--homeMuted); font-size: 12px; line-height: 1.5; }
  }

  .promptSuggestions {
    display: flex;
    max-width: 750px;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    margin: 17px auto 0;

    > button {
      display: flex;
      align-items: center;
      gap: 5px;
      max-width: 100%;
      min-height: 33px;
      padding: 4px 12px;
      border: 1px solid var(--homeLine);
      border-radius: 99px;
      background: var(--homeBg);
      color: var(--homeMuted);
      font: inherit;
      font-size: 12px;
      text-align: start;
      cursor: pointer;

      &:hover:not(:disabled) { color: var(--homeText); border-color: var(--homeMuted); }
      > svg { flex: none; }
    }
  }

  .savedScenes { margin-top: clamp(32px, 5vw, 60px); }
  .savedHeader {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 13px;

    h2 { margin: 0; color: var(--homeText); font-size: 17px; font-weight: 650; }
  }

  .sceneGrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(264px, 100%), 1fr));
    gap: 16px;

    .savedSceneCard {
      position: relative;
      min-width: 0;

      .sceneCard { width: 100%; }
      .sceneMenu { position: absolute; inset: 10px 10px auto auto; }
    }

    .sceneCard {
      display: grid;
      justify-items: start;
      gap: 9px;
      min-width: 0;
      min-height: 128px;
      padding: 16px;
      border: 1px solid var(--homeLine);
      border-radius: var(--indexCardRadius);
      background: var(--homeSurface);
      color: var(--homeText);
      font: inherit;
      text-align: start;
      cursor: pointer;

      &:hover:not(:disabled) { border-color: var(--homeAccent); }
      > svg { color: var(--homeAccent); }
      > strong, .scenePath { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .scenePath { color: var(--homeMuted); font-size: 12px; }

      &.createCard {
        justify-items: center;
        align-content: center;

        .createIcon {
          display: grid;
          width: 38px;
          height: 38px;
          place-items: center;
          border-radius: 50%;
          background: var(--homeRaised);
          color: var(--homeText);
        }
      }
    }
  }

  @media (max-width: 560px) {
    .previsIntro { margin-bottom: 16px; }
    .creationPanel .previsComposer { padding: 12px; border-radius: 14px; }
    .promptSuggestions { justify-content: flex-start; }
  }
}
</style>
