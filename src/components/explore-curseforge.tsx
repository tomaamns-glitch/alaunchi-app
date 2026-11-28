import { useEffect, useMemo, useRef, useState } from "react";
import { formatDistanceToNow, format } from "date-fns";
import { Calendar, Check, Download, ExternalLink, FileText, History, Image as ImageIcon, Loader2, ThumbsUp } from "lucide-react";
import { toast, notify } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ProjectIcon } from "@/components/admin-modrinth-browser";
import { ModrinthSummary } from "@/components/modrinth-summary";
import { ImageLightbox, listNav } from "@/components/image-lightbox";
import { BackButton, CurseForgeBrandLogo, ExploreTabBar, FilterSelect, SideBlock } from "@/components/explore-ui";
import { useCustomInstances } from "@/hooks/use-custom-instances";
import { useModpacks } from "@/hooks/use-modpacks";
import { downloadInstanceFile, listInstanceFiles } from "@/services/electron";
import { identifyModrinthFiles } from "@/services/modrinth";
import { getCurseForgeDetail, slugsOnModrinth } from "@/services/curseforge";
import {
  cfExploreCategories,
  cfExploreFiles,
  cfExploreProject,
  cfExploreSearch,
  cfLatestFileFor,
  type CfExploreFile,
  type CfExploreHit,
  type CfExploreProject,
  type CfExploreSort,
} from "@/services/curseforge-explore";
import { exploreGameVersions, formatCount, type ExploreType } from "@/services/modrinth-explore";
import type { Modpack } from "@/services/github";
import { cn } from "@/lib/utils";
import { useTranslatedText } from "@/hooks/use-translated-text";

import { t, tn, dateLocale } from "@/i18n";
/**
 * The CurseForge branch of Explorar (pages/explore.tsx): modpacks, mods,
 * shaders, resource packs and data packs from CurseForge, through our Cloud
 * Function (services/curseforge-explore.ts). Mods/shaders/resource packs
 * install straight into one of your instances (required dependencies included).
 * Files whose author disabled third-party downloads are never fetched from
 * here: they link to CurseForge. CurseForge modpacks can't be installed as an
 * instance yet — if the same project is on Modrinth, it opens there.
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

const TYPE_FOLDER: Partial<Record<ExploreType, string>> = { mod: "mods", shader: "shaderpacks", resourcepack: "resourcepacks" };

type View = { kind: "search" } | { kind: "project"; modId: number; type: ExploreType };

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
    <CfSearchView tab={tab} onTab={onTab} query={query} onOpen={(h) => setStack((s) => [...s, { kind: "project", modId: h.modId, type: h.projectType }])} />
  ) : (
    <CfProjectView
      key={view.modId}
      modId={view.modId}
      type={view.type}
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
  onOpen: (hit: CfExploreHit) => void;
}) {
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
          <FilterSelect value={sort} onChange={(v) => setSort(v as CfExploreSort)} options={SORTS} />
          <FilterSelect
            value={gameVersion}
            onChange={setGameVersion}
            options={[{ id: "any", label: t("Cualquier versión") }, ...versions.slice(0, 60).map((v) => ({ id: v, label: v }))]}
          />
          {(tab === "mod" || tab === "modpack") && <FilterSelect value={loader} onChange={setLoader} options={LOADERS} />}
          {categories.length > 0 && (
            <FilterSelect
              value={category}
              onChange={setCategory}
              options={[{ id: "any", label: t("Todas las categorías") }, ...categories.map((c) => ({ id: String(c.id), label: c.name }))]}
            />
          )}
          {total > 0 && <span className="ml-auto text-[11px] text-muted-foreground">{t("{total} resultados", { total: formatCount(total) })}</span>}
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
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
            {hits.map((h) => (
              <CfHitCard key={h.modId} hit={h} onOpen={() => onOpen(h)} />
            ))}
          </div>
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

function CfHitCard({ hit, onOpen }: { hit: CfExploreHit; onOpen: () => void }) {
  const description = useTranslatedText(hit.description);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
      className="group flex gap-3 rounded-md bg-white/[0.04] p-3 text-left hover:bg-white/[0.08] transition-colors cursor-pointer"
    >
      <ProjectIcon url={hit.iconUrl} title={hit.title} className="h-16 w-16 rounded-md shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-sm text-white truncate group-hover:text-[#F16436] transition-colors">{hit.title}</p>
        {hit.author && <p className="text-[11px] text-muted-foreground truncate">{t("de {author}", { author: hit.author })}</p>}
        <p className="mt-1 text-xs text-gray-300 line-clamp-2">{description}</p>
        <div className="mt-1.5 flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1">
            <Download className="h-3 w-3" /> {formatCount(hit.downloads)}
          </span>
          {hit.thumbsUp > 0 && (
            <span className="flex items-center gap-1">
              <ThumbsUp className="h-3 w-3" /> {formatCount(hit.thumbsUp)}
            </span>
          )}
          {hit.loaders.length > 0 && <span className="truncate">{hit.loaders.map((l) => LOADER_LABEL[l] ?? l).join(", ")}</span>}
        </div>
      </div>
    </div>
  );
}

// ─── Project ────────────────────────────────────────────────────────────────

type Section = "summary" | "versions" | "images";
const SECTIONS: { id: Section; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "summary", label: t("Resumen"), icon: FileText },
  { id: "versions", label: t("Versiones"), icon: History },
  { id: "images", label: t("Imágenes"), icon: ImageIcon },
];

const fileNameOf = (p: string) => (p.split("/").pop() ?? p).replace(/\.disabled$/i, "").toLowerCase();

export function CfProjectView({
  modId,
  type,
  onBack,
  onOpenInstance,
  onOpenModrinth,
}: {
  modId: number;
  type: ExploreType;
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
  return <CfProjectPage project={project} onBack={onBack} onOpenInstance={onOpenInstance} onOpenModrinth={onOpenModrinth} />;
}

function CfProjectPage({
  project,
  onBack,
  onOpenModrinth,
}: {
  project: CfExploreProject;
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

  // Instances it could go into (as in the Modrinth branch).
  const custom = useCustomInstances((s) => s.instances);
  const loadInstances = useCustomInstances((s) => s.loadInstances);
  const online = useModpacks((s) => s.modpacks);
  useEffect(() => {
    if (custom.length === 0) loadInstances();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const candidates = useMemo(() => {
    if (!folder) return [];
    const loaders = chosen ? chosen.loaders : project.loaders;
    const games = chosen ? chosen.gameVersions : project.gameVersions;
    const all: Modpack[] = [...custom, ...online.filter((p) => p.installed && !p.lockContent)];
    return all.filter((p) => {
      if (isMod && (!p.loaderType || p.loaderType === "vanilla" || (loaders.length > 0 && !loaders.includes(p.loaderType)))) return false;
      return games.length === 0 || games.includes(p.minecraftVersion);
    });
  }, [custom, online, project, chosen, isMod, folder]);
  const [target, setTarget] = useState("");
  useEffect(() => {
    if (!candidates.some((c) => c.id === target)) setTarget(candidates[0]?.id ?? "");
  }, [candidates, target]);
  const [busy, setBusy] = useState(false);

  const openOnCurseForge = () => project.pageUrl && window.open(project.pageUrl, "_blank");

  const install = async () => {
    const inst = candidates.find((c) => c.id === target);
    if (!inst || !folder) return;
    setBusy(true);
    try {
      const loader = isMod ? inst.loaderType : null;
      const main = chosen ?? (await cfLatestFileFor(project.modId, inst.minecraftVersion, loader));
      if (!main) throw new Error((loader ? t("No hay ningún archivo para Minecraft {minecraftVersion} con {loader}.", { minecraftVersion: inst.minecraftVersion, loader: LOADER_LABEL[loader] ?? loader }) : t("No hay ningún archivo para Minecraft {minecraftVersion}.", { minecraftVersion: inst.minecraftVersion })));
      if (!main.url) {
        toast.error(t("El autor de {title} no permite descargarlo fuera de CurseForge.", { title: project.title }), {
          action: project.pageUrl ? { label: t("Abrir en CurseForge"), onClick: openOnCurseForge } : undefined,
        });
        return;
      }
      const existing = await listInstanceFiles(inst.id);
      const names = new Set(existing.filter((f) => f.path.startsWith(`${folder}/`)).map((f) => fileNameOf(f.path)));
      // Already there: same file name, or the same project installed from Modrinth.
      let present = names.has(main.fileName.toLowerCase());
      if (!present && modrinthId) {
        const matches = await identifyModrinthFiles(existing.map((f) => ({ path: f.path, sha1: f.sha1 })));
        present = [...matches.values()].some((m) => m.projectId === modrinthId);
      }
      if (present) {
        notify.info(t("{title} ya está instalado en {name}.", { title: project.title, name: inst.name }));
        return;
      }
      await downloadInstanceFile(inst.id, `${folder}/${main.fileName}`, main.url, main.sha1 || undefined);
      names.add(main.fileName.toLowerCase());

      let deps = 0;
      const blocked: string[] = [];
      if (isMod) {
        for (const depId of main.requiredModIds) {
          const df = await cfLatestFileFor(depId, inst.minecraftVersion, loader);
          if (!df || names.has(df.fileName.toLowerCase())) continue;
          if (!df.url) {
            blocked.push(df.fileName);
            continue;
          }
          await downloadInstanceFile(inst.id, `mods/${df.fileName}`, df.url, df.sha1 || undefined);
          names.add(df.fileName.toLowerCase());
          deps++;
        }
      }
      notify.success((deps ? tn(deps, "{title} instalado en {name} (+{n} dependencia).", "{title} instalado en {name} (+{n} dependencias).", { title: project.title, name: inst.name }) : t("{title} instalado en {name}.", { title: project.title, name: inst.name })));
      if (blocked.length) {
        toast.warning(tn(blocked.length, "Falta {n} dependencia que solo se puede bajar desde CurseForge: {list}.", "Faltan {n} dependencias que solo se pueden bajar desde CurseForge: {list}.", { list: blocked.join(", ") }));
      }
    } catch (e: any) {
      toast.error(e?.message || t("No se pudo instalar."));
    } finally {
      setBusy(false);
    }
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
              {project.authors.slice(0, 3).map((a, i) => (
                <span key={a.name}>
                  {i === 0 ? "de " : ", "}
                  {a.url ? (
                    <a href={a.url} target="_blank" rel="noreferrer" className="hover:text-[#F16436] hover:underline">
                      {a.name}
                    </a>
                  ) : (
                    a.name
                  )}
                </span>
              ))}
              <span>{t("· {downloads} descargas", { downloads: formatCount(project.downloads) })}</span>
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
                <span className="text-[10px] text-muted-foreground">{project.loaders.map((l) => LOADER_LABEL[l] ?? l).join(" · ")}</span>
              )}
            </div>
          </div>
        </div>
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
            value={mcFilter || "any"}
            onChange={(v) => setMcFilter(v === "any" ? "" : v)}
            options={[{ id: "any", label: t("Todas las versiones de Minecraft") }, ...project.gameVersions.map((v) => ({ id: v, label: t("Minecraft {v}", { v }) }))]}
          />
          {(isMod || isModpack) && loaderOptions.length > 0 && (
            <FilterSelect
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
            <aside className="hidden lg:block w-60 shrink-0 space-y-4 text-xs pt-4">
              {project.authors.length > 0 && (
                <SideBlock title={t("Autores")}>
                  {project.authors.map((a) =>
                    a.url ? (
                      <a key={a.name} href={a.url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-gray-100 hover:text-[#F16436]">
                        <ExternalLink className="h-3 w-3" /> {a.name}
                      </a>
                    ) : (
                      <p key={a.name} className="text-gray-100">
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
                        <span className="block text-[11px] text-muted-foreground mt-0.5 truncate">
                          {f.loaders.map((l) => LOADER_LABEL[l] ?? l).join(", ")}
                          {f.loaders.length ? " · " : ""}
                          {t("{value}hace {distanceToNow} · {downloads} descargas", { value: f.gameVersions.length ? `Minecraft ${f.gameVersions.slice(0, 4).join(", ")}${f.gameVersions.length > 4 ? "…" : ""} · ` : "", distanceToNow: formatDistanceToNow(new Date(f.datePublished), { locale: dateLocale() }), downloads: formatCount(f.downloads) })}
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

      {/* Install bar. */}
      <div className="px-5 py-3 border-t border-white/5 flex items-center gap-3 shrink-0">
        {isModpack ? (
          <>
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">
              {modrinthId
                ? t("Los modpacks de CurseForge aún no se instalan desde aquí, pero este también está en Modrinth.")
                : t("Los modpacks de CurseForge aún no se instalan desde aquí. Puedes bajarlo en CurseForge e importarlo con Nueva instancia → Importar de CurseForge.")}
            </p>
            {project.pageUrl && (
              <Button variant="outline" onClick={openOnCurseForge} className="gap-1.5 border-white/10">
                <ExternalLink className="h-4 w-4" /> {t("Abrir en CurseForge")}
              </Button>
            )}
            {modrinthId && (
              <Button onClick={() => onOpenModrinth(modrinthId, "modpack")} className="bg-accent hover:bg-accent/90 text-accent-foreground font-bold">
                {t("Ver en Modrinth")}
              </Button>
            )}
          </>
        ) : !folder ? (
          <p className="text-xs text-muted-foreground">
            {t("Los data packs se instalan dentro de cada mundo.")}
            {project.pageUrl && (
              <a href={project.pageUrl} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                {t("Descárgalo en CurseForge")}
              </a>
            )}
            .
          </p>
        ) : (
          <>
            <p className="min-w-0 flex-1 text-xs text-muted-foreground truncate">
              {chosen && !chosen.url
                ? t("El autor no permite descargar este archivo fuera de CurseForge.")
                : candidates.length === 0
                  ? isMod
                    ? t("Ninguna de tus instancias tiene un loader y una versión compatibles.")
                    : t("Ninguna de tus instancias tiene una versión compatible.")
                  : chosen
                    ? t("Archivo {name}", { name: chosen.name })
                    : t("Se instala el último archivo compatible")}
              {chosen && (
                <button type="button" onClick={() => setChosen(null)} className="ml-2 text-accent hover:underline">
                  {t("Quitar")}
                </button>
              )}
            </p>
            {candidates.length > 0 && (
              <>
                <Select value={target} onValueChange={setTarget}>
                  <SelectTrigger className="h-9 w-56 border-transparent bg-white/[0.06] text-xs focus:ring-0">
                    <SelectValue placeholder={t("Elige una instancia")} />
                  </SelectTrigger>
                  <SelectContent className="max-h-72">
                    {candidates.map((c) => (
                      <SelectItem key={c.id} value={c.id} className="text-xs">
                        {c.name} · {c.minecraftVersion}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  onClick={install}
                  disabled={busy || !target || (!!chosen && !chosen.url)}
                  className="bg-accent hover:bg-accent/90 text-accent-foreground font-bold"
                >
                  {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
                  {busy ? t("Instalando...") : t("Instalar")}
                </Button>
              </>
            )}
          </>
        )}
      </div>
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
