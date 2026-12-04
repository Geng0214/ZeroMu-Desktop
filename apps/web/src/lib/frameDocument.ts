import runtime from "virtual:frameRuntime";

function scriptSource(code: string) {
  const bytes = new TextEncoder().encode(code);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 32768) binary += String.fromCharCode(...bytes.subarray(index, index + 32768));
  return `data:text/javascript;base64,${btoa(binary)}`;
}

// 只共享宿主中的源码字节；每个无同源权限的 iframe 仍独立执行自己的运行时。
const runtimeSource = scriptSource(runtime.code);
const policy = "default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

export function createFrameDocument(payload: { code: string; css: string }, rootId: "toolView" | "nodeFrame", style: string) {
  const css = `${runtime.css}\n${payload.css}\n${style}`.replace(/<\/style/gi, "<\\/style");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"><style>${css}</style></head><body><div id="${rootId}"></div><script src="${runtimeSource}"><\/script><script src="${scriptSource(payload.code)}"><\/script></body></html>`;
}
