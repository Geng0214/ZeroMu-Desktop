import { createNodeConfig } from "@toonflow/nodes-scaffold";
import { compactAnimationData } from "./animationDataCompaction";

const config = createNodeConfig({
  name: "trumanMap",
  displayName: "白模预演",
  author: "Toonflow",
  github: "https://github.com/HBAI-Ltd/Toonflow-app",
}, import.meta.url);

export default { ...config, plugins: [compactAnimationData(), ...config.plugins ?? []] };
