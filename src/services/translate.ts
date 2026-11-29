import { getLanguage } from "@/i18n";

/**
 * Descriptions from Modrinth/CurseForge are translated into the app's language
 * (Spanish or Japanese). They're written in English practically always, so with
 * the app in English there's nothing to do (and no reason to spend the
 * rate-limited endpoint below): every function here returns null then, which
 * callers already treat as "show the original".
 */
export function shouldTranslateContent(): boolean {
  return getLanguage() !== "en";
}

/**
 * Free, keyless translation via Google's public "gtx" endpoint — the same one
 * browser extensions use for on-the-fly translation. No API key/config needed,
 * but it's unofficial: treat failures as expected and always fall back to the
 * original text rather than blocking the UI on it.
 */
export async function translateToAppLanguage(text: string): Promise<string | null> {
  if (!text.trim() || !shouldTranslateContent()) return null;
  const segments = await googleTranslate(text);
  return segments?.join("").trim() || null;
}

/**
 * One request to the endpoint above: the translated runs, or null. In the app it goes through
 * the main process (translate:google): Google answers Electron's Chromium with 429 "Sorry…" after
 * a few requests, while the same request from Node keeps working — asked from the page, the
 * installed app never got a single translation. Outside Electron (dev pages), a plain fetch.
 */
async function googleTranslate(text: string): Promise<string[] | null> {
  const api = (window as any).electronAPI;
  if (api?.translateGoogle) {
    try {
      const r: { ok: boolean; status: number; segments?: string[] } = await api.translateGoogle({ text, target: getLanguage() });
      if (!r.ok || !r.segments) {
        if (r.status) console.warn(`[translate] Respuesta no-ok de Google Translate: HTTP ${r.status}`);
        return null;
      }
      return r.segments;
    } catch (e: any) {
      console.warn("[translate] Fallo al pedir la traducción:", e?.message ?? e);
      return null;
    }
  }
  try {
    const res = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${getLanguage()}&dt=t`, {
      method: "POST",
      body: new URLSearchParams({ q: text }),
    });
    if (!res.ok) {
      console.warn(`[translate] Respuesta no-ok de Google Translate: HTTP ${res.status}`);
      return null;
    }
    const data = await res.json();
    if (!Array.isArray(data?.[0])) return null;
    return data[0].map((s: any[]) => (typeof s?.[0] === "string" ? s[0] : ""));
  } catch (e: any) {
    console.warn("[translate] Fallo de red/fetch:", e?.message ?? e);
    return null;
  }
}

const HTML_TAG_RE = /(<[^>]+>)/g;

/**
 * Translates text that may have raw HTML tags embedded in it (common in mod
 * descriptions — badge rows, `<img>`/`<br>`, `<details>`...) without mangling
 * the markup. Splits on tag boundaries, translates only the text runs between
 * tags, and stitches the tags back in verbatim. A run that fails to translate
 * falls back to its original text rather than failing the whole description.
 */
export async function translateHtmlAwareToAppLanguage(text: string): Promise<string | null> {
  if (!text.trim() || !shouldTranslateContent()) return null;
  const parts = text.split(HTML_TAG_RE);
  const isTag = (part: string) => /^<[^>]+>$/.test(part);

  const translations = await Promise.all(
    parts.map((part) => (isTag(part) || !part.trim() ? null : translateToAppLanguage(part)))
  );

  if (translations.every((t) => t === null)) return null;
  // Google trims leading/trailing whitespace off each translated run — reapply
  // the original run's own whitespace envelope so blank lines between markdown
  // blocks (e.g. before a heading) survive instead of collapsing into one line.
  return parts
    .map((part, i) => {
      const translated = translations[i];
      if (translated === null) return part;
      const leading = part.match(/^\s*/)?.[0] ?? "";
      const trailing = part.match(/\s*$/)?.[0] ?? "";
      return leading + translated + trailing;
    })
    .join("");
}

/**
 * Translates many short texts (project summaries) in one request: one line
 * each, POSTed so the batch isn't limited by the URL length. Returns null if
 * the call fails or the line count comes back different (then the caller keeps
 * the originals).
 */
export async function translateLinesToAppLanguage(lines: string[]): Promise<string[] | null> {
  if (lines.length === 0) return [];
  if (!shouldTranslateContent()) return null;
  const segments = await googleTranslate(lines.map((l) => l.replace(/\s*\n\s*/g, " ")).join("\n"));
  if (!segments) return null;
  const out = segments.join("").split("\n");
  return out.length === lines.length ? out.map((s) => s.trim()) : null;
}
