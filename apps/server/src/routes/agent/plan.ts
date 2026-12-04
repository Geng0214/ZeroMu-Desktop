import { Router } from "express";
import { z } from "zod";
import { setAgentPlan } from "@/agent/runtime/plan";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

const planRequest = z.object({ directory: z.string().min(1).max(4096), sessionFile: z.string().regex(/^[\w-]+\.jsonl$/), active: z.boolean() });

export default Router().post("/", validateFields(planRequest.shape), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const { directory, sessionFile, active } = planRequest.parse(req.body);
  const cwd = await u.workspace.resolveWorkspace(req, directory);
  const planMode = await u.agent.updateAgentSession(cwd, sessionFile, (history, running) => {
    if (running) throw Object.assign(new Error("请等待当前回复结束后切换计划模式"), { status: 409 });
    if (u.agent.getParentSessionFile(history)) throw Object.assign(new Error("请在主对话中使用计划模式"), { status: 400 });
    return setAgentPlan(history, active);
  });
  res.set("Cache-Control", "no-store").json(success({ planMode }));
});
