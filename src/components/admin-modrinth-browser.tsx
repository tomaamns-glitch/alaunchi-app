import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, Check, Download, ExternalLink, Image as ImageIcon, Link2, Loader2, Package, Plus, Search, Sparkles } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import { HTML_SANITIZE_SCHEMA } from "@/lib/markdown-schema";
import { toast } from "@/lib/toast";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { searchProjects, listVersions, SEARCH_PAGE_SIZE, type ModrinthUpdate } from "@/services/modrinth";
import { curseForgeProjectId, listCurseForgeVersions, searchCurseForge, type CurseForgeSearchHit } from "@/services/curseforge";
import { compatibleBuild, libraryBuildAsUpdate, libraryProjectId, type LibraryBuild, type LibraryMod } from "@/services/mod-library";
import { SOURCE_NAME, SourceLogo, type ContentSourceId } from "@/components/source-logos";
import {
  downloadDependencies,
  downloadVersion,
  hasRequiredDependencies,
  isDownloadable,
  pickDefaultVersion,
  planMissingDependencies,
  type AdminContentCategory,
  type ModrinthDownload,
  type PackTarget,
  type PlannedDependency,
  versionLabel,
} from "@/lib/admin-modrinth";

import { t, tn } from "@/i18n";
/** What's already in the update for a project (to show "ya incluido" and turn
 *  "Añadir" into "Cambiar a esta versión"). Keyed by projectId: Modrinth's,
 *  "cf:<modId>" or "lib:<id>". */
export interface PresentProject {
  versionId: string;
  versionNumber: string;
  path: string;
}

const CATEGORIES: { id: AdminContentCategory; label: string; icon: typeof Package }[] = [
  { id: "mods", label: t("Mods"), icon: Package },
  { id: "shaderpacks", label: t("Shaders"), icon: Sparkles },
  { id: "resourcepacks", label: t("Texturas"), icon: ImageIcon },
];

const SOURCES: ContentSourceId[] = ["modrinth", "curseforge", "alaunchi"];

const VERSION_TYPE_LABEL: Record<ModrinthUpdate["versionType"], string> = {
  release: "Estable",
  beta: "Beta",
  alpha: "Alpha",
};

function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")} M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")} k`;
  return String(n);
}

/** One result, whatever the source. */
interface BrowserHit {
  source: ContentSourceId;
  projectId: string;
  title: string;
  description: string;
  iconUrl: string | null;
  /** null for ALaunchi's own mods (no counter). */
  downloads: number | null;
  pageUrl: string | null;
  cf?: CurseForgeSearchHit;
  lib?: { mod: LibraryMod; build: LibraryBuild };
}

const ALAUNCHI_LOADERS = new Set(["fabric", "forge", "neoforge"]);

/**
 * "Añadir contenido" for the admin file manager: search compatible content
 * (this pack's loader + Minecraft version) on Modrinth, CurseForge or among
 * ALaunchi's own mods, pick a version, and hand the downloaded files back to be
 * staged — together with whatever required dependencies the update doesn't have
 * yet. Publishing then references Modrinth/CurseForge files by their CDN
 * (services/github.ts), so nothing of theirs gets re-hosted.
 */
export function AdminModrinthBrowser({
  open,
  onOpenChange,
  target,
  present,
  libraryMods,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: PackTarget;
  present: Map<string, PresentProject>;
  /** ALaunchi's own mods (services/mod-library.ts), live from the caller. */
  libraryMods: LibraryMod[];
  onAdd: (downloads: ModrinthDownload[]) => void;
}) {
  const isVanilla = target.loader === "vanilla";
  const alaunchiPossible = ALAUNCHI_LOADERS.has(target.loader);
  const [source, setSource] = useState<ContentSourceId>(() => {
    const saved = localStorage.getItem("alaunchi_admin_content_source");
    return saved === "curseforge" || (saved === "alaunchi" && alaunchiPossible) ? saved : "modrinth";
  });
  const [category, setCategory] = useState<AdminContentCategory>(isVanilla ? "resourcepacks" : "mods");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [hits, setHits] = useState<BrowserHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [selected, setSelected] = useState<BrowserHit | null>(null);
  const searchToken = useRef(0);

  // ALaunchi's mods are only mods.
  const effectiveCategory: AdminContentCategory = source === "alaunchi" ? "mods" : category;

  const switchSource = (s: ContentSourceId) => {
    setSource(s);
    try {
      localStorage.setItem("alaunchi_admin_content_source", s);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  // ALaunchi: the whole catalog is already here — filter it locally.
  const libraryHits = useMemo<BrowserHit[]>(() => {
    const q = debouncedQuery.toLowerCase();
    return libraryMods
      .map((mod) => ({ mod, build: compatibleBuild(mod, target.minecraftVersion, target.loader) }))
      .filter((x): x is { mod: LibraryMod; build: LibraryBuild } => !!x.build)
      .filter(({ mod }) => !q || mod.name.toLowerCase().includes(q) || mod.description.toLowerCase().includes(q))
      .map(({ mod, build }) => ({
        source: "alaunchi" as const,
        projectId: libraryProjectId(mod.id),
        title: mod.name,
        description: mod.description,
        iconUrl: mod.icon || null,
        downloads: null,
        pageUrl: null,
        lib: { mod, build },
      }));
  }, [libraryMods, debouncedQuery, target.minecraftVersion, target.loader]);

  const runSearch = async (offset: number) => {
    if (source === "alaunchi") return;
    const token = ++searchToken.current;
    setSearching(true);
    setSearchError(false);
    let results: BrowserHit[] = [];
    let full = false;
    try {
      if (source === "modrinth") {
        const raw = await searchProjects(
          effectiveCategory,
          debouncedQuery,
          target.loader,
          target.minecraftVersion,
          offset,
          SEARCH_PAGE_SIZE,
          debouncedQuery ? "relevance" : "downloads"
        );
        full = raw.length === SEARCH_PAGE_SIZE;
        results = raw.map((h) => ({
          source: "modrinth",
          projectId: h.projectId,
          title: h.title,
          description: h.description,
          iconUrl: h.iconUrl,
          downloads: h.downloads,
          pageUrl: `https://modrinth.com/project/${h.slug || h.projectId}`,
        }));
      } else {
        const raw = await searchCurseForge(
          effectiveCategory,
          debouncedQuery,
          target.loader,
          target.minecraftVersion,
          debouncedQuery ? "relevance" : "downloads",
          SEARCH_PAGE_SIZE,
          offset
        );
        full = raw.length >= SEARCH_PAGE_SIZE;
        results = raw.map((h) => ({
          source: "curseforge",
          projectId: curseForgeProjectId(h.modId),
          title: h.title,
          description: h.description,
          iconUrl: h.iconUrl,
          downloads: h.downloads,
          pageUrl: h.pageUrl,
          cf: h,
        }));
      }
    } catch (e) {
      console.warn(`[admin] Búsqueda en ${source} fallida:`, e);
      if (token === searchToken.current) setSearchError(true);
    }
    if (token !== searchToken.current) return;
    setHits((prev) => {
      if (offset === 0) return results;
      const have = new Set(prev.map((h) => h.projectId));
      return [...prev, ...results.filter((h) => !have.has(h.projectId))];
    });
    setHasMore(full);
    setSearching(false);
  };

  useEffect(() => {
    if (!open) return;
    setSelected(null);
    if (source === "alaunchi") {
      searchToken.current++;
      setSearching(false);
      setSearchError(false);
      setHasMore(false);
      return;
    }
    setHits([]);
    runSearch(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, source, effectiveCategory, debouncedQuery, target.loader, target.minecraftVersion]);

  const shown = source === "alaunchi" ? libraryHits : hits;
  const categoryLabel = CATEGORIES.find((c) => c.id === effectiveCategory)!.label.toLowerCase();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-card border-white/10 text-foreground max-w-5xl sm:max-w-5xl w-[95vw] h-[82vh] p-0 gap-0 flex flex-col overflow-hidden">
        <DialogHeader className="px-5 pt-4 pb-3 border-b border-white/5 shrink-0">
          <DialogTitle className="text-white flex items-center gap-2">
            <Plus className="h-5 w-5 text-accent" />
            {t("Añadir contenido")}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {t("Solo se muestra contenido compatible con Minecraft {minecraftVersion}", { minecraftVersion: target.minecraftVersion })}
            {t("{value}. Lo que añadas se sube con la próxima actualización.", { value: isVanilla ? "" : ` y ${target.loader}` })}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 flex">
          {/* Search column */}
          <div className="w-[22rem] shrink-0 border-r border-white/5 flex flex-col min-h-0">
            <div className="p-3 space-y-2 shrink-0">
              {/* Where to look: the two sites, or ALaunchi's own mods. */}
              <div className="flex gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/5">
                {SOURCES.map((s) => {
                  const disabled = s === "alaunchi" && !alaunchiPossible;
                  return (
                    <button
                      key={s}
                      type="button"
                      disabled={disabled}
                      onClick={() => switchSource(s)}
                      title={disabled ? t("Los mods de ALaunchi son para Fabric, Forge o NeoForge") : SOURCE_NAME[s]}
                      className={cn(
                        "flex-1 flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold transition-colors disabled:opacity-40",
                        source === s ? "bg-white/10 text-white" : "text-gray-300 hover:bg-white/5"
                      )}
                    >
                      <SourceLogo source={s} className="h-3.5 w-3.5" />
                      {SOURCE_NAME[s]}
                    </button>
                  );
                })}
              </div>
              {source !== "alaunchi" && (
                <div className="flex gap-1 p-1 rounded-lg bg-white/[0.04] border border-white/5">
                  {CATEGORIES.map((c) => {
                    const disabled = isVanilla && c.id === "mods";
                    return (
                      <button
                        key={c.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => setCategory(c.id)}
                        title={disabled ? t("Un modpack vanilla no lleva mods") : undefined}
                        className={cn(
                          "flex-1 flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold transition-colors disabled:opacity-40",
                          category === c.id ? "bg-accent text-accent-foreground" : "text-gray-300 hover:bg-white/5"
                        )}
                      >
                        <c.icon className="h-3.5 w-3.5" />
                        {c.label}
                      </button>
                    );
                  })}
                </div>
              )}
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("Buscar {toLowerCase}...", { toLowerCase: categoryLabel })}
                  className="h-8 pl-8 text-sm bg-background/50 border-white/10"
                />
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-2 space-y-1">
              {shown.length === 0 && searching ? (
                <div className="flex justify-center py-10">
                  <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
              ) : shown.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-10 px-4">
                  {searchError
                    ? t("No se pudo buscar en {source}. Vuelve a intentarlo en un rato.", { source: SOURCE_NAME[source] })
                    : source === "alaunchi" && !debouncedQuery
                      ? t("Ningún mod de ALaunchi tiene versión para Minecraft {minecraftVersion} con {loader}.", { minecraftVersion: target.minecraftVersion, loader: target.loader })
                      : debouncedQuery
                        ? t("No hay resultados compatibles para «{debouncedQuery}».", { debouncedQuery })
                        : t("No hay resultados compatibles.")}
                </p>
              ) : (
                <>
                  {!debouncedQuery && source !== "alaunchi" && (
                    <p className="text-[10px] uppercase tracking-wide text-muted-foreground px-1.5 pt-1">{t("Más descargados")}</p>
                  )}
                  {shown.map((hit) => {
                    const inPack = present.get(hit.projectId);
                    return (
                      <button
                        key={hit.projectId}
                        type="button"
                        onClick={() => setSelected(hit)}
                        className={cn(
                          "w-full flex items-start gap-2.5 p-2 rounded-lg text-left border transition-colors",
                          selected?.projectId === hit.projectId
                            ? "bg-accent/15 border-accent/40"
                            : "bg-white/[0.03] border-transparent hover:bg-white/[0.07]"
                        )}
                      >
                        <ProjectIcon url={hit.iconUrl} title={hit.title} className="h-10 w-10" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <p className="text-sm font-semibold text-gray-100 truncate">{hit.title}</p>
                            {inPack && (
                              <span className="shrink-0 text-[9px] font-bold uppercase text-accent" title={versionLabel(inPack.versionNumber)}>
                                {t("Incluido")}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground line-clamp-2 leading-snug">{hit.description}</p>
                          {hit.downloads !== null ? (
                            <p className="text-[10px] text-muted-foreground/70 mt-0.5">
                              <Download className="inline h-2.5 w-2.5 -mt-px mr-0.5" />
                              {formatCount(hit.downloads)}
                            </p>
                          ) : hit.lib?.mod.author ? (
                            <p className="text-[10px] text-muted-foreground/70 mt-0.5 truncate">{hit.lib.mod.author}</p>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                  {hasMore && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full text-xs text-muted-foreground"
                      disabled={searching}
                      onClick={() => runSearch(hits.length)}
                    >
                      {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : t("Cargar más")}
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Detail column */}
          <div className="flex-1 min-w-0 min-h-0">
            <AnimatePresence mode="wait">
              {selected ? (
                <motion.div
                  key={`${effectiveCategory}:${selected.projectId}`}
                  initial={{ opacity: 0, x: 12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                  className="h-full"
                >
                  <ProjectDetail hit={selected} category={effectiveCategory} target={target} present={present} onAdd={onAdd} />
                </motion.div>
              ) : (
                <motion.div
                  key="empty"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="h-full flex flex-col items-center justify-center gap-2 text-muted-foreground px-8 text-center"
                >
                  <SourceLogo source={source} className="h-10 w-10 opacity-30" />
                  <p className="text-sm">{t("Elige algo de la lista para ver sus versiones y dependencias.")}</p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Versions of the selected project on its own site (ALaunchi: its one build for this pack). */
async function versionsOf(hit: BrowserHit, category: AdminContentCategory, target: PackTarget): Promise<ModrinthUpdate[]> {
  if (hit.lib) return [libraryBuildAsUpdate(hit.lib.mod, hit.lib.build)];
  if (hit.cf) return listCurseForgeVersions(hit.cf.modId, category, target.loader, target.minecraftVersion);
  return listVersions(hit.projectId, target.loader, target.minecraftVersion, category);
}

function ProjectDetail({
  hit,
  category,
  target,
  present,
  onAdd,
}: {
  hit: BrowserHit;
  category: AdminContentCategory;
  target: PackTarget;
  present: Map<string, PresentProject>;
  onAdd: (downloads: ModrinthDownload[]) => void;
}) {
  const [versions, setVersions] = useState<ModrinthUpdate[] | null>(null);
  const [versionId, setVersionId] = useState<string | null>(null);
  const [deps, setDeps] = useState<PlannedDependency[] | null>(null);
  const [withDeps, setWithDeps] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const inPack = present.get(hit.projectId);

  useEffect(() => {
    let cancelled = false;
    setVersions(null);
    versionsOf(hit, category, target).then((v) => {
      if (cancelled) return;
      setVersions(v);
      setVersionId(pickDefaultVersion(v)?.versionId ?? v[0]?.versionId ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [hit, category, target]);

  const version = versions?.find((v) => v.versionId === versionId) ?? null;
  const blocked = !!version && !isDownloadable(version);
  // Everything already in the update, plus this project itself (so a
  // dependency cycle back to it never plans to add it a second time).
  const presentIds = useMemo(() => {
    const s = new Set(present.keys());
    s.add(hit.projectId);
    return s;
  }, [present, hit.projectId]);

  useEffect(() => {
    let cancelled = false;
    setDeps(null);
    if (!version) return;
    planMissingDependencies([{ title: hit.title, version }], presentIds, target)
      .catch(() => [] as PlannedDependency[])
      .then((d) => {
        if (!cancelled) setDeps(d);
      });
    return () => {
      cancelled = true;
    };
  }, [version, presentIds, hit.title, target]);

  const sameVersion = !!inPack && !!version && inPack.versionId === version.versionId;
  const addableDeps = (deps ?? []).filter((d) => d.version);
  const unavailableDeps = (deps ?? []).filter((d) => !d.version);

  const handleAdd = async () => {
    if (!version) return;
    try {
      setBusy(t("Descargando..."));
      const main = await downloadVersion(version, category, { projectId: hit.projectId, title: hit.title, iconUrl: hit.iconUrl });
      let extra: ModrinthDownload[] = [];
      if (withDeps && addableDeps.length > 0) {
        setBusy(t("Descargando dependencias ({addableDepsCount})...", { addableDepsCount: addableDeps.length }));
        extra = await downloadDependencies(addableDeps);
      }
      onAdd([main, ...extra]);
      toast.success(
        extra.length > 0
          ? tn(extra.length, "{title} y {n} dependencia añadidos a la actualización.", "{title} y {n} dependencias añadidos a la actualización.", { title: hit.title })
          : inPack
            ? t("{title} cambiado a {versionNumber}.", { title: hit.title, versionNumber: version.versionNumber })
            : t("{title} añadido a la actualización.", { title: hit.title })
      );
    } catch (e: any) {
      toast.error(e?.message || t("No se pudo descargar."));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="relative px-6 pt-5 pb-4 border-b border-white/5 overflow-hidden shrink-0">
        <div className="pointer-events-none absolute -top-20 -right-10 h-56 w-56 rounded-full bg-accent/10 blur-3xl" />
        <div className="relative flex items-start gap-4">
          <ProjectIcon url={hit.iconUrl} title={hit.title} className="h-16 w-16 rounded-lg shadow-lg" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <h3 className="text-lg font-bold text-white leading-tight truncate">{hit.title}</h3>
              <span className="shrink-0" title={SOURCE_NAME[hit.source]}>
                <SourceLogo source={hit.source} className="h-4 w-4" />
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-1 line-clamp-3 select-text">{hit.description}</p>
            <div className="flex items-center gap-3 mt-1.5 text-[11px] text-muted-foreground/70">
              {hit.downloads !== null && (
                <span>
                  <Download className="inline h-3 w-3 -mt-px mr-1" />
                  {t("{downloads} descargas", { downloads: formatCount(hit.downloads) })}
                </span>
              )}
              {hit.lib?.mod.author && <span>{t("Por {author}", { author: hit.lib.mod.author })}</span>}
              {hit.pageUrl && (
                <a href={hit.pageUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 hover:text-white transition-colors">
                  <ExternalLink className="h-3 w-3" /> {t("Ver en {source}", { source: SOURCE_NAME[hit.source] })}
                </a>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-5">
        <section className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t("Versión")}</p>
          {versions === null ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t("Buscando versiones compatibles...")}
            </div>
          ) : versions.length === 0 ? (
            <p className="flex items-center gap-1.5 text-xs text-amber-400">
              <AlertTriangle className="h-3.5 w-3.5" />
              {t("No tiene ninguna versión para Minecraft {minecraftVersion}", { minecraftVersion: target.minecraftVersion })}
              {category === "mods" ? t(" con {loader}", { loader: target.loader }) : ""}.
            </p>
          ) : (
            <select
              value={versionId ?? ""}
              onChange={(e) => setVersionId(e.target.value)}
              className="w-full h-9 rounded-md border border-white/10 bg-background/60 px-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-accent"
            >
              {versions.map((v) => (
                <option key={v.versionId} value={v.versionId}>
                  {v.versionNumber} · {VERSION_TYPE_LABEL[v.versionType]} · {new Date(v.datePublished).toLocaleDateString()}
                  {inPack?.versionId === v.versionId ? t(" (la que tienes)") : ""}
                  {!isDownloadable(v) ? t(" (no descargable)") : ""}
                </option>
              ))}
            </select>
          )}
          {version && (
            <p className="text-[11px] text-muted-foreground font-mono truncate">
              {category}/{version.filename}
            </p>
          )}
          {blocked && (
            <p className="flex items-start gap-1.5 text-[11px] text-amber-400 leading-snug">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-px" />
              {t("Su autor no permite descargarlo fuera de CurseForge, así que no se puede publicar en el modpack.")}
            </p>
          )}
          {inPack && (
            <p className="text-[11px] text-accent">
              {t("Ya está en la actualización ({versionNumber}).", { versionNumber: versionLabel(inPack.versionNumber) }) + (!sameVersion && version ? " " + t("Al añadir esta versión se reemplaza la anterior.") : "")}
            </p>
          )}
        </section>

        {category === "mods" && version && !blocked && hit.source !== "alaunchi" && (
          <section className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
              <Link2 className="h-3 w-3" /> {t("Dependencias necesarias")}
            </p>
            {deps === null ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t("Comprobando dependencias...")}
              </div>
            ) : deps.length === 0 ? (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Check className="h-3.5 w-3.5 text-accent" />
                {hasRequiredDependencies(version)
                  ? t("Todas sus dependencias ya están en la actualización.")
                  : t("No necesita ninguna dependencia.")}
              </p>
            ) : (
              <>
                <div className="space-y-1">
                  {deps.map((d) => (
                    <div
                      key={d.projectId}
                      className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/5"
                    >
                      <ProjectIcon url={d.iconUrl} title={d.title} className="h-7 w-7" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-gray-100 truncate flex items-center gap-1.5">
                          <span className="truncate">{d.title}</span>
                          <SourceLogo source={d.projectId.startsWith("cf:") ? "curseforge" : "modrinth"} className="h-3 w-3 shrink-0" />
                        </p>
                        <p className="text-[10px] text-muted-foreground truncate">
                          {d.version
                            ? versionLabel(d.version.versionNumber)
                            : d.unavailable === "not-distributable"
                              ? t("Su autor no permite descargarlo fuera de CurseForge")
                              : t("Sin versión compatible")}
                          {d.requiredBy.some((by) => by !== hit.title) ? t(" · la necesita {join}", { join: d.requiredBy.join(", ") }) : ""}
                        </p>
                      </div>
                      {!d.version && <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />}
                    </div>
                  ))}
                </div>
                {addableDeps.length > 0 && (
                  <label className="flex items-center gap-2 text-xs text-gray-200 cursor-pointer select-none">
                    <Checkbox checked={withDeps} onCheckedChange={(v) => setWithDeps(v === true)} />
                    {tn(addableDeps.length, "Añadir también esta dependencia", "Añadir también estas {n} dependencias")}
                  </label>
                )}
                {unavailableDeps.length > 0 && (
                  <p className="text-[11px] text-amber-400 leading-snug">
                    {tn(unavailableDeps.length, "{join} no se puede añadir desde aquí: el mod podría no arrancar.", "{join} no se pueden añadir desde aquí: el mod podría no arrancar.", { join: unavailableDeps.map((d) => d.title).join(", ") })}
                  </p>
                )}
              </>
            )}
          </section>
        )}

        {hit.lib?.mod.details && (
          <section className="prose prose-sm prose-invert max-w-none prose-img:rounded-md prose-a:text-accent select-text">
            <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, [rehypeSanitize, HTML_SANITIZE_SCHEMA]]}>
              {hit.lib.mod.details}
            </ReactMarkdown>
          </section>
        )}
      </div>

      <div className="px-6 py-3 border-t border-white/5 flex items-center justify-end gap-2 shrink-0">
        <Button
          onClick={handleAdd}
          disabled={!version || blocked || sameVersion || !!busy || (category === "mods" && hit.source !== "alaunchi" && deps === null)}
          className="bg-accent hover:bg-accent/90 text-accent-foreground font-bold"
        >
          {busy ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {busy}
            </>
          ) : sameVersion ? (
            <>
              <Check className="mr-2 h-4 w-4" /> {t("Ya incluida")}
            </>
          ) : inPack ? (
            t("Cambiar a esta versión")
          ) : (
            t("Añadir a la actualización")
          )}
        </Button>
      </div>
    </div>
  );
}

export function ProjectIcon({ url, title, className }: { url: string | null | undefined; title: string; className?: string }) {
  return url ? (
    <img src={url} alt="" draggable={false} className={cn("shrink-0 rounded-md object-cover bg-black/30", className)} />
  ) : (
    <div className={cn("shrink-0 rounded-md bg-black/30 flex items-center justify-center text-xs font-bold text-muted-foreground", className)}>
      {title.charAt(0).toUpperCase()}
    </div>
  );
}

/** Modrinth's wrench-in-circle mark, drawn simply (no bundled brand asset). */
export function ModrinthGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className={className} aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 15.5 14 10m0 0 1.8-1.8a2.2 2.2 0 0 1 0 3.1L14 13.1M14 10l-1.8-1.8" />
    </svg>
  );
}
