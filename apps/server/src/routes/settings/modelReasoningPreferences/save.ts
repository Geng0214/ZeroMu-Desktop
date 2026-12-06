import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

const inputSchema = z.object({
  providerId: z.string().min(1),
  modelId: z.string().min(1),
  thinkingLevel: z.enum(u.ai.nodeThinkingLevels).optional(),
  mediaType: z.enum(["image", "video", "audio"]).optional(),
});

export default Router().put("/", validateFields(inputSchema.shape), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const { providerId, modelId, thinkingLevel, mediaType } = req.body as z.infer<typeof inputSchema>;
  const matchesModel = (item: { providerId: string; modelId: string }) => item.providerId === providerId && item.modelId === modelId;
  if (mediaType) {
    if (thinkingLevel !== undefined) throw Object.assign(new Error("所选模型不支持此思考强度"), { status: 400 });
    const models = await u.mediaGeneration.listMediaModels();
    if (!models.some(item => item.type === mediaType && matchesModel(item))) {
      throw Object.assign(new Error("所选模型不存在，请重新选择"), { status: 400 });
    }
  } else {
    const model = u.ai.listAiModels().find(matchesModel);
    if (!model) throw Object.assign(new Error("所选模型不存在，请重新选择"), { status: 400 });
    if (thinkingLevel !== undefined && !model.reasoningLevels.includes(thinkingLevel)) {
      throw Object.assign(new Error("所选模型不支持此思考强度"), { status: 400 });
    }
  }
  // 完成异步验证后再读取和同步更新快照，避免并发修改其他类型时丢失选择。
  const previous = u.conf.get("modelReasoningPreferences", { revision: 0, levels: {} });
  const selection = mediaType ? previous.mediaModels?.[mediaType] : previous.selectedModel;
  const key = JSON.stringify([providerId, modelId]);
  const unchanged = thinkingLevel === undefined
    ? selection !== undefined && matchesModel(selection)
    : previous.levels[key] === thinkingLevel;
  res.set("Cache-Control", "no-store");
  if (unchanged) {
    res.json(success(previous));
    return;
  }
  const preferences = { ...previous, revision: previous.revision + 1 };
  if (mediaType) preferences.mediaModels = { ...previous.mediaModels, [mediaType]: { providerId, modelId } };
  else if (thinkingLevel === undefined) preferences.selectedModel = { providerId, modelId };
  else preferences.levels = { ...previous.levels, [key]: thinkingLevel };
  u.conf.set("modelReasoningPreferences", preferences);
  res.json(success(preferences));
});
