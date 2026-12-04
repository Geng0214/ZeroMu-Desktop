import { Router } from "express";
import { z } from "zod";
import { goalCommandSchema } from "@/agent/runtime/goal";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

const input = z.object({
  directory: z.string().min(1).max(4096),
  sessionFile: z.string().regex(/^[\w-]+\.jsonl$/),
  command: goalCommandSchema,
});

export default Router().post("/", validateFields(input.shape), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const { directory, sessionFile, command } = input.parse(req.body);
  const cwd = await u.workspace.resolveWorkspace(req, directory);
  res.set("Cache-Control", "no-store").json(success(await u.agent.updateAgentGoal(cwd, sessionFile, command)));
});
