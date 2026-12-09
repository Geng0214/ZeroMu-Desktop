import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({ flowToken: z.string().min(1).max(1024), code: z.string().trim().min(1).max(32) }), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const result = await u.zeroMuAccount.verify(req.body.flowToken, req.body.code);
  u.mediaTasks.scheduleQueuedTasks();
  res.json(success(result));
});
