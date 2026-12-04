import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import { translateError, validationOptions } from "@/lib/i18n";
import u from "@/utils";

const sessionId = z.uuid();
const inputSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("open"), directory: z.string().min(1).max(4096), mode: z.enum(["stage", "performance", "scene"]) }),
  z.strictObject({ action: z.literal("call"), sessionId, name: z.string().regex(/^[a-z][a-zA-Z0-9_]{0,63}$/), args: z.record(z.string(), z.json()).refine(data => Buffer.byteLength(JSON.stringify(data)) <= 512 * 1024, "工具参数不能超过 512 KiB") }),
  z.strictObject({ action: z.literal("answer"), sessionId, callId: z.uuid(), answer: z.string().trim().min(1).max(8000).optional(), skipped: z.boolean().optional(), cancelled: z.boolean().optional(),
    values: z.record(z.string().max(64), z.union([z.string().max(8000), z.number(), z.boolean(), z.null(), z.array(z.string().max(300)).max(20)])).optional() }),
  z.strictObject({ action: z.literal("close"), sessionId }),
]);

export default Router().post("/", validateFields({ action: z.enum(["open", "call", "answer", "close"]) }), async (req, res) => {
  u.mcpControl.assertAppRequest(req);
  const input = inputSchema.parse(req.body, validationOptions());
  if (input.action === "close") {
    await u.previsTools.closePrevisTools(input.sessionId);
    res.json(success());
    return;
  }
  if (input.action === "answer") {
    const { sessionId, callId, ...answer } = input;
    res.json(success(u.previsTools.answerPrevisQuestion(sessionId, callId, answer)));
    return;
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once("close", abort);
  req.once("aborted", abort);
  req.socket.once("close", abort);
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  try {
    if (input.action === "open") {
      const directory = await u.workspace.resolveWorkspace(req, input.directory);
      const data = await u.previsTools.openPrevisTools(directory, input.mode, controller.signal);
      if (controller.signal.aborted) await u.previsTools.closePrevisTools(data.sessionId);
      else res.set("Cache-Control", "no-store").json(success(data));
      return;
    }
    res.set({ "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    heartbeat = setInterval(() => { if (!res.destroyed && !res.writableNeedDrain) res.write("\n"); }, 1000);
    const send = (event: object) => { if (!res.destroyed) res.write(`${JSON.stringify(event)}\n`); };
    try {
      const result = await u.previsTools.callPrevisTool(input.sessionId, input.name, input.args, send, controller.signal);
      send({ type: "result", result });
    } catch (error) {
      send({ type: "error", message: translateError(error instanceof Error ? error : new Error(String(error))) });
    } finally { if (!res.destroyed) res.end(); }
  } finally {
    clearInterval(heartbeat);
    res.off("close", abort);
    req.off("aborted", abort);
    req.socket.off("close", abort);
  }
});
