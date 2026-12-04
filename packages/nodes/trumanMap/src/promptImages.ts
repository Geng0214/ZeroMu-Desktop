import { t } from "@toonflow/i18n/vue";

export const imageTypes: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

export function validatePromptImages(files: File[], existingSizes: number[]): void {
  if (existingSizes.length + files.length > 4) throw new Error(t`每轮最多添加 4 张图片，请移除部分图片后重试。`);
  let totalBytes = existingSizes.reduce((total, size) => total + size, 0);
  for (const file of files) {
    if (!Object.values(imageTypes).includes(file.type)) throw new Error(t`请选择 PNG、JPEG、WebP 或 GIF 图片。`);
    if (!file.size || file.size > 10 * 1024 * 1024) throw new Error(t`图片“${file.name}”为空或超过 10 MB，请换一张图片。`);
    totalBytes += file.size;
  }
  if (totalBytes > 20 * 1024 * 1024) throw new Error(t`本轮图片总计不能超过 20 MB，请减少图片或缩小文件后重试。`);
}

export async function compressPromptImages(images: { name: string; dataUrl: string }[], signal: AbortSignal) {
  let budget = 5 * 1024 * 1024;
  if (images.reduce((total, image) => total + image.dataUrl.length, 0) <= budget) return images;
  const compressed: typeof images = [];
  for (const [index, item] of images.entries()) {
    signal.throwIfAborted();
    const limit = Math.floor(budget / (images.length - index));
    let dataUrl = item.dataUrl;
    if (dataUrl.length > limit) {
      const image = new Image();
      image.src = dataUrl;
      await image.decode();
      signal.throwIfAborted();
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      if (!context) throw new Error(t`无法缩放参考图片。`);
      // ACT: 只缩放发给模型的副本，场景和对话保留原图。循环缩小至所有图片都能放进上下文预算。
      let scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight, 1));
      do {
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        context.fillStyle = "white";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        dataUrl = canvas.toDataURL("image/jpeg", 0.82);
        scale *= 0.7;
      } while (dataUrl.length > limit && (canvas.width > 1 || canvas.height > 1));
      if (dataUrl.length > limit) throw new Error(t`参考图片超过可用的模型上下文。`);
    }
    budget -= dataUrl.length;
    compressed.push({ ...item, dataUrl });
  }
  return compressed;
}
