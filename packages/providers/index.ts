/// <reference path="./types.d.ts" />

import deepSeek from "./src/language/deepSeek";
import apiMart from "./src/media/apiMart";
import meta from "./src/media/meta";
import muse from "./src/media/muse";
import windowsSpeech from "./src/media/windowsSpeech";

export type Provider = ProviderDefinition;
export type ProviderTools = ProviderContext["tool"];
export type AudioConvertOptions = Parameters<ProviderTools["audio"]["convert"]>[1];
export type { FfmpegFactory, FfmpegCommand } from "@toonflow/ffmpeg/types";

export const languageProviders = [deepSeek] as const;
export const mediaProviders = [apiMart, meta, muse, windowsSpeech] as const;

const unitRate = /[/／每]|单价|起步价|起价|最低|起$|按(?:秒|分钟|时长|张|字符|字数|量|次|请求|token)|\bper\b/i;
const displayedTotal = /^(?:(约为?|大约|预计|预估|合计|总计|≈|~)\s*)?(?:(?:\p{Sc}|CNY|RMB|USD|EUR|GBP)\s*)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(?:元|人民币|美元|美金|积分|点数|点券|点|金币|币|credits?|points?|CNY|RMB|USD|EUR|GBP)?$/iu;

/** 从供应商返回的报价文案中解析出总额；只说明费率、无法确定本次总额时返回 undefined。 */
export function getQuoteTotal(price: string | number, details = "") {
  if (typeof price === "number") return !unitRate.test(details) && Number.isFinite(price) && price >= 0 && price <= Number.MAX_SAFE_INTEGER ? price : undefined;
  if (price.length > 128) return undefined;
  const match = displayedTotal.exec(price.trim());
  // ACT: 明确的预估总价可附带单价明细；无前缀的数字若只说明了费率，不能当作本次总额。
  if (!match || (!match[1] && unitRate.test(details))) return undefined;
  const [whole, fraction = ""] = match[2]!.replaceAll(",", "").split(".");
  const digits = fraction.replace(/0+$/, "");
  const normalized = whole!.replace(/^0+(?=\d)/, "") + (digits ? "." + digits : "");
  const value = Number(normalized);
  return value >= 0 && value <= Number.MAX_SAFE_INTEGER
    && value.toLocaleString("en-US", { useGrouping: false, maximumSignificantDigits: 21 }) === normalized ? value : undefined;
}
