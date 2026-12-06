export type DirectorReference = {
  directorShotId: string; shotId: string; sceneVersionId: string; createdAt: number;
  canvasId?: string; nodeId?: string; anchorId?: string; name?: string; stateHash?: string;
  mediaType?: "image" | "video"; referenceVersionId?: string; status?: "pending" | "completed"; stale?: boolean;
  source?: "previs";
};
export type PrevisDirectorInterval = { start: number; end: number; stateHash: string };
export type PrevisDirectorTarget = { anchorId: string; cameraId: string; segmentId: string; name: string; intervals: PrevisDirectorInterval[] };
export type PrevisDirectorSnapshot = {
  sceneDocument: unknown; cameraId: string; segmentId: string;
  start: number; end: number; time: number; aspect: string; focalLength: number;
};
export type DirectorProductionContext = {
  projectId: string | null; revision?: number;
  shots: { shotId: string; title: string; story: string; dialogue: string }[];
  bindings: { anchorId: string; shotId: string }[];
  states: { anchorId: string; stateHash: string }[];
  references: DirectorReference[];
  previsTargets?: PrevisDirectorTarget[];
};
export type DirectorCapture = DirectorReference & {
  projectId: string; snapshot: unknown;
  file?: { path: string; mimeType: string; hash: string };
  referenceNodeId: string; imageNodeId: string; videoNodeId: string; previewNodeId: string;
};
export type DirectorCaptureMedia = Pick<DirectorCapture, "canvasId" | "file" | "mediaType" | "status">;
export type DirectorCaptureJob = {
  captureId: string; createdAt: number; anchorId: string; shotId: string; stateHash: string; mediaType: "image" | "video";
  mediaPath?: string; mediaHash?: string; interval?: Pick<PrevisDirectorInterval, "start" | "end">;
};
export type DirectorProductionBridge = {
  readonly ready?: boolean;
  context(nodeId: string): Promise<DirectorProductionContext>;
  createShot?(nodeId: string, input: { title: string; expectedDuration: number }): Promise<string>;
  bind(nodeId: string, anchorId: string, shotId?: string): Promise<void>;
  reserve(nodeId: string, job: DirectorCaptureJob): Promise<DirectorCapture>;
  capture(captureId: string): Promise<DirectorCapture>;
  captureMedia?(captureId: string): Promise<DirectorCaptureMedia>;
  finish(captureId: string, mediaPath: string, mediaHash: string): Promise<DirectorCapture>;
  prepare(captureId: string, mediaType: "image" | "video"): Promise<void>;
  view?(captureId: string): Promise<void>;
  flush(): Promise<void>;
};
