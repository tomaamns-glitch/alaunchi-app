import { CalendarPlus, Download, ExternalLink, Heart, History, Info, LayoutGrid, Search, ShieldCheck, UserRound, X, type LucideIcon } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { categoryIcon, categoryLabel, projectCategoryKeys } from "@/lib/content-categories";
import type { ModrinthSort } from "@/services/modrinth";
import { localeTag, t } from "@/i18n";

const SORT_OPTIONS: { id: ModrinthSort; label: string; icon: LucideIcon }[] = [
  { id: "downloads", label: "Más descargas", icon: Download },
  { id: "follows", label: "Más me gusta", icon: Heart },
  { id: "relevance", label: "Relevancia", icon: Search },
  { id: "newest", label: "Más reciente", icon: CalendarPlus },
  { id: "updated", label: "Recién actualizados", icon: History },
];

const LOADER_LABEL: Record<string, string> = { fabric: "Fabric", forge: "Forge", neoforge: "NeoForge", quilt: "Quilt" };

export interface ContentSearchFiltersProps {
  sort: ModrinthSort;
  onSortChange: (sort: ModrinthSort) => void;
  /** Modrinth genre tags for the active content type (already sorted for display). */
  categories: string[];
  category: string | null;
  onCategoryChange: (category: string | null) => void;
}

function OptionButton({
  active,
  icon: Icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`w-full h-8 flex items-center gap-2.5 px-2.5 rounded-md text-[13px] text-left border transition-colors ${
        active
          ? "bg-accent/15 text-accent border-accent/30 font-semibold"
          : "border-transparent text-muted-foreground hover:bg-white/5 hover:text-white"
      }`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <p className="px-2.5 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70">{children}</p>;
}

/** Sort and category lists for the content search; the manager puts them in their own card
 *  to the left of the results. */
export function ContentSearchSidebar({ sort, onSortChange, categories, category, onCategoryChange }: ContentSearchFiltersProps) {
  return (
    <aside className="flex flex-col gap-4">
      <div>
        <SectionTitle>{t("Ordenar por")}</SectionTitle>
        <div className="flex flex-col gap-0.5">
          {SORT_OPTIONS.map((o) => (
            <OptionButton key={o.id} active={sort === o.id} icon={o.icon} label={t(o.label)} onClick={() => onSortChange(o.id)} />
          ))}
        </div>
      </div>
      {categories.length > 0 && (
        <div>
          <SectionTitle>{t("Categorías")}</SectionTitle>
          <div className="flex flex-col gap-0.5">
            <OptionButton active={category === null} icon={LayoutGrid} label={t("Todas")} onClick={() => onCategoryChange(null)} />
            {categories.map((c) => (
              <OptionButton
                key={c}
                active={category === c}
                icon={categoryIcon(c)}
                label={categoryLabel(c)}
                onClick={() => onCategoryChange(category === c ? null : c)}
              />
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}

/** The same filters as two dropdowns, for when there's no room for the sidebar. */
export function ContentSearchCompactFilters({ sort, onSortChange, categories, category, onCategoryChange }: ContentSearchFiltersProps) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <Select value={sort} onValueChange={(v) => onSortChange(v as ModrinthSort)}>
        <SelectTrigger className="h-8 w-[190px] bg-card/50 border-white/10 text-xs" aria-label={t("Ordenar por")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {SORT_OPTIONS.map((o) => (
            <SelectItem key={o.id} value={o.id}>
              <span className="flex items-center gap-2">
                <o.icon className="h-3.5 w-3.5" />
                {t(o.label)}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {categories.length > 0 && (
        <Select value={category ?? "__all"} onValueChange={(v) => onCategoryChange(v === "__all" ? null : v)}>
          <SelectTrigger className="h-8 w-[210px] bg-card/50 border-white/10 text-xs" aria-label={t("Categorías")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-80">
            <SelectItem value="__all">
              <span className="flex items-center gap-2">
                <LayoutGrid className="h-3.5 w-3.5" />
                {t("Todas las categorías")}
              </span>
            </SelectItem>
            {categories.map((c) => {
              const Icon = categoryIcon(c);
              return (
                <SelectItem key={c} value={c}>
                  <span className="flex items-center gap-2">
                    <Icon className="h-3.5 w-3.5" />
                    {categoryLabel(c)}
                  </span>
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

const compactDownloads = new Intl.NumberFormat(localeTag(), { notation: "compact", maximumFractionDigits: 1 });

export interface ModInfoProps {
  downloads: number;
  /** The project's tags (Modrinth tags or CurseForge names). */
  categories: string[];
  /** Who publishes it (null while unknown). */
  author?: string | null;
  /** Its CurseForge page, for projects that come from there. */
  curseForgeUrl?: string | null;
}

/** A mod's creator, downloads and tags, in the left card while its page is open. */
export function ModInfoSidebar({ downloads, categories, author, curseForgeUrl }: ModInfoProps) {
  const keys = projectCategoryKeys(categories);
  const exact = downloads.toLocaleString(localeTag());
  return (
    <aside className="flex flex-col gap-3 p-1">
      {author && (
        <div className="flex items-center gap-3 min-w-0 px-1 pt-1">
          {/* Initial on an accent tile, as a stand-in avatar. */}
          <div className="h-10 w-10 shrink-0 rounded-md bg-gradient-to-br from-accent/45 to-accent/10 border border-accent/30 flex items-center justify-center text-base font-black text-white uppercase shadow-[0_0_18px_-6px_hsl(var(--accent)/0.8)]">
            {author.charAt(0)}
          </div>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground/70">{t("Hecho por")}</p>
            <p
              className="text-sm font-bold text-white truncate underline decoration-accent decoration-2 underline-offset-4"
              title={author}
            >
              {author}
            </p>
          </div>
        </div>
      )}

      {/* Downloads as a stat tile: the short figure big, the exact one on hover. */}
      <div
        className="relative overflow-hidden rounded-md border border-accent/20 bg-gradient-to-br from-accent/[0.14] via-accent/[0.05] to-transparent px-3 py-2.5"
        title={t("{count} descargas", { count: exact })}
      >
        <Download className="absolute -right-2 -bottom-2 h-14 w-14 text-accent/10" aria-hidden />
        <p className="text-2xl font-black text-white tabular-nums leading-none">{compactDownloads.format(downloads)}</p>
        <p className="mt-1 text-[11px] text-accent/90 font-medium">{t("descargas en total")}</p>
      </div>

      {keys.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2 px-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground/70">{t("De qué va")}</p>
            <div className="h-px flex-1 bg-white/10" aria-hidden />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {keys.map((c) => {
              const Icon = categoryIcon(c);
              return (
                <span
                  key={c}
                  className="inline-flex items-center gap-1.5 rounded-sm border border-accent/25 bg-accent/10 px-2 py-1 text-[12px] text-gray-100"
                >
                  <Icon className="h-3.5 w-3.5 shrink-0 text-accent" />
                  {categoryLabel(c)}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {curseForgeUrl && (
        <a
          href={curseForgeUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-1 h-9 flex items-center justify-center gap-2 rounded-md border border-[#f16436]/35 bg-[#f16436]/10 text-[13px] font-semibold text-[#f68a65] hover:bg-[#f16436]/20 transition-colors"
        >
          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          {t("Ver en CurseForge")}
        </a>
      )}
    </aside>
  );
}

/** The same, as one row of small tags, for when there's no room for the left card. */
export function ModInfoCompact({ downloads, categories, author, curseForgeUrl }: ModInfoProps) {
  const keys = projectCategoryKeys(categories);
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
      {author && (
        <span className="inline-flex items-center gap-1 rounded-sm border border-white/10 bg-white/5 px-1.5 py-0.5 text-gray-200" title={t("Creador")}>
          <UserRound className="h-3 w-3 text-accent" />
          {author}
        </span>
      )}
      <span
        className="inline-flex items-center gap-1 rounded-sm border border-white/10 bg-white/5 px-1.5 py-0.5 text-gray-200 tabular-nums"
        title={t("Descargas")}
      >
        <Download className="h-3 w-3 text-accent" />
        {downloads.toLocaleString(localeTag())}
      </span>
      {keys.map((c) => {
        const Icon = categoryIcon(c);
        return (
          <span key={c} className="inline-flex items-center gap-1 rounded-sm border border-accent/30 bg-accent/15 px-1.5 py-0.5 text-accent">
            <Icon className="h-3 w-3" />
            {categoryLabel(c)}
          </span>
        );
      })}
      {curseForgeUrl && (
        <a
          href={curseForgeUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded-sm border border-[#f16436]/40 bg-[#f16436]/15 px-1.5 py-0.5 font-semibold text-[#f68a65] hover:bg-[#f16436]/25"
        >
          <ExternalLink className="h-3 w-3" />
          {t("CurseForge")}
        </a>
      )}
    </div>
  );
}

/** Line above the results: what the list is filtered to, and the active category (removable). */
export function ContentSearchSummary({
  loader,
  minecraftVersion,
  filtersByLoader,
  category,
  onClearCategory,
  categoryOnlyOn,
}: {
  loader: string;
  minecraftVersion: string;
  /** Mods are filtered by loader; shaders and resource packs only by Minecraft version. */
  filtersByLoader: boolean;
  category: string | null;
  onClearCategory: () => void;
  /** The category exists on one site only, so only that site is searched. */
  categoryOnlyOn?: "modrinth" | "curseforge";
}) {
  const loaderName = filtersByLoader ? LOADER_LABEL[loader] : undefined;
  const CategoryIcon = category ? categoryIcon(category) : null;
  return (
    <div className="flex items-center gap-2 flex-wrap text-xs">
      <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-muted-foreground">
        <ShieldCheck className="h-3.5 w-3.5 text-accent" />
        {loaderName
          ? t("Compatible con {loader} {minecraftVersion}", { loader: loaderName, minecraftVersion })
          : t("Compatible con Minecraft {minecraftVersion}", { minecraftVersion })}
      </span>
      {category && CategoryIcon && (
        <>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent/15 pl-2.5 pr-1 py-0.5 text-accent font-semibold">
            <CategoryIcon className="h-3.5 w-3.5" />
            {categoryLabel(category)}
            <button
              type="button"
              onClick={onClearCategory}
              aria-label={t("Quitar filtro")}
              className="h-5 w-5 flex items-center justify-center rounded-full hover:bg-accent/20"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        </>
      )}
      {category && categoryOnlyOn && (
        <span className="inline-flex items-center gap-1 text-muted-foreground/80">
          <Info className="h-3.5 w-3.5" />
          {categoryOnlyOn === "modrinth"
            ? t("Esta categoría solo existe en Modrinth.")
            : t("Esta categoría solo existe en CurseForge.")}
        </span>
      )}
    </div>
  );
}
