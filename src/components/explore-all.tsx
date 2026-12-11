import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownWideNarrow, Download, Gamepad2, Layers, Loader2, Tag } from "lucide-react";
import { categoryIcon, mergeSiteCategories, type MergedCategory } from "@/lib/content-categories";
import { LoaderIcon } from "@/components/loader-icon";
import { CurseForgeQuickInstall, ModrinthQuickInstall, TYPE_FOLDER } from "@/components/explore-install";
import { Button } from "@/components/ui/button";
import { ProjectIcon } from "@/components/admin-modrinth-browser";
import {
  CurseForgeBrandLogo,
  ExploreCard,
  ExploreTabBar,
  FilterDivider,
  FilterSelect,
  ModrinthLogo,
  ResetFilters,
  ResultCount,
  ResultsLayout,
  ViewToggle,
  useExploreView,
} from "@/components/explore-ui";
import { exploreCategories, exploreGameVersions, exploreSearch, formatCount, type ExploreHit, type ExploreType } from "@/services/modrinth-explore";
import { cfExploreCategories, cfExploreSearch, type CfExploreHit } from "@/services/curseforge-explore";
import { cn } from "@/lib/utils";
import { useTranslatedText } from "@/hooks/use-translated-text";
import { ALaunchiModCard, filterAlaunchiMods, useAlaunchiMods } from "@/components/explore-alaunchi";
import { ALaunchiLogo } from "@/components/source-logos";

import { localeTag, t, tr } from "@/i18n";
/**
 * Explorar → "Todo": every tab searches Modrinth and CurseForge at once and
 * shows both in one list. Each page asks both sites in parallel and
 * interleaves them (by downloads when that's the sort); a project published on
 * both under the same slug shows once, from Modrinth, marked as on both.
 * If CurseForge fails (no session…), Modrinth's results still show.
 * In Mods, ALaunchi's own mods (few, already in memory) go first, filtered by
 * the same search, version and loader; a category filter leaves them out.
 */

export type AllTab = ExploreType | "home";

const TABS: { id: AllTab; label: string }[] = [
  { id: "home", label: t("Inicio") },
  { id: "modpack", label: t("Modpacks") },
  { id: "mod", label: t("Mods") },
  { id: "shader", label: t("Shaders") },
  { id: "resourcepack", label: t("Resource packs") },
  { id: "datapack", label: t("Data packs") },
];

type AllSort = "relevance" | "downloads" | "updated" | "newest";
const SORTS: { id: AllSort; label: string }[] = [
  { id: "relevance", label: t("Relevancia") },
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

type AllHit =
  | { source: "modrinth"; key: string; slug: string; downloads: number; alsoOnCurseForge: boolean; hit: ExploreHit }
  | { source: "curseforge"; key: string; slug: string; downloads: number; hit: CfExploreHit };

/** Alternates the two lists (or merges them by downloads), skipping CurseForge
 *  projects already shown from Modrinth under the same slug. */
function merge(mr: ExploreHit[], cf: CfExploreHit[], byDownloads: boolean, seenSlugs: Map<string, AllHit>): AllHit[] {
  const a: AllHit[] = mr.map((h) => ({ source: "modrinth", key: `mr:${h.projectId}`, slug: h.slug.toLowerCase(), downloads: h.downloads, alsoOnCurseForge: false, hit: h }));
  const b: AllHit[] = cf.map((h) => ({ source: "curseforge", key: `cf:${h.modId}`, slug: h.slug.toLowerCase(), downloads: h.downloads, hit: h }));
  for (const x of a) if (!seenSlugs.has(x.slug)) seenSlugs.set(x.slug, x);
  const out: AllHit[] = [];
  const pushCf = (x: AllHit) => {
    const twin = seenSlugs.get(x.slug);
    if (twin && twin.source === "modrinth") {
      twin.alsoOnCurseForge = true;
      return;
    }
    if (twin) return; // same CurseForge project again (a page shifted)
    seenSlugs.set(x.slug, x);
    out.push(x);
  };
  if (byDownloads) {
    out.push(...a);
    b.forEach(pushCf);
    return out.sort((x, y) => y.downloads - x.downloads);
  }
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i]) out.push(a[i]);
    if (b[i]) pushCf(b[i]);
  }
  return out;
}

export function AllSearchView({
  tab,
  onTab,
  query,
  onOpenModrinth,
  onOpenCurseForge,
  onOpenALaunchi,
}: {
  tab: ExploreType;
  onTab: (t: AllTab) => void;
  query: string;
  onOpenModrinth: (hit: ExploreHit, autoInstall?: boolean) => void;
  onOpenCurseForge: (hit: CfExploreHit, autoInstall?: boolean) => void;
  onOpenALaunchi: (modId: string) => void;
}) {
  const [sort, setSort] = useState<AllSort>("downloads");
  const [view, setView] = useExploreView();
  const [gameVersion, setGameVersion] = useState("any");
  const [loader, setLoader] = useState("any");
  const [category, setCategory] = useState("any");
  // Both sites' categories joined (same meaning → one entry that filters each site by its own).
  const [categories, setCategories] = useState<MergedCategory[]>([]);
  const [versions, setVersions] = useState<string[]>([]);
  const [hits, setHits] = useState<AllHit[]>([]);
  // Per site: how many fetched, how many there are (null = that site failed).
  const [mrState, setMrState] = useState<{ offset: number; total: number } | null>({ offset: 0, total: 0 });
  const [cfState, setCfState] = useState<{ offset: number; total: number } | null>({ offset: 0, total: 0 });
  const [cfError, setCfError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const reqId = useRef(0);
  const seen = useRef(new Map<string, AllHit>());

  useEffect(() => {
    exploreGameVersions().then(setVersions);
  }, []);
  useEffect(() => {
    setSort(query ? "relevance" : "downloads");
  }, [query]);
  useEffect(() => {
    let cancelled = false;
    setCategory("any");
    setCategories([]);
    Promise.all([exploreCategories(tab), cfExploreCategories(tab).catch(() => [])]).then(([mr, cf]) => {
      if (!cancelled) setCategories(mergeSiteCategories(mr, cf, localeTag()));
    });
    return () => {
      cancelled = true;
    };
  }, [tab]);

  const load = async (fresh: boolean) => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    if (fresh) {
      seen.current = new Map();
      setCfError(null);
    }
    // A category only one site has: the other isn't asked (as if it had nothing).
    const cat = category === "any" ? null : categories.find((c) => c.key === category) ?? null;
    const mrOn = !cat || cat.modrinth !== null;
    const cfOn = !cat || cat.curseForgeId !== null;
    const mrFrom = !mrOn ? null : fresh ? { offset: 0, total: Infinity } : mrState;
    const cfFrom = !cfOn ? null : fresh ? { offset: 0, total: Infinity } : cfState;
    const common = {
      type: tab,
      query,
      gameVersion: gameVersion === "any" ? null : gameVersion,
      loader: loader === "any" ? null : loader,
      offset: 0,
    };
    const [mr, cf] = await Promise.allSettled([
      mrFrom && mrFrom.offset < mrFrom.total
        ? exploreSearch({ ...common, sort: sort === "relevance" && !query ? "downloads" : sort, category: cat?.modrinth ?? null, offset: mrFrom.offset })
        : Promise.resolve(null),
      cfFrom && cfFrom.offset < cfFrom.total
        ? cfExploreSearch({ ...common, sort: sort === "relevance" ? "popularity" : sort, categoryId: cat?.curseForgeId ?? null, offset: cfFrom.offset })
        : Promise.resolve(null),
    ]);
    if (id !== reqId.current) return;

    const mrHits = mr.status === "fulfilled" && mr.value ? mr.value.hits : [];
    const cfHits = cf.status === "fulfilled" && cf.value ? cf.value.hits : [];
    if (!mrOn) setMrState({ offset: 0, total: 0 });
    else if (mr.status === "fulfilled") {
      if (mr.value && mrFrom) setMrState({ offset: mrFrom.offset + mr.value.hits.length, total: mr.value.total });
    } else if (fresh) setMrState(null);
    if (!cfOn) setCfState({ offset: 0, total: 0 });
    else if (cf.status === "fulfilled") {
      if (cf.value && cfFrom) setCfState({ offset: cfFrom.offset + cf.value.hits.length, total: cf.value.total });
    } else {
      setCfState(null);
      const e: any = cf.reason;
      setCfError(String(e?.code ?? "").includes("unauthenticated") ? t("Inicia sesión en ALaunchi para ver también CurseForge.") : t("CurseForge no responde ahora mismo; solo se muestra Modrinth."));
    }
    if (mr.status === "rejected" && cf.status === "rejected") setError(t("No se pudo buscar en ninguna de las dos bibliotecas."));

    const merged = merge(mrHits, cfHits, sort === "downloads", seen.current);
    setHits((h) => (fresh ? merged : [...h, ...merged]));
    setLoading(false);
  };
  useEffect(() => {
    setHits([]);
    load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, query, sort, gameVersion, loader, category]);

  const alaunchiMods = useAlaunchiMods(true);
  const alaunchiHits = useMemo(
    () =>
      tab !== "mod" || category !== "any"
        ? []
        : filterAlaunchiMods(alaunchiMods ?? [], {
            query,
            gameVersion: gameVersion === "any" ? null : gameVersion,
            loader: loader === "any" ? null : loader,
          }),
    [alaunchiMods, tab, category, query, gameVersion, loader]
  );

  const total = (mrState?.total ?? 0) + (cfState?.total ?? 0) + alaunchiHits.length;
  const more = (!!mrState && mrState.offset < mrState.total) || (!!cfState && cfState.offset < cfState.total);

  return (
    <div>
      <div className="sticky top-0 z-10 bg-gray-500/10 backdrop-blur-xl border-b border-white/10 px-4 pt-3 pb-2 space-y-2">
        <ExploreTabBar tabs={TABS} value={tab} onChange={onTab} />
        <div className="flex items-center gap-2 flex-wrap">
          <FilterSelect icon={ArrowDownWideNarrow} label={t("Orden")} anyId={null} value={sort} onChange={(v) => setSort(v as AllSort)} options={SORTS} />
          <FilterDivider />
          <FilterSelect
            icon={Gamepad2}
            label={t("Versión")}
            value={gameVersion}
            onChange={setGameVersion}
            options={[{ id: "any", label: t("Cualquier versión") }, ...versions.slice(0, 60).map((v) => ({ id: v, label: v }))]}
          />
          {(tab === "mod" || tab === "modpack") && (
            <FilterSelect
              icon={Layers}
              label={t("Loader")}
              value={loader}
              onChange={setLoader}
              options={LOADERS}
              optionIcon={(id) => <LoaderIcon loader={id} className="h-3.5 w-3.5" />}
            />
          )}
          {categories.length > 0 && (
            <FilterSelect
              icon={Tag}
              label={t("Categoría")}
              value={category}
              onChange={setCategory}
              options={[{ id: "any", label: t("Todas las categorías") }, ...categories.map((c) => ({ id: c.key, label: c.label }))]}
              optionIcon={(id) => {
                const Icon = categoryIcon(id);
                return <Icon className="h-3.5 w-3.5 text-accent" />;
              }}
              // Which site has it, when only one does.
              optionSuffix={(id) => {
                const c = categories.find((x) => x.key === id);
                if (c?.modrinth === null) return <CurseForgeBrandLogo className="h-2.5 w-2.5" />;
                if (c?.curseForgeId === null) return <ModrinthLogo className="h-2.5 w-2.5" />;
                return null;
              }}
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
            {total > 0 && (
              <ResultCount total={formatCount(total)}>
              {/* How many from each site, before the total. */}
              {mrState && mrState.total > 0 && (
                <span className="flex items-center gap-1 tabular-nums">
                  <ModrinthLogo className="h-3 w-3" /> {formatCount(mrState.total)}
                </span>
              )}
              {cfState && cfState.total > 0 && (
                <span className="flex items-center gap-1 tabular-nums">
                  <CurseForgeBrandLogo className="h-3 w-3" /> {formatCount(cfState.total)}
                </span>
              )}
              {alaunchiHits.length > 0 && (
                <span className="flex items-center gap-1 tabular-nums">
                  <ALaunchiLogo className="h-3 w-3" /> {alaunchiHits.length}
                </span>
              )}
              <span className="h-3.5 w-px bg-white/15" aria-hidden />
            </ResultCount>
            )}
            <ViewToggle value={view} onChange={setView} />
          </div>
        </div>
      </div>

      {cfError && !error && <p className="mx-4 mt-3 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-300">{cfError}</p>}

      {error ? (
        <p className="p-8 text-center text-sm text-red-400">{error}</p>
      ) : hits.length === 0 && alaunchiHits.length === 0 && loading ? (
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("Buscando en Modrinth y CurseForge…")}
        </div>
      ) : hits.length === 0 && alaunchiHits.length === 0 ? (
        <p className="p-8 text-center text-sm text-muted-foreground">{t("Nada coincide con esa búsqueda.")}</p>
      ) : (
        <div className="p-4">
          <ResultsLayout view={view}>
            {alaunchiHits.map((mod) => (
              <ALaunchiModCard key={`lib:${mod.id}`} mod={mod} onOpen={() => onOpenALaunchi(mod.id)} />
            ))}
            {hits.map((h) => (
              <AllHitCard
                key={h.key}
                item={h}
                onOpen={() => (h.source === "modrinth" ? onOpenModrinth(h.hit) : onOpenCurseForge(h.hit))}
                onInstallModpack={() => (h.source === "modrinth" ? onOpenModrinth(h.hit, true) : onOpenCurseForge(h.hit, true))}
              />
            ))}
          </ResultsLayout>
          {more && (
            <div className="flex justify-center pt-4">
              <Button variant="ghost" size="sm" disabled={loading} onClick={() => load(false)} className="gap-1.5">
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {t("Cargar más")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AllHitCard({ item, onOpen, onInstallModpack }: { item: AllHit; onOpen: () => void; onInstallModpack: () => void }) {
  const h = item.hit;
  const isMr = item.source === "modrinth";
  const description = useTranslatedText(h.description);
  const [view] = useExploreView();
  const [install, setInstall] = useState<"loading" | "open" | null>(null);
  const isModpack = h.projectType === "modpack";
  return (
    <>
    <ExploreCard
      view={view}
      onOpen={onOpen}
      onInstall={isModpack ? onInstallModpack : TYPE_FOLDER[h.projectType] ? () => setInstall(isMr ? "open" : "loading") : undefined}
      installBusy={install === "loading"}
      iconUrl={h.iconUrl}
      title={h.title}
      description={description}
      loaders={h.loaders}
      downloads={h.downloads}
      author={h.author ? tr("de {author}", { author: <span className="text-gray-300 underline decoration-accent/60 underline-offset-2">{h.author}</span> }) : undefined}
      badge={
        // Where it comes from (both marks when it's on both sites).
        <span className="flex items-center gap-1" title={isMr ? (item.alsoOnCurseForge ? t("En Modrinth y CurseForge") : t("Modrinth")) : t("CurseForge")}>
          {isMr && <ModrinthLogo className="h-3.5 w-3.5" />}
          {(!isMr || item.alsoOnCurseForge) && <CurseForgeBrandLogo className="h-3.5 w-3.5" />}
        </span>
      }
    />
    {install &&
      (item.source === "modrinth" ? (
        <ModrinthQuickInstall hit={item.hit} onClose={() => setInstall(null)} />
      ) : (
        <CurseForgeQuickInstall hit={item.hit} onReady={() => setInstall("open")} onClose={() => setInstall(null)} />
      ))}
    </>
  );
}
