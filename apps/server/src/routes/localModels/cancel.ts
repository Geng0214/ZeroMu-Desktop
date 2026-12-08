import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().post("/", validateFields({ id: z.string().min(1).max(64) }), async (req, res) => {
  res.json(success(u.localModel.cancelLocalModelDownload(req.body.id)));
});
