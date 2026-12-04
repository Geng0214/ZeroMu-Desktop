import type { InjectionKey } from "vue";

export type ModelIconData = { src: string; monochrome: boolean };
export const modelIconSource: InjectionKey<(model: string, label?: string) => ModelIconData | undefined> = Symbol("modelIconSource");
