import { IntlMessageFormat } from "intl-messageformat";
import { escapeMessageText } from "./messageText.ts";
export { escapeMessageText } from "./messageText.ts";

const defaultLocale = "zh-CN";
export type Locale = typeof defaultLocale;
export interface MessageDescriptor { id: string; values?: Record<string, unknown> }
export const supportedLocales: { code: Locale; name: string }[] = [
  { code: defaultLocale, name: "简体中文" },
];
const formatters = new Map<string, IntlMessageFormat>();

export function normalizeLocale(value: unknown): Locale | undefined {
  if (typeof value !== "string") return;
  try {
    const language = new Intl.Locale(value.trim().replaceAll("_", "-"));
    if (language.language === "zh" && language.maximize().script === "Hans") return defaultLocale;
  }
  catch { return; }
}

export function getLocale(): Locale { return defaultLocale; }
// ACT: 保留跨包接口，简体中文直接使用源文案，无需加载字典或切换运行状态。
export const detectLocale: (languages: readonly string[]) => Locale = getLocale;
export const loadLocale: (locale: Locale) => Promise<void> = () => Promise.resolve();
export const setLocale = loadLocale;

export function msg(strings: TemplateStringsArray, ...values: unknown[]): MessageDescriptor {
  if (!values.length) return { id: strings[0] };
  return {
    id: strings.map((part, index) => escapeMessageText(part) + (index < values.length ? `{${index}}` : "")).join(""),
    values: Object.fromEntries(values.map((value, index) => [index, value])),
  };
}

export function translate(message: string | MessageDescriptor, values?: Record<string, unknown>, language?: Locale): string;
export function translate(message: string | MessageDescriptor, values?: Record<string, unknown>): string {
  const id = typeof message === "string" ? message : message.id;
  const parameters = values ?? (typeof message === "string" ? undefined : message.values);
  if (!parameters || !Object.keys(parameters).length) return id;
  try {
    let formatter = formatters.get(id);
    if (!formatter) {
      formatter = new IntlMessageFormat(id, defaultLocale, undefined, { ignoreTag: true });
      // ACT: 限制 2000 项，避免格式化缓存随用户输入增长。
      if (formatters.size >= 2000) formatters.delete(formatters.keys().next().value!);
      formatters.set(id, formatter);
    }
    const result = formatter.format(Object.fromEntries(Object.entries(parameters).map(([key, value]) => [key,
      typeof value === "number" || value instanceof Date ? value : String(value),
    ])));
    return Array.isArray(result) ? result.join("") : String(result);
  } catch { return id.replace(/\{(\d+)\}/g, (token, key) => Object.hasOwn(parameters, key) ? String(parameters[key]) : token); }
}

/**
 * 原样返回参数，只供文案抽取识别：其中的中文字面量会收进字典，数据本身保持原文。
 * 用于业务比较或交给 Agent 的数据数组，显示时再在显示边界调用 translate。
 */
export function markMessages<T>(value: T): T { return value; }

export function t(strings: TemplateStringsArray, ...values: unknown[]): string {
  return translate(msg(strings, ...values));
}
