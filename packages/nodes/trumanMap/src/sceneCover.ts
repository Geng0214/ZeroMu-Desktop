import type { SceneAsset, SceneDocument } from "./sceneDocument";
import { createSceneObserver } from "./sceneObservation";
import { getSceneTime } from "./worldTime";

let sceneCoverQueue: Promise<unknown> = Promise.resolve();

export function renderSceneCover(scene: SceneDocument, loadModel: (asset: SceneAsset, signal: AbortSignal) => Promise<ArrayBuffer>, signal: AbortSignal): Promise<Blob | undefined> {
  const life = scene.life;
  const hasActors = life?.enabled && life.groups?.some(group => group.enabled && group.count > 0);
  if (!scene.terrain && !hasActors && !scene.objects.some(object => object.visible)) return Promise.resolve(undefined);

  // ACT: 画布上可能同时挂载多张卡片，逐张生成静态图，只占用一个临时 WebGL 上下文。
  const preview = sceneCoverQueue.then(async () => {
    signal.throwIfAborted();
    const observer = createSceneObserver(asset => loadModel(asset, signal), signal);
    try {
      const frozen = { ...scene, time: { ...getSceneTime(scene), paused: true } };
      return await observer.read(frozen, signal, viewport => viewport.capture(undefined, 480, "image/jpeg"));
    } finally {
      observer.dispose();
    }
  });
  sceneCoverQueue = preview.catch(() => {});
  return preview;
}
