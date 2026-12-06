import { z } from "@toonflow/nodes-scaffold/runtime";
import { filmFormats, getCameraShotAt, type FilmFormat } from "./cameraDocument";
import { legacyAnchorSegmentId } from "./legacyMotion";
import { createYielder, encodeCanvas } from "./exportBundle";
import { renderProgramVideos } from "./exportRender";
import type { SceneAsset } from "./sceneDocument";
import { createSceneObserver } from "./sceneObservation";
import { parseSceneDocument } from "./sceneValidation";
import { getSceneTime } from "./worldTime";

const seconds = z.number().finite().min(0).max(86400);
const snapshotSchema = z.object({
  sceneDocument: z.unknown(), cameraId: z.string().min(1).max(160), segmentId: z.string().min(1).max(160),
  start: seconds, end: seconds, time: seconds, aspect: z.string(), focalLength: z.number().finite().positive(),
});

export function readPrevisSnapshot(input: unknown) {
  const snapshot = snapshotSchema.parse(input);
  const scene = parseSceneDocument(snapshot.sceneDocument);
  const source = scene.cameras?.find(item => item.id === snapshot.cameraId);
  const legacyAnchor = source?.legacyRole === "anchor" && snapshot.segmentId === legacyAnchorSegmentId;
  const shot = legacyAnchor ? source.shots?.find(item => item.id === snapshot.segmentId) : source && getCameraShotAt(source, snapshot.time);
  const camera = legacyAnchor && shot ? { ...source, shots: [shot] } : source;
  if (!camera || !shot || shot.id !== snapshot.segmentId || snapshot.start < shot.start || snapshot.end > shot.end
    || snapshot.time < snapshot.start || snapshot.time >= snapshot.end || snapshot.aspect !== (scene.film?.format ?? "16:9")) {
    throw new Error("固定场景的镜头、时间或画幅无效");
  }
  return { ...snapshot, sceneDocument: { ...scene, time: { ...getSceneTime(scene), paused: true } }, camera };
}

export type FrozenPrevis = ReturnType<typeof readPrevisSnapshot>;

export function createPrevisCapture(snapshot: FrozenPrevis, loadModel: (asset: SceneAsset) => Promise<ArrayBuffer>, signal: AbortSignal) {
  const observer = createSceneObserver(loadModel, signal);
  const interval = { start: snapshot.start, end: snapshot.end };
  return {
    frame(time = snapshot.time, target?: HTMLCanvasElement) {
      return observer.read(snapshot.sceneDocument, signal, async viewport => {
        viewport.settleClock();
        const range = viewport.getFilmRange();
        if (!range) throw new Error("固定场景没有可回看的镜头");
        const at = Math.max(snapshot.start, Math.min(snapshot.end - Math.min(0.000001, (snapshot.end - snapshot.start) / 2), time));
        viewport.seekPerformance(range.start + at, "end");
        return viewport.captureCanvas(viewport.sampleFilmPose(snapshot.camera, at), 1280, target, at);
      });
    },
    video() {
      return observer.read(snapshot.sceneDocument, signal, async viewport => {
        viewport.settleClock();
        const range = viewport.getFilmRange();
        if (!range) throw new Error("固定场景没有可渲染的镜头");
        viewport.beginCaptureBatch();
        try {
          const step = createYielder();
          const result = await renderProgramVideos(viewport,
            { cameras: [snapshot.camera], range, segments: [{ ...interval, cameraId: snapshot.cameraId }] },
            { interval, aspect: filmFormats[snapshot.aspect as FilmFormat], longEdge: 1280, previs: false, clips: true,
              mp4Only: true, animationStart: 0, slate: { title: "", detail: "" }, signal, step });
          const video = result.clips[0]?.video;
          if (!video || video.mimeType !== "video/mp4") throw new Error("没有生成可保存的 MP4 镜头参考");
          return new File([video.blob], "镜头参考.mp4", { type: video.mimeType });
        } finally { viewport.endCaptureBatch(); }
      });
    },
    dispose: () => observer.dispose(),
  };
}

export async function renderPrevisReference(snapshot: FrozenPrevis, mediaType: "image" | "video", loadModel: (asset: SceneAsset) => Promise<ArrayBuffer>, signal: AbortSignal) {
  const capture = createPrevisCapture(snapshot, loadModel, signal);
  try {
    return mediaType === "video" ? await capture.video()
      : new File([encodeCanvas(await capture.frame(), "image/png")], "镜头参考.png", { type: "image/png" });
  } finally { capture.dispose(); }
}
