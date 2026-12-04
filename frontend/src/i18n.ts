import { en } from "./i18n/en";
import { getSettings, useSettings } from "./settings";

/**
 * Interface language (Settings tab, 4 Dec 2026). The Turkish source text is the key; `en` maps every key to English.
 * `t()` accepts only keys present in `en`, so a text added without its English entry fails `tsc`.
 * Backend error texts and the documentation stay Turkish.
 */
export type MessageKey = keyof typeof en;
export type Vars = Record<string, string | number>;

const fill = (text: string, vars?: Vars) =>
  vars ? text.replace(/\{(\w+)\}/g, (match, name: string) => name in vars ? String(vars[name]) : match) : text;

export function t(key: MessageKey, vars?: Vars): string {
  if (getSettings().language !== "en") return fill(key, vars);
  const entry = en[key] as string | ((values: Vars) => string);
  return typeof entry === "function" ? entry(vars ?? {}) : fill(entry, vars);
}

/** Number and clock formatting follow the interface language. */
export const locale = () => getSettings().language === "en" ? "en-GB" : "tr-TR";

/** A label table whose values translate when read, so call sites stay `labels[state]`. */
export function localized<K extends string>(table: Record<K, MessageKey>): Record<K, string> {
  return new Proxy(table, { get: (target, name) => {
    const key = (target as Record<string | symbol, MessageKey | undefined>)[name];
    return key === undefined ? undefined : t(key);
  } }) as unknown as Record<K, string>;
}

/** Re-render on language change; returns `t` for components. */
export function useT() {
  useSettings();
  return t;
}
