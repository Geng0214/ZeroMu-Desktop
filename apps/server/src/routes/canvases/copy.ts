import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({ canvasId: z.uuid(), name: u.nativeCanvases.canvasNameSchema }), async (req, res) => {
  const { canvasId, name } = req.body;
  res.json(success(await u.nativeCanvases.copyCanvas(req, canvasId, name)));
});
