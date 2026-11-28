import { httpsCallable } from "firebase/functions";
import { firebaseAuth, functions } from "@/lib/firebase";

/**
 * CurseForge API, through the Cloud Function `curseforge` (functions/src/curseforge.ts),
 * which holds the API key. The key never reaches the app. Requires a Firebase session.
 *
 * Third-party content rule (CLAUDE.md #15) applies: a CurseForge file is only
 * ever shared by reference, and one whose project has `allowModDistribution: false`
 * must never be re-hosted (uploaded to a release or content-objects/).
 */

export const CF_CLASS = {
  mods: 6,
  resourcepacks: 12,
  modpacks: 4471,
  shaders: 6552,
  worlds: 17,
} as const;

/** CurseForge ModLoaderType. */
export const CF_LOADER = { any: 0, forge: 1, cauldron: 2, liteloader: 3, fabric: 4, quilt: 5, neoforge: 6 } as const;

export const CF_SORT = {
  featured: 1,
  popularity: 2,
  lastUpdated: 3,
  name: 4,
  author: 5,
  totalDownloads: 6,
  category: 7,
  gameVersion: 8,
  rating: 12,
} as const;

export interface CfFileHash {
  value: string;
  algo: 1 | 2; // 1 = sha1, 2 = md5
}

export interface CfFile {
  id: number;
  modId: number;
  displayName: string;
  fileName: string;
  releaseType: 1 | 2 | 3; // release / beta / alpha
  fileDate: string;
  fileLength: number;
  downloadUrl: string | null; // null when the author disallows third-party distribution
  gameVersions: string[];
  hashes: CfFileHash[];
  fileFingerprint: number;
  dependencies: { modId: number; relationType: number }[];
}

export interface CfMod {
  id: number;
  name: string;
  slug: string;
  summary: string;
  classId: number;
  downloadCount: number;
  allowModDistribution: boolean | null;
  links: { websiteUrl: string };
  logo: { thumbnailUrl: string; url: string } | null;
  authors: { name: string }[];
  categories: { id: number; name: string; iconUrl: string }[];
  latestFiles: CfFile[];
  dateModified: string;
}

export interface CfCategory {
  id: number;
  name: string;
  slug: string;
  iconUrl: string;
  classId?: number;
  parentCategoryId?: number;
  isClass?: boolean;
}

export interface CfPagination {
  index: number;
  pageSize: number;
  resultCount: number;
  totalCount: number;
}

export interface CfFingerprintMatches {
  exactMatches: { id: number; file: CfFile }[];
  exactFingerprints: number[];
  unmatchedFingerprints: number[];
}

export class CurseForgeError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
    this.name = "CurseForgeError";
  }
}

async function call<T>(op: string, params: Record<string, unknown> = {}): Promise<T> {
  await firebaseAuth.authStateReady().catch(() => {});
  try {
    const res = await httpsCallable<{ op: string; params: Record<string, unknown> }, { data: T }>(
      functions,
      "curseforge",
    )({ op, params });
    return res.data.data;
  } catch (e: any) {
    throw new CurseForgeError(e?.message || "No se pudo consultar CurseForge.", e?.code);
  }
}

/** Raw call that keeps CurseForge's `pagination`. */
async function callPaged<T>(op: string, params: Record<string, unknown>): Promise<{ data: T; pagination: CfPagination }> {
  await firebaseAuth.authStateReady().catch(() => {});
  try {
    const res = await httpsCallable<unknown, { data: T; pagination: CfPagination }>(functions, "curseforge")({ op, params });
    return res.data;
  } catch (e: any) {
    throw new CurseForgeError(e?.message || "No se pudo consultar CurseForge.", e?.code);
  }
}

export interface CfSearchOptions {
  classId?: number;
  categoryId?: number;
  gameVersion?: string;
  modLoaderType?: number;
  searchFilter?: string;
  sortField?: number;
  sortOrder?: "asc" | "desc";
  index?: number;
  pageSize?: number;
}

export const searchCurseForge = (opts: CfSearchOptions) =>
  callPaged<CfMod[]>("search", { sortOrder: "desc", pageSize: 20, ...opts });

export const getCfCategories = (classId?: number) => call<CfCategory[]>("categories", classId ? { classId } : {});
export const getCfMod = (modId: number) => call<CfMod>("mod", { modId });
export const getCfMods = (modIds: number[]) => call<CfMod[]>("mods", { modIds });
export const getCfDescription = (modId: number) => call<string>("description", { modId });
export const getCfModFiles = (modId: number, opts: { gameVersion?: string; modLoaderType?: number; index?: number; pageSize?: number } = {}) =>
  callPaged<CfFile[]>("modFiles", { modId, ...opts });
export const getCfFile = (modId: number, fileId: number) => call<CfFile>("file", { modId, fileId });
export const getCfFiles = (fileIds: number[]) => call<CfFile[]>("files", { fileIds });

/** Fingerprints (MurmurHash2, CurseForge's variant) of local files → matching CurseForge files. */
export async function matchCfFingerprints(fingerprints: number[]): Promise<CfFingerprintMatches> {
  const out: CfFingerprintMatches = { exactMatches: [], exactFingerprints: [], unmatchedFingerprints: [] };
  for (let i = 0; i < fingerprints.length; i += 1000) {
    const r = await call<CfFingerprintMatches>("fingerprints", { fingerprints: fingerprints.slice(i, i + 1000) });
    out.exactMatches.push(...(r.exactMatches ?? []));
    out.exactFingerprints.push(...(r.exactFingerprints ?? []));
    out.unmatchedFingerprints.push(...(r.unmatchedFingerprints ?? []));
  }
  return out;
}

/**
 * Whether ALaunchi may download this file automatically (by reference, from
 * CurseForge's CDN). False → the player has to get it from the CurseForge page.
 */
export const cfCanAutoDownload = (mod: Pick<CfMod, "allowModDistribution"> | null | undefined, file: Pick<CfFile, "downloadUrl">) =>
  !!file.downloadUrl && mod?.allowModDistribution !== false;

export const cfSha1 = (file: Pick<CfFile, "hashes">) => file.hashes.find((h) => h.algo === 1)?.value.toLowerCase() ?? null;

/** Hosts CurseForge serves file downloads from (also accepted by main.js' validateManifest). */
export const CF_CDN_HOSTS = new Set(["edge.forgecdn.net", "mediafilez.forgecdn.net"]);

export const isCfCdnUrl = (url: string | null | undefined) => {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && CF_CDN_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
};

export interface CfFileRef {
  modId: number;
  fileId: number;
  modName: string;
  /** CurseForge CDN url; null when the author doesn't allow third-party distribution. */
  url: string | null;
}

/** A file is on CurseForge but its author forbids redistributing it outside CurseForge. */
export class CfNotDistributableError extends Error {
  constructor(readonly names: string[]) {
    super(
      names.length === 1
        ? `El autor de "${names[0]}" no permite distribuirlo fuera de CurseForge, así que ALaunchi no puede subirlo ni compartirlo.`
        : `Sus autores no permiten distribuir estos archivos fuera de CurseForge, así que ALaunchi no puede subirlos ni compartirlos: ${names.join(", ")}.`,
    );
    this.name = "CfNotDistributableError";
  }
}

/**
 * Third-party gate for CurseForge (the Modrinth one is resolveModrinthFiles):
 * fingerprint → the CurseForge file it is, if any. `url` is set only when the
 * file may be fetched automatically by reference; null means "CurseForge's,
 * but never upload it". Throws CurseForgeError if CurseForge can't be asked —
 * never treat "couldn't check" as "not CurseForge's", or the jar would be uploaded.
 */
export async function resolveCurseForgeFiles(fingerprints: number[]): Promise<Map<number, CfFileRef>> {
  const out = new Map<number, CfFileRef>();
  const unique = Array.from(new Set(fingerprints));
  if (unique.length === 0) return out;
  const { exactMatches } = await matchCfFingerprints(unique);
  if (exactMatches.length === 0) return out;
  const mods = await getCfMods(Array.from(new Set(exactMatches.map((m) => m.id))));
  const modById = new Map(mods.map((m) => [m.id, m]));
  for (const { id, file } of exactMatches) {
    const mod = modById.get(id);
    const url = cfCanAutoDownload(mod, file) && isCfCdnUrl(file.downloadUrl) ? file.downloadUrl : null;
    out.set(file.fileFingerprint, { modId: id, fileId: file.id, modName: mod?.name || file.displayName, url });
  }
  return out;
}
