/**
 * 零幕是单用户本机应用，没有多租户网关，本机模型始终可以直连使用。
 * 保留该函数是为了让从上游移植的模型推理代码保持原有调用形状。
 */
export function requireDirectModelAccess() {}
