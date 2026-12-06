import axios from "axios";
import { registerApiLanguage } from "./i18n";

const assetClient = axios.create({ headers: { "x-toonflow-workspace": "1" } });
registerApiLanguage(assetClient);

export function assetReadUrl(directory: string, path: string) {
  return "/api/assets/read?" + new URLSearchParams({ directory, path });
}

export type CanvasTextAsset = { canvasId: string; nodeId: string; canvasName: string; name: string; content?: string };

export async function readCanvasTextAsset(directory: string, { canvasId, nodeId }: Pick<CanvasTextAsset, "canvasId" | "nodeId">, signal: AbortSignal, preview = false) {
  const { data, headers } = await assetClient.get<string>("/api/assets/readCanvasText", {
    params: { directory, canvasId, nodeId, preview: preview ? "true" : undefined },
    responseType: "text", transformResponse: [], signal,
  });
  return { content: data, truncated: String(headers["x-toonflow-text-truncated"]).toLowerCase() === "true" };
}

export default assetClient;
