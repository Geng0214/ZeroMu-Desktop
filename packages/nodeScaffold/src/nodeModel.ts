import { onScopeDispose } from "vue";

/**
 * 本机模型通道的类型定义与上游保持一致，便于 @toonflow/node-shared 的媒体工具复用。
 * 零幕当前用按能力划分的专用接口（超分 / 补帧 / 人声分离 / 去背景）实现本机推理，
 * 通用张量通道尚未接入，因此 useNodeModel 会明确报错，而不是静默失败。
 */
export type LocalModelOwner =
  | { kind: "node"; name: string }
  | { kind: "tool"; name: string }
  | { kind: "ext"; name: string };

export type LocalModelDefinition = {
  id: string;
  name: string;
  displayName?: string;
  description?: string;
  version: string;
  fileName: string;
  size: number;
  sha256: string;
  sources: { id: string; label: string; url: string }[];
};

export type LocalModelItem = Omit<LocalModelDefinition, "sha256"> & {
  owner?: LocalModelOwner;
  canRun: boolean;
  remoteAvailable?: boolean;
  requiredAssetIds: string[];
  installed: boolean;
  installing: boolean;
  progress?: { phase: "downloading" | "importing" | "verifying"; received: number; total: number };
};

export const localModelElementBytes = {
  float32: 4, float64: 8, float16: 2, int8: 1, uint8: 1, int16: 2, uint16: 2,
  int32: 4, uint32: 4, int64: 8, uint64: 8, bool: 1,
} as const;

export type LocalModelTensorType = keyof typeof localModelElementBytes;
export interface LocalModelTensor {
  type: LocalModelTensorType;
  dims: number[];
  /** 连续、小端、按行排列的张量字节，标准 Base64 编码。标量的 dims 为 []。 */
  data: string;
}
export interface LocalModelRunRequest {
  id: string;
  device?: "auto" | "cpu" | "gpu";
  inputs: Record<string, LocalModelTensor>;
  outputs?: string[];
}
export interface LocalModelRunResult {
  provider: string;
  outputs: Record<string, LocalModelTensor>;
}

export interface LocalModelClient {
  list(signal?: AbortSignal): Promise<LocalModelItem[]>;
  run(request: LocalModelRunRequest, signal?: AbortSignal): Promise<LocalModelRunResult>;
}

function unavailable(): never {
  throw Object.assign(new Error("当前版本尚未接入通用本机模型通道，请使用图片超分、视频补帧或人声分离等专用功能"), { status: 501 });
}

export function useNodeModel(): LocalModelClient {
  const lifetime = new AbortController();
  onScopeDispose(() => lifetime.abort());
  return {
    async list(signal) {
      signal?.throwIfAborted();
      unavailable();
    },
    async run(request, signal) {
      signal?.throwIfAborted();
      void request;
      unavailable();
    },
  };
}
