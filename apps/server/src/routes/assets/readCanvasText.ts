import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import u from "@/utils";
import { sendFile } from "@/utils/fileHttp";

export default Router().get("/", validateFields({
  directory: z.string().min(1).max(4096), canvasId: z.uuid(), nodeId: u.canvasTexts.canvasTextNodeId,
  preview: z.literal("true").optional(), download: z.literal("true").optional(),
}, "query"), async (req, res, next) => {
  u.mcpControl.assertAppRequest(req);
  const { directory, canvasId, nodeId, preview, download } = req.query as { directory: string; canvasId: string; nodeId: string; preview?: string; download?: string };
  const workspace = await u.workspace.resolveWorkspace(req, directory);
  const text = await u.canvasTexts.readCanvasText(req, workspace, canvasId, nodeId, preview === "true" && download !== "true");
  if (download === "true") {
    const filename = text.name.replace(/[\\/<>:"|?*\x00-\x1f\x7f]/g, "_").slice(0, 120).toWellFormed().replace(/[. ]+$/, "");
    res.attachment(`${filename || "画布文本"}.md`);
  }
  res.set({
    "Cache-Control": "no-store", "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff",
    "Content-Type": "text/plain; charset=utf-8", "X-Toonflow-Text-Truncated": String(text.truncated),
  });
  if (text.path && (preview !== "true" || download === "true")) {
    await sendFile(res, text.path, { dotfiles: "allow" }, cause => { if (cause) next(cause); });
  } else res.send(text.content);
});
