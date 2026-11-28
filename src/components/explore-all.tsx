import { useEffect, useRef, useState } from "react";
import { Download, Heart, Loader2, ThumbsUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProjectIcon } from "@/components/admin-modrinth-browser";
import { CurseForgeBrandLogo, ExploreTabBar, FilterSelect, ModrinthLogo } from "@/components/explore-ui";
import { exploreGameVersions, exploreSearch, formatCount, type ExploreHit, type ExploreType } from "@/services/modrinth-explore";
import { cfExploreSearch, type CfExploreHit } from "@/services/curseforge-explore";
import { cn } from "@/lib/utils";
import { useTranslatedText } from "@/hooks/use-translated-text";

import { t } from "@/i18n";
/**
 * Explorar → "Todo": every tab searches Modrinth and CurseForge at once and
 * shows both in one list. Each page asks both sites in parallel and
 * interleaves them (by downloads when that's the sort); a project published on
 * both under the same slug shows once, from Modrinth, marked as on both.
 * If CurseForge fails (no session…), Modrinth's results still show.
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
}: {
  tab: ExploreType;
  onTab: (t: AllTab) => void;
  query: string;
  onOpenModrinth: (hit: ExploreHit) => void;
  onOpenCurseForge: (hit: CfExploreHit) => void;
}) {
  const [sort, setSort] = useState<AllSort>("downloads");
  const [gameVersion, setGameVersion] = useState("any");
  const [loader, setLoader] = useState("any");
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

  const load = async (fresh: boolean) => {
    const id = ++reqId.current;
    setLoading(true);
    setError(null);
    if (fresh) {
      seen.current = new Map();
      setCfError(null);
    }
    const mrFrom = fresh ? { offset: 0, total: Infinity } : mrState;
    const cfFrom = fresh ? { offset: 0, total: Infinity } : cfState;
    const common = {
      type: tab,
      query,
      gameVersion: gameVersion === "any" ? null : gameVersion,
      loader: loader === "any" ? null : loader,
      offset: 0,
    };
    const [mr, cf] = await Promise.allSettled([
      mrFrom && mrFrom.offset < mrFrom.total
        ? exploreSearch({ ...common, sort: sort === "relevance" && !query ? "downloads" : sort, category: null, offset: mrFrom.offset })
        : Promise.resolve(null),
      cfFrom && cfFrom.offset < cfFrom.total
        ? cfExploreSearch({ ...common, sort: sort === "relevance" ? "popularity" : sort, categoryId: null, offset: cfFrom.offset })
        : Promise.resolve(null),
    ]);
    if (id !== reqId.current) return;

    const mrHits = mr.status === "fulfilled" && mr.value ? mr.value.hits : [];
    const cfHits = cf.status === "fulfilled" && cf.value ? cf.value.hits : [];
    if (mr.status === "fulfilled") {
      if (mr.value && mrFrom) setMrState({ offset: mrFrom.offset + mr.value.hits.length, total: mr.value.total });
    } else if (fresh) setMrState(null);
    if (cf.status === "fulfilled") {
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
  }, [tab, query, sort, gameVersion, loader]);

  const total = (mrState?.total ?? 0) + (cfState?.total ?? 0);
  const more = (!!mrState && mrState.offset < mrState.total) || (!!cfState && cfState.offset < cfState.total);

  return (
    <div>
      <div className="sticky top-0 z-10 bg-gray-500/10 backdrop-blur-xl border-b border-white/10 px-4 pt-3 pb-2 space-y-2">
        <ExploreTabBar tabs={TABS} value={tab} onChange={onTab} />
        <div className="flex items-center gap-2 flex-wrap">
          <FilterSelect value={sort} onChange={(v) => setSort(v as AllSort)} options={SORTS} />
          <FilterSelect
            value={gameVersion}
            onChange={setGameVersion}
            options={[{ id: "any", label: t("Cualquier versión") }, ...versions.slice(0, 60).map((v) => ({ id: v, label: v }))]}
          />
          {(tab === "mod" || tab === "modpack") && <FilterSelect value={loader} onChange={setLoader} options={LOADERS} />}
          <span className="ml-auto flex items-center gap-3 text-[11px] text-muted-foreground">
            {mrState && mrState.total > 0 && (
              <span className="flex items-center gap-1">
                <ModrinthLogo className="h-3 w-3" /> {formatCount(mrState.total)}
              </span>
            )}
            {cfState && cfState.total > 0 && (
              <span className="flex items-center gap-1">
                <CurseForgeBrandLogo className="h-3 w-3" /> {formatCount(cfState.total)}
              </span>
            )}
            {total > 0 && <span>{t("{total} resultados", { total: formatCount(total) })}</span>}
          </span>
        </div>
      </div>

      {cfError && !error && <p className="mx-4 mt-3 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-300">{cfError}</p>}

      {error ? (
        <p className="p-8 text-center text-sm text-red-400">{error}</p>
      ) : hits.length === 0 && loading ? (
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("Buscando en Modrinth y CurseForge…")}
        </div>
      ) : hits.length === 0 ? (
        <p className="p-8 text-center text-sm text-muted-foreground">{t("Nada coincide con esa búsqueda.")}</p>
      ) : (
        <div className="p-4">
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
            {hits.map((h) => (
              <AllHitCard key={h.key} item={h} onOpen={() => (h.source === "modrinth" ? onOpenModrinth(h.hit) : onOpenCurseForge(h.hit))} />
            ))}
          </div>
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

function AllHitCard({ item, onOpen }: { item: AllHit; onOpen: () => void }) {
  const h = item.hit;
  const isMr = item.source === "modrinth";
  const likes = isMr ? (h as ExploreHit).follows : (h as CfExploreHit).thumbsUp;
  const Like = isMr ? Heart : ThumbsUp;
  const description = useTranslatedText(h.description);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => e.key === "Enter" && onOpen()}
      className="group relative flex gap-3 rounded-md bg-white/[0.04] p-3 text-left hover:bg-white/[0.08] transition-colors cursor-pointer"
    >
      <ProjectIcon url={h.iconUrl} title={h.title} className="h-16 w-16 rounded-md shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <p className="font-semibold text-sm text-white truncate group-hover:text-accent transition-colors">{h.title}</p>
          {/* Where it comes from (both marks when it's on both sites). */}
          <span
            className="ml-auto flex items-center gap-1 shrink-0"
            title={isMr ? (item.alsoOnCurseForge ? t("En Modrinth y CurseForge") : t("Modrinth")) : t("CurseForge")}
          >
            {isMr && <ModrinthLogo className="h-3.5 w-3.5" />}
            {(!isMr || item.alsoOnCurseForge) && <CurseForgeBrandLogo className="h-3.5 w-3.5" />}
          </span>
        </div>
        {h.author && <p className="text-[11px] text-muted-foreground truncate">{t("de {author}", { author: h.author })}</p>}
        <p className="mt-1 text-xs text-gray-300 line-clamp-2">{description}</p>
        <div className="mt-1.5 flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1">
            <Download className="h-3 w-3" /> {formatCount(h.downloads)}
          </span>
          {likes > 0 && (
            <span className="flex items-center gap-1">
              <Like className="h-3 w-3" /> {formatCount(likes)}
            </span>
          )}
          {h.loaders.length > 0 && <span className="truncate">{h.loaders.map((l) => LOADER_LABEL[l] ?? l).join(", ")}</span>}
        </div>
      </div>
    </div>
  );
}
