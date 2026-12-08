import { Router } from "express";
import { z } from "zod";
import { lstat } from "@toonflow/file";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().post("/", validateFields({
  directory: z.string().min(1).max(4096),
  path: z.string().min(1).max(4096),
  subtitlePath: z.string().min(1).max(4096),
  outputPath: z.string().min(1).max(4096),
}), async (req, res) => {
  const directory = await u.workspace.resolveWorkspace(req, req.body.directory);
  const { path: videoPath } = await u.workspaceFile.resolveWorkspacePath(directory, req.body.path);
  const { path: subtitlePath } = await u.workspaceFile.resolveWorkspacePath(directory, req.body.subtitlePath);
  const { directory: root, path: outputPath } = await u.workspaceFile.resolveWorkspacePath(directory, req.body.outputPath);
  u.workspaceFile.protectWorkspaceRoot(root, outputPath);
  if (await lstat(outputPath).catch(() => undefined)) throw Object.assign(new Error("输出文件已存在，请换一个文件名"), { status: 409 });
  const release = u.workspaceFile.lockWorkspaceFiles([outputPath]);
  try {
    await u.mediaSubtitles.burnSubtitles({ videoPath, subtitlePath, outputPath });
    const info = await lstat(outputPath);
    res.json(success({ path: req.body.outputPath, bytes: info.size }));
  } finally { release(); }
});
