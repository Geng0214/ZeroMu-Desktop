import { readonly, shallowRef } from "vue";
import * as core from "./index";
export { supportedLocales, normalizeLocale, detectLocale, msg, markMessages, setLocale } from "./index";
export type { Locale, MessageDescriptor } from "./index";

export const locale = readonly(shallowRef(core.getLocale()));
export function translate(message: string | core.MessageDescriptor, values?: Record<string, unknown>) {
  return core.translate(message, values);
}
export function t(strings: TemplateStringsArray, ...values: unknown[]) {
  return translate(core.msg(strings, ...values));
}
