import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().post("/", validateFields({ username: z.string().trim().min(1).max(128), password: z.string().min(1).max(512) }), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const result = await u.zeroMuAccount.login(req.body.username, req.body.password);
  if ("settings" in result) u.mediaTasks.scheduleQueuedTasks();
  res.json(success(result));
});
