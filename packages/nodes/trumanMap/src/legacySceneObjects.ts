import {
  BoxGeometry, CapsuleGeometry, ConeGeometry, CylinderGeometry, Group, MathUtils, Mesh,
  MeshBasicMaterial, MeshLambertMaterial, MeshPhongMaterial, MeshStandardMaterial, PlaneGeometry, RingGeometry,
  SphereGeometry, TorusGeometry,
} from "three";
import { createLegacyMannequin } from "./legacyMannequin";
import type { LegacySceneObject, LegacyShape } from "./legacySceneObjectDocument";
import type { SceneObject } from "./sceneDocument";

export type { LegacySceneObject } from "./legacySceneObjectDocument";

export function convertLegacySceneObject(source: LegacySceneObject): SceneObject {
  const labels: Record<LegacyShape["type"], string> = {
    box: "立方体", sphere: "球体", cylinder: "圆柱", cone: "圆锥", ring: "圆环", torus: "圆环体", capsule: "胶囊体", plane: "平面", mannequin: "关节人偶",
  };
  const shape = source.objType === "mannequin" ? "legacyMannequin" : source.objType === "ring" ? "torus" : source.objType;
  const name = source.name?.trim() || labels[source.objType];
  const { color, ...material } = source.material;
  const degrees = (radians = 0) => MathUtils.radToDeg(Math.atan2(Math.sin(radians), Math.cos(radians)));
  // ACT: 保留旧场景的物体中心作为旋转轴。单纯用白模的落地造型会改变已录制的绝对位移。
  return {
    id: source.threeJsonId, name, color, visible: source.visible !== false, gravityEnabled: false,
    asset: {
      id: `legacy-${source.threeJsonId}`, name, category: "基础", kind: "primitive", shape,
      legacyShape: { type: source.objType, geometry: source.geometry, material, pose: source.pose, hiddenParts: source.hiddenParts },
    },
    position: { ...source.position },
    rotation: { x: degrees(source.rotation?.rotationX), y: degrees(source.rotation?.rotationY), z: degrees(source.rotation?.rotationZ) },
    scale: { x: source.scale?.scaleX ?? 1, y: source.scale?.scaleY ?? 1, z: source.scale?.scaleZ ?? 1 },
  };
}

export function createLegacyPrimitive(shape: LegacyShape, color: string) {
  if (shape.type === "mannequin") return createLegacyMannequin(shape, color);
  const value = (key: string, fallback: number) => {
    const entry = shape.geometry[key];
    return typeof entry === "number" ? entry : fallback;
  };
  const full = Math.PI * 2;
  const thetaStart = value("thetaStart", 0);
  const thetaLength = value("thetaLength", full);
  const height = value("height", value("length", 1));
  const radius = value("radius", 1);
  const radialSegments = value("radialSegments", 32);
  const heightSegments = value("heightSegments", 1);
  const openEnded = shape.geometry.openEnded === true;
  const geometries = {
    box: () => new BoxGeometry(value("width", 1) || 1, value("height", 1) || 1, value("depth", 1) || 1),
    sphere: () => new SphereGeometry(radius, value("widthSegments", 32), value("heightSegments", 16), value("phiStart", 0), value("phiLength", full), thetaStart, value("thetaLength", Math.PI)),
    cylinder: () => new CylinderGeometry(value("radiusTop", radius), value("radiusBottom", radius), height, radialSegments, heightSegments, openEnded, thetaStart, thetaLength),
    cone: () => new ConeGeometry(radius, height, radialSegments, heightSegments, openEnded, thetaStart, thetaLength),
    ring: () => new RingGeometry(value("innerRadius", 0.5), value("outerRadius", 1), value("thetaSegments", 32), value("phiSegments", 1), thetaStart, thetaLength),
    torus: () => new TorusGeometry(radius, value("tube", 0.4), value("radialSegments", 16), value("tubularSegments", 48), value("arc", full)),
    capsule: () => new CapsuleGeometry(value("radius", 0.5), value("length", 1), value("capSegments", 4), value("radialSegments", 8)),
    plane: () => new PlaneGeometry(value("width", 1), value("height", 1)),
  };
  const { type, roughness, metalness, opacity, transparent, wireframe } = shape.material;
  const options = { color, opacity: opacity ?? 1, transparent: transparent ?? false, wireframe: wireframe ?? false };
  const material = shape.type === "plane" || type === "basic" ? new MeshBasicMaterial(options)
    : type === "lambert" ? new MeshLambertMaterial(options)
    : type === "phong" ? new MeshPhongMaterial(options)
    : new MeshStandardMaterial({ ...options, roughness: roughness ?? 1, metalness: metalness ?? 0 });
  const mesh = new Mesh(geometries[shape.type](), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return new Group().add(mesh);
}
