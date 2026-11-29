import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { formatDistanceToNowStrict } from "date-fns";
import { ArrowRight, Download, Flame, Heart, Image as ImageIcon, Puzzle, RefreshCw, Sparkles, Star, Sun, ThumbsUp, Wand2 } from "lucide-react";
import { ProjectIcon } from "@/components/admin-modrinth-browser";
import { CurseForgeBrandLogo, ModrinthLogo } from "@/components/explore-ui";
import { useCustomInstances } from "@/hooks/use-custom-instances";
import { useModpacks } from "@/hooks/use-modpacks";
import { exploreList, formatCount, type ExploreHit, type ExploreListKind, type ExploreType } from "@/services/modrinth-explore";
import { cfExploreList, type CfExploreHit } from "@/services/curseforge-explore";
import { cn } from "@/lib/utils";
import { useTranslatedText } from "@/hooks/use-translated-text";
import { getProjectDetail } from "@/services/modrinth";

import { t, tn, tr, dateLocale } from "@/i18n";
/**
 * Explorar → Inicio, the page Explorar opens on. Every section says what it
 * shows and how it's ranked:
 *  - Destacados (hero): Modrinth's rising modpacks + CurseForge's featured ones.
 *  - Revelación en Modrinth / en CurseForge: modpacks released in the last two
 *    months that are taking off.
 *  - Recién actualizados: popular modpacks (50k+ downloads) with a new version,
 *    from both sites, with how long ago.
 *  - Imprescindibles para tus instancias: the most used mods for the player's
 *    own Minecraft version + loader (a chip per combination they have).
 *  - Mods del momento · Shaders imprescindibles · Resource packs en auge:
 *    list cards, each switching between the two sites.
 * Results are kept for the session, so coming back here is instant.
 */

export type HomeSource = "modrinth" | "curseforge";

/** One project, whichever site it comes from. */
interface HomeItem {
  key: string;
  source: HomeSource;
  title: string;
  description: string;
  author: string;
  iconUrl: string | null;
  /** Small image for the cards. */
  bannerUrl: string | null;
  /** Full-size image for the hero (Modrinth's is looked up when shown). */
  heroUrl: string | null;
  /** Modrinth project id (to look up its gallery originals). */
  modrinthId?: string;
  downloads: number;
  follows: number;
  updated: string | null;
  open: () => void;
}

const SOURCE_META: Record<HomeSource, { label: string; color: string; Logo: React.ComponentType<{ className?: string }> }> = {
  modrinth: { label: t("Modrinth"), color: "#1bd96a", Logo: ModrinthLogo },
  curseforge: { label: t("CurseForge"), color: "#F16436", Logo: CurseForgeBrandLogo },
};

const LOADER_LABEL: Record<string, string> = { fabric: "Fabric", forge: "Forge", neoforge: "NeoForge", quilt: "Quilt" };

// ── Session cache (a failed request is dropped, so it's retried next time) ──

const cache = new Map<string, Promise<unknown>>();
function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  let p = cache.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load();
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

type Loaded<T> = { status: "loading" } | { status: "ok"; data: T } | { status: "error"; message: string };

function useLoaded<T>(key: string | null, load: () => Promise<T>): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>({ status: "loading" });
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    setState({ status: "loading" });
    cached(key, load).then(
      (data) => !cancelled && setState({ status: "ok", data }),
      (e: any) =>
        !cancelled &&
        setState({
          status: "error",
          message: String(e?.code ?? "").includes("unauthenticated") ? t("Inicia sesión en ALaunchi para ver CurseForge.") : e?.message || t("No se pudo cargar."),
        })
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}

type Filter = { gameVersion?: string | null; loader?: string | null };

/** One list from one site, cached by its parameters. */
function useSiteList(
  source: HomeSource | null,
  type: ExploreType,
  kind: ExploreListKind | "featured",
  limit: number,
  filter?: Filter
): Loaded<ExploreHit[] | CfExploreHit[]> {
  const key = source ? `${source}:${type}:${kind}:${limit}:${filter?.gameVersion ?? ""}:${filter?.loader ?? ""}` : null;
  return useLoaded<ExploreHit[] | CfExploreHit[]>(key, () =>
    source === "curseforge" ? cfExploreList(type, kind, limit, filter) : exploreList(type, kind === "featured" ? "rising" : kind, limit, filter)
  );
}

// ── The page ────────────────────────────────────────────────────────────────

export function ExploreHome({
  onOpenModrinth,
  onOpenCurseForge,
  onSeeAll,
}: {
  onOpenModrinth: (hit: ExploreHit) => void;
  onOpenCurseForge: (hit: CfExploreHit) => void;
  /** "Ver todo": that site's tab for the type. */
  onSeeAll: (source: HomeSource, type: ExploreType) => void;
}) {
  const toItem = (source: HomeSource, h: ExploreHit | CfExploreHit): HomeItem =>
    source === "modrinth"
      ? {
          key: `mr:${(h as ExploreHit).projectId}`,
          source,
          title: h.title,
          description: h.description,
          author: h.author,
          iconUrl: h.iconUrl,
          bannerUrl: (h as ExploreHit).featuredGallery || (h as ExploreHit).gallery[0] || null,
          heroUrl: null,
          modrinthId: (h as ExploreHit).projectId,
          downloads: h.downloads,
          follows: (h as ExploreHit).follows,
          updated: (h as ExploreHit).dateModified || null,
          open: () => onOpenModrinth(h as ExploreHit),
        }
      : {
          key: `cf:${(h as CfExploreHit).modId}`,
          source,
          title: h.title,
          description: h.description,
          author: h.author,
          iconUrl: h.iconUrl,
          bannerUrl: (h as CfExploreHit).bannerThumbUrl,
          heroUrl: (h as CfExploreHit).bannerUrl,
          downloads: h.downloads,
          follows: (h as CfExploreHit).thumbsUp,
          updated: (h as CfExploreHit).updated,
          open: () => onOpenCurseForge(h as CfExploreHit),
        };
  const items = (source: HomeSource, s: Loaded<ExploreHit[] | CfExploreHit[]>): HomeItem[] =>
    s.status === "ok" ? (s.data as Array<ExploreHit | CfExploreHit>).map((h) => toItem(source, h)) : [];

  const mrRising = useSiteList("modrinth", "modpack", "rising", 12);
  // CurseForge's "rising" is its Popularity ranking (see cfExploreList).
  const cfRising = useSiteList("curseforge", "modpack", "rising", 8);
  const cfFeatured = useSiteList("curseforge", "modpack", "featured", 6);
  // More from Modrinth than shown: CurseForge may have few popular updates.
  const mrUpdated = useSiteList("modrinth", "modpack", "updated", 8);
  const cfUpdated = useSiteList("curseforge", "modpack", "updated", 4);

  // Hero: Modrinth's rising modpacks and CurseForge's featured, alternating.
  const hero = useMemo(() => {
    const a = items("modrinth", mrRising).filter((i) => i.bannerUrl || i.heroUrl).slice(0, 3);
    const b = items("curseforge", cfFeatured).filter((i) => i.bannerUrl || i.heroUrl).slice(0, 2);
    const out: Array<HomeItem & { label: string }> = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i]) out.push({ ...a[i], label: t("Revelación") });
      if (b[i]) out.push({ ...b[i], label: t("Destacado") });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mrRising, cfFeatured]);
  const heroKeys = new Set(hero.map((h) => h.key));
  const notInHero = (s: Loaded<ExploreHit[] | CfExploreHit[]>, source: HomeSource): Loaded<HomeItem[]> =>
    s.status === "ok" ? { status: "ok", data: items(source, s).filter((i) => !heroKeys.has(i.key)).slice(0, 4) } : s;

  // Recién actualizados: both sites together, most recent first.
  const updated: Loaded<HomeItem[]> = useMemo(() => {
    if (mrUpdated.status === "loading" && cfUpdated.status === "loading") return { status: "loading" };
    const all = [...items("modrinth", mrUpdated), ...items("curseforge", cfUpdated)];
    if (all.length === 0) {
      if (mrUpdated.status === "loading" || cfUpdated.status === "loading") return { status: "loading" };
      return { status: "error", message: t("No se pudieron cargar las actualizaciones.") };
    }
    all.sort((a, b) => Date.parse(b.updated ?? "") - Date.parse(a.updated ?? ""));
    return { status: "ok", data: all.slice(0, 4) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mrUpdated, cfUpdated]);

  return (
    <div className="p-4 space-y-8">
      {mrRising.status === "loading" && hero.length === 0 ? (
        <div className="h-64 rounded-md bg-white/[0.04] animate-pulse" />
      ) : (
        hero.length > 0 && <Hero items={hero} />
      )}

      <section>
        <SectionHeader
          title={t("Revelación en Modrinth")}
          subtitle={t("Modpacks estrenados hace menos de dos meses que ya están arrasando")}
          icon={Flame}
          source="modrinth"
          onSeeAll={() => onSeeAll("modrinth", "modpack")}
        />
        <PackGrid state={notInHero(mrRising, "modrinth")} empty={t("No hay estrenos destacados ahora mismo.")} />
      </section>

      <section>
        <SectionHeader
          title={t("Tendencia en CurseForge")}
          subtitle={t("Los modpacks que más se están jugando ahora mismo")}
          icon={Flame}
          source="curseforge"
          onSeeAll={() => onSeeAll("curseforge", "modpack")}
        />
        <PackGrid state={notInHero(cfRising, "curseforge")} empty={t("No hay estrenos destacados ahora mismo.")} />
      </section>

      <section>
        <SectionHeader title={t("Recién actualizados")} subtitle={t("Modpacks populares que acaban de sacar versión nueva")} icon={RefreshCw} />
        <PackGrid state={updated} empty={t("Nada actualizado estos días.")} showUpdated showSource />
      </section>

      <ForYourInstances toItem={toItem} onSeeAll={onSeeAll} />

      <div className="grid gap-4 lg:grid-cols-3">
        <ListCard type="mod" kind="rising" title={t("Mods del momento")} subtitle={t("Estrenos que están triunfando")} cfSubtitle={t("Los más populares ahora mismo")} icon={Puzzle} toItem={toItem} onSeeAll={onSeeAll} />
        <ListCard type="shader" kind="top" title={t("Shaders imprescindibles")} subtitle={t("Los más instalados de siempre")} icon={Sun} toItem={toItem} onSeeAll={onSeeAll} />
        <ListCard
          type="resourcepack"
          kind="rising"
          title={t("Resource packs en auge")}
          subtitle={t("Texturas nuevas que están gustando")}
          cfSubtitle={t("Las más populares ahora mismo")}
          icon={Wand2}
          toItem={toItem}
          onSeeAll={onSeeAll}
        />
      </div>
    </div>
  );
}

// ── Images ──────────────────────────────────────────────────────────────────

/** A cover image as a CSS background: always fills its box, whatever the
 *  image's own size (an <img> sized by Electron could paint only part of it). */
function Cover({ url, className }: { url: string; className?: string }) {
  return <div aria-hidden className={cn("bg-cover bg-center", className)} style={{ backgroundImage: `url(${JSON.stringify(url)})` }} />;
}

/** Original (full-size) gallery image of a Modrinth project: the search only
 *  gives 350px thumbnails, which blur across the hero's width. */
const originals = new Map<string, Promise<string | null>>();
function modrinthOriginal(projectId: string): Promise<string | null> {
  let p = originals.get(projectId);
  if (!p) {
    p = getProjectDetail(projectId).then((d) => {
      const g = d?.gallery.find((x) => x.featured) ?? d?.gallery[0];
      return g?.rawUrl || g?.url || null;
    });
    originals.set(projectId, p);
  }
  return p;
}

// ── Hero ────────────────────────────────────────────────────────────────────

/** How long each featured item stays before moving to the next. */
const HERO_INTERVAL_MS = 12_000;

function Hero({ items }: { items: Array<HomeItem & { label: string }> }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || items.length < 2) return;
    const t = setTimeout(() => setIndex((i) => (i + 1) % items.length), HERO_INTERVAL_MS);
    return () => clearTimeout(t);
  }, [index, paused, items.length]);
  const item = items[Math.min(index, items.length - 1)];
  const meta = SOURCE_META[item.source];
  const description = useTranslatedText(item.description);
  // Full-size images; the card thumbnail stands in until they arrive.
  const [big, setBig] = useState<Record<string, string>>({});
  useEffect(() => {
    let cancelled = false;
    for (const it of items) {
      if (!it.modrinthId || big[it.key]) continue;
      modrinthOriginal(it.modrinthId).then((url) => !cancelled && url && setBig((b) => ({ ...b, [it.key]: url })));
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);
  const heroImage = big[item.key] || item.heroUrl || item.bannerUrl!;

  return (
    <div
      className="relative h-64 rounded-md overflow-hidden bg-black/30 group"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <AnimatePresence initial={false}>
        <motion.div
          key={item.key}
          aria-hidden
          initial={{ opacity: 0, scale: 1.04 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.6, ease: "easeOut" }}
          className="absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: `url(${JSON.stringify(heroImage)})` }}
        />
      </AnimatePresence>
      <div className="absolute inset-0 bg-gradient-to-r from-background via-background/75 to-transparent" />
      <div className="absolute inset-0 bg-gradient-to-t from-background/80 via-transparent to-transparent" />

      <div className="absolute top-4 left-6 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/70">
        <Star className="h-3.5 w-3.5" /> {t("Destacados")}
      </div>

      {/* Where it's featured (Modrinth / CurseForge), top-right corner. */}
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={item.key}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3 }}
          className="absolute top-4 right-5 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide backdrop-blur-sm"
          style={{ backgroundColor: `${meta.color}26`, color: meta.color }}
        >
          <meta.Logo className="h-3 w-3" /> {item.label} · {meta.label}
        </motion.span>
      </AnimatePresence>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={item.key}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.3 }}
          className="relative h-full flex items-end gap-4 p-6 max-w-2xl"
        >
          {/* Logo, title and description open the modpack (no separate button). */}
          <button
            type="button"
            onClick={item.open}
            aria-label={t("Ver {title}", { title: item.title })}
            className="shrink-0 rounded-md transition-transform hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <ProjectIcon url={item.iconUrl} title={item.title} className="h-20 w-20 rounded-md shadow-xl ring-1 ring-white/10" />
          </button>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={item.open}
              className="group/open block w-full text-left rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <h2 className="text-2xl font-bold text-white leading-tight truncate group-hover/open:text-accent transition-colors">
                {item.title}
              </h2>
              <p className="mt-1 text-sm text-gray-200 line-clamp-2 group-hover/open:text-white transition-colors">{description}</p>
            </button>
            <Stats item={item} className="mt-3" />
          </div>
        </motion.div>
      </AnimatePresence>

      {items.length > 1 && (
        <div className="absolute bottom-4 right-5 flex items-center gap-1.5">
          {items.map((it, i) => (
            <button
              key={it.key}
              type="button"
              aria-label={t("Ver {title}", { title: it.title })}
              onClick={() => setIndex(i)}
              className={cn("h-1.5 rounded-full transition-all", i === index ? "w-6 bg-white" : "w-1.5 bg-white/40 hover:bg-white/70")}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Small pill for a count (downloads, likes) — same look everywhere on Inicio. */
const STAT_PILL = "flex items-center gap-1 shrink-0 rounded-md border border-white/10 bg-white/[0.08] px-1.5 py-0.5 text-gray-200";

/** Author (underlined) + downloads and likes in small pills. */
function Stats({ item, className }: { item: HomeItem; className?: string }) {
  const Like = item.source === "curseforge" ? ThumbsUp : Heart;
  return (
    <span className={cn("flex items-center gap-2 text-[11px] text-muted-foreground min-w-0", className)}>
      {item.author && (
        <span className="truncate mr-1">
          {tr("de {author}", { author: <span className="underline underline-offset-2 decoration-white/40 text-gray-300">{item.author}</span> })}
        </span>
      )}
      <span className={STAT_PILL}>
        <Download className="h-3 w-3" /> {formatCount(item.downloads)}
      </span>
      {item.follows > 0 && (
        <span className={STAT_PILL}>
          <Like className="h-3 w-3" /> {formatCount(item.follows)}
        </span>
      )}
    </span>
  );
}

// ── Sections ────────────────────────────────────────────────────────────────

function SectionHeader({
  title,
  subtitle,
  icon: Icon,
  source,
  onSeeAll,
  children,
}: {
  title: string;
  subtitle?: string;
  icon: React.ComponentType<{ className?: string }>;
  source?: HomeSource;
  onSeeAll?: () => void;
  children?: React.ReactNode;
}) {
  const meta = source && SOURCE_META[source];
  return (
    <div className="flex items-start gap-2.5 mb-3">
      <span className="mt-0.5 h-7 w-7 shrink-0 rounded-md bg-white/[0.06] flex items-center justify-center">
        {meta ? <meta.Logo className="h-4 w-4" /> : <Icon className="h-4 w-4 text-accent" />}
      </span>
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-white leading-tight">{title}</h3>
        {subtitle && <p className="text-[11px] text-muted-foreground truncate">{subtitle}</p>}
      </div>
      <div className="ml-auto flex items-center gap-2 shrink-0">
        {children}
        {onSeeAll && (
          <button type="button" onClick={onSeeAll} className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-white transition-colors">
            {t("Ver todo")} <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
}

function PackGrid({ state, empty, showUpdated, showSource }: { state: Loaded<HomeItem[]>; empty: string; showUpdated?: boolean; showSource?: boolean }) {
  if (state.status === "error") return <EmptyBlock className="h-24">{state.message}</EmptyBlock>;
  return (
    <div className="grid gap-3 grid-cols-2 xl:grid-cols-4">
      {state.status === "loading"
        ? Array.from({ length: 4 }, (_, i) => <div key={i} className="h-52 rounded-md bg-white/[0.04] animate-pulse" />)
        : state.data.map((item) => <PackCard key={item.key} item={item} showUpdated={showUpdated} showSource={showSource} />)}
      {state.status === "ok" && state.data.length === 0 && <EmptyBlock className="col-span-full h-24">{empty}</EmptyBlock>}
    </div>
  );
}

function PackCard({ item, showUpdated, showSource }: { item: HomeItem; showUpdated?: boolean; showSource?: boolean }) {
  const meta = SOURCE_META[item.source];
  const description = useTranslatedText(item.description);
  return (
    <button
      type="button"
      onClick={item.open}
      // items-stretch + w-full: inside a <button>, the app's styles left the
      // children content-sized — the banner (all absolute) ended up 0px wide.
      className="group w-full text-left rounded-md overflow-hidden bg-white/[0.04] hover:bg-white/[0.08] transition-colors flex flex-col items-stretch"
    >
      <div className="relative w-full h-28 shrink-0 overflow-hidden bg-black/30">
        {item.bannerUrl ? (
          <Cover url={item.bannerUrl} className="absolute inset-0 transition-transform duration-500 group-hover:scale-105" />
        ) : item.iconUrl ? (
          // No banner: the icon, blurred, as a backdrop.
          <Cover url={item.iconUrl} className="absolute inset-0 blur-2xl scale-125 opacity-60" />
        ) : (
          <div className="h-full w-full flex items-center justify-center text-muted-foreground">
            <ImageIcon className="h-6 w-6 opacity-40" />
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
        {(showUpdated || showSource) && (
          <div className="absolute top-2 left-2 right-2 flex items-center gap-1.5">
            {showSource && (
              <span className="h-6 w-6 rounded-md bg-black/55 backdrop-blur-sm flex items-center justify-center" title={meta.label}>
                <meta.Logo className="h-3.5 w-3.5" />
              </span>
            )}
            {showUpdated && item.updated && (
              <span className="ml-auto rounded-full bg-black/55 backdrop-blur-sm px-2 py-0.5 text-[10px] font-medium text-white">
                {t("Actualizado hace {distanceToNowStrict}", { distanceToNowStrict: formatDistanceToNowStrict(new Date(item.updated), { locale: dateLocale() }) })}
              </span>
            )}
          </div>
        )}
      </div>
      <div className="relative w-full px-3 pb-3 flex-1 flex flex-col">
        <ProjectIcon url={item.iconUrl} title={item.title} className="-mt-7 h-14 w-14 rounded-md shadow-lg ring-2 ring-background" />
        <p className="mt-1.5 font-semibold text-sm text-white truncate group-hover:text-accent transition-colors">{item.title}</p>
        <p className="mt-0.5 text-xs text-gray-300 line-clamp-2 flex-1">{description}</p>
        <Stats item={item} className="mt-2" />
      </div>
    </button>
  );
}

function SourceToggle({ value, onChange }: { value: HomeSource; onChange: (s: HomeSource) => void }) {
  return (
    <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-white/[0.06]">
      {(Object.keys(SOURCE_META) as HomeSource[]).map((s) => {
        const meta = SOURCE_META[s];
        return (
          <button
            key={s}
            type="button"
            aria-label={meta.label}
            title={meta.label}
            onClick={() => onChange(s)}
            className={cn("h-6 w-7 flex items-center justify-center rounded transition-colors", value === s ? "bg-white/15" : "opacity-50 hover:opacity-100")}
          >
            <meta.Logo className="h-3.5 w-3.5" />
          </button>
        );
      })}
    </div>
  );
}

/** A numbered list of projects (the list cards and Para tus instancias). */
function ItemList({ state, items, rows, columns = 1 }: { state: Loaded<unknown>; items: HomeItem[]; rows: number; columns?: number }) {
  if (state.status === "loading") {
    return (
      <div className={cn("grid grid-cols-1 gap-x-4", columns === 2 && "md:grid-cols-2")}>
        {Array.from({ length: rows * columns }, (_, i) => (
          <div key={i} className="h-12 rounded-md bg-white/[0.04] animate-pulse my-1" />
        ))}
      </div>
    );
  }
  if (state.status === "error") return <EmptyBlock className="h-40">{state.message}</EmptyBlock>;
  if (items.length === 0) return <EmptyBlock className="h-40">{t("Nada por aquí ahora mismo.")}</EmptyBlock>;
  return (
    <div className={cn("grid grid-cols-1 gap-x-4 gap-y-0.5", columns === 2 && "md:grid-cols-2 md:grid-flow-col")} style={columns === 2 ? { gridTemplateRows: `repeat(${rows}, auto)` } : undefined}>
      {items.map((item) => (
        <ItemRow key={item.key} item={item} />
      ))}
    </div>
  );
}

function ItemRow({ item }: { item: HomeItem }) {
  const description = useTranslatedText(item.description);
  return (
    <button
      type="button"
      onClick={item.open}
      className="group w-full flex items-center gap-3 rounded-md p-1.5 text-left hover:bg-white/[0.06] transition-colors"
    >
      <ProjectIcon url={item.iconUrl} title={item.title} className="h-10 w-10 rounded-md" />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-white truncate group-hover:text-accent transition-colors">{item.title}</span>
        <span className="block text-[11px] text-muted-foreground truncate">{description}</span>
      </span>
      <span className={cn(STAT_PILL, "text-[11px]")}>
        <Download className="h-3 w-3" /> {formatCount(item.downloads)}
      </span>
    </button>
  );
}

function ListCard({
  type,
  kind,
  title,
  subtitle,
  cfSubtitle,
  icon,
  toItem,
  onSeeAll,
}: {
  type: ExploreType;
  kind: ExploreListKind;
  title: string;
  subtitle: string;
  /** What CurseForge's version of the list is, when it differs. */
  cfSubtitle?: string;
  icon: React.ComponentType<{ className?: string }>;
  toItem: (source: HomeSource, h: ExploreHit | CfExploreHit) => HomeItem;
  onSeeAll: (source: HomeSource, type: ExploreType) => void;
}) {
  const [source, setSource] = useState<HomeSource>("modrinth");
  const mr = useSiteList("modrinth", type, kind, 6);
  // CurseForge only once the card is switched to it.
  const cf = useSiteList(source === "curseforge" ? "curseforge" : null, type, kind, 6);
  const state = source === "modrinth" ? mr : cf;
  const items = state.status === "ok" ? (state.data as Array<ExploreHit | CfExploreHit>).map((h) => toItem(source, h)) : [];

  return (
    <section className="min-w-0 rounded-md bg-white/[0.04] p-3 flex flex-col">
      <SectionHeader
        title={title}
        subtitle={source === "curseforge" && cfSubtitle ? cfSubtitle : subtitle}
        icon={icon}
        onSeeAll={() => onSeeAll(source, type)}
      >
        <SourceToggle value={source} onChange={setSource} />
      </SectionHeader>
      {/* Divider between the title and the list: brightest on the left, fading out. */}
      <div className="-mt-0.5 mb-2 h-px bg-gradient-to-r from-accent/50 via-white/10 to-transparent" aria-hidden />
      <div className="flex-1">
        <ItemList state={state} items={items} rows={6} />
      </div>
    </section>
  );
}

/** "Imprescindibles para tus instancias": the most used mods for the player's
 *  own Minecraft version + loader. One chip per combination they have, the
 *  most common first. Hidden without modded instances. */
function ForYourInstances({
  toItem,
  onSeeAll,
}: {
  toItem: (source: HomeSource, h: ExploreHit | CfExploreHit) => HomeItem;
  onSeeAll: (source: HomeSource, type: ExploreType) => void;
}) {
  const custom = useCustomInstances((s) => s.instances);
  const loadInstances = useCustomInstances((s) => s.loadInstances);
  const online = useModpacks((s) => s.modpacks);
  useEffect(() => {
    if (custom.length === 0) loadInstances();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const combos = useMemo(() => {
    const count = new Map<string, { gameVersion: string; loader: string; n: number }>();
    for (const p of [...custom, ...online.filter((o) => o.installed)]) {
      if (!p.loaderType || p.loaderType === "vanilla" || !p.minecraftVersion) continue;
      const k = `${p.loaderType}:${p.minecraftVersion}`;
      const c = count.get(k) ?? { gameVersion: p.minecraftVersion, loader: p.loaderType, n: 0 };
      c.n++;
      count.set(k, c);
    }
    return [...count.values()].sort((a, b) => b.n - a.n).slice(0, 4);
  }, [custom, online]);

  const [pick, setPick] = useState(0);
  const [source, setSource] = useState<HomeSource>("modrinth");
  const combo = combos[Math.min(pick, combos.length - 1)];
  const filter = combo ? { gameVersion: combo.gameVersion, loader: combo.loader } : undefined;
  const state = useSiteList(combo ? source : null, "mod", "top", 8, filter);
  if (!combo) return null;
  const items = state.status === "ok" ? (state.data as Array<ExploreHit | CfExploreHit>).map((h) => toItem(source, h)) : [];
  const label = (c: typeof combo) => `${LOADER_LABEL[c.loader] ?? c.loader} ${c.gameVersion}`;

  return (
    <section className="rounded-md bg-white/[0.04] p-3">
      <SectionHeader
        title={t("Imprescindibles para {combo}", { combo: label(combo) })}
        subtitle={tn(combo.n, "Los mods más instalados compatibles con una de tus instancias", "Los mods más instalados compatibles con {n} de tus instancias")}
        icon={Sparkles}
        onSeeAll={() => onSeeAll(source, "mod")}
      >
        {combos.length > 1 && (
          <div className="hidden md:flex items-center gap-1">
            {combos.map((c, i) => (
              <button
                key={`${c.loader}:${c.gameVersion}`}
                type="button"
                onClick={() => setPick(i)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-[11px] transition-colors",
                  i === pick ? "bg-accent/15 text-accent" : "bg-white/[0.06] text-muted-foreground hover:text-foreground"
                )}
              >
                {label(c)}
              </button>
            ))}
          </div>
        )}
        <SourceToggle value={source} onChange={setSource} />
      </SectionHeader>
      <div className="-mt-0.5 mb-2 h-px bg-gradient-to-r from-accent/50 via-white/10 to-transparent" aria-hidden />
      <ItemList state={state} items={items} rows={4} columns={2} />
    </section>
  );
}

function EmptyBlock({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("rounded-md bg-white/[0.03] flex items-center justify-center px-4 text-center text-xs text-muted-foreground", className)}>{children}</div>;
}
