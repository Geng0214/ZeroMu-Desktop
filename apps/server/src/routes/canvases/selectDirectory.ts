import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().put("/", validateFields({ directory: z.string().min(1).max(4096) }), async (req, res) => {
  res.json(success(await u.nativeCanvases.selectCanvasDirectory(req, req.body.directory)));
});
