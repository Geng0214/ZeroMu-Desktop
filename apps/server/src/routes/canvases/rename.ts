import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().put("/", validateFields({ directory: z.string().min(1).max(4096), canvasId: z.uuid(), name: u.nativeCanvases.canvasNameSchema }), async (req, res) => {
  const { directory, canvasId, name } = req.body;
  res.json(success(await u.nativeCanvases.renameCanvas(req, directory, canvasId, name)));
});
