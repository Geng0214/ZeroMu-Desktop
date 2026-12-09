import { Router } from "express";
import u from "@/utils";
import { success } from "@/lib/responseFormat";

export default Router().post("/", async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  res.json(success(await u.zeroMuAccount.logout()));
});
