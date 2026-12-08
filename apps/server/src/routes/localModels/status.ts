import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().get("/", validateFields({ id: z.string().min(1).max(64) }, "query"), async (req, res) => {
  res.set("Cache-Control", "no-store").json(success(await u.localModel.localModelStatus(req.query.id as string)));
});
