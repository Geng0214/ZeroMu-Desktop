import { Router } from "express";
import u from "@/utils";
import { success } from "@/lib/responseFormat";

export default Router().post("/", async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const result = await u.zeroMuAccount.refreshModels();
  u.mediaTasks.scheduleQueuedTasks();
  res.json(success(result));
});
