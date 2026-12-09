import * as assets from "@/utils/assets";
import * as canvasTexts from "@/utils/assets/canvasTexts";
import * as desktop from "@/utils/desktop";
import * as providerDebug from "@/utils/media/debug";
import * as mediaGeneration from "@/utils/media/generation";
import * as mediaTasks from "@/utils/media/tasks";
import * as mediaCosts from "@/utils/media/costs";
import * as production from "@/utils/production";
import * as mediaChannel from "@/utils/media/channel";
import * as mediaProvider from "@/utils/media/provider";
import * as ffmpeg from "@/utils/ffmpeg";
import * as pluginInstall from "@/utils/plugins/install";
import * as pluginMarket from "@/utils/pluginMarket";
import * as zeroMuAccount from "@/utils/zeroMuAccount";
import conf, { removeLegacySettings, publicSettings, restoreSettingsCredentials } from "@/utils/conf";
import * as ai from "@/utils/ai";
import * as previsTools from "@/utils/ai/previsTools";
import * as plugins from "@/utils/plugins/tools";
import * as nodePlugins from "@/utils/plugins/nodes";
import * as agent from "@/agent";
import * as canvas from "@/agent/bridge/canvas";
import * as question from "@/agent/bridge/question";
import * as workspace from "@/utils/workspace";
import * as workspaceProjects from "@/utils/workspace/projects";
import * as nativeCanvases from "@/utils/workspace/canvases";
import * as canvasMigration from "@/utils/workspace/canvasMigration";
import * as workspaceFile from "@/utils/workspace/files";
import * as workspacePreview from "@/utils/workspace/preview";
import * as skillFile from "@/utils/skills/files";
import { readSkillMetadata } from "@/utils/skills/load";
import * as mcpControl from "@/utils/mcp/control";
import * as mcpRuntime from "@/utils/mcp/runtime";
import * as mcpServers from "@/utils/mcp/servers";
import * as teams from "@/utils/teams";
import * as a2aSettings from "@/agent/a2a/settings";
import * as personalization from "@/utils/personalization";
import * as mentionFiles from "@/agent/mentionFiles";
import * as browser from "@/utils/browser";
import * as localModels from "@/utils/localModel";
import * as localModelInference from "@/utils/localModel/inference";
import { processWorkspaceAudio } from "@/utils/localModel/audio/separation";
import { processWorkspaceImage } from "@/utils/localModel/image/upscale";
import { previewSubtitleFrame, processWorkspaceVideo } from "@/utils/localModel/video/processing";
import * as mediaSubtitles from "@/utils/media/subtitles";

export default {
  assets,
  canvasTexts,
  desktop,
  providerDebug,
  mediaGeneration,
  mediaTasks,
  mediaCosts,
  production,
  mediaChannel,
  mediaProvider,
  ffmpeg,
  pluginInstall,
  pluginMarket,
  zeroMuAccount,
  conf,
  removeLegacySettings,
  publicSettings,
  restoreSettingsCredentials,
  ai,
  previsTools,
  plugins,
  nodePlugins,
  agent,
  canvas,
  question,
  workspace,
  workspaceProjects,
  nativeCanvases,
  canvasMigration,
  workspaceFile,
  workspacePreview,
  skillFile,
  readSkillMetadata,
  mcpControl,
  mcpRuntime,
  mcpServers,
  teams,
  a2aSettings,
  personalization,
  mentionFiles,
  browser,
  localModels,
  localModelInference,
  processWorkspaceAudio,
  processWorkspaceImage,
  previewSubtitleFrame,
  processWorkspaceVideo,
  mediaSubtitles,
};
