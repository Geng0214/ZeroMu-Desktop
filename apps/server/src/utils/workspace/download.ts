/**
 * 公网文件流式下载。零幕的下载器自行处理来源校验，此函数仅用于插件模型的外链下载，
 * 当前没有插件模型，因此直接拒绝而不是静默放行任意地址。
 */
export async function* streamPublicFile(_url: string, _options: { signal: AbortSignal; maxBytes: number; label: string; httpsOnly?: boolean }) {
  throw Object.assign(new Error("当前版本不支持从外部链接下载插件模型"), { status: 400 });
}
