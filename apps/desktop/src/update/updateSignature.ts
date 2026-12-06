// ACT: 更新链路的发布者签名用自管 Ed25519：公钥随应用编译进去，私钥只在发布机上
// （bun run apps/updateServer/scripts/makeSigningKey.ts 生成，产物路径已落在 /work/ 里，不进仓库）。
// 校验对象是"下载到的字节本身"，签名与文件同名加 .sig 后缀，因此客户端与服务端对
// 规范化的理解不可能漂移——服务端签什么字节，客户端就验什么字节。
import { createPublicKey, verify } from "node:crypto";

export const updatePublicKey = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAOqfMX0rIe7NzZ2o3b5MMNu9XY80iHzGFBmF5WS1HpFU=
-----END PUBLIC KEY-----`;

export const signatureSuffix = ".sig";

export function verifyUpdateBytes(bytes: Uint8Array, signature: string) {
  const value = signature.trim();
  const raw = Buffer.from(value, "base64");
  // ACT: Ed25519 签名固定 64 字节，标准 base64 是 86 字符加两个等号；先卡形状再验，
  // 免得把任意长度字符串交给 OpenSSL（长度不符时它会直接抛错）。
  if (raw.length !== 64 || !/^[A-Za-z0-9+/]{86}==$/.test(value)) return false;
  try { return verify(null, bytes, createPublicKey(updatePublicKey), raw); }
  catch { return false; }
}
