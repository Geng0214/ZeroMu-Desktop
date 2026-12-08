import { Router } from "express";
import { removeBackground } from "@/utils/media/backgroundRemoval";

// 原始图片字节通过 application/octet-stream 传入，结果直接以透明 PNG 返回。
export default Router().post("/", async (req, res) => {
  if (!req.is("application/octet-stream") || (req.body !== undefined && !Buffer.isBuffer(req.body))) {
    throw Object.assign(new Error("请发送图片原始内容"), { status: 400 });
  }
  const input = req.body ?? Buffer.alloc(0);
  if (!input.length) throw Object.assign(new Error("请选择一张图片"), { status: 400 });
  const result = await removeBackground(input);
  res.set({ "Content-Type": "image/png", "Cache-Control": "no-store", "X-Image-Width": String(result.width), "X-Image-Height": String(result.height) });
  res.end(Buffer.from(result.data));
});
