import { Router } from "express";
import { z } from "zod";
import { relative } from "node:path";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

const querySchema = {
  directory: z.string().min(1).max(4096),
  mediaType: z.enum(["image", "video", "audio"]).optional(),
  cursor: z.string().min(1).max(20_000).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
};

export default Router().get("/", validateFields(querySchema, "query"), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const { directory, mediaType, cursor, limit } = req.query;
  const workspace = await u.workspace.resolveWorkspace(req, directory as string);
  const canvases = await u.nativeCanvases.listActiveCanvases(req, workspace);
  const page = await u.mediaTasks.listWorkspaceMediaHistory(canvases, mediaType as "image" | "video" | "audio" | undefined, cursor as string | undefined, Number(limit ?? 50));
  if (relative(u.workspaceProjects.selectedWorkspace(), workspace)) {
    throw Object.assign(new Error("工作空间已切换，请重新打开生成历史"), { status: 409 });
  }
  res.set("Cache-Control", "no-store").json(success(page));
});
