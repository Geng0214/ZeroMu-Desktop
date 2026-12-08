import type { LocalModelDefinition, LocalModelOwner } from "@toonflow/plugin-server/localModels";

/**
 * 零幕当前只支持内置本机模型，插件携带模型的目录为空。
 * 保留该接口，后续接入插件模型时只需实现这两个函数。
 */
export type PluginModelManifest = {
  owner: LocalModelOwner;
  revision: string;
  declared: LocalModelDefinition[];
};

export async function getPluginModelOwner(_owner: LocalModelOwner): Promise<PluginModelManifest> {
  // 调用方把 ENOENT 视为「该插件没有声明模型」，与插件未安装时的行为一致。
  throw Object.assign(new Error("当前版本不支持插件携带本机模型"), { code: "ENOENT" });
}

export async function listPluginModelOwners(): Promise<PluginModelManifest[]> {
  return [];
}
