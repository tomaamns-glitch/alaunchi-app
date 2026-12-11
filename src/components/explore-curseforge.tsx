import { useEffect, useMemo, useRef, useState } from "react";
import { formatDistanceToNow, format } from "date-fns";
import { ArrowDownWideNarrow, Calendar, Check, Download, ExternalLink, FileText, Gamepad2, History, Image as ImageIcon, Layers, Loader2, Tag } from "lucide-react";
import { toast, notify } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { ProjectIcon } from "@/components/admin-modrinth-browser";
import { ModrinthSummary } from "@/components/modrinth-summary";
import { ImageLightbox, listNav } from "@/components/image-lightbox";
import {
  BackButton,
  CurseForgeBrandLogo,
  ExploreCard,
  ExploreTabBar,
  FilterDivider,
  FilterSelect,
  ResetFilters,
  ResultCount,
  ResultsLayout,
  SideBlock,
  ViewToggle,
  useExploreView,
} from "@/components/explore-ui";
import { LoaderIcon } from "@/components/loader-icon";
import { LoaderChips } from "@/components/loader-chips";
import { InstallToInstanceDialog } from "@/components/install-to-instance-dialog";
import { CurseForgeQuickInstall, installCurseForgeContent, TYPE_FOLDER } from "@/components/explore-install";
import { categoryLabel } from "@/lib/content-categories";
import {
  discardCurseForgeModpack,
  installCurseForgeModpack,
  onModrinthInstallProgress,
  type ModrinthInstallProgress,
} from "@/services/electron";
import { prepareCurseForgeModpack, type CfModpackPlan } from "@/services/curseforge-modpack";
import { CurseForgeManualFilesDialog } from "@/components/curseforge-manual-files-dialog";
import { useCustomInstances } from "@/hooks/use-custom-instances";
import { iconToDataUrl, imageToDataUrl } from "@/lib/modrinth-banner";
import { formatBytes } from "@/lib/format";
import { getCurseForgeDetail, slugsOnModrinth } from "@/services/curseforge";
import {
  cfExploreCategories,
  cfExploreFiles,
  cfExploreProject,
  cfExploreSearch,
  type CfExploreFile,
  type CfExploreHit,
  type CfExploreProject,
  type CfExploreSort,
} from "@/services/curseforge-explore";
import { exploreGameVersions, formatCount, type ExploreType } from "@/services/modrinth-explore";
import { cn } from "@/lib/utils";
import { useTranslatedText } from "@/hooks/use-translated-text";

import { t, tn, tr, dateLocale, localeTag } from "@/i18n";
/**
 * The CurseForge branch of Explorar (pages/explore.tsx): modpacks, mods,
 * shaders, resource packs and data packs from CurseForge, through our Cloud
 * Function (services/curseforge-explore.ts). Mods/shaders/resource packs
 * install straight into one of your instances (required dependencies included).
 * Files whose author disabled third-party downloads are never fetched from
 * here: they link to CurseForge. Modpacks install as a private instance
 * (services/curseforge-modpack.ts); their files that only CurseForge's site may
 * serve are downloaded there by the player (CurseForgeManualFilesDialog).
 */

export type CfTab = ExploreType | "home";

const TABS: { id: CfTab; label: string }[] = [
  { id: "home", label: t("Inicio") },
  { id: "modpack", label: t("Modpacks") },
  { id: "mod", label: t("Mods") },
  { id: "shader", label: t("Shaders") },
  { id: "resourcepack", label: t("Resource packs") },
  { id: "datapack", label: t("Data packs") },
];

const SORTS: { id: CfExploreSort; label: string }[] = [
  { id: "popularity", label: t("Popularidad") },
  { id: "downloads", label: t("Más descargados") },
  { id: "updated", label: t("Actualizados") },
  { id: "newest", label: t("Más nuevos") },
];

const LOADERS = [
  { id: "any", label: t("Cualquier loader") },
  { id: "fabric", label: t("Fabric") },
  { id: "forge", label: t("Forge") },
  { id: "neoforge", label: t("NeoForge") },
  { id: "quilt", label: t("Quilt") },
];
const LOADER_LABEL: Record<string, string> = { fabric: "Fabric", forge: "Forge", neoforge: "NeoForge", quilt: "Quilt" };

const TYPE_LABEL: Record<ExploreType, string> = {
  modpack: "Modpack",
  mod: "Mod",
  shader: "Shader",
  resourcepack: t("Resource pack"),
  datapack: t("Data pack"),
};

type View = { kind: "search" } | { kind: "project"; modId: number; type: ExploreType; autoInstall?: boolean };

export function CurseForgeExplore({
  tab,
  onTab,
  query,
  onOpenInstance,
  onOpenModrinth,
}: {
  tab: ExploreType;
  onTab: (t: CfTab) => void;
  query: string;
  onOpenInstance: (id: string) => void;
  /** The same project on Modrinth (modpacks: installable there). */
  onOpenModrinth: (projectId: string, type: ExploreType) => void;
}) {
  const [stack, setStack] = useState<View[]>([{ kind: "search" }]);
  const view = stack[stack.length - 1];
  // Typing a search goes back to the results.
  useEffect(() => {
    setStack([{ kind: "search" }]);
  }, [query]);

  return view.kind === "search" ? (
    <CfSearchView tab={tab} onTab={onTab} query={query} onOpen={(h, autoInstall) => setStack((s) => [...s, { kind: "project", modId: h.modId, type: h.projectType, autoInstall }])} />
  ) : (
    <CfProjectView
      key={view.modId}
      modId={view.modId}
      type={view.type}
      autoInstall={view.autoInstall}
      onAutoInstallStarted={() => setStack((s) => s.map((v) => (v.kind === "project" ? { ...v, autoInstall: false } : v)))}
      onBack={() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s))}
      onOpenInstance={onOpenInstance}
      onOpenModrinth={onOpenModrinth}
    />
  );
}

// ─── Search ─────────────────────────────────────────────────────────────────

function CfSearchView({
  tab,
  onTab,
  query,
  onOpen,
}: {
  tab: ExploreType;
  onTab: (t: CfTab) => void;
  query: string;
  onOpen: (hit: CfExploreHit, autoInstall?: boolean) => void;
}) {
  const [view, setView] = useExploreView();
  const [sort, setSort] = useState<CfExploreSort>("popularity");
  const [gameVersion, setGameVersion] = useState("any");
  const [loader, setLoader] = useState("any");
  const [category, setCategory] = useState("any");
  const [versions, setVersions] = useState<string[]>([]);
  const [categories, setCategories] = useState<Array<{ id: number; name: string }>>([]);
  const [hits, setHits] = useState<CfExploreHit[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqId = useRef(0);

  useEffect(() => {
    exploreGameVersions().then(setVersions);
  }, []);
  useEffect(() => {
    setCategory("any");
    setCategories([]);
    let cancelled = false;
    cfExploreCategories(tab).then((c) => !cancelled && setCategories(c));
    return () => {
      cancelled = true;
    };
  }, [tab]);

  const load = async (offset: number) => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    try {
      const r = await cfExploreSearch({
        type: tab,
        query,
        sort,
        gameVersion: gameVersion === "any" ? null : gameVersion,
        loader: loader === "any" ? null : loader,
        categoryId: category === "any" ? null : Number(category),
        offset,
      });
      if (id !== reqId.current) return;
      setHits((h) => (offset === 0 ? r.hits : [...h, ...r.hits.filter((n) => !h.some((o) => o.modId === n.modId))]));
      setTotal(r.total);
    } catch (e: any) {
      if (id !== reqId.current) return;
      const code = String(e?.code ?? "");
      setError(
        code.includes("unauthenticated")
          ? t("Inicia sesión en ALaunchi para explorar CurseForge.")
          : e?.message || t("No se pudo buscar en CurseForge.")
      );
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  };
  useEffect(() => {
    setHits([]);
    setTotal(0);
    load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, query, sort, gameVersion, loader, category]);

  return (
    <div>
      <div className="sticky top-0 z-10 bg-gray-500/10 backdrop-blur-xl border-b border-white/10 px-4 pt-3 pb-2 space-y-2">
        <ExploreTabBar tabs={TABS} value={tab} onChange={onTab} indicatorClass="bg-[#F16436]" />
        <div className="flex items-center gap-2 flex-wrap">
          <FilterSelect
            icon={ArrowDownWideNarrow}
            label={t("Orden")}
            anyId={null}
            value={sort}
            onChange={(v) => setSort(v as CfExploreSort)}
            options={SORTS}
          />
          <FilterDivider />
          <FilterSelect
            icon={Gamepad2}
            label={t("Versión")}
            value={gameVersion}
            onChange={setGameVersion}
            options={[{ id: "any", label: t("Cualquier versión") }, ...versions.slice(0, 60).map((v) => ({ id: v, label: v }))]}
            accentClass="text-[#F16436]"
            activeClass="border-[#F16436]/40 bg-[#F16436]/10"
          />
          {(tab === "mod" || tab === "modpack") && (
            <FilterSelect
              icon={Layers}
              label={t("Loader")}
              value={loader}
              onChange={setLoader}
              options={LOADERS}
              optionIcon={(id) => <LoaderIcon loader={id} className="h-3.5 w-3.5" />}
              accentClass="text-[#F16436]"
            activeClass="border-[#F16436]/40 bg-[#F16436]/10"
            />
          )}
          {categories.length > 0 && (
            <FilterSelect
              icon={Tag}
              label={t("Categoría")}
              value={category}
              onChange={setCategory}
              options={[
                { id: "any", label: t("Todas las categorías") },
                ...categories
                  .map((c) => ({ id: String(c.id), label: categoryLabel(c.name) }))
                  .sort((a, b) => a.label.localeCompare(b.label, localeTag())),
              ]}
              accentClass="text-[#F16436]"
            activeClass="border-[#F16436]/40 bg-[#F16436]/10"
            />
          )}
          {(gameVersion !== "any" || loader !== "any" || category !== "any") && (
            <ResetFilters
              onReset={() => {
                setGameVersion("any");
                setLoader("any");
                setCategory("any");
              }}
            />
          )}
          <div className="ml-auto flex items-center gap-2">
            {total > 0 && <ResultCount total={formatCount(total)} />}
            <ViewToggle value={view} onChange={setView} />
          </div>
        </div>
      </div>

      {error ? (
        <p className="p-8 text-center text-sm text-red-400">{error}</p>
      ) : hits.length === 0 && loading ? (
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("Buscando…")}
        </div>
      ) : hits.length === 0 ? (
        <p className="p-8 text-center text-sm text-muted-foreground">{t("Nada coincide con esa búsqueda.")}</p>
      ) : (
        <div className="p-4">
          <ResultsLayout view={view}>
            {hits.map((h) => (
              <CfHitCard key={h.modId} hit={h} onOpen={() => onOpen(h)} onInstallModpack={() => onOpen(h, true)} />
            ))}
          </ResultsLayout>
          {hits.length < total && (
            <div className="flex justify-center pt-4">
              <Button variant="ghost" size="sm" disabled={loading} onClick={() => load(hits.length)} className="gap-1.5">
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {t("Cargar más")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function CfHitCard({ hit, onOpen, onInstallModpack }: { hit: CfExploreHit; onOpen: () => void; onInstallModpack: () => void }) {
  const description = useTranslatedText(hit.description);
  const [view] = useExploreView();
  const [install, setInstall] = useState<"loading" | "open" | null>(null);
  const isModpack = hit.projectType === "modpack";
  return (
    <>
    <ExploreCard
      view={view}
      onOpen={onOpen}
      onInstall={isModpack ? onInstallModpack : TYPE_FOLDER[hit.projectType] ? () => setInstall("loading") : undefined}
      installBusy={install === "loading"}
      iconUrl={hit.iconUrl}
      title={hit.title}
      titleHoverClass="group-hover:text-[#F16436]"
      description={description}
      loaders={hit.loaders}
      downloads={hit.downloads}
      downloadsIconClass="text-[#F16436]"
      author={hit.author ? tr("de {author}", { author: <span className="text-gray-300 underline decoration-[#F16436]/60 underline-offset-2">{hit.author}</span> }) : undefined}
    />
    {install && <CurseForgeQuickInstall hit={hit} onReady={() => setInstall("open")} onClose={() => setInstall(null)} />}
    </>
  );
}

// ─── Project ────────────────────────────────────────────────────────────────

type Section = "summary" | "versions" | "images";
const SECTIONS: { id: Section; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "summary", label: t("Resumen"), icon: FileText },
  { id: "versions", label: t("Versiones"), icon: History },
  { id: "images", label: t("Imágenes"), icon: ImageIcon },
];

export function CfProjectView({
  modId,
  type,
  autoInstall,
  onAutoInstallStarted,
  onBack,
  onOpenInstance,
  onOpenModrinth,
}: {
  modId: number;
  type: ExploreType;
  autoInstall?: boolean;
  onAutoInstallStarted?: () => void;
  onBack: () => void;
  onOpenInstance: (id: string) => void;
  onOpenModrinth: (projectId: string, type: ExploreType) => void;
}) {
  const [project, setProject] = useState<CfExploreProject | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    cfExploreProject(modId, type)
      .then((p) => !cancelled && setProject(p))
      .catch((e) => !cancelled && setError(e?.message || t("No se pudo cargar el proyecto.")));
    return () => {
      cancelled = true;
    };
  }, [modId, type]);

  if (error) {
    return (
      <div className="p-6">
        <BackButton onBack={onBack} />
        <p className="mt-6 text-center text-sm text-red-400">{error}</p>
      </div>
    );
  }
  if (!project) {
    return (
      <div className="flex items-center justify-center py-24 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("Cargando…")}
      </div>
    );
  }
  return <CfProjectPage project={project} autoInstall={autoInstall} onAutoInstallStarted={onAutoInstallStarted} onBack={onBack} onOpenInstance={onOpenInstance} onOpenModrinth={onOpenModrinth} />;
}

function CfProjectPage({
  project,
  autoInstall,
  onAutoInstallStarted,
  onBack,
  onOpenInstance,
  onOpenModrinth,
}: {
  project: CfExploreProject;
  autoInstall?: boolean;
  onAutoInstallStarted?: () => void;
  onBack: () => void;
  onOpenInstance: (id: string) => void;
  onOpenModrinth: (projectId: string, type: ExploreType) => void;
}) {
  const isMod = project.projectType === "mod";
  const isModpack = project.projectType === "modpack";
  const folder = TYPE_FOLDER[project.projectType];
  const [section, setSection] = useState<Section>("summary");
  const [actionsEl, setActionsEl] = useState<HTMLDivElement | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; title?: string } | null>(null);
  const description = useTranslatedText(project.description);

  // The same project on Modrinth (by slug): modpacks install from there.
  const [modrinthId, setModrinthId] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    slugsOnModrinth([project.slug]).then((m) => !cancelled && setModrinthId(m.get(project.slug.toLowerCase()) ?? null));
    return () => {
      cancelled = true;
    };
  }, [project.slug]);

  // Files, filtered on the server by Minecraft version + loader.
  const [mcFilter, setMcFilter] = useState("");
  const [loaderFilter, setLoaderFilter] = useState("");
  const [files, setFiles] = useState<CfExploreFile[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    setFiles(null);
    cfExploreFiles(project.modId, { gameVersion: mcFilter || null, loader: loaderFilter || null }).then((f) => !cancelled && setFiles(f));
    return () => {
      cancelled = true;
    };
  }, [project.modId, mcFilter, loaderFilter]);
  const loaderOptions = useMemo(
    () => (mcFilter ? project.loadersByGameVersion[mcFilter] ?? [] : project.loaders).slice().sort(),
    [project, mcFilter]
  );
  useEffect(() => {
    if (loaderFilter && !loaderOptions.includes(loaderFilter)) setLoaderFilter("");
  }, [loaderOptions, loaderFilter]);
  // The chosen file stays chosen while the filters change (it's kept whole).
  const [chosen, setChosen] = useState<CfExploreFile | null>(null);

  // Instalar (top right) opens the list of instances (as in the Modrinth branch).
  const [installOpen, setInstallOpen] = useState(false);

  const openOnCurseForge = () => project.pageUrl && window.open(project.pageUrl, "_blank");

  // ── Modpacks: installed as a private instance (services/curseforge-modpack.ts) ──
  const loadInstances = useCustomInstances((st) => st.loadInstances);
  const [packBusy, setPackBusy] = useState(false);
  const [packProgress, setPackProgress] = useState<ModrinthInstallProgress | null>(null);
  const packFileRef = useRef<number | null>(null);
  useEffect(
    () =>
      onModrinthInstallProgress((p) => {
        if (packFileRef.current !== null && p.versionId === `cf:${packFileRef.current}`) setPackProgress(p);
      }),
    []
  );
  // Files only downloadable from CurseForge's site: the dialog waits for them.
  const [manual, setManual] = useState<{ plan: CfModpackPlan; file: CfExploreFile } | null>(null);
  const cleanError = (e: any, fallback: string) => e?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") || fallback;

  const finishModpack = async (plan: CfModpackPlan, file: CfExploreFile, found: number[], useAlternative: number[] = []) => {
    setManual(null);
    setPackBusy(true);
    packFileRef.current = file.fileId;
    try {
      const banner = project.gallery[0];
      const [iconDataUrl, bannerDataUrl] = await Promise.all([
        project.iconUrl ? iconToDataUrl(project.iconUrl) : Promise.resolve(undefined),
        banner ? imageToDataUrl(banner.rawUrl || banner.url) : Promise.resolve(null),
      ]);
      const foundSet = new Set(found);
      const localFiles = plan.manual.filter((f) => foundSet.has(f.fileId)).map((f) => ({ fileId: f.fileId, path: f.path, sha1: f.sha1 }));
      // Another version from Modrinth, where the player chose it: same folder, Modrinth's file.
      const altSet = new Set(useAlternative);
      const altDownloads = plan.manual
        .filter((f) => !foundSet.has(f.fileId) && altSet.has(f.fileId) && f.alternative)
        .map((f) => ({ path: `${f.path.split("/")[0]}/${f.alternative!.filename}`, url: f.alternative!.url, sha1: f.alternative!.sha1 }));
      const left = plan.manual.filter((f) => !foundSet.has(f.fileId) && !(altSet.has(f.fileId) && f.alternative)).map((f) => f.title);
      const meta = await installCurseForgeModpack({
        token: plan.manifest.token,
        name: project.title,
        iconDataUrl,
        bannerDataUrl,
        modId: project.modId,
        fileId: file.fileId,
        versionName: file.name,
        files: [...plan.downloads, ...altDownloads],
        localFiles,
      });
      await loadInstances();
      toast.success(t("{title} instalado como instancia privada.", { title: project.title }), {
        action: { label: t("Abrir"), onClick: () => onOpenInstance(meta.id) },
      });
      const notInstalled = [...left, ...plan.skipped];
      if (notInstalled.length > 0) {
        toast.warning(
          tn(
            notInstalled.length,
            "No se instaló {n} archivo del modpack: {list}. Puede que no arranque sin él.",
            "No se instalaron {n} archivos del modpack: {list}. Puede que no arranque sin ellos.",
            { list: notInstalled.slice(0, 8).join(", ") + (notInstalled.length > 8 ? "…" : "") }
          ),
          { duration: 15000 }
        );
      }
    } catch (e: any) {
      await discardCurseForgeModpack(plan.manifest.token).catch(() => {});
      toast.error(cleanError(e, t("No se pudo instalar el modpack.")));
    } finally {
      setPackBusy(false);
      setPackProgress(null);
      packFileRef.current = null;
    }
  };

  const installModpack = async () => {
    setPackBusy(true);
    setPackProgress(null);
    try {
      const all = chosen ? [chosen] : await cfExploreFiles(project.modId);
      const file = chosen ?? all.find((f) => f.versionType === "release") ?? all[0];
      if (!file) throw new Error(t("Este modpack no tiene archivos para instalar."));
      if (!file.url) {
        toast.error(t("El autor de {title} no permite descargarlo fuera de CurseForge.", { title: project.title }), {
          action: project.pageUrl ? { label: t("Abrir en CurseForge"), onClick: openOnCurseForge } : undefined,
        });
        return;
      }
      packFileRef.current = file.fileId;
      const plan = await prepareCurseForgeModpack({ url: file.url, sha1: file.sha1, fileId: file.fileId });
      if (plan.manual.length > 0) {
        setManual({ plan, file });
        return;
      }
      await finishModpack(plan, file, []);
    } catch (e: any) {
      toast.error(cleanError(e, t("No se pudo instalar el modpack.")));
    } finally {
      setPackBusy(false);
    }
  };

  // Arrived from a card's "Instalar": start right away.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoInstall || !isModpack || autoStarted.current) return;
    autoStarted.current = true;
    onAutoInstallStarted?.();
    void installModpack();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoInstall]);

  const packStage = (p: ModrinthInstallProgress | null) => {
    if (!p) return t("Preparando…");
    if (p.stage === "pack") return t("Descargando el modpack{value}", { value: p.total ? ` · ${formatBytes(p.done)} / ${formatBytes(p.total)}` : "" });
    if (p.stage === "files") return t("Descargando archivos · {done} / {total}", { done: p.done, total: p.total }) + (p.current ? ` · ${p.current}` : "");
    return t("Aplicando configuración…");
  };

  const gallery = project.gallery;
  const header = gallery[0];

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="relative shrink-0 overflow-hidden border-b border-white/10">
        {header && (
          <div className="absolute inset-0 opacity-25">
            <img src={header.url} alt="" className="w-full h-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-r from-background via-background/80 to-background/30" />
          </div>
        )}
        <div className="relative px-5 py-4 flex items-start gap-4">
          <BackButton onBack={onBack} />
          <ProjectIcon url={project.iconUrl} title={project.title} className="h-20 w-20 rounded-md shadow-xl" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-bold text-white leading-tight truncate">{project.title}</h2>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-gray-200">{TYPE_LABEL[project.projectType]}</span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#F16436]/15 text-[#F16436] flex items-center gap-1">
                <CurseForgeBrandLogo className="h-3 w-3" /> {t("CurseForge")}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground flex-wrap">
              <span>{t("{downloads} descargas", { downloads: formatCount(project.downloads) })}</span>
              {project.thumbsUp > 0 && <span>{t("· {thumbsUp} me gusta", { thumbsUp: formatCount(project.thumbsUp) })}</span>}
              {project.updated && <span>{t("· actualizado hace {distanceToNow}", { distanceToNow: formatDistanceToNow(new Date(project.updated), { locale: dateLocale() }) })}</span>}
            </div>
            <p className="mt-1.5 text-sm text-gray-200 select-text">{description}</p>
            <div className="mt-2 flex items-center gap-1.5 flex-wrap">
              {project.categories.map((c) => (
                <span key={c} className="text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-gray-200">
                  {c}
                </span>
              ))}
              {project.loaders.length > 0 && (
                <>
                  {project.categories.length > 0 && <span className="mx-0.5 h-3.5 w-px bg-white/15" aria-hidden />}
                  <span className="flex items-center gap-1.5 flex-wrap text-[10px] text-gray-200">
                    <LoaderChips loaders={project.loaders} max={8} />
                  </span>
                </>
              )}
            </div>
          </div>
          {/* Top right: Instalar (mods, shaders, resource packs) or where to get it otherwise. */}
          <div className="shrink-0 flex items-center gap-2">
            {isModpack ? (
              <>
                {modrinthId && (
                  <Button variant="outline" onClick={() => onOpenModrinth(modrinthId, "modpack")} className="h-10 gap-2 border-white/15 bg-white/[0.04]" disabled={packBusy}>
                    {t("Ver en Modrinth")}
                  </Button>
                )}
                <Button onClick={installModpack} disabled={packBusy || !!manual} className="h-10 px-5 gap-2 bg-accent hover:bg-accent/90 text-accent-foreground font-bold shadow-lg">
                  {packBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  {t("Instalar")}
                </Button>
              </>
            ) : folder ? (
              <Button onClick={() => setInstallOpen(true)} className="h-10 px-5 gap-2 bg-accent hover:bg-accent/90 text-accent-foreground font-bold shadow-lg">
                <Download className="h-4 w-4" />
                {t("Instalar")}
              </Button>
            ) : (
              project.pageUrl && (
                <Button variant="outline" onClick={openOnCurseForge} className="h-10 gap-2 border-white/15 bg-white/[0.04]" title={t("Los data packs se instalan dentro de cada mundo.")}>
                  <ExternalLink className="h-4 w-4" /> {t("Descárgalo en CurseForge")}
                </Button>
              )
            )}
          </div>
        </div>
        {isModpack && (packBusy || chosen) && (
          <div className="relative px-5 pb-3 -mt-1">
            {packBusy ? (
              <>
                <p className="text-[11px] text-muted-foreground truncate">{packStage(packProgress)}</p>
                <div className="mt-1 h-1 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-accent transition-[width] duration-300"
                    style={{ width: `${packProgress && packProgress.total > 0 ? Math.round((packProgress.done / packProgress.total) * 100) : 0}%` }}
                  />
                </div>
              </>
            ) : (
              chosen && <p className="text-[11px] text-muted-foreground">{t("Se instalará {name}.", { name: chosen.name })}</p>
            )}
          </div>
        )}
        <CurseForgeManualFilesDialog
          open={!!manual}
          token={manual?.plan.manifest.token ?? null}
          files={manual?.plan.manual ?? []}
          onCancel={() => {
            if (manual) void discardCurseForgeModpack(manual.plan.manifest.token);
            setManual(null);
          }}
          onInstall={(found, useAlternative) => {
            if (manual) void finishModpack(manual.plan, manual.file, found, useAlternative);
          }}
        />
      </div>

      <div className="px-5 py-2.5 shrink-0 flex items-center gap-2 border-b border-white/5">
        <div className="flex items-center gap-1 p-1 rounded-md bg-white/[0.07]">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-colors",
                section === id ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-white"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
        <div ref={setActionsEl} className="ml-auto flex items-center gap-2" />
      </div>

      {section === "versions" && (
        <div className="px-5 py-2.5 shrink-0 flex items-center gap-2 border-b border-white/5">
          <FilterSelect
            icon={Gamepad2}
            label={t("Versión")}
            value={mcFilter || "any"}
            onChange={(v) => setMcFilter(v === "any" ? "" : v)}
            options={[{ id: "any", label: t("Todas las versiones de Minecraft") }, ...project.gameVersions.map((v) => ({ id: v, label: t("Minecraft {v}", { v }) }))]}
          />
          {(isMod || isModpack) && loaderOptions.length > 0 && (
            <FilterSelect
              icon={Layers}
              label={t("Loader")}
              optionIcon={(id) => <LoaderIcon loader={id} className="h-3.5 w-3.5" />}
              value={loaderFilter || "any"}
              onChange={(v) => setLoaderFilter(v === "any" ? "" : v)}
              options={[{ id: "any", label: t("Cualquier loader") }, ...loaderOptions.map((l) => ({ id: l, label: LOADER_LABEL[l] ?? l }))]}
            />
          )}
          {files && (
            <span className="ml-auto text-[11px] text-muted-foreground">
              {files.length >= 50 ? t("Los 50 más recientes") : tn(files.length, "{n} archivo", "{n} archivos")}
            </span>
          )}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-4">
        {section === "summary" && (
          <div className="flex gap-6">
            <div className="min-w-0 flex-1">
              <ModrinthSummary
                projectId={String(project.modId)}
                load={(id) => getCurseForgeDetail(Number(id))}
                sourceName={t("CurseForge")}
                onOpenImage={setLightboxImage}
                actionsEl={actionsEl}
                showGallery={false}
              />
            </div>
            <aside className="hidden md:block w-60 shrink-0 space-y-4 text-xs pt-4">
              {project.authors.length > 0 && (
                <SideBlock title={t("Autores")}>
                  {project.authors.map((a) =>
                    a.url ? (
                      <a key={a.name} href={a.url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-gray-100 hover:text-[#F16436]">
                        <ExternalLink className="h-3 w-3" /> <span className="underline decoration-[#F16436]/60 underline-offset-2">{a.name}</span>
                      </a>
                    ) : (
                      <p key={a.name} className="text-gray-100 underline decoration-[#F16436]/60 underline-offset-2">
                        {a.name}
                      </p>
                    )
                  )}
                </SideBlock>
              )}
              <SideBlock title={t("Detalles")}>
                {project.created && (
                  <p className="flex items-center gap-1.5 text-muted-foreground">
                    <Calendar className="h-3 w-3" /> {t("Publicado el {value}", { value: format(new Date(project.created), "d MMM yyyy", { locale: dateLocale() }) })}
                  </p>
                )}
                {project.gameVersions.length > 0 && (
                  <p className="text-muted-foreground">
                    {t("Minecraft {value}", { value: project.gameVersions[project.gameVersions.length - 1] })}
                    {project.gameVersions.length > 1 ? ` – ${project.gameVersions[0]}` : ""}
                  </p>
                )}
                {!project.allowDistribution && <p className="text-amber-400">{t("Solo se puede descargar desde CurseForge.")}</p>}
              </SideBlock>
              {project.links.length > 0 && (
                <SideBlock title={t("Enlaces")}>
                  {project.links.map((l) => (
                    <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-muted-foreground hover:text-[#F16436]">
                      <ExternalLink className="h-3 w-3" /> {l.label}
                    </a>
                  ))}
                </SideBlock>
              )}
            </aside>
          </div>
        )}

        {section === "versions" && (
          <section className="space-y-1.5 pt-4">
            {files === null ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t("Cargando archivos...")}
              </div>
            ) : files.length === 0 ? (
              <p className="text-xs text-muted-foreground py-8 text-center">{t("Ningún archivo coincide con esos filtros.")}</p>
            ) : (
              <>
                {folder && (
                  <p className="text-[11px] text-muted-foreground pb-1">
                    {t("Elige un archivo para instalar ese en concreto; sin elegir, se instala el último compatible con la instancia.")}
                  </p>
                )}
                {files.map((f) => {
                  const selected = f.fileId === chosen?.fileId;
                  return (
                    <button
                      key={f.fileId}
                      type="button"
                      disabled={!folder}
                      onClick={() => setChosen(selected ? null : f)}
                      className={cn(
                        "w-full flex items-center gap-3 px-3 py-2 rounded-md border text-left transition-colors disabled:cursor-default",
                        selected ? "bg-accent/15 border-accent/50" : "bg-gray-500/10 border-transparent hover:bg-white/[0.08] disabled:hover:bg-gray-500/10"
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-medium text-white truncate">{f.name}</span>
                          {f.versionType !== "release" && (
                            <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] text-gray-200 shrink-0">{f.versionType}</span>
                          )}
                          {!f.url && <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300 shrink-0">{t("solo en CurseForge")}</span>}
                        </span>
                        <span className="mt-0.5 flex items-center gap-1.5 min-w-0 text-[11px] text-muted-foreground">
                          <LoaderChips loaders={f.loaders} max={6} />
                          <span className="truncate">
                            {t("{value}hace {distanceToNow} · {downloads} descargas", { value: f.gameVersions.length ? `Minecraft ${f.gameVersions.slice(0, 4).join(", ")}${f.gameVersions.length > 4 ? "…" : ""} · ` : "", distanceToNow: formatDistanceToNow(new Date(f.datePublished), { locale: dateLocale() }), downloads: formatCount(f.downloads) })}
                          </span>
                        </span>
                      </span>
                      {selected && <Check className="h-4 w-4 text-accent shrink-0" />}
                    </button>
                  );
                })}
              </>
            )}
          </section>
        )}

        {section === "images" &&
          (gallery.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
              <ImageIcon className="h-6 w-6" />
              <p className="text-sm">{t("Este proyecto no tiene imágenes en CurseForge.")}</p>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-4">
              {gallery.map((image) => (
                <button type="button" key={image.rawUrl} onClick={() => setLightboxImage({ src: image.rawUrl, title: image.title })} className="block">
                  <img
                    src={image.url}
                    alt={image.title || ""}
                    loading="lazy"
                    className="w-full aspect-video object-cover rounded-md border border-white/10 hover:border-white/30 transition-colors"
                  />
                </button>
              ))}
            </div>
          ))}
      </div>

      {folder && !isModpack && (
        <InstallToInstanceDialog
          open={installOpen}
          onOpenChange={setInstallOpen}
          title={project.title}
          iconUrl={project.iconUrl}
          isMod={isMod}
          loaders={chosen ? chosen.loaders : project.loaders}
          gameVersions={chosen ? chosen.gameVersions : project.gameVersions}
          blocked={chosen && !chosen.url ? t("El autor no permite descargar este archivo fuera de CurseForge.") : null}
          note={
            chosen ? (
              <>
                {t("Archivo {name}", { name: chosen.name })}
                <button type="button" onClick={() => setChosen(null)} className="ml-2 text-accent hover:underline">
                  {t("Quitar")}
                </button>
              </>
            ) : (
              t("Se instala el último archivo compatible con cada instancia.")
            )
          }
          onInstall={(inst) => installCurseForgeContent(project, inst, chosen, modrinthId)}
        />
      )}
      <ImageLightbox
        image={lightboxImage}
        nav={listNav(
          gallery.map((g) => ({ src: g.rawUrl, title: g.title })),
          lightboxImage,
          setLightboxImage
        )}
        onClose={() => setLightboxImage(null)}
      />
    </div>
  );
}
