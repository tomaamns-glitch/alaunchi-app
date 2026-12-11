import { logger } from "firebase-functions/v2";
import { defineSecret } from "firebase-functions/params";
import { HttpsError, onCall } from "firebase-functions/v2/https";

/**
 * Proxy to the CurseForge API (api.curseforge.com/v1). The API key lives in
 * Secret Manager (CURSEFORGE_API_KEY) and never reaches the app: anything
 * shipped inside the installer can be extracted.
 *
 * Not an open proxy: only the operations below exist, every argument is
 * validated, and everything is pinned to Minecraft (gameId 432). Only players
 * signed in to Firebase (uid = Minecraft uuid) can call it.
 *
 * Files whose author disabled third-party distribution (allowModDistribution
 * false) come back with downloadUrl null — that's CurseForge's answer and the
 * app must respect it, never work around it or re-host the file.
 *
 * Call: httpsCallable("curseforge")({ op: "search", params: {...} }) → the
 * CurseForge JSON response as is ({ data, pagination? }).
 *
 * Deploy: firebase functions:secrets:set CURSEFORGE_API_KEY (once), then
 * firebase deploy --only functions:curseforge
 *
 * Op names are shared by both clients (src/services/curseforge.ts and
 * curseforge-explore.ts): "modFiles" lists a mod's files, "files" looks files
 * up by id.
 */

const CURSEFORGE_API_KEY = defineSecret("CURSEFORGE_API_KEY");
const API = "https://api.curseforge.com";
const MINECRAFT = 432;

// Light per-user throttle (per instance; maxInstances caps the rest).
const WINDOW_MS = 60_000;
const MAX_CALLS_PER_WINDOW = 120;
const calls = new Map<string, { start: number; n: number }>();

function throttle(uid: string) {
  const now = Date.now();
  const c = calls.get(uid);
  if (!c || now - c.start > WINDOW_MS) {
    calls.set(uid, { start: now, n: 1 });
    if (calls.size > 5000) calls.clear();
    return;
  }
  if (++c.n > MAX_CALLS_PER_WINDOW) {
    throw new HttpsError("resource-exhausted", "Demasiadas consultas a CurseForge. Espera un momento.");
  }
}

// Short in-memory cache per instance: Explorar repeats the same searches
// (one per chosen category, every page revisit) and CurseForge's answers barely
// change in minutes. Lists that almost never change live longer.
const CACHE_TTL_MS = 5 * 60_000;
const LONG_TTL_MS = 6 * 60 * 60_000;
const LONG_TTL_OPS = new Set(["categories", "minecraftVersions", "modloaders", "modloader"]);
// Never cached: the fingerprint lookup feeds the distribution gate, and a
// download URL is only asked for right before downloading.
const UNCACHED_OPS = new Set(["fingerprints", "downloadUrl"]);
const CACHE_MAX_ENTRIES = 500;
const CACHE_MAX_BYTES = 512 * 1024;
const cache = new Map<string, { at: number; ttl: number; value: unknown }>();

function cacheGet(key: string): unknown | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > hit.ttl) {
    cache.delete(key);
    return undefined;
  }
  return hit.value;
}

function cacheSet(key: string, ttl: number, value: unknown, bytes: number) {
  if (bytes > CACHE_MAX_BYTES) return;
  cache.delete(key);
  cache.set(key, { at: Date.now(), ttl, value });
  if (cache.size > CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value!);
}

// ── validation helpers ──────────────────────────────────────────────────────

function int(v: unknown, name: string, { min = 0, max = 2 ** 31 - 1, optional = false } = {}): number | undefined {
  if (v === undefined || v === null || v === "") {
    if (optional) return undefined;
    throw new HttpsError("invalid-argument", `Falta ${name}.`);
  }
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) {
    throw new HttpsError("invalid-argument", `${name} no válido.`);
  }
  return n;
}

function str(v: unknown, name: string, re: RegExp, optional = true): string | undefined {
  if (v === undefined || v === null || v === "") {
    if (optional) return undefined;
    throw new HttpsError("invalid-argument", `Falta ${name}.`);
  }
  if (typeof v !== "string" || !re.test(v)) throw new HttpsError("invalid-argument", `${name} no válido.`);
  return v;
}

function intList(v: unknown, name: string, max: number, maxValue = 2 ** 31 - 1): number[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > max) {
    throw new HttpsError("invalid-argument", `${name}: entre 1 y ${max} elementos.`);
  }
  return v.map((x) => int(x, name, { max: maxValue }) as number);
}

const GAME_VERSION_RE = /^[0-9A-Za-z.\-_ ]{1,32}$/;
const LOADER_NAME_RE = /^[0-9A-Za-z.\-_]{1,64}$/;

/** URLSearchParams without the undefined entries. */
function query(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
}

type Request = { method: "GET" | "POST"; path: string; body?: unknown };

// ── the allowed operations ──────────────────────────────────────────────────

const OPS: Record<string, (p: Record<string, unknown>) => Request> = {
  /** /v1/mods/search. classId: 6 mods, 4471 modpacks, 12 resource packs, 6552 shaders, 6945 data packs, 17 worlds. */
  search: (p) => {
    const index = int(p.index, "index", { max: 9999, optional: true }) ?? 0;
    const pageSize = int(p.pageSize, "pageSize", { min: 1, max: 50, optional: true }) ?? 20;
    // CurseForge refuses index + pageSize > 10000.
    if (index + pageSize > 10000) throw new HttpsError("invalid-argument", "Página demasiado lejana.");
    return {
      method: "GET",
      path: "/v1/mods/search" + query({
        gameId: MINECRAFT,
        classId: int(p.classId, "classId", { optional: true }),
        categoryId: int(p.categoryId, "categoryId", { optional: true }),
        gameVersion: str(p.gameVersion, "gameVersion", GAME_VERSION_RE),
        // 0 any, 1 Forge, 4 Fabric, 5 Quilt, 6 NeoForge.
        modLoaderType: int(p.modLoaderType, "modLoaderType", { max: 10, optional: true }),
        searchFilter: str(p.searchFilter, "searchFilter", /^[^\u0000-\u001f]{1,100}$/),
        slug: str(p.slug, "slug", /^[a-z0-9\-_]{1,100}$/),
        // 1 Featured, 2 Popularity, 3 LastUpdated, 4 Name, 5 Author, 6 TotalDownloads, 7 Category, 8 GameVersion, 9 EarlyAccess, 10 FeaturedReleased, 11 ReleasedDate, 12 Rating.
        sortField: int(p.sortField, "sortField", { min: 1, max: 12, optional: true }),
        sortOrder: str(p.sortOrder, "sortOrder", /^(asc|desc)$/),
        index,
        pageSize,
      }),
    };
  },

  mod: (p) => ({ method: "GET", path: `/v1/mods/${int(p.modId, "modId")}` }),

  // allowModDistribution comes from here: the gate relies on it, so "mods" is cached briefly too (5 min).
  mods: (p) => ({ method: "POST", path: "/v1/mods", body: { modIds: intList(p.modIds, "modIds", 100), filterPcOnly: true } }),

  description: (p) => ({ method: "GET", path: `/v1/mods/${int(p.modId, "modId")}/description` }),

  /** A mod's files (paged), newest first. */
  modFiles: (p) => ({
    method: "GET",
    path: `/v1/mods/${int(p.modId, "modId")}/files` + query({
      gameVersion: str(p.gameVersion, "gameVersion", GAME_VERSION_RE),
      modLoaderType: int(p.modLoaderType, "modLoaderType", { max: 10, optional: true }),
      index: int(p.index, "index", { max: 9999, optional: true }),
      pageSize: int(p.pageSize, "pageSize", { min: 1, max: 50, optional: true }),
    }),
  }),

  file: (p) => ({ method: "GET", path: `/v1/mods/${int(p.modId, "modId")}/files/${int(p.fileId, "fileId")}` }),

  /** Batch lookup by file id — what a modpack manifest (projectID/fileID pairs) needs. */
  files: (p) => ({ method: "POST", path: "/v1/mods/files", body: { fileIds: intList(p.fileIds, "fileIds", 500) } }),

  /** data: the URL, or null when the author doesn't allow third-party downloads. */
  downloadUrl: (p) => ({ method: "GET", path: `/v1/mods/${int(p.modId, "modId")}/files/${int(p.fileId, "fileId")}/download-url` }),

  /** Identifies local jars by their murmur2 fingerprint (whitespace stripped, as CurseForge computes it). */
  fingerprints: (p) => ({
    method: "POST",
    path: `/v1/fingerprints/${MINECRAFT}`,
    body: { fingerprints: intList(p.fingerprints, "fingerprints", 1000, 2 ** 32 - 1) },
  }),

  categories: (p) => ({
    method: "GET",
    path: "/v1/categories" + query({ gameId: MINECRAFT, classId: int(p.classId, "classId", { optional: true }), classesOnly: p.classesOnly === true ? "true" : undefined }),
  }),

  minecraftVersions: () => ({ method: "GET", path: "/v1/minecraft/version" }),

  modloaders: (p) => ({
    method: "GET",
    path: "/v1/minecraft/modloader" + query({ version: str(p.version, "version", GAME_VERSION_RE), includeAll: p.includeAll === true ? "true" : undefined }),
  }),

  modloader: (p) => ({ method: "GET", path: `/v1/minecraft/modloader/${encodeURIComponent(str(p.name, "name", LOADER_NAME_RE, false)!)}` }),
};

export const curseforge = onCall(
  // maxInstances caps what the per-instance throttle can't (and the bill).
  { memory: "256MiB", timeoutSeconds: 30, maxInstances: 10, invoker: "public", secrets: [CURSEFORGE_API_KEY] },
  async (req) => {
    const uid = req.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Inicia sesión en ALaunchi para usar CurseForge.");
    const { op, params } = (req.data ?? {}) as { op?: unknown; params?: unknown };
    const build = typeof op === "string" && Object.prototype.hasOwnProperty.call(OPS, op) ? OPS[op] : null;
    if (!build) throw new HttpsError("invalid-argument", "Operación de CurseForge desconocida.");
    const p = params && typeof params === "object" && !Array.isArray(params) ? (params as Record<string, unknown>) : {};
    const r = build(p);
    const cacheKey = UNCACHED_OPS.has(op as string) ? null : `${r.method} ${r.path} ${r.body ? JSON.stringify(r.body) : ""}`;
    if (cacheKey) {
      const hit = cacheGet(cacheKey);
      if (hit !== undefined) return hit;
    }
    throttle(uid);

    let res: Response;
    try {
      res = await fetch(API + r.path, {
        method: r.method,
        headers: {
          "x-api-key": CURSEFORGE_API_KEY.value().trim(),
          Accept: "application/json",
          ...(r.body ? { "Content-Type": "application/json" } : {}),
          "User-Agent": "ALaunchi-Functions",
        },
        body: r.body ? JSON.stringify(r.body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      logger.error("CurseForge request failed", { op, error: String(e) });
      throw new HttpsError("unavailable", "No se pudo contactar con CurseForge. Inténtalo en un rato.");
    }

    if (res.status === 404) throw new HttpsError("not-found", "CurseForge no tiene eso.");
    if (res.status === 403 || res.status === 401) {
      // Our key, not the player's fault — log it loudly.
      logger.error("CurseForge rejected the API key", { op, status: res.status });
      throw new HttpsError("internal", "CurseForge rechazó la clave del launcher.");
    }
    if (res.status === 429) throw new HttpsError("resource-exhausted", "Demasiadas peticiones a CurseForge. Espera un momento.");
    if (!res.ok) {
      logger.warn("CurseForge error", { op, status: res.status });
      throw new HttpsError("unavailable", `CurseForge respondió ${res.status}.`);
    }
    // /description returns { data: "<html>" }, the rest { data, pagination? }.
    const text = await res.text();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new HttpsError("unavailable", "CurseForge devolvió una respuesta no válida.");
    }
    if (cacheKey) cacheSet(cacheKey, LONG_TTL_OPS.has(op as string) ? LONG_TTL_MS : CACHE_TTL_MS, json, text.length);
    return json;
  }
);
