import { z } from "zod";
import { t } from "@/lib/i18n";
import type { PluginMarketPage } from "@/types/pluginMarket";
import { previsCompatibilityNode } from "@/utils/plugins/nodes";

const origin = "https://api.toonflow.net";
const captchaSchema = z.object({ svg: z.string().min(1).max(131072), captcha: z.string().min(1).max(4096) });
const loginSchema = z.object({ token: z.string().trim().min(1).max(4096) });
const itemSchema = z.object({
  id: z.number().int().positive(),
  type: z.enum(["node", "tool", "skill", "agent", "ext"]),
  identifier: z.string().trim().min(1).max(128),
  name: z.string().trim().max(200),
  supplier: z.string().trim().max(200).nullish(),
  desc: z.string().max(4000).nullish(),
  coverUrl: z.string().max(4096).nullish(),
  link: z.string().max(4096).nullish(),
  fileName: z.string().trim().max(128).nullish(),
  version: z.string().trim().max(64).nullish(),
  state: z.number().int(),
});
const pageSchema = z.object({
  list: z.array(itemSchema).max(24),
  total: z.union([z.number(), z.string().regex(/^\d+$/)]).transform(Number).pipe(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)),
});
const responseSchema = z.object({ code: z.number().int(), data: z.unknown().optional() });

function fail(message: string, status: number): never {
  throw Object.assign(new Error(message), { status });
}

async function request<T>(path: string, schema: z.ZodType<T>, failure: string, body?: object, token?: string): Promise<T> {
  const signal = AbortSignal.timeout(12000);
  let response: Response;
  try {
    response = await fetch(new URL(path, origin), {
      method: body ? "POST" : "GET",
      headers: {
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal,
    });
    const status = response.status;
    if (status === 401 || status === 403 || status === 429) {
      await response.body?.cancel();
      return fail(failure, status);
    }
    const envelope = responseSchema.safeParse(await response.json());
    if (!envelope.success || !response.ok || envelope.data.code !== 200) {
      const code = envelope.success ? envelope.data.code : status;
      return fail(failure, [400, 401, 403, 429].includes(code) ? code : 502);
    }
    const data = schema.safeParse(envelope.data.data);
    if (!data.success) return fail(t`插件市场响应格式不正确`, 502);
    return data.data;
  } catch (error) {
    if (error instanceof Error && "status" in error) throw error;
    if (signal.aborted) return fail(t`连接 Toonflow 插件市场超时，请重试`, 504);
    return fail(failure, 502);
  }
}

function httpsUrl(value?: string | null) {
  const url = value ? URL.parse(value) : null;
  return url?.protocol === "https:" && !url.username && !url.password && !url.hash ? url.href : undefined;
}

export function getCaptcha() {
  return request("/web/toonflow/user/getCaptcha", captchaSchema, t`无法获取 Toonflow 验证码，请重试`);
}

export function login(credentials: { userName: string; password: string; captcha: string; originalCaptcha: string }) {
  return request("/web/toonflow/user/login", loginSchema, t`Toonflow 登录失败，请核对账号、密码和验证码`, credentials);
}

export async function listPlugins(options: { page: number; limit: number; type: "all" | "node" | "tool" | "skill" | "agent"; searchKeyword?: string }, token: string): Promise<PluginMarketPage> {
  const result = await request("/web/web/plugIn/getPlugIn", pageSchema, t`无法读取 Toonflow 插件目录，请重试`, options, token);
  return {
    total: result.total,
    list: result.list.filter(plugin => plugin.type !== "node" || (plugin.identifier.toLowerCase() !== previsCompatibilityNode.toLowerCase()
      && plugin.fileName?.toLowerCase() !== `${previsCompatibilityNode.toLowerCase()}.umd.js`)).map(plugin => ({
      id: plugin.id,
      type: plugin.type,
      identifier: plugin.identifier,
      name: plugin.name || plugin.identifier,
      author: plugin.supplier,
      description: plugin.desc,
      cover: httpsUrl(plugin.coverUrl),
      url: plugin.state === 1 ? httpsUrl(plugin.link) : undefined,
      fileName: plugin.fileName,
      version: plugin.version,
    })),
  };
}

