// CurseForge for the Explorar page (pages/explore.tsx → components/explore-curseforge.tsx):
// search across project types, a project's page and its files. Everything goes
// through our Cloud Function (services/curseforge.ts): the API key never reaches the app.
//
// Files whose author disabled third-party distribution come back with
// downloadUrl null — those can only be downloaded from CurseForge itself.

import { callCurseForgeRaw } from "@/services/curseforge";
import type { ExploreType } from "@/services/modrinth-explore";

import { t } from "@/i18n";
export const CF_CLASS_ID: Record<ExploreType, number> = {
  modpack: 4471,
  mod: 6,
  shader: 6552,
  resourcepack: 12,
  datapack: 6945,
};
const TYPE_BY_CLASS: Record<number, ExploreType> = Object.fromEntries(
  Object.entries(CF_CLASS_ID).map(([t, id]) => [id, t as ExploreType])
) as Record<number, ExploreType>;

/** CurseForge's modLoaderType numbers ↔ the launcher's loader ids. */
export const CF_LOADER_TYPE: Record<string, number> = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 };
const LOADER_BY_TYPE: Record<number, string> = { 1: "forge", 4: "fabric", 5: "quilt", 6: "neoforge" };
const LOADER_BY_NAME: Record<string, string> = { forge: "forge", fabric: "fabric", quilt: "quilt", neoforge: "neoforge" };

export type CfExploreSort = "popularity" | "downloads" | "updated" | "newest";
// 2 Popularity, 6 TotalDownloads, 3 LastUpdated, 11 ReleasedDate.
const SORT_FIELD: Record<CfExploreSort, number> = { popularity: 2, downloads: 6, updated: 3, newest: 11 };

export const CF_PAGE_SIZE = 24;
/** CurseForge refuses index + pageSize > 10000. */
const MAX_RESULTS = 10_000;

export interface CfExploreHit {
  modId: number;
  slug: string;
  projectType: ExploreType;
  title: string;
  description: string;
  author: string;
  iconUrl: string | null;
  downloads: number;
  thumbsUp: number;
  categories: string[];
  loaders: string[];
  pageUrl: string | null;
  /** First screenshot, full size (Inicio's hero). */
  bannerUrl: string | null;
  /** The same screenshot as a thumbnail (Inicio's cards). */
  bannerThumbUrl: string | null;
  created: string | null;
  updated: string | null;
}

interface CfCategory {
  id: number;
  name: string;
  slug: string;
  classId?: number;
  parentCategoryId?: number;
  isClass?: boolean;
}

interface CfFileIndex {
  gameVersion: string;
  fileId: number;
  filename: string;
  releaseType: number;
  modLoader?: number | null;
}

interface CfModRaw {
  id: number;
  name: string;
  slug: string;
  summary?: string;
  classId?: number;
  downloadCount?: number;
  thumbsUpCount?: number;
  logo?: { thumbnailUrl?: string; url?: string } | null;
  links?: { websiteUrl?: string | null; wikiUrl?: string | null; issuesUrl?: string | null; sourceUrl?: string | null } | null;
  categories?: CfCategory[];
  authors?: Array<{ id: number; name: string; url?: string }>;
  screenshots?: Array<{ title?: string; url: string; thumbnailUrl?: string }>;
  latestFilesIndexes?: CfFileIndex[];
  dateCreated?: string;
  dateModified?: string;
  dateReleased?: string;
  allowModDistribution?: boolean | null;
}

function loadersOf(m: CfModRaw): string[] {
  const set = new Set<string>();
  for (const i of m.latestFilesIndexes ?? []) {
    const l = i.modLoader != null ? LOADER_BY_TYPE[i.modLoader] : undefined;
    if (l) set.add(l);
  }
  return [...set];
}

function mapHit(m: CfModRaw, fallbackType: ExploreType): CfExploreHit {
  return {
    modId: m.id,
    slug: m.slug,
    projectType: (m.classId != null && TYPE_BY_CLASS[m.classId]) || fallbackType,
    title: m.name,
    description: m.summary ?? "",
    author: m.authors?.[0]?.name ?? "",
    iconUrl: m.logo?.thumbnailUrl || m.logo?.url || null,
    downloads: m.downloadCount ?? 0,
    thumbsUp: m.thumbsUpCount ?? 0,
    categories: (m.categories ?? []).map((c) => c.name),
    loaders: loadersOf(m),
    pageUrl: m.links?.websiteUrl || null,
    bannerUrl: m.screenshots?.[0]?.url || null,
    bannerThumbUrl: m.screenshots?.[0]?.thumbnailUrl || m.screenshots?.[0]?.url || null,
    created: m.dateCreated || null,
    updated: m.dateModified || null,
  };
}

/** One page of a search. Throws if the call fails (not signed in, function down…). */
export async function cfExploreSearch(s: {
  type: ExploreType;
  query: string;
  sort: CfExploreSort;
  gameVersion: string | null;
  /** Mods and modpacks only. */
  loader: string | null;
  categoryId: number | null;
  offset: number;
}): Promise<{ hits: CfExploreHit[]; total: number }> {
  const pageSize = Math.min(CF_PAGE_SIZE, MAX_RESULTS - s.offset);
  if (pageSize <= 0) return { hits: [], total: MAX_RESULTS };
  const res = await callCurseForgeRaw<CfModRaw[]>("search", {
    classId: CF_CLASS_ID[s.type],
    categoryId: s.categoryId ?? undefined,
    searchFilter: s.query.trim().slice(0, 100) || undefined,
    gameVersion: s.gameVersion ?? undefined,
    modLoaderType: s.loader && (s.type === "mod" || s.type === "modpack") ? CF_LOADER_TYPE[s.loader] : undefined,
    sortField: SORT_FIELD[s.sort],
    sortOrder: "desc",
    index: s.offset,
    pageSize,
  });
  const total = Math.min(res.pagination?.totalCount ?? res.data.length, MAX_RESULTS);
  return { total, hits: (res.data ?? []).map((m) => mapHit(m, s.type)) };
}

const categoriesCache = new Map<ExploreType, Array<{ id: number; name: string }>>();
/** Top-level categories CurseForge offers for a project type. Never throws. */
export async function cfExploreCategories(type: ExploreType): Promise<Array<{ id: number; name: string }>> {
  if (categoriesCache.has(type)) return categoriesCache.get(type)!;
  try {
    const classId = CF_CLASS_ID[type];
    const { data } = await callCurseForgeRaw<CfCategory[]>("categories", { classId });
    const list = (data ?? [])
      .filter((c) => !c.isClass && (c.parentCategoryId === classId || c.parentCategoryId == null))
      .map((c) => ({ id: c.id, name: c.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
    categoriesCache.set(type, list);
    return list;
  } catch {
    return [];
  }
}

export interface CfExploreProject {
  modId: number;
  slug: string;
  projectType: ExploreType;
  title: string;
  description: string;
  iconUrl: string | null;
  downloads: number;
  thumbsUp: number;
  categories: string[];
  loaders: string[];
  /** Minecraft versions with files, newest first. */
  gameVersions: string[];
  /** Which loaders have files for each Minecraft version (from latestFilesIndexes). */
  loadersByGameVersion: Record<string, string[]>;
  gallery: { url: string; rawUrl: string; title?: string }[];
  authors: { name: string; url: string | null }[];
  created: string | null;
  updated: string | null;
  links: { label: string; url: string }[];
  pageUrl: string | null;
  /** false: the author only allows downloads from CurseForge itself. */
  allowDistribution: boolean;
}

const MC_VERSION_RE = /^\d+\.\d+(\.\d+)?$/;

function compareVersionsDesc(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

const projectCache = new Map<number, CfExploreProject>();
export async function cfExploreProject(modId: number, fallbackType: ExploreType): Promise<CfExploreProject> {
  const hit = projectCache.get(modId);
  if (hit) return hit;
  const { data: m } = await callCurseForgeRaw<CfModRaw>("mod", { modId });
  const byVersion: Record<string, Set<string>> = {};
  for (const i of m.latestFilesIndexes ?? []) {
    if (!MC_VERSION_RE.test(i.gameVersion)) continue;
    const set = (byVersion[i.gameVersion] ??= new Set());
    const l = i.modLoader != null ? LOADER_BY_TYPE[i.modLoader] : undefined;
    if (l) set.add(l);
  }
  const links: { label: string; url: string }[] = [];
  const add = (label: string, url?: string | null) => url && /^https?:\/\//.test(url) && links.push({ label, url });
  add(t("Web del proyecto"), m.links?.websiteUrl);
  add(t("Código fuente"), m.links?.sourceUrl);
  add("Incidencias", m.links?.issuesUrl);
  add("Wiki", m.links?.wikiUrl);
  const project: CfExploreProject = {
    modId: m.id,
    slug: m.slug,
    projectType: (m.classId != null && TYPE_BY_CLASS[m.classId]) || fallbackType,
    title: m.name,
    description: m.summary ?? "",
    iconUrl: m.logo?.url || m.logo?.thumbnailUrl || null,
    downloads: m.downloadCount ?? 0,
    thumbsUp: m.thumbsUpCount ?? 0,
    categories: (m.categories ?? []).map((c) => c.name),
    loaders: loadersOf(m),
    gameVersions: Object.keys(byVersion).sort(compareVersionsDesc),
    loadersByGameVersion: Object.fromEntries(Object.entries(byVersion).map(([v, s]) => [v, [...s]])),
    gallery: (m.screenshots ?? []).map((g) => ({ url: g.thumbnailUrl || g.url, rawUrl: g.url, title: g.title })),
    authors: (m.authors ?? []).map((a) => ({ name: a.name, url: a.url && /^https:\/\//.test(a.url) ? a.url : null })),
    created: m.dateReleased || m.dateCreated || null,
    updated: m.dateModified || null,
    links,
    pageUrl: m.links?.websiteUrl || null,
    allowDistribution: m.allowModDistribution !== false,
  };
  projectCache.set(modId, project);
  return project;
}

export interface CfExploreFile {
  fileId: number;
  modId: number;
  name: string;
  fileName: string;
  versionType: "release" | "beta" | "alpha";
  gameVersions: string[];
  loaders: string[];
  datePublished: string;
  downloads: number;
  size: number;
  /** null when the author doesn't allow downloads outside CurseForge. */
  url: string | null;
  sha1: string | null;
  requiredModIds: number[];
}

interface CfFileRaw {
  id: number;
  modId: number;
  displayName: string;
  fileName: string;
  releaseType: number;
  fileDate: string;
  fileLength: number;
  downloadCount?: number;
  downloadUrl: string | null;
  isAvailable?: boolean;
  /** The modpack's server files: never what a player installs. */
  isServerPack?: boolean;
  gameVersions?: string[];
  hashes?: Array<{ value: string; algo: number }>;
  dependencies?: Array<{ modId: number; relationType: number }>;
}

const RELEASE: Record<number, CfExploreFile["versionType"]> = { 1: "release", 2: "beta", 3: "alpha" };

function mapFile(f: CfFileRaw): CfExploreFile {
  const gv = f.gameVersions ?? [];
  return {
    fileId: f.id,
    modId: f.modId,
    name: f.displayName || f.fileName,
    fileName: f.fileName,
    versionType: RELEASE[f.releaseType] ?? "release",
    gameVersions: gv.filter((v) => MC_VERSION_RE.test(v)).sort(compareVersionsDesc),
    loaders: [...new Set(gv.map((v) => LOADER_BY_NAME[v.toLowerCase()]).filter(Boolean))],
    datePublished: f.fileDate,
    downloads: f.downloadCount ?? 0,
    size: f.fileLength,
    url: f.downloadUrl || null,
    sha1: f.hashes?.find((h) => h.algo === 1)?.value?.toLowerCase() ?? null,
    requiredModIds: (f.dependencies ?? []).filter((d) => d.relationType === 3).map((d) => d.modId),
  };
}

/** Files of a project (newest first), optionally for a Minecraft version / loader. Never throws. */
export async function cfExploreFiles(
  modId: number,
  filter?: { gameVersion?: string | null; loader?: string | null }
): Promise<CfExploreFile[]> {
  try {
    const { data } = await callCurseForgeRaw<CfFileRaw[]>("modFiles", {
      modId,
      gameVersion: filter?.gameVersion || undefined,
      modLoaderType: filter?.loader ? CF_LOADER_TYPE[filter.loader] : undefined,
      pageSize: 50,
    });
    return (data ?? [])
      .filter((f) => f.isAvailable !== false && f.isServerPack !== true)
      .sort((a, b) => Date.parse(b.fileDate) - Date.parse(a.fileDate))
      .map(mapFile);
  } catch (e) {
    console.warn("[curseforge] No se pudieron cargar los archivos:", e);
    return [];
  }
}

/** Newest compatible file for an instance: releases first. */
export async function cfLatestFileFor(modId: number, gameVersion: string, loader: string | null): Promise<CfExploreFile | null> {
  const files = await cfExploreFiles(modId, { gameVersion, loader });
  return files.find((f) => f.versionType === "release") ?? files[0] ?? null;
}


/**
 * The lists of Explorar → Inicio. CurseForge can't filter by creation date and
 * its newest projects are almost all tiny, so "rising" is its Popularity
 * ranking (weighted towards what's being played now); "featured" is its own
 * picks; "updated" keeps the popular ones (50k+ downloads) among the 50 most
 * recently updated. Throws if the call fails.
 */
export async function cfExploreList(
  type: ExploreType,
  kind: "rising" | "top" | "updated" | "featured",
  limit: number,
  filter?: { gameVersion?: string | null; loader?: string | null }
): Promise<CfExploreHit[]> {
  // 1 Featured, 2 Popularity, 6 TotalDownloads, 3 LastUpdated.
  const sortField = kind === "featured" ? 1 : kind === "top" ? 6 : kind === "updated" ? 3 : 2;
  const res = await callCurseForgeRaw<CfModRaw[]>("search", {
    classId: CF_CLASS_ID[type],
    gameVersion: filter?.gameVersion || undefined,
    modLoaderType: filter?.loader && (type === "mod" || type === "modpack") ? CF_LOADER_TYPE[filter.loader] : undefined,
    sortField,
    sortOrder: "desc",
    pageSize: kind === "updated" ? 50 : Math.min(limit, 50),
  });
  let hits = (res.data ?? []).map((m) => mapHit(m, type));
  if (kind === "updated") {
    // Only the popular ones, even if that leaves few (Modrinth fills the row).
    hits = hits.filter((h) => h.downloads >= 50_000);
  }
  return hits.slice(0, limit);
}
