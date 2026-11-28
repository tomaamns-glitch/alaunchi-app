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
  try {
    const res = await fetch(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${getLanguage()}&dt=t&q=${encodeURIComponent(text)}`
    );
    if (!res.ok) {
      console.warn(`[translate] Respuesta no-ok de Google Translate: HTTP ${res.status}`);
      return null;
    }
    const data = await res.json();
    const segments = data?.[0];
    if (!Array.isArray(segments)) {
      console.warn("[translate] Respuesta con forma inesperada:", data);
      return null;
    }
    const translated = segments.map((s: any[]) => s?.[0] ?? "").join("");
    return translated.trim() || null;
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
  try {
    const body = new URLSearchParams({ q: lines.map((l) => l.replace(/\s*\n\s*/g, " ")).join("\n") });
    const res = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${getLanguage()}&dt=t`, {
      method: "POST",
      body,
    });
    if (!res.ok) return null;
    const data = await res.json();
    const segments = data?.[0];
    if (!Array.isArray(segments)) return null;
    const out = segments.map((s: any[]) => s?.[0] ?? "").join("").split("\n");
    return out.length === lines.length ? out.map((s: string) => s.trim()) : null;
  } catch {
    return null;
  }
}
