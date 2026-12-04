import { getLocale, msg, translate } from "@toonflow/i18n";
import type { MessageDescriptor } from "@toonflow/i18n";
import type { RequestHandler } from "express";
import { zhCN } from "zod/locales";
import { z } from "zod";

const validationLocale = zhCN();
z.config(validationLocale);

export const languageRequest: RequestHandler = (_request, response, next) => {
  response.setHeader("Content-Language", getLocale());
  next();
};

export function translateMessage(message: string | MessageDescriptor, values?: Record<string, unknown>): string {
  return translate(message, values);
}

export function translateError(error: unknown): string {
  const descriptor = error && typeof error === "object" && "i18nMessage" in error ? error.i18nMessage : undefined;
  if (descriptor && typeof descriptor === "object" && !Array.isArray(descriptor) && "id" in descriptor && typeof descriptor.id === "string") {
    const values = "values" in descriptor ? descriptor.values : undefined;
    if (values === undefined || (values && typeof values === "object" && !Array.isArray(values)
      && [Object.prototype, null].includes(Object.getPrototypeOf(values)))) return translateMessage(descriptor as MessageDescriptor);
  }
  return translateMessage(error && typeof error === "object" && "message" in error && typeof error.message === "string" ? error.message : String(error));
}

export function t(strings: TemplateStringsArray, ...values: unknown[]): string {
  return translateMessage(msg(strings, ...values));
}

export function validationOptions() { return { error: validationLocale.localeError }; }

export { getLocale, msg };
