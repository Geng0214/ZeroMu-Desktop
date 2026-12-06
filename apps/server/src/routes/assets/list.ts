import { readdir } from "@toonflow/file";
import { join, relative, sep } from "node:path";
import { Router } from "express";
import u from "@/utils";
import { success } from "@/lib/responseFormat";
import { assetDetails, metadataFile, readMetadata, metadataKey, type AssetMetadata } from '@/utils/assets/metadata';
import { z } from "zod";
import { validateFields } from "@/lib/middleware";

type AssetEntry = { name: string; path: string; type: "file" | "directory"; children?: AssetEntry[] };

const router = Router();

async function listEntries(root: string, directory: string, metadata: Record<string, AssetMetadata>): Promise<AssetEntry[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  return Promise.all(entries.filter(entry => entry.isFile() || entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }))
    .map(async entry => {
      const path = join(directory, entry.name);
      const key = relative(root, path).split(sep).join('/');
      return {
        name: entry.name,
        path: relative(root, path).split(sep).join("/"),
        type: entry.isDirectory() ? "directory" : "file",
        ...(entry.isDirectory() ? { children: await listEntries(root, path, metadata) } : { metadata: metadata[metadataKey(key)], ...await assetDetails(path, metadata[metadataKey(key)]) }),
      };
    }));
}

export default router.get("/", validateFields({ directory: z.string().min(1).max(4096).optional(), includeCanvasText: z.literal("true").optional() }, "query"), async (req, res) => {
  const includeCanvasText = req.query.includeCanvasText === "true";
  if (includeCanvasText) u.mcpControl.assertAppRequest(req);
  const directory = await u.workspace.resolveWorkspace(req, req.query.directory as string || u.workspaceProjects.selectedWorkspace());
  const root = await u.assets.getAssetsDirectory(directory);
  const [entries, canvasTexts] = await Promise.all([
    readMetadata(await metadataFile(directory)).then(metadata => listEntries(root, root, metadata)),
    includeCanvasText ? u.canvasTexts.listCanvasTexts(req, directory) : undefined,
  ]);
  res.set("Cache-Control", "no-store").json(success({ directory, entries, canvasTexts }));
});
