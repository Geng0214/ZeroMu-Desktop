import { anchorSchema, cameraViewSchema, modelDocumentSchema, type ModelDocument } from "@toonflow/nodes-scaffold/legacyPrevisDocument";
import { z } from "@toonflow/nodes-scaffold/runtime";
import { filmFormats, type FilmFormat } from "./cameraDocument";
import { convertLegacyMotion, legacyAnchorCameraId, legacyAnchorSegmentId } from "./legacyMotion";
import { convertLegacySceneObject } from "./legacySceneObjects";
import type { LegacySceneVariant, SceneDocument } from "./sceneDocument";
import { getSceneTime } from "./worldTime";

const settings = z.object({ gridVisible: z.boolean().optional(), skyVisible: z.boolean().optional() });
const lighting = z.object({
  globalEnabled: z.boolean().optional(), globalIntensity: z.number().optional(), sunEnabled: z.boolean().optional(),
  azimuth: z.number().optional(), elevation: z.number().optional(), intensity: z.number().optional(), color: z.string().regex(/^#[\da-f]{6}$/i).optional(),
});
const legacyNode = z.object({
  anchors: z.array(anchorSchema).max(100).optional(), aspectRatio: z.string().optional(), lastView: cameraViewSchema.optional(),
  selectedPlanId: z.string().optional(), lighting: lighting.nullish(), sceneSettings: settings.nullish(),
});
const legacySnapshot = z.object({
  modelDocument: modelDocumentSchema, anchor: anchorSchema, aspect: z.number().positive(), time: z.number().min(0).max(300),
  selectedPlanId: z.string().nullish(), lighting: lighting.nullish(), settings: settings.nullish(),
});

function convertScene(model: ModelDocument, node: z.infer<typeof legacyNode>, plan?: ModelDocument["plans"][number]): SceneDocument {
  const { sceneConfig, objectList } = model.scene;
  const objects = objectList.map(convertLegacySceneObject);
  const view = node.lastView ?? sceneConfig;
  const light = node.lighting;
  const directional = sceneConfig.lights.find(item => item.type === "directional");
  const ambient = sceneConfig.lights.find(item => item.type === "ambient" || item.type === "hemisphere");
  return {
    version: 1, objects, view: { position: view.camera.position, target: view.controls.target, fov: view.camera.fov },
    gridVisible: node.sceneSettings?.gridVisible ?? true,
    time: { ...getSceneTime({}), paused: true },
    weather: { condition: "clear", timeOfDay: "day", intensity: 0, wind: 0, lighting: {
      ambientIntensity: light?.globalEnabled === false ? 0 : Math.max(0, Math.min(10, light?.globalIntensity ?? ambient?.intensity ?? 0)),
      sunIntensity: light?.sunEnabled ? Math.max(0, Math.min(10, light.intensity ?? directional?.intensity ?? 2)) : 0,
      sunColor: light?.color ?? directional?.color,
      sunAzimuth: light?.azimuth === undefined ? undefined : (light.azimuth % 360 + 360) % 360,
      sunElevation: light?.elevation === undefined ? undefined : Math.max(0, Math.min(90, light.elevation)),
      skyIntensity: node.sceneSettings?.skyVisible === false ? 0 : undefined,
    } },
    ...convertLegacyMotion({ anchors: node.anchors, plan, objects, aspect: node.aspectRatio, view }),
  };
}

export function importLegacyPrevis(input: unknown, data: unknown): SceneDocument {
  const model = modelDocumentSchema.parse(input);
  const node = legacyNode.parse(data);
  const activePlan = model.plans.find(plan => plan.id === node.selectedPlanId) ?? model.plans[0];
  const scene = convertScene(model, node, activePlan);
  if (!activePlan) return scene;
  const items = model.plans.map((plan, index): LegacySceneVariant => ({
    id: `legacyPlan${index + 1}`, name: plan.name, instruction: plan.instruction,
    ...(plan === activePlan ? { cameras: scene.cameras, life: scene.life, film: scene.film } : convertLegacyMotion({
      anchors: node.anchors, plan, objects: scene.objects, aspect: node.aspectRatio, view: node.lastView ?? model.scene.sceneConfig,
    })),
  }));
  return { ...scene, legacyVariants: { activeId: items[model.plans.indexOf(activePlan)]!.id, items } };
}

export function importLegacyReference(input: unknown, media: "image" | "video") {
  const snapshot = legacySnapshot.parse(input);
  const plan = snapshot.modelDocument.plans.find(item => item.id === snapshot.selectedPlanId);
  const aspect = (Object.keys(filmFormats) as FilmFormat[]).find(key => Math.abs(filmFormats[key] - snapshot.aspect) < 0.005) ?? snapshot.anchor.aspect ?? "16:9";
  const sceneDocument = convertScene(snapshot.modelDocument, { anchors: [snapshot.anchor], aspectRatio: aspect, lighting: snapshot.lighting, sceneSettings: snapshot.settings }, plan);
  const camera = media === "video" && plan ? sceneDocument.cameras?.find(camera => camera.legacyRole === "motion")
    : sceneDocument.cameras?.find(camera => camera.id === legacyAnchorCameraId(snapshot.anchor.id));
  const shot = camera?.shots?.find(shot => shot.id === (media === "video" && plan ? "legacyMotionShot" : legacyAnchorSegmentId));
  if (!camera || !shot) throw new Error("旧快照未包含可回看的机位");
  return { sceneDocument, cameraId: camera.id, segmentId: shot.id, start: shot.start, end: shot.end,
    time: Math.max(shot.start, Math.min(shot.end - 0.000001, snapshot.time)), aspect, focalLength: shot.frame.focalLength };
}
