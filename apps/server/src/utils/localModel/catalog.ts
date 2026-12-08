// 本机模型清单：只收录经过固定摘要校验的 ONNX 模型，下载后由独立进程推理。
export type LocalModelSource = { id: string; label: string; url: string };

export type LocalModelDefinition = {
  id: string;
  label: string;
  description: string;
  fileName: string;
  bytes: number;
  sha256: string;
  sources: LocalModelSource[];
  homepage: string;
  license: string;
  runtimeVersion: string;
};

function huggingFaceSources(repo: string, revision: string, file: string): LocalModelSource[] {
  const path = `${repo}/resolve/${revision}/${file}`;
  return [
    { id: "hfMirrorNet", label: "HF-Mirror.net", url: `https://hf-mirror.net/${path}` },
    { id: "hfMirror", label: "HF Mirror", url: `https://hf-mirror.com/${path}` },
    { id: "huggingface", label: "Hugging Face", url: `https://huggingface.co/${path}` },
  ];
}

export const localModels: LocalModelDefinition[] = [
  {
    id: "realEsrgan", label: "图片超分放大", description: "Real-ESRGAN ×4 放大图片，按 64 像素图块推理后拼接，保留原图边缘。",
    fileName: "realesrgan-x4.onnx", bytes: 67051787,
    sha256: "fa18ce70de3a55f3149d0cc898d335d2d69fca29edc0692cb362c856b2942c3f",
    sources: huggingFaceSources("imgdesignart/realesrgan-x4-onnx", "138909edd364e7da67b5803c3918281e0428d19b", "onnx/model.onnx"),
    homepage: "https://github.com/xinntao/Real-ESRGAN", license: "BSD-3-Clause", runtimeVersion: "1.30.0",
  },
  {
    id: "rife", label: "视频补帧", description: "RIFE 4.25 Lite 为视频插入中间帧，可把 24/25 帧提升到 48/50 帧。",
    fileName: "rife_v425lite.onnx", bytes: 22677513,
    sha256: "702802d0862ab78f2d72133c6bc3768e7e89b81756f7cd51d1055a2fe3d06577",
    sources: huggingFaceSources("t9749/rife-4.25-lite-onnx", "8d1488a82e19fd2f2ca5b3ee1d1bfacd6787b9df", "rife_v425lite.onnx"),
    homepage: "https://github.com/hzwer/RIFE", license: "MIT", runtimeVersion: "1.30.0",
  },
  {
    id: "demucs", label: "人声与伴奏分离", description: "HTDemucs 把音频拆成人声与伴奏两条轨道，用于配音替换与混音。",
    fileName: "htdemucs_embedded.onnx", bytes: 180534758,
    sha256: "e5e425c17683f163a472462eb5f5a4ffcd11c31858d57fbd0833b012d8b88077",
    sources: huggingFaceSources("timcsy/demucs-web-onnx", "92e33df61cfc9eb820272aaa62d2ef6dcf4d950d", "htdemucs_embedded.onnx"),
    homepage: "https://github.com/facebookresearch/demucs", license: "MIT", runtimeVersion: "1.30.0",
  },
];

export function findLocalModel(id: string) {
  return localModels.find(model => model.id === id);
}
