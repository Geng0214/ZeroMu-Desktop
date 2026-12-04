import { Router } from "express";
import { createHash } from "node:crypto";
import { readFile, stat } from "@toonflow/file";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

const router = Router();

export default router.put("/", validateFields({ directory: z.string().min(1).max(4096), path: z.string().max(4096), exclusive: z.enum(["true", "false"]).optional(), expectedHash: z.string().regex(/^[a-f0-9]{64}$/).optional(), canvasId: z.uuid().optional() }, "query"), async (req, res) => {
  if (!req.is("application/octet-stream") || (req.body !== undefined && !Buffer.isBuffer(req.body))) {
    throw Object.assign(new Error("请发送文件原始内容"), { status: 400 });
  }
  const { directory, path } = await u.workspaceFile.resolveWorkspaceFile(req, req.query.directory as string, req.query.path as string);
  u.workspaceFile.protectWorkspaceRoot(directory, path);
  await u.production.assertProductionWrite(directory, [path]);
  const release = u.workspaceFile.lockWorkspaceFiles([path]);
  try {
    if (typeof req.query.canvasId === "string") await u.nativeCanvases.assertCanvasWrite(req.query.directory as string, directory, path, req.query.canvasId);
    if (req.query.expectedHash !== undefined) {
      const info = await stat(path).catch((cause: NodeJS.ErrnoException) => { if (cause.code === "ENOENT") return null; throw cause; });
      if (!info?.isFile() || info.size > 100 * 1024 * 1024) throw Object.assign(new Error("文本文件已移除或不再是可编辑文本，请重新打开"), { status: 409 });
      const content = await readFile(path);
      let currentText: string;
      try { currentText = new TextDecoder("utf-8", { fatal: true }).decode(content); }
      catch { throw Object.assign(new Error("文件不是有效 UTF-8 文本，请重新打开"), { status: 409 }); }
      if (createHash("sha256").update(currentText).digest("hex") !== req.query.expectedHash) {
        throw Object.assign(new Error("文本文件已被其他操作修改，请保留当前内容并重新打开后合并"), {
          status: 409,
          code: "WORKSPACE_FILE_CHANGED",
        });
      }
    }
    await u.workspaceFile.writeWorkspaceFile(path, req.body ?? Buffer.alloc(0), req.query.exclusive === "true");
  }
  finally { release(); }
  res.json(success());
});
