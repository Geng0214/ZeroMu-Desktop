import { legacyAnchorCameraId, legacyAnchorCameraIds, legacyAnchorSegmentId, type CameraAnchor as LegacyMotionAnchor, type CameraView as LegacyMotionView, type DirectorPlanItem as LegacyMotionPlan } from "@toonflow/nodes-scaffold/legacyPrevisDocument";
import { filmFormats, getCameraFocalLength, minFilmSeconds, minShotSeconds, type CameraFraming, type FilmFormat, type SceneCamera } from "./cameraDocument";
import { getSceneLife } from "./lifeDocument";
import type { PerformanceClip } from "./performanceClips";
import type { PerformanceTrack } from "./performanceDocument";
import type { SceneDocument, SceneObject, Vector3Value } from "./sceneDocument";

export type { LegacyMotionAnchor, LegacyMotionPlan, LegacyMotionView };
export { legacyAnchorCameraId, legacyAnchorSegmentId };

function vectorTuple(value: Vector3Value): [number, number, number] { return [value.x, value.y, value.z]; }
function rotationDegrees(rotation: Vector3Value): [number, number, number] {
  const angle = (radians: number) => Math.atan2(Math.sin(radians), Math.cos(radians)) * 180 / Math.PI;
  return [angle(rotation.x), angle(rotation.y), angle(rotation.z)];
}

function legacyFraming(view: LegacyMotionView, format: FilmFormat): CameraFraming {
  const { position, fov, near, far } = view.camera;
  const target = view.controls.target;
  const same = Math.hypot(position.x - target.x, position.y - target.y, position.z - target.z) <= 0.000001;
  return {
    position, target: same ? { ...position, z: position.z >= -9999 ? position.z - 1 : position.z + 1 } : target,
    focalLength: getCameraFocalLength(fov, filmFormats[format]), legacyProjection: { fov, near, far },
  };
}

function convertTracks(plan: LegacyMotionPlan, objects: readonly SceneObject[]): PerformanceTrack[] {
  const byObject = new Map<string, LegacyMotionPlan["tracks"]>();
  for (const track of plan.tracks) {
    const tracks = byObject.get(track.objectId) ?? [];
    tracks.push(track);
    byObject.set(track.objectId, tracks);
  }
  return objects.flatMap(object => {
    const sources = byObject.get(object.id);
    if (!sources?.length) return [];
    const timing = { start: 0, sourceIn: 0, sourceOut: plan.duration, sourceDuration: plan.duration, rate: 1 };
    const clips: PerformanceClip[] = [];
    const root = sources.find(track => !track.joint);
    if (root) clips.push({
      ...timing, id: "legacyTransform", name: "物体变换", kind: "transform", absolute: true,
      keyframes: root.frames.map(frame => ({
        time: frame.time,
        position: vectorTuple(frame.position ?? object.position),
        rotation: rotationDegrees(frame.rotation),
        scale: vectorTuple(frame.scale ?? object.scale),
      })),
    });
    if (object.asset.legacyShape?.type === "mannequin") {
      const legacyJoints = sources.flatMap(track => track.joint ? [{
        joint: track.joint,
        keyframes: track.frames.map(frame => ({ time: frame.time, rotation: rotationDegrees(frame.rotation) })),
      }] : []);
      if (legacyJoints.length) clips.push({ ...timing, id: "legacyPose", name: "人偶关节", kind: "pose", legacyJoints });
    }
    return clips.length ? [{ id: object.id, objectId: object.id, name: object.name, controller: "object", points: [vectorTuple(object.position)], clips }] : [];
  });
}

export function convertLegacyMotion(input: { anchors?: readonly LegacyMotionAnchor[]; plan?: LegacyMotionPlan; objects: readonly SceneObject[]; aspect?: string; view?: LegacyMotionView }): Pick<SceneDocument, "cameras" | "life" | "film"> {
  const { anchors = [], plan, objects, aspect, view } = input;
  const format = aspect && Object.hasOwn(filmFormats, aspect) ? aspect as FilmFormat : "16:9";
  const duration = plan?.duration ?? Math.max(minFilmSeconds, ...anchors.map(anchor => (anchor.time ?? 0) + minShotSeconds));
  const cameraIds = legacyAnchorCameraIds(anchors);
  const originalIds = new Set<string>();
  const cameras: SceneCamera[] = anchors.map((anchor, index) => {
    const frame = legacyFraming(anchor, anchor.aspect ?? format);
    const start = Math.max(0, Math.min(duration - minShotSeconds, anchor.time ?? 0));
    const legacyAnchorId = anchor.id.length <= 256 && !originalIds.has(anchor.id) ? anchor.id : undefined;
    originalIds.add(anchor.id);
    return { id: cameraIds[index]!, name: anchor.name || `机位 ${index + 1}`, legacyRole: "anchor", legacyAnchorId, legacyFormat: anchor.aspect, frame,
      shots: [{ id: legacyAnchorSegmentId, start, end: duration, frame }] };
  });
  if (plan) {
    const keys = plan.cameraFrames.map((key, index) => {
      const frame = legacyFraming(key.view, format);
      return {
        id: `legacyView${index + 1}`, at: key.time / duration, focal: frame.focalLength, pan: 0, tilt: 0, roll: 0,
        legacyView: { position: frame.position, target: frame.target, focalLength: frame.focalLength, projection: frame.legacyProjection!, easing: key.easing },
      };
    });
    if (keys.length) {
      const frame = legacyFraming(plan.cameraFrames[0]!.view, format);
      let id = "legacyMotion";
      while (cameraIds.includes(id)) id += "_";
      cameras.push({ id, name: plan.name, legacyRole: "motion", frame,
        shots: [{ id: "legacyMotionShot", start: 0, end: duration, frame, front: 1, keys }] });
    }
  } else if (!cameras.length && view) {
    const frame = legacyFraming(view, format);
    cameras.push({ id: "legacyView", name: "原场景视角", legacyRole: "anchor", frame, shots: [{ id: legacyAnchorSegmentId, start: 0, end: duration, frame }] });
  }
  const tracks = plan ? convertTracks(plan, objects) : [];
  return { cameras, film: { format }, ...(tracks.length ? { life: { ...getSceneLife(), enabled: true, tracks } } : {}) };
}
