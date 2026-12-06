import { inject } from "vue";

export type NodePersistenceContext = {
  directory: string;
  canvasPath: string;
  save(signal?: AbortSignal): Promise<void>;
};

export type AssetExportEntries = Iterable<{ path: string; file: Blob }> | AsyncIterable<{ path: string; file: Blob }>;

export type NodeProjectContext = {
  close(error?: unknown): void;
  chooseAssetFolder?(defaultName: string): Promise<string | undefined>;
  saveAssets?(folder: string, files: AssetExportEntries, signal?: AbortSignal): Promise<string>;
};

export function useNodePersistence() {
  return inject<(() => NodePersistenceContext | undefined) | undefined>("nodePersistence", undefined);
}

export function useNodeProject() {
  return inject<NodeProjectContext | undefined>("nodeProject", undefined);
}
