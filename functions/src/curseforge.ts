import { logger } from "firebase-functions/v2";
import { defineSecret } from "firebase-functions/params";
import { HttpsError, onCall, type CallableRequest } from "firebase-functions/v2/https";

/**
 * CurseForge API proxy. The key (approved by Overwolf) lives only here, as a
 * Secret Manager secret — never in the app: anything shipped in the installer
 * (renderer or main.js inside the .asar) can be extracted.
 *
 *   firebase functions:secrets:set CURSEFORGE_API_KEY
 *   firebase deploy --only functions:curseforge
 *
 * Only signed-in players (Firebase Auth, uid = Minecraft uuid) may call it, and
 * only the read-only operations below — it's not a general passthrough, so the
 * key can't be used for anything else through us.
 */
const CURSEFORGE_API_KEY = defineSecret("CURSEFORGE_API_KEY");

const API = "https://api.curseforge.com";
const MINECRAFT_GAME_ID = 432;
const MAX_IDS = 200;
const MAX_FINGERPRINTS = 1000;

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

const posInt = (v: unknown, name: string): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v <= 0 || v > 2 ** 31) {
    throw new HttpsError("invalid-argument", `${name} no válido.`);
  }
  return v;
};

const intList = (v: unknown, name: string, max: number, allowZero = false): number[] => {
  if (!Array.isArray(v) || v.length === 0 || v.length > max) {
    throw new HttpsError("invalid-argument", `${name}: entre 1 y ${max}.`);
  }
  return v.map((x) => {
    if (typeof x !== "number" || !Number.isInteger(x) || x < (allowZero ? 0 : 1) || x > 2 ** 32) {
      throw new HttpsError("invalid-argument", `${name} no válido.`);
    }
    return x;
  });
};

/** Search params CurseForge accepts, copied over only if they're plain values. */
const SEARCH_PARAMS = [
  "classId",
  "categoryId",
  "categoryIds",
  "gameVersion",
  "gameVersions",
  "searchFilter",
  "sortField",
  "sortOrder",
  "modLoaderType",
  "modLoaderTypes",
  "slug",
  "index",
  "pageSize",
] as const;

const FILE_PARAMS = ["gameVersion", "modLoaderType", "index", "pageSize"] as const;

function pickQuery(src: Record<string, unknown>, keys: readonly string[]): URLSearchParams {
  const q = new URLSearchParams();
  for (const k of keys) {
    const v = src[k];
    if (v === undefined || v === null || v === "") continue;
    if (typeof v === "number" && Number.isFinite(v)) q.set(k, String(v));
    else if (typeof v === "string" && v.length <= 200) q.set(k, v);
    else if (Array.isArray(v) && v.length <= 20 && v.every((x) => typeof x === "string" || typeof x === "number")) {
      q.set(k, JSON.stringify(v));
    } else throw new HttpsError("invalid-argument", `Parámetro ${k} no válido.`);
  }
  return q;
}

async function cf(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(API + path, {
      method,
      headers: {
        "x-api-key": CURSEFORGE_API_KEY.value().trim(),
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    logger.warn("CurseForge request failed", path, e);
    throw new HttpsError("unavailable", "No se pudo contactar con CurseForge.");
  }
  if (res.status === 404) throw new HttpsError("not-found", "No existe en CurseForge.");
  if (res.status === 403 || res.status === 401) {
    logger.error("CurseForge rejected the API key", res.status);
    throw new HttpsError("unavailable", "CurseForge rechazó la consulta.");
  }
  if (!res.ok) {
    logger.warn("CurseForge error", res.status, path);
    throw new HttpsError("unavailable", `CurseForge respondió ${res.status}.`);
  }
  return res.json();
}

type Handler = (p: Record<string, unknown>) => Promise<unknown>;

const OPS: Record<string, Handler> = {
  search: (p) => {
    const q = pickQuery(p, SEARCH_PARAMS);
    q.set("gameId", String(MINECRAFT_GAME_ID));
    return cf("GET", `/v1/mods/search?${q}`);
  },
  categories: (p) => {
    const q = new URLSearchParams({ gameId: String(MINECRAFT_GAME_ID) });
    if (p.classId !== undefined) q.set("classId", String(posInt(p.classId, "classId")));
    return cf("GET", `/v1/categories?${q}`);
  },
  mod: (p) => cf("GET", `/v1/mods/${posInt(p.modId, "modId")}`),
  mods: (p) => cf("POST", "/v1/mods", { modIds: intList(p.modIds, "modIds", MAX_IDS) }),
  description: (p) => cf("GET", `/v1/mods/${posInt(p.modId, "modId")}/description`),
  modFiles: (p) => cf("GET", `/v1/mods/${posInt(p.modId, "modId")}/files?${pickQuery(p, FILE_PARAMS)}`),
  file: (p) => cf("GET", `/v1/mods/${posInt(p.modId, "modId")}/files/${posInt(p.fileId, "fileId")}`),
  files: (p) => cf("POST", "/v1/mods/files", { fileIds: intList(p.fileIds, "fileIds", MAX_IDS) }),
  downloadUrl: (p) => cf("GET", `/v1/mods/${posInt(p.modId, "modId")}/files/${posInt(p.fileId, "fileId")}/download-url`),
  // CurseForge's MurmurHash2 fingerprints of local .jar files (computed in main.js).
  fingerprints: (p) =>
    cf("POST", `/v1/fingerprints/${MINECRAFT_GAME_ID}`, {
      fingerprints: intList(p.fingerprints, "fingerprints", MAX_FINGERPRINTS, true),
    }),
};

export const curseforge = onCall(
  { memory: "256MiB", timeoutSeconds: 30, secrets: [CURSEFORGE_API_KEY], invoker: "public" },
  async (req: CallableRequest) => {
    const uid = req.auth?.uid;
    if (!uid) throw new HttpsError("unauthenticated", "Inicia sesión en ALaunchi para usar CurseForge.");
    const { op, params } = (req.data ?? {}) as { op?: unknown; params?: unknown };
    const handler = typeof op === "string" && Object.hasOwn(OPS, op) ? OPS[op] : undefined;
    if (!handler) throw new HttpsError("invalid-argument", "Operación de CurseForge no válida.");
    const p = params && typeof params === "object" && !Array.isArray(params) ? (params as Record<string, unknown>) : {};
    throttle(uid);
    return handler(p);
  },
);
