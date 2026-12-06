import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().get("/", validateFields({
  canvasId: z.uuid().optional(), directory: z.string().min(1).max(4096).optional(), workspaceDirectory: z.string().min(1).max(4096).optional(),
}, "query"), async (req, res) => {
  const { canvasId, directory, workspaceDirectory } = req.query as { canvasId?: string; directory?: string; workspaceDirectory?: string };
  res.set("Cache-Control", "no-store").json(success(await u.nativeCanvases.openCanvas(req, canvasId, directory, workspaceDirectory)));
});
