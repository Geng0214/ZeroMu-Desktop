import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({ canvasId: z.uuid() }), async (req, res) => {
  await u.nativeCanvases.trashCanvas(req, req.body.canvasId);
  res.json(success());
});
