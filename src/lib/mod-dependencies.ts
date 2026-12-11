import { DISABLED_SUFFIX, downloadInstanceFile, getModJarIds, listInstanceFiles } from "@/services/electron";
import { getProjectsInfo, getVersionsByHashes, identifyModrinthFiles, listVersions, type ModrinthUpdate } from "@/services/modrinth";
import {
  curseForgeProjectId,
  curseForgeProjects,
  curseForgeModIdOf,
  identifyCurseForgeFiles,
  latestCurseForgeVersion,
  slugsOnModrinth,
  type CurseForgeSearchHit,
} from "@/services/curseforge";
import { notify, toast } from "@/lib/toast";
import { t, tn } from "@/i18n";

/**
 * Required dependencies of a mod, installed into an instance — the ONE place that
 * decides whether a dependency is already there, whatever site it came from.
 *
 * The same mod can be in an instance as a Modrinth file, a CurseForge file (other
 * name, sometimes other bytes) or a jar neither site knows. A dependency counts as
 * installed when any of these match:
 *  - its Modrinth project id / CurseForge mod id (files identified by sha1 / fingerprint);
 *  - its slug, against the slugs of the installed projects on either site (most projects
 *    keep the slug on both);
 *  - its slug, against the mod ids the jars themselves declare (fabric.mod.json, mods.toml…;
 *    `-` and `_` are the same: Forge ids can't have dashes).
 * And whatever slips through, main drops on download (`dedupe`: a jar declaring a mod id
 * that another jar already declares never lands). Modrinth is preferred when a CurseForge
 * dependency is on both (saves CurseForge API calls).
 */

/** Where dependencies go and which builds fit. */
export interface DependencyTarget {
  id: string;
  loaderType: string;
  minecraftVersion: string;
}

/** What an instance already has, by every name a dependency can be asked for. */
export interface InstalledMods {
  modrinth: Set<string>;
  curseforge: Set<number>;
  /** Slugs of both sites and the jars' own mod ids, normalised (see normName). */
  names: Set<string>;
}

export const normName = (s: string) => s.trim().toLowerCase().replace(/_/g, "-");

const isModJar = (path: string) => /^mods\/[^/]+\.jar(\.disabled)?$/i.test(path);

/** Reads what an instance has in mods/ (on and off). Never throws: what can't be identified just isn't. */
export async function scanInstalledMods(instanceId: string): Promise<InstalledMods> {
  const out: InstalledMods = { modrinth: new Set(), curseforge: new Set(), names: new Set() };
  const [files, jarIds] = await Promise.all([listInstanceFiles(instanceId).catch(() => []), getModJarIds(instanceId)]);
  for (const ids of Object.values(jarIds)) for (const id of ids) out.names.add(normName(id));
  const mods = files.filter((f) => isModJar(f.path));
  if (mods.length === 0) return out;

  const modrinth = await identifyModrinthFiles(mods).catch(() => new Map());
  for (const m of modrinth.values()) out.modrinth.add(m.projectId);
  const info = await getProjectsInfo([...out.modrinth]).catch(() => ({} as Record<string, { slug: string | null }>));
  for (const p of Object.values(info)) if (p.slug) out.names.add(normName(p.slug));

  // Only what Modrinth doesn't know goes to CurseForge (its calls are the scarce ones).
  const enabledPath = (p: string) => (p.endsWith(DISABLED_SUFFIX) ? p.slice(0, -DISABLED_SUFFIX.length) : p);
  const unknown = mods.filter((f) => !modrinth.has(f.path)).map((f) => enabledPath(f.path));
  if (unknown.length > 0) {
    const cf = await identifyCurseForgeFiles(instanceId, unknown);
    for (const m of cf.values()) {
      out.curseforge.add(m.modId);
      if (m.slug) out.names.add(normName(m.slug));
    }
  }
  return out;
}

/** Is this project (asked for by any of its names) already in the instance? */
export function hasMod(installed: InstalledMods, p: { modrinthId?: string | null; cfModId?: number | null; slug?: string | null }): boolean {
  return (
    (!!p.modrinthId && installed.modrinth.has(p.modrinthId)) ||
    (!!p.cfModId && installed.curseforge.has(p.cfModId)) ||
    (!!p.slug && installed.names.has(normName(p.slug)))
  );
}

export function addMod(installed: InstalledMods, p: { modrinthId?: string | null; cfModId?: number | null; slug?: string | null; jarIds?: string[] }) {
  if (p.modrinthId) installed.modrinth.add(p.modrinthId);
  if (p.cfModId) installed.curseforge.add(p.cfModId);
  if (p.slug) installed.names.add(normName(p.slug));
  for (const id of p.jarIds ?? []) installed.names.add(normName(id));
}

/** A dependency that was downloaded into the instance. */
export interface InstalledDependency {
  path: string;
  size: number;
  sha1: string;
  title: string;
  iconUrl: string | null;
  /** Modrinth project id, or "cf:<modId>". */
  projectId: string;
  /** Modrinth version id, or "cf:<fileId>". */
  versionId: string;
  versionNumber: string;
  curseforge?: { modId: number; fileId: number; slug: string; pageUrl: string | null; requiredModIds: number[] };
}

export interface DependencyReport {
  installed: InstalledDependency[];
  /** On CurseForge only, and its author doesn't allow downloads outside it. */
  blocked: { title: string; pageUrl: string | null }[];
  /** The download failed. */
  failed: string[];
  /** No build for this Minecraft version / loader (Modrinth often lists the other loader's
   *  API as required on multi-loader projects): not installed, nothing to warn about. */
  unavailable: string[];
}

// One install per dependency and instance at a time, across every caller: two mods
// that need Fabric API, installed one right after the other, wait for the same download.
// Keyed by instance + normalised slug; resolves to true when the mod is there afterwards.
const inFlight = new Map<string, Promise<boolean>>();

/** Newest compatible Modrinth version, releases first. */
async function latestModrinth(projectId: string, target: DependencyTarget): Promise<ModrinthUpdate | null> {
  const versions = await listVersions(projectId, target.loaderType, target.minecraftVersion, "mods");
  return versions.find((v) => v.versionType === "release") ?? versions[0] ?? null;
}

type Need = { kind: "modrinth"; id: string } | { kind: "cf"; id: number };

/**
 * Installs the required dependencies of a mod that was just installed (and theirs, and so
 * on), skipping whatever the instance already has under any name. `installed` is updated as
 * it goes; pass the same one to several calls in a row. Never throws: what couldn't be
 * installed is in the report.
 */
export async function installRequiredDependencies(
  target: DependencyTarget,
  root: {
    /** Modrinth project ids the mod requires. */
    modrinthIds?: string[];
    /** CurseForge mod ids the mod requires. */
    cfModIds?: number[];
    /** The mod itself, so a cycle back to it doesn't install it again. */
    self?: { modrinthId?: string | null; cfModId?: number | null; slug?: string | null };
  },
  opts: { installed?: InstalledMods; onInstalled?: (dep: InstalledDependency) => void } = {}
): Promise<DependencyReport> {
  const report: DependencyReport = { installed: [], blocked: [], failed: [], unavailable: [] };
  let queue: Need[] = [
    ...(root.modrinthIds ?? []).map((id): Need => ({ kind: "modrinth", id })),
    ...(root.cfModIds ?? []).map((id): Need => ({ kind: "cf", id })),
  ];
  if (queue.length === 0) return report;
  const installed = opts.installed ?? (await scanInstalledMods(target.id));
  if (root.self) addMod(installed, root.self);
  const seen = new Set<string>();

  /** Downloads one dependency (unless another call is already on it). "installed" = this call
   *  added it (then its own dependencies follow); "present" = it was already there (main found
   *  it under another name, or another call just installed it): its dependencies are that copy's. */
  const installOne = async (
    slug: string | null,
    version: ModrinthUpdate,
    meta: { title: string; iconUrl: string | null; projectId: string; cf?: InstalledDependency["curseforge"] }
  ): Promise<"installed" | "present" | "failed"> => {
    const key = `${target.id}|${slug ? normName(slug) : meta.projectId}`;
    const running = inFlight.get(key);
    if (running && (await running)) return "present";
    const job = (async (): Promise<"installed" | "present"> => {
      const path = `mods/${version.filename}`;
      const r = await downloadInstanceFile(target.id, path, version.url, version.sha1 || undefined, { dedupe: true });
      if (r.skipped) {
        addMod(installed, { jarIds: r.modIds });
        return "present";
      }
      const dep: InstalledDependency = {
        path,
        size: version.size,
        sha1: version.sha1,
        title: meta.title,
        iconUrl: meta.iconUrl,
        projectId: meta.projectId,
        versionId: version.versionId,
        versionNumber: version.versionNumber,
        curseforge: meta.cf,
      };
      report.installed.push(dep);
      opts.onInstalled?.(dep);
      return "installed";
    })();
    const settled = job.then(() => true, () => false);
    inFlight.set(key, settled);
    try {
      return await job;
    } catch {
      report.failed.push(meta.title);
      return "failed";
    } finally {
      if (inFlight.get(key) === settled) inFlight.delete(key);
    }
  };

  while (queue.length > 0) {
    const level = queue;
    queue = [];
    const mrIds = [...new Set(level.filter((n) => n.kind === "modrinth").map((n) => n.id as string))].filter(
      (id) => !seen.has(`mr:${id}`) && !installed.modrinth.has(id)
    );
    const cfIds = [...new Set(level.filter((n) => n.kind === "cf").map((n) => n.id as number))].filter(
      (id) => !seen.has(`cf:${id}`) && !installed.curseforge.has(id)
    );
    for (const id of mrIds) seen.add(`mr:${id}`);
    for (const id of cfIds) seen.add(`cf:${id}`);

    // ── Modrinth dependencies ──
    const mrInfo = mrIds.length ? await getProjectsInfo(mrIds).catch(() => ({} as Awaited<ReturnType<typeof getProjectsInfo>>)) : {};
    for (const id of mrIds) {
      const info = mrInfo[id];
      if (hasMod(installed, { modrinthId: id, slug: info?.slug })) continue;
      const version = await latestModrinth(id, target).catch(() => null);
      if (!version) {
        report.unavailable.push(info?.title ?? id);
        continue;
      }
      const done = await installOne(info?.slug ?? null, version, { title: info?.title ?? version.filename, iconUrl: info?.iconUrl ?? null, projectId: id });
      if (done === "failed") continue;
      addMod(installed, { modrinthId: id, slug: info?.slug });
      if (done === "installed") for (const d of version.dependencies) if (d.dependencyType === "required" && d.projectId) queue.push({ kind: "modrinth", id: d.projectId });
    }

    // ── CurseForge dependencies (from Modrinth when the same project is there) ──
    if (cfIds.length === 0) continue;
    let projects: Map<number, CurseForgeSearchHit>;
    try {
      projects = await curseForgeProjects(cfIds);
    } catch {
      report.failed.push(...cfIds.map(String));
      continue;
    }
    const pending = [...projects.values()].filter((p) => !hasMod(installed, { cfModId: p.modId, slug: p.slug }));
    const twins = await slugsOnModrinth(pending.map((p) => p.slug));
    for (const dep of pending) {
      if (hasMod(installed, { cfModId: dep.modId, slug: dep.slug })) continue;
      const twin = twins.get(dep.slug.toLowerCase()) ?? null;
      if (twin) {
        if (installed.modrinth.has(twin) || seen.has(`mr:${twin}`)) continue;
        const version = await latestModrinth(twin, target).catch(() => null);
        if (version) {
          seen.add(`mr:${twin}`);
          const done = await installOne(dep.slug, version, { title: dep.title, iconUrl: dep.iconUrl, projectId: twin });
          if (done === "failed") continue;
          addMod(installed, { modrinthId: twin, cfModId: dep.modId, slug: dep.slug });
          if (done === "installed") for (const d of version.dependencies) if (d.dependencyType === "required" && d.projectId) queue.push({ kind: "modrinth", id: d.projectId });
          continue;
        }
      }
      const version = await latestCurseForgeVersion(dep.modId, "mods", target.loaderType, target.minecraftVersion).catch(() => null);
      if (!version) {
        report.unavailable.push(dep.title);
        continue;
      }
      if (!version.url) {
        report.blocked.push({ title: dep.title, pageUrl: dep.pageUrl });
        continue;
      }
      const requiredModIds = version.curseforgeRequiredModIds ?? [];
      const done = await installOne(dep.slug, version, {
        title: dep.title,
        iconUrl: dep.iconUrl,
        projectId: curseForgeProjectId(dep.modId),
        cf: { modId: dep.modId, fileId: curseForgeModIdOf(version.versionId) ?? 0, slug: dep.slug, pageUrl: dep.pageUrl, requiredModIds },
      });
      if (done === "failed") continue;
      addMod(installed, { cfModId: dep.modId, slug: dep.slug });
      if (done === "installed") for (const id of requiredModIds) queue.push({ kind: "cf", id });
    }
  }
  return report;
}

/** Tells the player what a dependency install couldn't do (what it did is said by the caller). */
export function announceDependencyProblems(report: DependencyReport) {
  if (report.blocked.length) {
    const page = report.blocked.find((b) => b.pageUrl)?.pageUrl;
    toast.warning(
      tn(report.blocked.length, "Falta {n} dependencia que solo se puede bajar desde CurseForge: {list}.", "Faltan {n} dependencias que solo se pueden bajar desde CurseForge: {list}.", {
        list: report.blocked.map((b) => b.title).join(", "),
      }),
      page ? { action: { label: t("Abrir en CurseForge"), onClick: () => window.open(page, "_blank") } } : undefined
    );
  }
  if (report.failed.length) {
    toast.error(t("No se pudieron instalar estas dependencias: {list}.", { list: report.failed.join(", ") }));
  }
}

/**
 * For a mod that arrived without its version data (shared in the chat, a file the player
 * picked): works out what it requires — Modrinth by sha1, else CurseForge by fingerprint —
 * and installs that in the background, telling the player at the end. `known` skips the
 * lookup when the Modrinth version is already at hand.
 */
export async function installDependenciesOfFile(
  target: DependencyTarget,
  file: { path: string; sha1?: string | null },
  known?: { projectId?: string | null; version: ModrinthUpdate } | null
): Promise<void> {
  if (!/^mods\/[^/]+\.jar$/i.test(file.path)) return;
  try {
    let modrinth = known ?? null;
    if (!modrinth && file.sha1) {
      const found = (await getVersionsByHashes([file.sha1])).get(file.sha1.toLowerCase());
      if (found) modrinth = found;
    }
    let root: Parameters<typeof installRequiredDependencies>[1] | null = null;
    if (modrinth) {
      root = {
        modrinthIds: modrinth.version.dependencies.filter((d) => d.dependencyType === "required" && d.projectId).map((d) => d.projectId as string),
        self: { modrinthId: modrinth.projectId ?? null },
      };
    } else {
      const cf = (await identifyCurseForgeFiles(target.id, [file.path])).get(file.path);
      if (cf) root = { cfModIds: cf.requiredModIds, self: { cfModId: cf.modId, slug: cf.slug } };
    }
    if (!root || (!root.modrinthIds?.length && !root.cfModIds?.length)) return;
    const report = await installRequiredDependencies(target, root);
    if (report.installed.length > 0) {
      notify.info(tn(report.installed.length, "{n} dependencia instalada automáticamente.", "{n} dependencias instaladas automáticamente."));
    }
    announceDependencyProblems(report);
  } catch (e) {
    console.warn("[deps] No se pudieron instalar las dependencias:", e);
  }
}
