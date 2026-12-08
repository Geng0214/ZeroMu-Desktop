import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import u from "@/utils";

// 原始图片字节通过 application/octet-stream 传入，结果直接以 image/png 返回。
export default Router().post("/", validateFields({
  scale: z.coerce.number().int().min(2).max(4).default(4),
}, "query"), async (req, res) => {
  if (!req.is("application/octet-stream") || (req.body !== undefined && !Buffer.isBuffer(req.body))) {
    throw Object.assign(new Error("请发送图片原始内容"), { status: 400 });
  }
  const result = await u.localModel.upscaleImage(req.body ?? Buffer.alloc(0), Number(req.query.scale ?? 4));
  res.set({ "Content-Type": "image/png", "Cache-Control": "no-store", "X-Image-Width": String(result.width), "X-Image-Height": String(result.height) });
  res.end(Buffer.from(result.data));
});
