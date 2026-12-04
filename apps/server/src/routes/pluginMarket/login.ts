import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const fields = {
  userName: z.string().trim().min(1).max(320),
  password: z.string().min(1).max(4096),
  captcha: z.string().trim().min(1).max(128),
  originalCaptcha: z.string().min(1).max(4096),
};
const schema = z.object(fields);

export default Router().post("/", validateFields(fields), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  res.json(success(await u.pluginMarket.login(schema.parse(req.body))));
});
