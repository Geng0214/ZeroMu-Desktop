import { Router } from "express";
import { z } from "zod";
import { lstat } from "@toonflow/file";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().post("/", validateFields({
  directory: z.string().min(1).max(4096),
  path: z.string().min(1).max(4096),
  voicePath: z.string().min(1).max(4096),
  musicPath: z.string().min(1).max(4096),
}), async (req, res) => {
  if (req.body.voicePath === req.body.musicPath) throw Object.assign(new Error("人声与伴奏的输出路径不能相同"), { status: 400 });
  const directory = await u.workspace.resolveWorkspace(req, req.body.directory);
  const { path: audioPath } = await u.workspaceFile.resolveWorkspacePath(directory, req.body.path);
  const voice = await u.workspaceFile.resolveWorkspacePath(directory, req.body.voicePath);
  const music = await u.workspaceFile.resolveWorkspacePath(directory, req.body.musicPath);
  for (const target of [voice, music]) u.workspaceFile.protectWorkspaceRoot(target.directory, target.path);
  for (const [relative, target] of [[req.body.voicePath, voice], [req.body.musicPath, music]] as const) {
    if (await lstat(target.path).catch(() => undefined)) throw Object.assign(new Error(`输出文件 ${relative} 已存在，请换一个文件名`), { status: 409 });
  }
  const release = u.workspaceFile.lockWorkspaceFiles([voice.path, music.path]);
  try {
    const result = await u.localModel.separateVocals({ audioPath, voicePath: voice.path, musicPath: music.path });
    res.json(success({ voice: req.body.voicePath, music: req.body.musicPath, ...result }));
  } finally { release(); }
});
