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
      const r: { ok: boolean; status: number; paused?: boolean; segments?: string[] } = await api.translateGoogle({ text, target: getLanguage() });
      if (!r.ok || !r.segments) {
        // Paused after a 429 (main.js says so once): nothing new to report.
        if (r.status && !r.paused) console.warn(`[translate] Respuesta no-ok de Google Translate: HTTP ${r.status}`);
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
const HAS_LETTERS = /\p{L}/u;
/** Characters per request: a long description goes in a handful of requests, not one per run. */
const MAX_BATCH_CHARS = 3500;
/** Descriptions already translated this session (reopening a project doesn't ask again). */
const htmlCache = new Map<string, string>();
const HTML_CACHE_MAX = 40;

/**
 * Translates text that may have raw HTML tags embedded in it (common in mod
 * descriptions — badge rows, `<img>`/`<br>`, `<details>`...) without mangling
 * the markup. Splits on tag boundaries and then into lines; only the lines
 * with letters get translated (whitespace, `&nbsp;`, numbers… stay as they
 * are), and the tags go back in verbatim.
 *
 * The lines travel together, one per line of a request (like
 * translateLinesToAppLanguage): a CurseForge description is HTML with hundreds
 * of tags, and one request per run between them got Google answering 429 to
 * every one. A batch that fails (or comes back with a different line count)
 * keeps its original text, and a failure stops the rest instead of insisting.
 */
export async function translateHtmlAwareToAppLanguage(text: string): Promise<string | null> {
  if (!text.trim() || !shouldTranslateContent()) return null;
  const cached = htmlCache.get(text);
  if (cached !== undefined) return cached;

  // Tags and line breaks are kept as they are; every other piece is a line of text.
  const isTag = (piece: string) => /^<[^>]+>$/.test(piece);
  const pieces = text.split(HTML_TAG_RE).flatMap((part) => (isTag(part) ? [part] : part.split(/(\n)/)));
  const units: number[] = [];
  pieces.forEach((piece, i) => {
    // `&nbsp;`, `&amp;`… have letters but nothing to translate.
    if (piece !== "\n" && !isTag(piece) && HAS_LETTERS.test(piece.replace(/&[a-z0-9#]+;/gi, ""))) units.push(i);
  });
  if (units.length === 0) return null;

  const batches: number[][] = [];
  let cur: number[] = [];
  let size = 0;
  for (const i of units) {
    const len = pieces[i].trim().length + 1;
    if (cur.length && size + len > MAX_BATCH_CHARS) {
      batches.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(i);
    size += len;
  }
  if (cur.length) batches.push(cur);

  const out = [...pieces];
  let any = false;
  // One after another: a rate limit stops the rest instead of failing them all.
  for (const batch of batches) {
    const segments = await googleTranslate(batch.map((i) => pieces[i].trim()).join("\n"));
    if (!segments) break; // Google said no (429…): the rest stays in the original
    const lines = segments.join("").split("\n").map((l) => l.trim());
    if (lines.length !== batch.length) continue; // lines merged/split: this batch stays as it was
    batch.forEach((i, k) => {
      const translated = lines[k];
      if (!translated) return;
      // Google trims each line: put back the original's own whitespace.
      const leading = pieces[i].match(/^\s*/)?.[0] ?? "";
      const trailing = pieces[i].match(/\s*$/)?.[0] ?? "";
      out[i] = leading + translated + trailing;
      any = true;
    });
  }
  if (!any) return null;
  const result = out.join("");
  if (htmlCache.size >= HTML_CACHE_MAX) htmlCache.delete(htmlCache.keys().next().value as string);
  htmlCache.set(text, result);
  return result;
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
