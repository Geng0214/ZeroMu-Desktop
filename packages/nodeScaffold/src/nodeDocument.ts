import { inject } from "vue";

export type NodePersistenceContext = {
  directory: string;
  canvasPath: string;
  save(signal?: AbortSignal): Promise<void>;
};

export type NodeProjectContext = {
  close(error?: unknown): void;
  chooseAssetFolder?(defaultName: string): Promise<string | undefined>;
  saveAssets?(folder: string, files: { path: string; file: Blob }[], signal?: AbortSignal): Promise<string>;
};

export function useNodePersistence() {
  return inject<(() => NodePersistenceContext | undefined) | undefined>("nodePersistence", undefined);
}

export function useNodeProject() {
  return inject<NodeProjectContext | undefined>("nodeProject", undefined);
}
