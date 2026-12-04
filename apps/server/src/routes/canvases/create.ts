import { Router } from "express";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({ name: u.nativeCanvases.canvasNameSchema.optional() }), async (req, res) => {
  res.json(success(await u.nativeCanvases.createCanvas(req, req.body.name)));
});
