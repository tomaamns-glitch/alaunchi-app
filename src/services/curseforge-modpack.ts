import { callCurseForgeRaw, isCfCdnUrl } from "@/services/curseforge";
import { listVersions, resolveModrinthFiles } from "@/services/modrinth";
import { slugsOnModrinth } from "@/services/curseforge";
import { readCurseForgeModpack, type CurseForgeModpackManifest } from "@/services/electron";
import { t } from "@/i18n";

// Installing a CurseForge modpack (main.js: curseforge:read-modpack →
// locate-files → install-modpack). Its manifest only lists projectID/fileID
// pairs: this resolves them through our Cloud Function. A file whose author
// forbids third-party downloads (no downloadUrl) is never fetched by the app:
// the player downloads it from CurseForge's own site and ALaunchi picks it up
// from Descargas (sha1-checked in main.js).

/** CurseForge project class → instance folder. */
const CLASS_FOLDER: Record<number, string> = { 6: "mods", 12: "resourcepacks", 6552: "shaderpacks" };

/** A file of the modpack the player has to download from CurseForge by hand. */
export interface CfManualFile {
  fileId: number;
  modId: number;
  title: string;
  fileName: string;
  sha1: string;
  path: string;
  /** CurseForge's page that starts this file's download. */
  downloadPage: string | null;
  /** When CurseForge published this file (to pick the nearest Modrinth version). */
  fileDate: string | null;
  /** Another version of the same mod on Modrinth, the closest in date: only
   *  used if the player chooses it (it may not be what the pack expects). */
  alternative?: CfAlternative;
}

export interface CfAlternative {
  versionNumber: string;
  filename: string;
  url: string;
  sha1: string;
}

export interface CfModpackPlan {
  manifest: CurseForgeModpackManifest;
  /** Downloadable from CurseForge's CDN (or Modrinth's, for the exact same file). */
  downloads: Array<{ path: string; url: string; sha1: string | null }>;
  manual: CfManualFile[];
  /** Files that can't be installed at all (deleted from CurseForge, unknown kind…), by name. */
  skipped: string[];
}

interface RawFile {
  id: number;
  modId: number;
  displayName?: string;
  fileName: string;
  downloadUrl: string | null;
  isAvailable?: boolean;
  fileDate?: string;
  hashes?: Array<{ value: string; algo: number }>;
}
interface RawMod {
  id: number;
  name: string;
  slug?: string;
  classId?: number;
  links?: { websiteUrl?: string | null } | null;
}

async function inChunks<T, R>(items: T[], size: number, fn: (chunk: T[]) => Promise<R[]>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await fn(items.slice(i, i + size))));
  return out;
}

/** Downloads the modpack zip and works out where every file comes from. Throws if
 *  CurseForge can't be asked (then nothing can be installed). */
export async function prepareCurseForgeModpack(file: { url: string; sha1: string | null; fileId: number }): Promise<CfModpackPlan> {
  const manifest = await readCurseForgeModpack(file);
  const wanted = manifest.files.filter((f) => f.required);

  const files = await inChunks(
    wanted.map((f) => f.fileID),
    500,
    async (fileIds) => (await callCurseForgeRaw<RawFile[]>("files", { fileIds })).data ?? []
  );
  const fileById = new Map(files.map((f) => [f.id, f]));
  const mods = await inChunks(
    [...new Set(wanted.map((f) => f.projectID))],
    100,
    async (modIds) => (await callCurseForgeRaw<RawMod[]>("mods", { modIds })).data ?? []
  );
  const modById = new Map(mods.map((m) => [m.id, m]));

  const plan: CfModpackPlan = { manifest, downloads: [], manual: [], skipped: [] };
  const seenPaths = new Set<string>();
  const slugByModId = new Map<number, string>();
  for (const entry of wanted) {
    const f = fileById.get(entry.fileID);
    const mod = modById.get(entry.projectID);
    if (!f || f.isAvailable === false) {
      plan.skipped.push(mod?.name ?? t("archivo {id}", { id: entry.fileID }));
      continue;
    }
    const folder = (mod?.classId && CLASS_FOLDER[mod.classId]) || (/\.jar$/i.test(f.fileName) ? "mods" : null);
    // Only plain file names: the manifest comes from a stranger.
    if (!folder || !/^[^\\/:*?"<>|]+$/.test(f.fileName) || f.fileName === "." || f.fileName === "..") {
      plan.skipped.push(mod?.name ?? f.fileName);
      continue;
    }
    const path = `${folder}/${f.fileName}`;
    if (seenPaths.has(path)) continue;
    seenPaths.add(path);
    const sha1 = f.hashes?.find((h) => h.algo === 1)?.value?.toLowerCase() ?? null;
    if (f.downloadUrl && isCfCdnUrl(f.downloadUrl)) {
      plan.downloads.push({ path, url: f.downloadUrl, sha1 });
    } else if (sha1) {
      const site = mod?.links?.websiteUrl?.replace(/\/+$/, "") || null;
      plan.manual.push({
        fileId: f.id,
        modId: entry.projectID,
        title: mod?.name ?? f.displayName ?? f.fileName,
        fileName: f.fileName,
        sha1,
        path,
        downloadPage: site ? `${site}/download/${f.id}` : null,
        fileDate: f.fileDate ?? null,
      });
      if (mod?.slug) slugByModId.set(entry.projectID, mod.slug);
    } else {
      // Without a hash a hand-downloaded file couldn't be checked.
      plan.skipped.push(mod?.name ?? f.fileName);
    }
  }

  // Many authors who forbid other apps on CurseForge publish the very same jar
  // on Modrinth, which allows it: same sha1 = same bytes, so it comes from
  // Modrinth's CDN instead of a manual download. Only exact files — another
  // version of the mod could break the pack. A failed lookup just leaves them manual.
  if (plan.manual.length > 0) {
    try {
      const onModrinth = await resolveModrinthFiles(plan.manual.map((f) => f.sha1));
      plan.manual = plan.manual.filter((f) => {
        const ref = onModrinth.get(f.sha1);
        if (!ref) return true;
        plan.downloads.push({ path: f.path, url: ref.url, sha1: f.sha1 });
        return false;
      });
    } catch (e) {
      console.warn("[curseforge] No se pudo buscar en Modrinth los archivos manuales:", e);
    }
  }
  if (plan.manual.length > 0) await findAlternatives(plan, slugByModId);
  return plan;
}

const PROJECT_TYPE: Record<string, string> = { mods: "mod", resourcepacks: "resourcepack", shaderpacks: "shader" };
const normTitle = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The same project on Modrinth: by slug, else a search hit with the same title. */
async function modrinthProjectFor(f: CfManualFile, slug: string | undefined, gameVersion: string): Promise<string | null> {
  if (slug) {
    const id = (await slugsOnModrinth([slug])).get(slug.toLowerCase());
    if (id) return id;
  }
  const folder = f.path.split("/")[0];
  const facets = JSON.stringify([[`project_type:${PROJECT_TYPE[folder] ?? "mod"}`], [`versions:${gameVersion}`]]);
  try {
    const res = await fetch(`https://api.modrinth.com/v2/search?query=${encodeURIComponent(f.title)}&facets=${encodeURIComponent(facets)}&limit=5`);
    if (!res.ok) return null;
    const { hits } = (await res.json()) as { hits: Array<{ project_id: string; title: string }> };
    return hits.find((h) => normTitle(h.title) === normTitle(f.title))?.project_id ?? null;
  } catch {
    return null;
  }
}

/** For each file still manual: the Modrinth version of the same mod closest in
 *  date to the one the pack asks for, compatible with its Minecraft + loader.
 *  Never throws: a file without one just stays manual-only. */
async function findAlternatives(plan: CfModpackPlan, slugByModId: Map<number, string>) {
  const { minecraftVersion, loaderType } = plan.manifest;
  await Promise.all(
    plan.manual.map(async (f) => {
      try {
        const projectId = await modrinthProjectFor(f, slugByModId.get(f.modId), minecraftVersion);
        if (!projectId) return;
        const folder = f.path.split("/")[0] as "mods" | "resourcepacks" | "shaderpacks";
        const versions = await listVersions(projectId, loaderType, minecraftVersion, folder);
        const target = f.fileDate ? Date.parse(f.fileDate) : NaN;
        const best = versions
          .filter((v) => v.url && v.sha1 && /^[^\\/:*?"<>|]+$/.test(v.filename))
          .sort((a, b) =>
            Number.isNaN(target) ? 0 : Math.abs(Date.parse(a.datePublished) - target) - Math.abs(Date.parse(b.datePublished) - target)
          )[0];
        if (best) f.alternative = { versionNumber: best.versionNumber, filename: best.filename, url: best.url, sha1: best.sha1 };
      } catch {
        /* no alternative */
      }
    })
  );
}
