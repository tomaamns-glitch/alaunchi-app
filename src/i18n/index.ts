// Languages of the app (see CLAUDE.md, "Idiomas").
//
// The Spanish text IS the key: `t("Jugar")` shows "Jugar" in Spanish and looks
// "Jugar" up in the active language's dictionary (`en.ts`, `ja.ts`) otherwise.
// A missing Japanese entry falls back to English, a missing English one to the
// Spanish text. Placeholders go in braces:
// `t("Instalando {name}…", { name })`.
//
// The language is fixed for the life of the page: the preload reads it
// synchronously from main (settings.json `language`, chosen from the system's
// language on the first start), `initI18n()` loads the dictionary before
// anything else is imported (main.tsx, overlay/main.tsx), and changing it in
// Ajustes reloads the window (`setLanguage`). That's what lets module-level
// constants call t() too.
import { createElement, Fragment, type ReactNode } from "react";
import type { Locale } from "date-fns";
import { es as dateEs } from "date-fns/locale/es";
import { enUS as dateEn } from "date-fns/locale/en-US";
import { ja as dateJa } from "date-fns/locale/ja";

export type Language = "es" | "en" | "ja";
export const LANGUAGES: { id: Language; label: string }[] = [
  { id: "es", label: "Español" },
  { id: "en", label: "English" },
  { id: "ja", label: "日本語" },
];

const isLanguage = (value: unknown): value is Language => value === "es" || value === "en" || value === "ja";

type Vars = Record<string, string | number | null | undefined>;

function detectLanguage(): Language {
  const fromMain = (window as any).electronAPI?.language;
  if (isLanguage(fromMain)) return fromMain;
  // Outside Electron (dev pages such as rig-lab): ?lang=es|en|ja, or the browser's language.
  const fromQuery = typeof location !== "undefined" ? new URLSearchParams(location.search).get("lang") : null;
  if (isLanguage(fromQuery)) return fromQuery;
  const nav = (typeof navigator !== "undefined" ? navigator.language || "" : "").toLowerCase();
  return nav.startsWith("es") ? "es" : nav.startsWith("ja") ? "ja" : "en";
}

const current: Language = detectLanguage();
let dictionary: Record<string, string> | null = null;
// Japanese falls back to English for the texts it doesn't have yet.
let fallback: Record<string, string> | null = null;
let ready = current === "es";

/** Loads the active language's dictionary. Awaited before the app's modules are
 *  imported, so even module-level t() calls see it. */
export async function initI18n(): Promise<void> {
  document.documentElement.lang = current;
  if (current === "en" && !dictionary) {
    dictionary = (await import("./en")).en;
  } else if (current === "ja" && !dictionary) {
    const [ja, en] = await Promise.all([import("./ja"), import("./en")]);
    dictionary = ja.ja;
    fallback = en.en;
  }
  ready = true;
}

export function getLanguage(): Language {
  return current;
}

function interpolate(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name] ?? "") : whole
  );
}

/** Translates a Spanish UI text into the active language. */
export function t(text: string, vars?: Vars): string {
  if (current === "es") return interpolate(text, vars);
  if (!ready && import.meta.env.DEV) console.warn("[i18n] t() antes de initI18n():", text);
  return interpolate(lookup(text), vars);
}

function lookup(text: string): string {
  if (current === "es") return text;
  return dictionary?.[text] ?? fallback?.[text] ?? text;
}

/** Like t(), but the placeholders can be elements:
 *  `tr("Pulsa {b} para jugar", { b: <b>{t("Jugar")}</b> })`. */
export function tr(text: string, vars: Record<string, ReactNode>): ReactNode {
  const translated = lookup(text);
  const parts = translated.split(/\{(\w+)\}/);
  return createElement(
    Fragment,
    null,
    ...parts.map((part, i) =>
      i % 2 === 0
        ? part
        : createElement(Fragment, { key: i }, Object.prototype.hasOwnProperty.call(vars, part) ? vars[part] : `{${part}}`)
    )
  );
}

/** Singular/plural pair (same rule in Spanish and English: 1 vs the rest; in
 *  Japanese both keys usually map to the same text). `{n}` is available in both. */
export function tn(n: number, one: string, other: string, vars?: Vars): string {
  return t(n === 1 ? one : other, { n, ...vars });
}

/** date-fns locale of the active language (`formatDistanceToNow(d, { locale: dateLocale() })`). */
export function dateLocale(): Locale {
  return current === "es" ? dateEs : current === "ja" ? dateJa : dateEn;
}

/** BCP 47 tag for Intl / toLocaleString. */
export function localeTag(): string {
  return current === "es" ? "es-ES" : current === "ja" ? "ja-JP" : "en-US";
}

/** Saves the language (settings.json, also used by main's own texts) and
 *  reloads the window so everything is drawn again in it. */
export async function setLanguage(lang: Language): Promise<void> {
  if (lang === current) return;
  const api = (window as any).electronAPI;
  if (api?.setLanguage) await api.setLanguage(lang);
  window.location.reload();
}
