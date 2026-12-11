import { useEffect, useState } from "react";
import { InstallToInstanceDialog } from "@/components/install-to-instance-dialog";
import { toast, notify } from "@/lib/toast";
import { downloadInstanceFile, listInstanceFiles } from "@/services/electron";
import { identifyModrinthFiles } from "@/services/modrinth";
import { slugsOnModrinth } from "@/services/curseforge";
import { cfExploreProject, cfLatestFileFor, type CfExploreFile, type CfExploreHit, type CfExploreProject } from "@/services/curseforge-explore";
import { announceDependencyProblems, hasMod, installRequiredDependencies, scanInstalledMods } from "@/lib/mod-dependencies";
import { exploreVersions, type ExploreHit, type ExploreType, type ExploreVersion } from "@/services/modrinth-explore";
import type { Modpack } from "@/services/github";
import { t, tn } from "@/i18n";

/**
 * Installing a mod / shader / resource pack into an instance, shared by the
 * project pages and by the "Instalar" button on Explorar's result cards.
 * (Modpacks install from their own page, which shows the progress.)
 */

/** Where each installable type goes inside an instance. */
export const TYPE_FOLDER: Partial<Record<ExploreType, string>> = { mod: "mods", shader: "shaderpacks", resourcepack: "resourcepacks" };

const LOADER_LABEL: Record<string, string> = { fabric: "Fabric", forge: "Forge", neoforge: "NeoForge", quilt: "Quilt" };
const fileNameOf = (p: string) => (p.split("/").pop() ?? p).replace(/\.disabled$/i, "").toLowerCase();

/** Modrinth → one instance; true when it's there afterwards. */
export async function installModrinthContent(
  project: { id: string; title: string; projectType: ExploreType; slug?: string | null },
  inst: Modpack,
  chosen: ExploreVersion | null
): Promise<boolean> {
  const folder = TYPE_FOLDER[project.projectType];
  const isMod = project.projectType === "mod";
  if (!folder) return false;
  try {
    const loader = isMod ? inst.loaderType : null;
    const versions = chosen ? [chosen] : await exploreVersions(project.id, { loader, gameVersion: inst.minecraftVersion });
    const main = chosen ?? versions.find((v) => v.versionType === "release") ?? versions[0];
    if (!main) throw new Error((loader ? t("No hay ninguna versión para Minecraft {minecraftVersion} con {loader}.", { minecraftVersion: inst.minecraftVersion, loader }) : t("No hay ninguna versión para Minecraft {minecraftVersion}.", { minecraftVersion: inst.minecraftVersion })));
    // What's already there, under any name (the CurseForge copy counts too).
    const installed = isMod ? await scanInstalledMods(inst.id) : null;
    if (installed && hasMod(installed, { modrinthId: project.id, slug: project.slug })) {
      notify.info(t("{title} ya está instalado en {name}.", { title: project.title, name: inst.name }));
      return true;
    }
    const r = await downloadInstanceFile(inst.id, `${folder}/${main.filename}`, main.url, main.sha1 || undefined, { dedupe: true });
    if (r.skipped) {
      notify.info(t("{title} ya está instalado en {name}.", { title: project.title, name: inst.name }));
      return true;
    }
    let deps = 0;
    if (installed) {
      const report = await installRequiredDependencies(
        inst,
        { modrinthIds: main.requiredProjectIds, self: { modrinthId: project.id, slug: project.slug } },
        { installed }
      );
      deps = report.installed.length;
      announceDependencyProblems(report);
    }
    notify.success((deps ? tn(deps, "{title} instalado en {name} (+{n} dependencia).", "{title} instalado en {name} (+{n} dependencias).", { title: project.title, name: inst.name }) : t("{title} instalado en {name}.", { title: project.title, name: inst.name })));
    return true;
  } catch (e: any) {
    toast.error(e?.message || t("No se pudo instalar."));
    return false;
  }
}

/** CurseForge → one instance; true when it's there afterwards. */
export async function installCurseForgeContent(
  project: CfExploreProject,
  inst: Modpack,
  chosen: CfExploreFile | null,
  /** The same project on Modrinth, to spot it when it was installed from there. */
  modrinthId: string | null
): Promise<boolean> {
  const folder = TYPE_FOLDER[project.projectType];
  const isMod = project.projectType === "mod";
  if (!folder) return false;
  try {
    const loader = isMod ? inst.loaderType : null;
    const main = chosen ?? (await cfLatestFileFor(project.modId, inst.minecraftVersion, loader));
    if (!main) throw new Error((loader ? t("No hay ningún archivo para Minecraft {minecraftVersion} con {loader}.", { minecraftVersion: inst.minecraftVersion, loader: LOADER_LABEL[loader] ?? loader }) : t("No hay ningún archivo para Minecraft {minecraftVersion}.", { minecraftVersion: inst.minecraftVersion })));
    if (!main.url) {
      toast.error(t("El autor de {title} no permite descargarlo fuera de CurseForge.", { title: project.title }), {
        action: project.pageUrl ? { label: t("Abrir en CurseForge"), onClick: () => window.open(project.pageUrl!, "_blank") } : undefined,
      });
      return false;
    }
    // Already there: by name, or the same project from Modrinth / CurseForge (by id or slug).
    const existing = await listInstanceFiles(inst.id);
    const names = new Set(existing.filter((f) => f.path.startsWith(`${folder}/`)).map((f) => fileNameOf(f.path)));
    const installed = isMod ? await scanInstalledMods(inst.id) : null;
    let present = names.has(main.fileName.toLowerCase());
    if (!present && installed) present = hasMod(installed, { modrinthId, cfModId: project.modId, slug: project.slug });
    if (!present && !installed && modrinthId) {
      const matches = await identifyModrinthFiles(existing.map((f) => ({ path: f.path, sha1: f.sha1 })));
      present = [...matches.values()].some((m) => m.projectId === modrinthId);
    }
    if (present) {
      notify.info(t("{title} ya está instalado en {name}.", { title: project.title, name: inst.name }));
      return true;
    }
    const r = await downloadInstanceFile(inst.id, `${folder}/${main.fileName}`, main.url, main.sha1 || undefined, { dedupe: true });
    if (r.skipped) {
      notify.info(t("{title} ya está instalado en {name}.", { title: project.title, name: inst.name }));
      return true;
    }

    let deps = 0;
    if (installed) {
      const report = await installRequiredDependencies(
        inst,
        { cfModIds: main.requiredModIds, self: { modrinthId, cfModId: project.modId, slug: project.slug } },
        { installed }
      );
      deps = report.installed.length;
      announceDependencyProblems(report);
    }
    notify.success((deps ? tn(deps, "{title} instalado en {name} (+{n} dependencia).", "{title} instalado en {name} (+{n} dependencias).", { title: project.title, name: inst.name }) : t("{title} instalado en {name}.", { title: project.title, name: inst.name })));
    return true;
  } catch (e: any) {
    toast.error(e?.message || t("No se pudo instalar."));
    return false;
  }
}

// ─── From a result card ─────────────────────────────────────────────────────
// Render these next to the card, not inside it: clicks in the dialog would
// bubble up to the card and open the project.

export function ModrinthQuickInstall({ hit, onClose }: { hit: ExploreHit; onClose: () => void }) {
  return (
    <InstallToInstanceDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={hit.title}
      iconUrl={hit.iconUrl}
      isMod={hit.projectType === "mod"}
      loaders={hit.loaders}
      gameVersions={hit.gameVersions}
      note={t("Se instala la última versión compatible con cada instancia.")}
      onInstall={(inst) => installModrinthContent({ id: hit.projectId, title: hit.title, projectType: hit.projectType, slug: hit.slug }, inst, null)}
    />
  );
}

/** A search hit doesn't carry the game versions: the project is loaded first (`onReady` then). */
export function CurseForgeQuickInstall({ hit, onReady, onClose }: { hit: CfExploreHit; onReady: () => void; onClose: () => void }) {
  const [loaded, setLoaded] = useState<{ project: CfExploreProject; modrinthId: string | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      cfExploreProject(hit.modId, hit.projectType),
      slugsOnModrinth([hit.slug])
        .then((m) => m.get(hit.slug.toLowerCase()) ?? null)
        .catch(() => null),
    ])
      .then(([project, modrinthId]) => {
        if (cancelled) return;
        setLoaded({ project, modrinthId });
        onReady();
      })
      .catch((e) => {
        if (cancelled) return;
        toast.error(e?.message || t("No se pudo cargar el proyecto."));
        onClose();
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hit.modId]);

  if (!loaded) return null;
  const { project, modrinthId } = loaded;
  return (
    <InstallToInstanceDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={project.title}
      iconUrl={project.iconUrl}
      isMod={project.projectType === "mod"}
      loaders={project.loaders}
      gameVersions={project.gameVersions}
      note={t("Se instala el último archivo compatible con cada instancia.")}
      onInstall={(inst) => installCurseForgeContent(project, inst, null, modrinthId)}
    />
  );
}
