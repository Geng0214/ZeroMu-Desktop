import type { ModelIconData } from "./modelIconSource";

const iconFiles = import.meta.glob<string>([
  "../node_modules/@lobehub/icons-static-svg/icons/*.svg",
  "!../node_modules/@lobehub/icons-static-svg/icons/*-text*.svg",
  "!../node_modules/@lobehub/icons-static-svg/icons/*-brand*.svg",
], {
  eager: true,
  import: "default",
  query: "?url&no-inline",
});

const icons = new Map<string, ModelIconData>();
for (const [path, src] of Object.entries(iconFiles)) {
  const file = path.split("/").pop()!.replace(/\.svg$/, "");
  const name = file.replace(/-color$/, "");
  if (name.includes("-")) continue;
  const monochrome = file === name;
  if (!icons.has(name) || !monochrome) icons.set(name, { src, monochrome });
}

// 模型家族名与品牌图标不同的映射；同名品牌自动使用整个图标包中的资源。
const aliases: Record<string, string[]> = {
  agnesai: ["agnes"],
  nanobanana: ["nano-banana"],
  openai: ["gpt", "chatgpt", "codex", "whisper", "tts", "o1", "o3", "o4"],
  claude: ["anthropic"],
  qwen: ["qwq", "qvq", "qwenimage", "cosyvoice", "funasr", "sensevoice", "通义千问"],
  meta: ["llama", "meta-llama"],
  mistral: ["mixtral", "magistral", "codestral", "ministral", "pixtral", "devstral", "voxtral"],
  kimi: ["moonshot"],
  chatglm: ["glm", "智谱"],
  wenxin: ["ernie", "文心"],
  kling: ["klingai", "可灵"],
  vidu: ["viduq"],
  google: ["veo", "imagen", "lyria"],
  runway: ["gen2", "gen3", "gen4", "gen-2", "gen-3", "gen-4"],
  luma: ["ray", "dream-machine"],
  hailuo: ["minimax-hailuo", "海螺"],
  alibaba: ["wan", "wanx", "wanvideo", "wan-video", "万相", "通义万相"],
  bytedance: ["seedance", "seedream", "seededit"],
  jimeng: ["即梦"],
  hunyuan: ["hunyuanvideo", "hunyuanimage", "混元"],
  cogvideo: ["cogvideox"],
  lightricks: ["ltx", "ltxvideo"],
  elevenlabs: ["eleven", "scribe"],
  fishaudio: ["fish-audio", "fish-speech", "fishspeech"],
  minimax: ["speech", "music", "abab"],
  stepfun: ["step", "step-audio", "stepaudio"],
  suno: ["chirp"],
  stability: ["stable-diffusion", "stable-audio", "stable-video", "sdxl", "sd3", "svd"],
  dalle: ["dall-e"],
  flux: ["black-forest-labs"],
};

const modelNames = [...icons.keys()].map(name => ({ prefix: name, brand: name }));
for (const [brand, names] of Object.entries(aliases)) {
  if (!icons.has(brand)) continue;
  for (const prefix of names) modelNames.unshift({ prefix, brand });
}
modelNames.sort((left, right) => right.prefix.length - left.prefix.length);

function findIcon(value: string) {
  const segments = value.trim().toLowerCase().replace(/[_.\s]+/g, "-").split("/").reverse();
  for (const name of segments) {
    const match = modelNames.find(({ prefix }) => name.startsWith(prefix)
      && (!name[prefix.length] || /[-:0-9]/.test(name[prefix.length]!)));
    if (match) return icons.get(match.brand);
  }
}

export function getModelIcon(model: string, label?: string) {
  // ACT: 先用模型 ID 的末段识别系列，再尝试命名空间和可识别的显示名称。
  return findIcon(model) ?? (label ? findIcon(label) : undefined);
}
