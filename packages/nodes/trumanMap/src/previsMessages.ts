import type { Ref } from "vue";
import { locale as appLocale } from "@toonflow/i18n/vue";

export { msg, t, translate } from "@toonflow/i18n/vue";
export const locale: Readonly<Ref<string>> = appLocale;
export function markMessages<T>(value: T) { return value; }
