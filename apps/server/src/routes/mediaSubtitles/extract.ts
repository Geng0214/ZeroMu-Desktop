import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().post("/", validateFields({
  directory: z.string().min(1).max(4096),
  path: z.string().min(1).max(4096),
}), async (req, res) => {
  const directory = await u.workspace.resolveWorkspace(req, req.body.directory);
  const { path } = await u.workspaceFile.resolveWorkspacePath(directory, req.body.path);
  res.json(success({ path: req.body.path, text: await u.mediaSubtitles.extractSubtitleText(path) }));
});
