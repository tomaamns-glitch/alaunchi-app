import { listVersions, getProjectsInfo, type ModrinthUpdate, type ModrinthMatch } from "@/services/modrinth";
import {
  curseForgeModIdOf,
  curseForgeProjectId,
  curseForgeProjects,
  isCfCdnUrl,
  isCurseForgeId,
  listCurseForgeVersions,
  modrinthTwins,
} from "@/services/curseforge";
import { isLibraryProjectId } from "@/services/mod-library";
import { fetchContentBytes } from "@/services/electron";

import { t } from "@/i18n";
/**
 * Content helpers for the admin file manager (pages/admin-modpack.tsx), for the
 * three sources of "Añadir contenido": Modrinth, CurseForge and ALaunchi's own
 * mods (services/mod-library.ts). Picking the right version for the pack,
 * downloading it as a File ready to be staged like any hand-uploaded file, and
 * working out which required dependencies are still missing.
 *
 * Everything travels in Modrinth's shapes (ModrinthUpdate / ModrinthMatch):
 * CurseForge projects as "cf:<modId>" and ALaunchi mods as "lib:<id>".
 */

export type AdminContentCategory = "mods" | "shaderpacks" | "resourcepacks";

/** Where a piece of content comes from. */
export type ContentSource = "modrinth" | "curseforge" | "alaunchi";

export function sourceOfProjectId(projectId: string | null | undefined): ContentSource {
  if (isCurseForgeId(projectId)) return "curseforge";
  if (isLibraryProjectId(projectId)) return "alaunchi";
  return "modrinth";
}

export interface PackTarget {
  loader: string;
  minecraftVersion: string;
}

/** A downloaded file, ready to stage at `path`. */
export interface ModrinthDownload {
  path: string;
  file: File;
  sha1: string;
  match: ModrinthMatch;
}

/** "v1.2.3" for plain numbers, as-is for labels that already carry their own
 *  prefix ("mc1.21.1-0.9.4+fabric", "fabric-1.21.1-1.0.8"…). */
export function versionLabel(versionNumber: string): string {
  return /^\d/.test(versionNumber) ? `v${versionNumber}` : versionNumber;
}

/** A CurseForge file whose author forbids third-party downloads has no url:
 *  it can't be added (publishing would refuse it anyway). */
export const isDownloadable = (v: ModrinthUpdate) => !!v.url;

/** Releases first; both sites already return versions newest-first. */
export function pickDefaultVersion(versions: ModrinthUpdate[]): ModrinthUpdate | null {
  const usable = versions.filter(isDownloadable);
  return usable.find((v) => v.versionType === "release") ?? usable[0] ?? null;
}

export async function sha1Hex(buf: ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest("SHA-1", buf);
  return Array.from(new Uint8Array(h))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Downloads one version's file and checks it against the site's sha1. */
export async function downloadVersion(
  version: ModrinthUpdate,
  category: AdminContentCategory,
  project: { projectId: string; title: string; iconUrl: string | null }
): Promise<ModrinthDownload> {
  if (!version.url) {
    throw new Error(t("El autor de «{title}» no permite descargarlo fuera de CurseForge: no se puede añadir al modpack.", { title: project.title }));
  }
  let buf: ArrayBuffer;
  if (isCfCdnUrl(version.url)) {
    // CurseForge's CDN sends no CORS headers: main fetches it (and checks the sha1).
    const bytes = await fetchContentBytes(version.url, version.sha1);
    buf = bytes.slice().buffer as ArrayBuffer;
  } else {
    const res = await fetch(version.url);
    if (!res.ok) throw new Error(t("No se pudo descargar {filename} (HTTP {status}).", { filename: version.filename, status: res.status }));
    buf = await res.arrayBuffer();
  }
  const sha1 = await sha1Hex(buf);
  if (version.sha1 && sha1 !== version.sha1.toLowerCase()) {
    throw new Error(t("{filename} llegó dañado (el hash no coincide). Vuelve a intentarlo.", { filename: version.filename }));
  }
  return {
    path: `${category}/${version.filename}`,
    file: new File([buf], version.filename, { type: "application/java-archive" }),
    sha1,
    match: {
      title: project.title,
      iconUrl: project.iconUrl,
      versionId: version.versionId,
      versionNumber: version.versionNumber,
      projectId: project.projectId,
    },
  };
}

/** The version of a dependency to add: the one the parent pins, if it pins
 *  one AND that one is for this loader/Minecraft version (pins often point at
 *  a build for another Minecraft version), otherwise the newest compatible
 *  release. */
async function resolveDependencyVersion(
  projectId: string,
  pinnedVersionId: string | null,
  target: PackTarget
): Promise<ModrinthUpdate | null> {
  const compatible = await listVersions(projectId, target.loader, target.minecraftVersion, "mods");
  const pinned = pinnedVersionId ? compatible.find((v) => v.versionId === pinnedVersionId) : undefined;
  return pinned ?? pickDefaultVersion(compatible);
}

export interface PlannedDependency {
  projectId: string;
  title: string;
  iconUrl: string | null;
  version: ModrinthUpdate | null;
  /** Why `version` is null: nothing for this loader/Minecraft version, or only
   *  CurseForge files its author doesn't let anyone download from outside. */
  unavailable?: "incompatible" | "not-distributable";
  /** Titles of the mods that need it (for the UI). */
  requiredBy: string[];
}

interface Need {
  projectId: string;
  pinnedVersionId: string | null;
  requiredBy: string;
}

/** Slugs (lowercased) of the projects already in the update, from both sites —
 *  the same mod can be there from the other one (Fabric API from CurseForge and
 *  a Modrinth mod needing it). Never throws. */
async function slugsOf(projectIds: Set<string>): Promise<Set<string>> {
  const out = new Set<string>();
  const cfIds = [...projectIds].map(curseForgeModIdOf).filter((n): n is number => n !== null);
  const mrIds = [...projectIds].filter((p) => sourceOfProjectId(p) === "modrinth");
  const [mr, cf] = await Promise.all([
    mrIds.length ? getProjectsInfo(mrIds).catch(() => ({}) as Awaited<ReturnType<typeof getProjectsInfo>>) : Promise.resolve({} as Awaited<ReturnType<typeof getProjectsInfo>>),
    cfIds.length ? curseForgeProjects(cfIds).catch(() => new Map()) : Promise.resolve(new Map()),
  ]);
  for (const p of Object.values(mr)) if (p.slug) out.add(p.slug.toLowerCase());
  for (const p of cf.values()) if (p.slug) out.add(String(p.slug).toLowerCase());
  return out;
}

/** Breadth-first: resolves each needed project, then what IT requires, skipping
 *  anything in `seen` (already in the update, or already planned) — by id, or by
 *  slug when it's there from the other site. A CurseForge dependency that is also
 *  on Modrinth (and fits the pack) is taken from Modrinth. */
async function expandNeeds(initial: Need[], seen: Set<string>, target: PackTarget): Promise<PlannedDependency[]> {
  const planned = new Map<string, PlannedDependency>();
  const seenSlugs = await slugsOf(seen);
  const queue = [...initial];
  while (queue.length > 0) {
    const need = queue.shift()!;
    const existing = planned.get(need.projectId);
    if (existing) {
      if (!existing.requiredBy.includes(need.requiredBy)) existing.requiredBy.push(need.requiredBy);
      continue;
    }
    if (seen.has(need.projectId)) continue;
    seen.add(need.projectId);

    const cfModId = curseForgeModIdOf(need.projectId);
    if (cfModId !== null) {
      const info = (await curseForgeProjects([cfModId]).catch(() => new Map())).get(cfModId);
      const slug = info?.slug?.toLowerCase();
      if (slug && seenSlugs.has(slug)) continue;
      if (slug) {
        const twin = (await modrinthTwins([slug], target.loader, target.minecraftVersion, true).catch(() => new Map())).get(slug);
        if (twin?.compatible) {
          queue.unshift({ projectId: twin.projectId, pinnedVersionId: null, requiredBy: need.requiredBy });
          continue;
        }
      }
      const versions = await listCurseForgeVersions(cfModId, "mods", target.loader, target.minecraftVersion);
      const version = pickDefaultVersion(versions);
      const entry: PlannedDependency = {
        projectId: need.projectId,
        title: info?.title ?? need.projectId,
        iconUrl: info?.iconUrl ?? null,
        version,
        unavailable: version ? undefined : versions.length > 0 ? "not-distributable" : "incompatible",
        requiredBy: [need.requiredBy],
      };
      planned.set(need.projectId, entry);
      if (slug) seenSlugs.add(slug);
      if (version) queue.push(...requiredNeeds(entry.title, version));
      continue;
    }

    const [infos, version] = await Promise.all([
      getProjectsInfo([need.projectId]).catch(() => ({}) as Awaited<ReturnType<typeof getProjectsInfo>>),
      resolveDependencyVersion(need.projectId, need.pinnedVersionId, target),
    ]);
    const info = infos[need.projectId];
    const slug = info?.slug?.toLowerCase();
    if (slug && seenSlugs.has(slug)) continue;
    if (slug) seenSlugs.add(slug);
    const entry: PlannedDependency = {
      projectId: need.projectId,
      title: info?.title ?? need.projectId,
      iconUrl: info?.iconUrl ?? null,
      version,
      unavailable: version ? undefined : "incompatible",
      requiredBy: [need.requiredBy],
    };
    planned.set(need.projectId, entry);
    if (version) queue.push(...requiredNeeds(entry.title, version));
  }
  return Array.from(planned.values());
}

function requiredNeeds(parentTitle: string, version: ModrinthUpdate): Need[] {
  const cf = (version.curseforgeRequiredModIds ?? []).map((modId) => ({
    projectId: curseForgeProjectId(modId),
    pinnedVersionId: null,
    requiredBy: parentTitle,
  }));
  const mr = version.dependencies
    .filter((d) => d.dependencyType === "required" && d.projectId)
    .map((d) => ({ projectId: d.projectId!, pinnedVersionId: d.versionId, requiredBy: parentTitle }));
  return [...mr, ...cf];
}

/** Does this version declare any required dependency (from either site)? */
export function hasRequiredDependencies(version: ModrinthUpdate): boolean {
  return requiredNeeds("", version).length > 0;
}

/**
 * Every required dependency (recursively — a dependency's own dependencies
 * too) of `roots` that isn't already among `presentProjectIds`. A dependency
 * with no usable version comes back with `version: null` (and why, in
 * `unavailable`) so the UI can say so instead of silently skipping it.
 */
export async function planMissingDependencies(
  roots: { title: string; version: ModrinthUpdate }[],
  presentProjectIds: Set<string>,
  target: PackTarget
): Promise<PlannedDependency[]> {
  return expandNeeds(roots.flatMap((r) => requiredNeeds(r.title, r.version)), new Set(presentProjectIds), target);
}

/** Same, starting from projects already known to be missing (the file
 *  manager's "faltan dependencias" warning) — includes their own dependencies. */
export async function planProjects(
  needs: { projectId: string; requiredBy: string[] }[],
  presentProjectIds: Set<string>,
  target: PackTarget
): Promise<PlannedDependency[]> {
  const initial = needs.flatMap((n) => n.requiredBy.map((by) => ({ projectId: n.projectId, pinnedVersionId: null, requiredBy: by })));
  return expandNeeds(initial, new Set(presentProjectIds), target);
}

/** Downloads a planned set of dependencies (the ones that have a version). */
export async function downloadDependencies(deps: PlannedDependency[]): Promise<ModrinthDownload[]> {
  const out: ModrinthDownload[] = [];
  for (const d of deps) {
    if (!d.version) continue;
    out.push(await downloadVersion(d.version, "mods", { projectId: d.projectId, title: d.title, iconUrl: d.iconUrl }));
  }
  return out;
}
