import { mannequinJoints, sceneSchema, type SceneDocument } from "@toonflow/nodes-scaffold/legacyPrevisDocument";
import { z } from "@toonflow/nodes-scaffold/runtime";

export const legacyMannequinJoints = mannequinJoints;
export type LegacyMannequinJoint = typeof legacyMannequinJoints[number];
export type LegacySceneObject = SceneDocument["objectList"][number];

const object = sceneSchema.shape.objectList.element.shape;
export const legacyShapeSchema = z.strictObject({
  type: object.objType,
  geometry: object.geometry,
  material: object.material.omit({ color: true }),
  pose: object.pose,
  hiddenParts: object.hiddenParts,
}).refine(shape => shape.type === "mannequin" || (!shape.pose && !shape.hiddenParts), "仅人偶支持关节姿态与部位隐藏");
export type LegacyShape = z.infer<typeof legacyShapeSchema>;
