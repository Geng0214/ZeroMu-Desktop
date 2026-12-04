import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().delete("/", validateFields({ canvasId: z.uuid(), deletedAt: z.number().int().nonnegative() }), async (req, res) => {
  await u.nativeCanvases.purgeCanvas(req, req.body.canvasId, req.body.deletedAt);
  res.json(success());
});
