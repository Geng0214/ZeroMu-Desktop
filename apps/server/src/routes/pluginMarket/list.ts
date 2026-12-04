import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { error, success } from "@/lib/responseFormat";

const fields = {
  page: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  limit: z.number().int().min(1).max(24),
  type: z.enum(["all", "node", "tool", "skill", "agent"]),
  searchKeyword: z.string().trim().max(200).optional(),
};
const schema = z.object(fields);

export default Router().post("/", validateFields(fields), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const token = req.get("Authorization")?.match(/^Bearer ([^\s]{1,4096})$/i)?.[1];
  if (!token) return res.status(401).json(error("请登录 Toonflow 账号", null, 401));
  res.json(success(await u.pluginMarket.listPlugins(schema.parse(req.body), token)));
});
