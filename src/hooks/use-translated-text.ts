import { useEffect, useReducer } from "react";
import { shouldTranslateContent, translateLinesToAppLanguage } from "@/services/translate";
import { getLanguage } from "@/i18n";

// Short texts (project summaries in Explorar) translated to the app's language —
// Spanish or Japanese (translate.ts shouldTranslateContent); in English they're
// shown as they come. Every
// component asks for its own text; the requests of the same moment are queued
// and sent together (one Google request per ~3500 characters).
//
// Google's free endpoint rate-limits (it answers with a "sorry" redirect), so:
//  - translations are kept in localStorage, not just for the session: a reload
//    or a new session doesn't ask for them again;
//  - a failed batch isn't stored (it's retried later) and pauses all requests
//    for a few minutes, instead of hammering the endpoint.

// One store per language (Spanish keeps the original key).
const STORAGE_KEY = getLanguage() === "es" ? "alaunchi_translations_v1" : `alaunchi_translations_v1_${getLanguage()}`;
const MAX_STORED = 3000;
const COOLDOWN_MS = 5 * 60_000;
const MAX_BATCH_CHARS = 3500;
const MAX_TEXT_CHARS = 600;

const cache = new Map<string, string>(loadStored());
const queued = new Set<string>();
const inflight = new Set<string>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let pausedUntil = 0;

function loadStored(): Array<[string, string]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const entries = raw ? (JSON.parse(raw) as Array<[string, string]>) : [];
    return Array.isArray(entries) ? entries : [];
  } catch {
    return [];
  }
}

function saveStored() {
  try {
    // Map keeps insertion order: the oldest go first when trimming.
    const entries = [...cache.entries()].slice(-MAX_STORED);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    /* only a convenience */
  }
}

function schedule(delay = 80) {
  if (!timer) timer = setTimeout(flush, delay);
}

async function flush() {
  timer = null;
  const wait = pausedUntil - Date.now();
  if (wait > 0) {
    schedule(wait);
    return;
  }
  const texts = [...queued];
  queued.clear();
  for (const t of texts) inflight.add(t);
  const batches: string[][] = [];
  let cur: string[] = [];
  let size = 0;
  for (const t of texts) {
    if (cur.length && size + t.length > MAX_BATCH_CHARS) {
      batches.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(t);
    size += t.length + 1;
  }
  if (cur.length) batches.push(cur);

  let failed = false;
  // One after another: a rate limit stops the rest instead of failing them all.
  for (const batch of batches) {
    const out = failed ? null : await translateLinesToAppLanguage(batch);
    if (out) {
      batch.forEach((t, i) => cache.set(t, out[i] || t));
    } else {
      failed = true;
      for (const t of batch) queued.add(t); // retried after the pause
    }
    for (const t of batch) inflight.delete(t);
  }
  if (failed) {
    pausedUntil = Date.now() + COOLDOWN_MS;
    schedule(COOLDOWN_MS);
  }
  saveStored();
  for (const l of [...listeners]) l();
}

/** `text` in the app's language once translated (as it is with the app in English) (the original meanwhile, or if it can't be). */
export function useTranslatedText(text: string | null | undefined): string {
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const key = text?.trim() ?? "";
  const translatable = key.length > 0 && key.length <= MAX_TEXT_CHARS && shouldTranslateContent();
  useEffect(() => {
    if (!translatable || cache.has(key)) return;
    listeners.add(rerender);
    if (!inflight.has(key)) {
      queued.add(key);
      schedule();
    }
    return () => {
      listeners.delete(rerender);
    };
  }, [key, translatable]);
  return (translatable && cache.get(key)) || text || "";
}
