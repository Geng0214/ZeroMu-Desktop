import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({ directory: z.string().min(1).max(4096), canvasPath: z.string().min(1).max(4096) }), async (req, res) => {
  const { directory, canvasPath } = req.body;
  res.json(success(await u.canvasMigration.migrateCanvas(req, directory, canvasPath)));
});
