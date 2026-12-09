import { constants, createCipheriv, publicEncrypt, randomBytes } from "node:crypto";
import { withFileAccess } from "@toonflow/file";
import { classifyChannelModel, zeroMuAccountProviderId } from "@toonflow/providers/channelModels";
import { z } from "zod";
import conf, { getCredentialRevision, publicSettings } from "@/utils/conf";
import { isValidApiUrl } from "@/utils/conf/credentialSettings";
import { fetchMediaChannelModels, saveMediaChannel } from "@/utils/media/channel";
import { deleteMediaProvider, getMediaProvider, getMediaProviderApiKey } from "@/utils/media/provider";

const providerId = zeroMuAccountProviderId;
const accountPath = `${conf.path}.zeroMuAccount`;
const gatewayEnvelope = z.object({ success: z.boolean(), data: z.unknown().optional(), message: z.string().optional() });
const authSession = z.object({ access_token: z.string().regex(/^[\w.-]+$/).max(4096), user: z.object({ username: z.string().min(1).max(128) }) });
const verification = z.object({ require_verification: z.literal(true), flow_token: z.string().min(1).max(1024), methods: z.array(z.object({ method: z.string(), available: z.boolean() })) });
const deviceTokens = z.object({ items: z.array(z.object({ id: z.int().positive(), name: z.string(), status: z.number() })).nullish() });
const modelToken = z.object({ key: z.string().regex(/^(?:sk-)?[\w-]{20,128}$/) });

function fail(message: string, status = 502): never {
  throw Object.assign(new Error(message), { status });
}

function gatewayOrigin() {
  const value = (process.env.ZEROMU_NEW_API_ORIGIN ?? "https://x1ngapi.kdns.fr").trim();
  if (!isValidApiUrl(value)) return "";
  const url = new URL(value);
  return url.pathname === "/" ? url.origin : "";
}

function requireGateway() {
  return gatewayOrigin() || fail("当前安装尚未配置零幕中转站地址", 503);
}

function storedAccount() {
  const config = conf.get(`settings.mediaProviderConfigs.${providerId}`) as { apiUrl?: unknown; accountUsername?: unknown } | undefined;
  if (typeof config?.accountUsername !== "string" || typeof config.apiUrl !== "string") return null;
  return { username: config.accountUsername, origin: isValidApiUrl(config.apiUrl) ? new URL(config.apiUrl).origin : "" };
}

function accountProvider() {
  return getMediaProvider(providerId).catch((cause: unknown) => {
    if ((cause as { status?: number }).status === 404) return null;
    throw cause;
  });
}

export async function status() {
  const link = storedAccount();
  const provider = link ? await accountProvider() : null;
  return {
    origin: gatewayOrigin(),
    account: link ? { username: link.username, origin: link.origin, modelCount: provider?.models.length ?? 0, connected: !!provider && !!getMediaProviderApiKey(providerId) } : null,
  };
}

async function requestGateway(origin: string, path: string, message: string, options: { method?: string; body?: unknown; accessToken?: string; timeout?: number } = {}) {
  const { method, body, accessToken, timeout = 10000 } = options;
  let response: Response;
  try {
    response = await fetch(`${origin}${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: { Accept: "application/json", Origin: origin, "Accept-Language": "zh-CN", ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "error", signal: AbortSignal.timeout(timeout),
    });
  } catch {
    return fail("无法安全连接零幕中转站，请检查网络后重试");
  }
  const envelope = gatewayEnvelope.safeParse(await response.json().catch(() => null));
  if (response.status === 429) fail("中转站请求过于频繁，请稍后重试", 429);
  if (response.ok && envelope.success && envelope.data.success) return envelope.data.data;
  if (envelope.success && /turnstile/i.test(envelope.data.message ?? "")) fail("中转站要求浏览器人机验证，请联系中转站管理员", 403);
  return fail(message, response.status >= 500 ? 502 : 400);
}

function gatewayData<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) fail("中转站返回了无法识别的响应，请检查 New API 版本");
  return result.data;
}

async function passwordPayload(origin: string, password: string) {
  const schema = z.discriminatedUnion("enabled", [z.object({ enabled: z.literal(false) }), z.object({ enabled: z.literal(true), kid: z.string().max(128), public_key: z.string().max(4096) })]);
  const key = gatewayData(schema, await requestGateway(origin, "/api/user/login/encryption-key", "无法读取中转站登录配置"));
  if (!key.enabled) return { password };
  try {
    const secret = randomBytes(32);
    const nonce = randomBytes(12);
    const wrapped = publicEncrypt({ key: key.public_key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256", oaepLabel: Buffer.from("password-v2") }, secret);
    const cipher = createCipheriv("aes-256-gcm", secret, nonce);
    cipher.setAAD(Buffer.from(`password-v2:${key.kid}`));
    const encrypted = Buffer.concat([cipher.update(password, "utf8"), cipher.final(), cipher.getAuthTag()]);
    const passwordEncrypted = ["v2", ...[wrapped, nonce, encrypted].map(part => part.toString("base64"))].join(".");
    return { password_encrypted: passwordEncrypted, encryption_key_id: key.kid };
  } catch {
    return fail("无法使用中转站提供的登录加密密钥");
  }
}

async function saveAccountModels(origin: string, username: string, apiKey: string, replaceKey: boolean) {
  const candidates = await fetchMediaChannelModels({ id: providerId, apiUrl: origin, apiKey });
  const models = candidates.flatMap(model => {
    const { unavailableReason: _unavailableReason, ...fields } = model;
    const metadata = model as Record<string, unknown>;
    const endpoints = Array.isArray(metadata.supported_endpoint_types) ? metadata.supported_endpoint_types : [];
    const subtype = typeof metadata.sub_type === "string" ? metadata.sub_type : "";
    const type = endpoints.includes("image-generation") ? "image" : endpoints.includes("openai-video") ? "video" :
      model.type === "audio" && /tts|speech|cosyvoice|fishaudio/i.test(`${model.id} ${subtype}`) ? "audio" :
      endpoints.includes("openai") && model.type !== "image" && model.type !== "video" && model.type !== "audio" ? "text" :
      !endpoints.length && model.type !== "audio" ? model.type : undefined;
    if (!type) return [];
    const classified = classifyChannelModel({ ...fields, type });
    return classified.type === type ? [{ ...fields, type }] : [];
  });
  const { settings } = await saveMediaChannel({
    id: providerId, label: "零幕中转站", apiUrl: origin, models,
    ...(replaceKey ? { apiKey, apiKeyRevision: getCredentialRevision(conf.get(`settings.mediaProviderConfigs.${providerId}.apiKey`)) } : {}),
  }, username);
  return { settings, origin: gatewayOrigin(), account: { username, origin, modelCount: models.length, connected: true } };
}

async function connectAccount(origin: string, response: unknown) {
  const { access_token: accessToken, user } = gatewayData(authSession, response);
  const options = { accessToken };
  let createdTokenId: number | undefined;
  try {
    if (!storedAccount() && await accountProvider()) fail("零幕账号渠道名称已被占用，请先移除同名自建渠道", 409);
    let deviceId = conf.get("zeroMuAccountDeviceId");
    if (!deviceId) {
      deviceId = randomBytes(12).toString("hex");
      conf.set("zeroMuAccountDeviceId", deviceId);
    }
    const name = `ZeroMu ${deviceId}`;
    const search = async () => {
      const result = await requestGateway(origin, `/api/token/search?keyword=${encodeURIComponent(name)}`, "无法读取当前账号的模型令牌", options);
      return gatewayData(deviceTokens, result).items?.find(item => item.name === name);
    };
    let token = await search();
    if (!token) {
      await requestGateway(origin, "/api/token/", "无法为当前设备创建模型令牌，请检查账号令牌上限", { ...options, body: { name, unlimited_quota: true, expired_time: -1 } });
      token = await search();
      createdTokenId = token?.id;
    }
    if (!token || token.status !== 1) fail("当前设备的模型令牌不可用，请在 New API 令牌页面启用或删除后重试", 403);
    const rawKey = await requestGateway(origin, `/api/token/${token.id}/key`, "无法读取当前设备的模型令牌", { ...options, method: "POST" });
    const { key } = gatewayData(modelToken, rawKey);
    return await saveAccountModels(origin, user.username, key.startsWith("sk-") ? key : `sk-${key}`, true);
  } catch (cause) {
    if (createdTokenId) await requestGateway(origin, `/api/token/${createdTokenId}`, "撤销未使用的模型令牌失败", { ...options, method: "DELETE", timeout: 3000 }).catch(() => {});
    throw cause;
  } finally {
    await requestGateway(origin, "/api/user/auth/logout", "关闭中转站管理会话失败", { ...options, method: "POST", timeout: 3000 }).catch(() => {});
  }
}

export function login(username: string, password: string) {
  return withFileAccess([accountPath], "write", async () => {
    const origin = requireGateway();
    const body = { username: username.trim(), ...await passwordPayload(origin, password) };
    const response = await requestGateway(origin, "/api/user/login", "登录失败，请检查 New API 用户名和密码，或确认账号已启用", { body });
    const challenge = verification.safeParse(response);
    if (!challenge.success) return connectAccount(origin, response);
    if (!challenge.data.methods.some(item => item.method === "2fa" && item.available)) fail("该账号需要通行密钥验证，请在 New API 账号中启用验证码验证后重试", 400);
    return { flowToken: challenge.data.flow_token };
  });
}

export function verify(flowToken: string, code: string) {
  return withFileAccess([accountPath], "write", async () => {
    const origin = requireGateway();
    const response = await requestGateway(origin, "/api/user/login/verify", "验证码无效或登录验证已过期", { body: { flow_token: flowToken, method: "2fa", code: code.trim() } });
    return connectAccount(origin, response);
  });
}

export function refreshModels() {
  return withFileAccess([accountPath], "write", async () => {
    const origin = requireGateway();
    const link = storedAccount();
    const apiKey = getMediaProviderApiKey(providerId);
    if (!link || link.origin !== origin || !apiKey) fail("请先登录零幕账号", 401);
    return saveAccountModels(origin, link.username, apiKey, false);
  });
}

export function logout() {
  return withFileAccess([accountPath], "write", async () => {
    if (storedAccount()) {
      const provider = await accountProvider();
      await deleteMediaProvider(`${providerId}.ts`, provider?.revision ?? "");
    }
    return { settings: publicSettings(), origin: gatewayOrigin(), account: null };
  });
}
