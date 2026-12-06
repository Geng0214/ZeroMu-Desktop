import { ACESFilmicToneMapping, Box3, DirectionalLight, Group, HemisphereLight, LoadingManager, PerspectiveCamera, Scene, Sphere, Vector3, WebGLRenderer } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { validateModel } from "./assetLibrary";
import { parseGltfModel } from "./gltfModelLoader";
import { disposeObject } from "./sceneResources";

const imageMimeType = /^image\/(?:png|jpeg|webp|avif)$/i;
const imageDataUrl = /^data:image\/(?:png|jpeg|webp|avif)(?:;|,)/i;
const bufferDataUrl = /^data:application\/(?:octet-stream|gltf-buffer)(?:;|,)/i;

async function loadModel(content: ArrayBuffer, signal: AbortSignal) {
  signal.throwIfAborted();
  validateModel(content);
  const jsonBytes = new DataView(content).getUint32(12, true);
  const { images } = JSON.parse(new TextDecoder().decode(new Uint8Array(content, 20, jsonBytes))) as {
    images?: { mimeType?: unknown; bufferView?: unknown; uri?: unknown }[];
  };
  if (images !== undefined && (!Array.isArray(images) || images.some(image => !image || typeof image !== "object"
    || (image.bufferView !== undefined
      ? typeof image.mimeType !== "string" || !imageMimeType.test(image.mimeType)
      : typeof image.uri !== "string" || !imageDataUrl.test(image.uri))))) {
    throw new Error("模型纹理须为内嵌的 PNG、JPEG、WebP 或 AVIF 图片");
  }
  const manager = new LoadingManager().setURLModifier(url => {
    // 此时模型里的 URI 已经校验过。只有解析器能为已验证的内嵌纹理创建 blob URL。
    if (url.startsWith("blob:") || imageDataUrl.test(url) || bufferDataUrl.test(url)) return url;
    throw new Error("模型预览不能读取外部资源");
  });
  const gltf = await parseGltfModel(content, manager, signal);
  const dispose = () => {
    const roots = new Group();
    roots.add(...new Set([gltf.scene, ...gltf.scenes]));
    disposeObject(roots);
  };
  try {
    const bounds = new Box3().setFromObject(gltf.scene);
    const sphere = bounds.getBoundingSphere(new Sphere());
    const scale = 1 / sphere.radius;
    if (bounds.isEmpty() || !Number.isFinite(scale) || scale <= 0 || !sphere.center.toArray().every(Number.isFinite)) {
      throw new Error("模型没有可预览的几何体");
    }
    const center = new Group();
    center.position.copy(sphere.center).negate();
    center.add(gltf.scene);
    const model = new Group();
    model.add(center);
    model.scale.setScalar(scale);
    return { model, dispose };
  } catch (cause) {
    dispose();
    throw cause;
  }
}

function createRenderer() {
  let renderer: WebGLRenderer;
  try { renderer = new WebGLRenderer({ alpha: true, antialias: true }); }
  catch (cause) { throw new Error("当前浏览器无法启用 WebGL 预览", { cause }); }
  renderer.setClearColor(0, 0);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  return renderer;
}

function createStage() {
  const scene = new Scene();
  const camera = new PerspectiveCamera(38, 1, 0.01, 100);
  const key = new DirectionalLight("#fff4e6", 2.5);
  key.position.set(4, 5, 5);
  const fill = new DirectionalLight("#d9e8ff", 1.1);
  fill.position.set(-4, 2, -3);
  scene.add(new HemisphereLight("#e9f3ff", "#8892a4", 1.7), key, fill);
  function fit(aspect: number) {
    const halfVertical = camera.fov * Math.PI / 360;
    const halfHorizontal = Math.atan(Math.tan(halfVertical) * aspect);
    const distance = 1.08 / Math.sin(Math.min(halfVertical, halfHorizontal));
    camera.position.set(3, 2, 3).normalize().multiplyScalar(distance);
    camera.far = Math.max(100, distance * 5);
    camera.lookAt(new Vector3());
    return distance;
  }
  return { scene, camera, fit };
}

export async function mountModelPreview(container: HTMLElement, content: ArrayBuffer, signal: AbortSignal, onContextLost: () => void) {
  const model = await loadModel(content, signal);
  const { scene, camera, fit } = createStage();
  let renderer: WebGLRenderer | undefined;
  let controls: OrbitControls | undefined;
  let observer: ResizeObserver | undefined;
  const render = () => renderer?.render(scene, camera);
  const dispose = () => {
    observer?.disconnect();
    controls?.removeEventListener("change", render);
    controls?.dispose();
    renderer?.domElement.removeEventListener("webglcontextlost", onContextLost);
    model.dispose();
    renderer?.dispose();
    renderer?.forceContextLoss();
    renderer?.domElement.remove();
  };
  try {
    signal.throwIfAborted();
    const activeRenderer = renderer = createRenderer();
    activeRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const orbit = controls = new OrbitControls(camera, activeRenderer.domElement);
    orbit.enablePan = false;
    orbit.minDistance = 1.2;
    orbit.addEventListener("change", render);
    activeRenderer.domElement.addEventListener("webglcontextlost", onContextLost);
    scene.add(model.model);
    let hasSize = false;
    const resize = () => {
      const { clientWidth: width, clientHeight: height } = container;
      if (!width || !height) return;
      camera.aspect = width / height;
      if (!hasSize) {
        orbit.maxDistance = Math.max(20, fit(camera.aspect) * 2);
        hasSize = true;
      }
      camera.updateProjectionMatrix();
      activeRenderer.setSize(width, height, false);
      orbit.update();
      render();
    };
    container.append(activeRenderer.domElement);
    observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();
    return {
      dispose,
      handleKey(key: string) {
        const angle = Math.PI / 18;
        switch (key) {
          case "ArrowLeft": orbit.rotateLeft(angle); break;
          case "ArrowRight": orbit.rotateLeft(-angle); break;
          case "ArrowUp": orbit.rotateUp(angle); break;
          case "ArrowDown": orbit.rotateUp(-angle); break;
          case "+":
          case "=": orbit.dollyIn(0.85); break;
          case "-": orbit.dollyOut(0.85); break;
          default: return false;
        }
        return true;
      },
    };
  } catch (cause) {
    dispose();
    throw cause;
  }
}
