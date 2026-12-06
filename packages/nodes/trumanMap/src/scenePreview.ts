import type { SceneAsset, SceneDocument } from "./sceneDocument";
import { createSceneViewport, type SceneViewport } from "./sceneViewport";
import { getSceneTime } from "./worldTime";

export async function mountScenePreview(
  container: HTMLElement,
  scene: SceneDocument,
  loadModel: (asset: SceneAsset, signal: AbortSignal) => Promise<ArrayBuffer>,
  signal: AbortSignal,
  onError?: (message: string) => void,
) {
  signal.throwIfAborted();
  const controller = new AbortController();
  const canvas = container.ownerDocument.createElement("canvas");
  let viewport: SceneViewport | undefined;
  let ready = false;
  let loadError = "";
  function dispose() {
    if (controller.signal.aborted) return;
    controller.abort();
    signal.removeEventListener("abort", dispose);
    try { viewport?.dispose(); }
    finally { canvas.remove(); }
  }

  signal.addEventListener("abort", dispose, { once: true });
  try {
    container.append(canvas);
    viewport = createSceneViewport(canvas, {
      document: { ...scene, time: { ...getSceneTime(scene), paused: true } },
      readOnly: true,
      globalFilmFormat: false,
      loadModel: asset => loadModel(asset, controller.signal),
      onSelect() {},
      onTransform() {},
      onViewChange() {},
      onError(message) {
        if (!message || controller.signal.aborted) return;
        if (!ready) loadError ||= message;
        else {
          dispose();
          onError?.(message);
        }
      },
    });
    await viewport.whenReady();
    signal.throwIfAborted();
    if (loadError) throw new Error(loadError);
    ready = true;
    return { dispose, handleKey: (key: string) => viewport?.handleOrbitKey(key) ?? false };
  } catch (cause) {
    dispose();
    throw cause;
  }
}
