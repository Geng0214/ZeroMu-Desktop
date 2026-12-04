import { Router } from "express";
import { z } from "zod";
import u from "@/utils";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";

export default Router().get("/", validateFields({ directory: z.string().min(1).max(4096) }, "query"), async (req, res) => {
  const cwd = await u.workspace.resolveWorkspace(req, req.query.directory as string);
  const { skills } = u.agent.loadAgentSkills(cwd);
  const bundledNames = req.app.locals.bundledSkillNames as ReadonlySet<string> | undefined;
  const optionalBundledNames = req.app.locals.uninstallableBundledSkillNames as ReadonlySet<string> | undefined;
  const globalSkills = u.skillFile.directory();
  const displayNames = u.skillFile.readDisplayNames();
  const items = await Promise.all(skills.map(async skill => {
    const { name, description } = skill;
    const global = u.workspaceFile.isWithin(globalSkills, skill.filePath);
    if (global && bundledNames?.has(name) && !optionalBundledNames?.has(name)) return null;
    const metadata = await u.readSkillMetadata(skill).catch(error => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    return { name, displayName: (global ? displayNames.get(name) : undefined) ?? metadata?.displayName ?? name, description };
  }));
  res.set("Cache-Control", "no-store");
  res.json(success(items.filter(item => item !== null)));
});
