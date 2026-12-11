import { httpsCallable } from "firebase/functions";
import { firebaseAuth, functions } from "@/lib/firebase";
import { curseForgeFingerprints } from "@/services/electron";
import type { ModrinthDependency, ModrinthProjectDetail, ModrinthUpdate } from "@/services/modrinth";
import { t, tn } from "@/i18n";

// CurseForge API through our Cloud Function (functions/src/curseforge.ts): the
// API key lives in Secret Manager and never reaches the app. Only players
// signed in to Firebase can call it.
//
// Third-party content rule (CLAUDE.md #15): a CurseForge file is only ever
// shared by reference, and one whose author disallows distribution
// (allowModDistribution false / downloadUrl null) is never re-hosted — the gate
// is resolveCurseForgeFiles, at the end of this file.

type CurseForgeOp =
  | "search" | "mod" | "mods" | "description" | "modFiles" | "file" | "files"
  | "downloadUrl" | "fingerprints" | "categories" | "minecraftVersions" | "modloaders" | "modloader";

const curseforgeFn = httpsCallable<{ op: CurseForgeOp; params?: Record<string, unknown> }, { data: any; pagination?: any }>(
  functions,
  "curseforge",
  { timeout: 30_000 }
);

async function call<T = any>(op: CurseForgeOp, params?: Record<string, unknown>): Promise<T> {
  return (await callCurseForgeRaw<T>(op, params)).data;
}

/** The whole CurseForge response ({ data, pagination? }) — for paged searches (curseforge-explore.ts). */
export async function callCurseForgeRaw<T = any>(
  op: CurseForgeOp,
  params?: Record<string, unknown>
): Promise<{ data: T; pagination?: { index: number; pageSize: number; resultCount: number; totalCount: number } }> {
  try {
    await firebaseAuth.authStateReady();
  } catch {
    /* the call itself will say unauthenticated */
  }
  const { data } = await curseforgeFn({ op, params });
  return data as any;
}

/** A local file CurseForge recognised by its fingerprint (the manager shows
 *  it, offers its updates and resolves its dependencies from it). */
export interface CurseForgeMatch {
  modId: number;
  fileId: number;
  title: string;
  slug: string;
  iconUrl: string | null;
  /** The file's display name on CurseForge (usually includes the version). */
  versionName: string;
  pageUrl: string | null;
  /** Where it runs, in Modrinth's words (mod-env-badges), from the file's
   *  "Client"/"Server" tags; empty when the author didn't tag it. */
  environment: string[];
  /** modIds of this file's required / optional dependencies. */
  requiredModIds: number[];
  optionalModIds: number[];
}

interface CfFile {
  id: number;
  modId: number;
  displayName: string;
  fileName: string;
  fileFingerprint: number;
  /** Versions, loaders and the "Client"/"Server" environment tags, all as names. */
  gameVersions?: string[];
  dependencies?: Array<{ modId: number; relationType: number }>;
}

/** CurseForge file dependency kinds: 2 optional, 3 required (1 embedded, 4 tool, 5 incompatible, 6 include). */
const CF_REQUIRED = 3;
const CF_OPTIONAL = 2;

/** A file's "Client"/"Server" tags as mod-env-badges' environment values. */
function cfEnvironment(gameVersions: string[] | undefined): string[] {
  const tags = new Set((gameVersions ?? []).map((v) => v.toLowerCase()));
  const client = tags.has("client");
  const server = tags.has("server");
  if (client && server) return ["cf_client_and_server"];
  if (client) return ["client_only"];
  if (server) return ["server_only"];
  return [];
}

interface CfMod {
  id: number;
  name: string;
  slug: string;
  classId?: number;
  logo?: { thumbnailUrl?: string; url?: string } | null;
  links?: { websiteUrl?: string | null } | null;
}

/** /fingerprints in chunks of 1000 (the function's limit). */
async function matchFingerprints<F>(fingerprints: number[]): Promise<Array<{ id: number; file: F }>> {
  const out: Array<{ id: number; file: F }> = [];
  for (let i = 0; i < fingerprints.length; i += 1000) {
    const r = await call<{ exactMatches?: Array<{ id: number; file: F }> }>("fingerprints", {
      fingerprints: fingerprints.slice(i, i + 1000),
    });
    out.push(...(r.exactMatches ?? []).filter((m) => m?.file));
  }
  return out;
}

/** /mods in chunks of 100 (the function's limit). */
async function modsByIds<M>(modIds: number[]): Promise<M[]> {
  const out: M[] = [];
  for (let i = 0; i < modIds.length; i += 100) out.push(...(await call<M[]>("mods", { modIds: modIds.slice(i, i + 100) })));
  return out;
}

// Per session: fingerprint → match (null = CurseForge doesn't know it). A jar
// keeps its fingerprint, so reopening an instance doesn't ask again.
const byFingerprint = new Map<number, CurseForgeMatch | null>();

/**
 * Identifies files of an installed instance on CurseForge — meant for the ones
 * Modrinth couldn't. Never throws: offline, not signed in or the function not
 * deployed just identifies nothing (and says why in the console).
 */
export async function identifyCurseForgeFiles(modpackId: string, paths: string[]): Promise<Map<string, CurseForgeMatch>> {
  const result = new Map<string, CurseForgeMatch>();
  if (paths.length === 0) return result;
  try {
    const fps = await curseForgeFingerprints(modpackId, paths);
    const unknown = [...new Set(Object.values(fps))].filter((fp) => !byFingerprint.has(fp));

    if (unknown.length > 0) {
      const files = (await matchFingerprints<CfFile>(unknown)).map((m) => m.file);
      const modIds = [...new Set(files.map((f) => f.modId))];
      const mods = modIds.length > 0 ? await modsByIds<CfMod>(modIds) : [];
      const modById = new Map(mods.map((m) => [m.id, m]));
      for (const fp of unknown) byFingerprint.set(fp, null);
      for (const f of files) {
        const mod = modById.get(f.modId);
        if (!mod) continue;
        const deps = (f.dependencies ?? []).filter((d) => d.modId && d.modId !== mod.id);
        byFingerprint.set(f.fileFingerprint, {
          modId: mod.id,
          fileId: f.id,
          title: mod.name,
          slug: mod.slug,
          iconUrl: mod.logo?.thumbnailUrl || mod.logo?.url || null,
          versionName: f.displayName || f.fileName,
          pageUrl: mod.links?.websiteUrl || null,
          environment: cfEnvironment(f.gameVersions),
          requiredModIds: [...new Set(deps.filter((d) => d.relationType === CF_REQUIRED).map((d) => d.modId))],
          optionalModIds: [...new Set(deps.filter((d) => d.relationType === CF_OPTIONAL).map((d) => d.modId))],
        });
      }
    }

    for (const [path, fp] of Object.entries(fps)) {
      const match = byFingerprint.get(fp);
      if (match) result.set(path, match);
    }
  } catch (e) {
    console.warn("[curseforge] No se pudieron identificar archivos:", e);
  }
  return result;
}

// ── Search + install (fallback for what Modrinth doesn't have) ──────────────

export type CurseForgeCategory = "mods" | "shaderpacks" | "resourcepacks";

const CLASS_ID: Record<CurseForgeCategory, number> = { mods: 6, resourcepacks: 12, shaderpacks: 6552 };
const LOADER_TYPE: Record<string, number> = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 };

export interface CurseForgeSearchHit {
  modId: number;
  slug: string;
  title: string;
  description: string;
  iconUrl: string | null;
  downloads: number;
  /** CurseForge has no likes; its thumbs-up count. */
  follows: number;
  pageUrl: string | null;
}

interface CfSearchMod extends CfMod {
  summary?: string;
  downloadCount?: number;
  thumbsUpCount?: number;
}

/** First page of a CurseForge search for one category, filtered to the pack's
 *  Minecraft version (and loader, for mods). Throws if the call fails. */
export async function searchCurseForge(
  category: CurseForgeCategory,
  query: string,
  loader: string,
  gameVersion: string,
  sortBy: "downloads" | "follows" | "relevance" | "newest" | "updated",
  pageSize = 20,
  /** Results to skip (paging). */
  index = 0,
  /** Only these CurseForge categories (one search each, joined; same paging for all). */
  categoryIds: number[] = []
): Promise<CurseForgeSearchHit[]> {
  const ids: (number | undefined)[] = categoryIds.length ? categoryIds : [undefined];
  const pages = await Promise.all(ids.map((categoryId) => call<CfSearchMod[]>("search", {
    classId: CLASS_ID[category],
    categoryId,
    searchFilter: query.trim().slice(0, 100),
    gameVersion,
    modLoaderType: category === "mods" ? LOADER_TYPE[loader] : undefined,
    // 6 TotalDownloads, 11 ReleasedDate, 3 LastUpdated, 2 Popularity (closest to relevance and likes).
    sortField: sortBy === "downloads" ? 6 : sortBy === "newest" ? 11 : sortBy === "updated" ? 3 : 2,
    sortOrder: "desc",
    pageSize,
    index: index > 0 ? index : undefined,
  })));
  const seen = new Set<number>();
  const mods = pages.flat().filter((m) => !seen.has(m.id) && (seen.add(m.id), true));
  const hits = mods.map((m) => ({
    modId: m.id,
    slug: m.slug,
    title: m.name,
    description: m.summary ?? "",
    iconUrl: m.logo?.thumbnailUrl || m.logo?.url || null,
    downloads: m.downloadCount ?? 0,
    follows: m.thumbsUpCount ?? 0,
    pageUrl: m.links?.websiteUrl || null,
  }));
  for (const h of hits) projectCache.set(h.modId, h);
  return hits;
}

/** Slugs (of those given) that also exist on Modrinth, lowercased → Modrinth
 *  project id: the same project is then installed from Modrinth. Most projects
 *  published on both sites keep the slug. Never throws (empty map). */
export async function slugsOnModrinth(slugs: string[]): Promise<Map<string, string>> {
  const projects = await modrinthProjectsBySlug(slugs);
  return new Map([...projects].map(([slug, p]) => [slug, p.id]));
}

interface ModrinthProjectLite {
  id: string;
  slug: string;
  title: string;
  description: string;
  icon_url: string | null;
  downloads: number;
  followers: number;
  game_versions?: string[];
  loaders?: string[];
}

// Per session: lowercased slug → Modrinth project (null = Modrinth has none with that slug).
const modrinthBySlug = new Map<string, ModrinthProjectLite | null>();

/** Modrinth's /projects for these slugs, lowercased slug → project. Never throws (empty map). */
async function modrinthProjectsBySlug(slugs: string[]): Promise<Map<string, ModrinthProjectLite>> {
  const unique = [...new Set(slugs.filter(Boolean).map((s) => s.toLowerCase()))];
  if (unique.length === 0) return new Map();
  const ask = unique.filter((s) => !modrinthBySlug.has(s));
  for (let i = 0; i < ask.length; i += 100) {
    const chunk = ask.slice(i, i + 100);
    try {
      const res = await fetch(`https://api.modrinth.com/v2/projects?ids=${encodeURIComponent(JSON.stringify(chunk))}`);
      if (!res.ok) continue;
      const data: ModrinthProjectLite[] = await res.json();
      const found = new Map(data.map((p) => [p.slug.toLowerCase(), p]));
      // A project can also answer to its id; only a real slug match counts.
      for (const s of chunk) modrinthBySlug.set(s, found.get(s) ?? null);
    } catch {
      // Not remembered: offline now doesn't mean "not on Modrinth".
    }
  }
  const out = new Map<string, ModrinthProjectLite>();
  for (const s of unique) {
    const p = modrinthBySlug.get(s);
    if (p) out.set(s, p);
  }
  return out;
}

// Per session: lowercased slug → CurseForge logo (null = not on CurseForge / no logo).
const iconBySlug = new Map<string, string | null>();

/**
 * CurseForge's logo for projects that have none on Modrinth (BadOptimizations, playerAnimator…),
 * found by the same slug — most projects keep it on both sites. One search per slug not asked
 * yet this session; never throws (whatever fails just has no icon).
 */
export async function curseForgeIconsBySlug(slugs: string[], category: CurseForgeCategory): Promise<Map<string, string>> {
  const wanted = [...new Set(slugs.filter(Boolean).map((s) => s.toLowerCase()))].filter((s) => /^[a-z0-9\-_]{1,100}$/.test(s));
  await Promise.all(
    wanted
      .filter((slug) => !iconBySlug.has(slug))
      .map(async (slug) => {
        try {
          const mods = await call<CfSearchMod[]>("search", { classId: CLASS_ID[category], slug, pageSize: 1 });
          const m = mods.find((x) => x.slug?.toLowerCase() === slug);
          iconBySlug.set(slug, m?.logo?.thumbnailUrl || m?.logo?.url || null);
        } catch {
          // Not remembered: offline or no session now doesn't mean no logo later.
        }
      })
  );
  const out = new Map<string, string>();
  for (const slug of wanted) {
    const url = iconBySlug.get(slug);
    if (url) out.set(slug, url);
  }
  return out;
}

/** A Modrinth project found by a CurseForge project's slug, as a search hit. */
export interface ModrinthTwin {
  projectId: string;
  slug: string;
  title: string;
  description: string;
  iconUrl: string | null;
  downloads: number;
  follows: number;
  /** Has versions for this Minecraft version (and loader, for mods): installable from Modrinth. */
  compatible: boolean;
}

/** The Modrinth projects with these slugs (lowercased slug → project), with whether they fit the
 *  instance. Never throws (empty map). */
export async function modrinthTwins(slugs: string[], loader: string, gameVersion: string, isMod: boolean): Promise<Map<string, ModrinthTwin>> {
  const projects = await modrinthProjectsBySlug(slugs);
  return new Map(
    [...projects].map(([slug, p]) => [
      slug,
      {
        projectId: p.id,
        slug: p.slug,
        title: p.title,
        description: p.description,
        iconUrl: p.icon_url,
        downloads: p.downloads,
        follows: p.followers,
        compatible: (p.game_versions ?? []).includes(gameVersion) && (!isMod || (p.loaders ?? []).includes(loader)),
      },
    ])
  );
}

/** A concrete CurseForge file to install. */
export interface CurseForgeFile {
  modId: number;
  fileId: number;
  fileName: string;
  displayName: string;
  /** null when the author doesn't allow downloads outside CurseForge
   *  (allowModDistribution false) — then it can't be installed from here. */
  downloadUrl: string | null;
  sha1: string | null;
  size: number;
  /** modIds of its required dependencies. */
  requiredModIds: number[];
}

interface CfFileFull extends CfFile {
  downloadUrl: string | null;
  fileLength: number;
  fileDate: string;
  releaseType: number; // 1 release, 2 beta, 3 alpha
  isAvailable?: boolean;
  hashes?: Array<{ value: string; algo: number }>; // algo 1 = sha1
  dependencies?: Array<{ modId: number; relationType: number }>; // 3 = required
}

/** Newest compatible file of a project (releases first), or null if none. */
export async function latestCurseForgeFile(
  modId: number,
  category: CurseForgeCategory,
  loader: string,
  gameVersion: string
): Promise<CurseForgeFile | null> {
  const files = await call<CfFileFull[]>("modFiles", {
    modId,
    gameVersion,
    modLoaderType: category === "mods" ? LOADER_TYPE[loader] : undefined,
    pageSize: 50,
  });
  const usable = files
    .filter((f) => f.isAvailable !== false)
    .sort((a, b) => (a.releaseType !== b.releaseType ? a.releaseType - b.releaseType : Date.parse(b.fileDate) - Date.parse(a.fileDate)));
  const f = usable[0];
  if (!f) return null;
  return {
    modId: f.modId,
    fileId: f.id,
    fileName: f.fileName,
    displayName: f.displayName || f.fileName,
    downloadUrl: f.downloadUrl || null,
    sha1: f.hashes?.find((h) => h.algo === 1)?.value?.toLowerCase() ?? null,
    size: f.fileLength,
    requiredModIds: (f.dependencies ?? []).filter((d) => d.relationType === 3).map((d) => d.modId),
  };
}

/** Name, icon, slug and page of CurseForge projects, by id. */
const projectCache = new Map<number, CurseForgeSearchHit>();

export async function curseForgeProjects(modIds: number[]): Promise<Map<number, CurseForgeSearchHit>> {
  const unique = [...new Set(modIds)];
  if (unique.length === 0) return new Map();
  const mods = await modsByIds<CfSearchMod>(unique);
  const out = new Map(
    mods.map((m): [number, CurseForgeSearchHit] => [
      m.id,
      {
        modId: m.id,
        slug: m.slug,
        title: m.name,
        description: m.summary ?? "",
        iconUrl: m.logo?.thumbnailUrl || m.logo?.url || null,
        downloads: m.downloadCount ?? 0,
        follows: m.thumbsUpCount ?? 0,
        pageUrl: m.links?.websiteUrl || null,
      },
    ])
  );
  for (const [id, hit] of out) projectCache.set(id, hit);
  return out;
}

// ── The mod page (same shapes as Modrinth's, so the manager's panel just works) ──
// CurseForge projects live in the manager's match map with projectId "cf:<modId>"
// and versionId "cf:<fileId>", like the group library's "lib:" ids.

const CF_PREFIX = "cf:";

export function isCurseForgeId(id: string | null | undefined): boolean {
  return !!id && id.startsWith(CF_PREFIX);
}
export const curseForgeProjectId = (modId: number) => `${CF_PREFIX}${modId}`;
export const curseForgeVersionId = (fileId: number) => `${CF_PREFIX}${fileId}`;
/** "cf:123" → 123, anything else → null. */
export function curseForgeModIdOf(id: string | null | undefined): number | null {
  if (!isCurseForgeId(id)) return null;
  const n = Number(id!.slice(CF_PREFIX.length));
  return Number.isInteger(n) && n > 0 ? n : null;
}

interface CfModFull extends CfSearchMod {
  categories?: Array<{ name: string }>;
  screenshots?: Array<{ title?: string; url: string; thumbnailUrl?: string }>;
  authors?: Array<{ name: string }>;
}

const detailCache = new Map<number, ModrinthProjectDetail | null>();

/** Description (HTML), gallery, categories and counts, like getProjectDetail. Never throws. */
export async function getCurseForgeDetail(modId: number): Promise<ModrinthProjectDetail | null> {
  if (detailCache.has(modId)) return detailCache.get(modId)!;
  try {
    const [mod, html] = await Promise.all([
      call<CfModFull>("mod", { modId }),
      call<string>("description", { modId }).catch(() => ""),
    ]);
    const detail: ModrinthProjectDetail = {
      description: mod.summary ?? "",
      // HTML goes through the panel's markdown renderer: indented lines would
      // become code blocks there.
      body: (html || "").replace(/^[ \t]+/gm, ""),
      categories: (mod.categories ?? []).map((c) => c.name),
      downloads: mod.downloadCount ?? 0,
      followers: mod.thumbsUpCount ?? 0,
      gallery: (mod.screenshots ?? []).map((g) => ({ url: g.thumbnailUrl || g.url, rawUrl: g.url, title: g.title })),
      rawIconUrl: mod.logo?.url || undefined,
      author: mod.authors?.[0]?.name || undefined,
    };
    detailCache.set(modId, detail);
    return detail;
  } catch (e) {
    console.warn("[curseforge] No se pudo cargar el proyecto:", e);
    return null;
  }
}

const RELEASE_TYPE: Record<number, ModrinthUpdate["versionType"]> = { 1: "release", 2: "beta", 3: "alpha" };

function fileAsUpdate(f: CfFileFull & { downloadCount?: number }): ModrinthUpdate {
  return {
    versionId: curseForgeVersionId(f.id),
    versionNumber: f.displayName || f.fileName,
    versionType: RELEASE_TYPE[f.releaseType] ?? "release",
    filename: f.fileName,
    // "" when the author doesn't allow third-party downloads.
    url: f.downloadUrl || "",
    sha1: f.hashes?.find((h) => h.algo === 1)?.value?.toLowerCase() ?? "",
    size: f.fileLength,
    datePublished: f.fileDate,
    downloads: f.downloadCount ?? 0,
    dependencies: [],
    curseforgeRequiredModIds: (f.dependencies ?? []).filter((d) => d.relationType === 3).map((d) => d.modId),
  };
}

/** Compatible files of a project, newest first (like listVersions). Never throws. */
export async function listCurseForgeVersions(
  modId: number,
  category: CurseForgeCategory,
  loader: string,
  gameVersion: string
): Promise<ModrinthUpdate[]> {
  try {
    const files = await call<Array<CfFileFull & { downloadCount?: number }>>("modFiles", {
      modId,
      gameVersion,
      modLoaderType: category === "mods" ? LOADER_TYPE[loader] : undefined,
      pageSize: 50,
    });
    return files
      .filter((f) => f.isAvailable !== false)
      .sort((a, b) => Date.parse(b.fileDate) - Date.parse(a.fileDate))
      .map(fileAsUpdate);
  } catch (e) {
    console.warn("[curseforge] No se pudieron cargar las versiones:", e);
    return [];
  }
}

/** Newest compatible version, releases first (what "Actualizar" offers). */
export async function latestCurseForgeVersion(
  modId: number,
  category: CurseForgeCategory,
  loader: string,
  gameVersion: string
): Promise<ModrinthUpdate | null> {
  const versions = await listCurseForgeVersions(modId, category, loader, gameVersion);
  return versions.find((v) => v.versionType === "release") ?? versions[0] ?? null;
}

/** Required dependencies of a CurseForge version, for the panel's Dependencias tab. Never throws. */
export async function curseForgeDependencies(modIds: number[] | undefined): Promise<ModrinthDependency[]> {
  if (!modIds?.length) return [];
  try {
    const projects = await curseForgeProjects(modIds);
    return [...projects.values()].map((p) => ({ projectId: curseForgeProjectId(p.modId), title: p.title, iconUrl: p.iconUrl }));
  } catch {
    return [];
  }
}

/** Last known info of a project (from any search / lookup this session). */
export const cachedCurseForgeProject = (modId: number): CurseForgeSearchHit | undefined => projectCache.get(modId);

// ── Third-party gate (publishing, chat, overlay, Biblioteca de mods) ────────

/** A CurseForge call failed: "couldn't check" — never the same as "not CurseForge's". */
export class CurseForgeError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
    this.name = "CurseForgeError";
  }
}

/** Hosts CurseForge serves downloads from (also the only ones main.js' validateManifest accepts). */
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
      tn(
        names.length,
        "El autor de \"{names}\" no permite distribuirlo fuera de CurseForge, así que ALaunchi no puede subirlo ni compartirlo.",
        "Sus autores no permiten distribuir estos archivos fuera de CurseForge, así que ALaunchi no puede subirlos ni compartirlos: {names}.",
        { names: names.join(", ") }
      )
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
  type GateFile = { id: number; displayName: string; fileFingerprint: number; downloadUrl: string | null };
  type GateMod = { id: number; name: string; allowModDistribution: boolean | null };
  try {
    const matches = await matchFingerprints<GateFile>(unique);
    if (matches.length === 0) return out;
    const mods = await modsByIds<GateMod>(Array.from(new Set(matches.map((m) => m.id))));
    const modById = new Map(mods.map((m) => [m.id, m]));
    for (const { id, file } of matches) {
      const mod = modById.get(id);
      const canFetch = !!file.downloadUrl && mod?.allowModDistribution !== false && isCfCdnUrl(file.downloadUrl);
      out.set(file.fileFingerprint, { modId: id, fileId: file.id, modName: mod?.name || file.displayName, url: canFetch ? file.downloadUrl : null });
    }
    return out;
  } catch (e: any) {
    throw new CurseForgeError(e?.message || t("No se pudo consultar CurseForge."), e?.code);
  }
}
