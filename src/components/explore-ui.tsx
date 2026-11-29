import { motion } from "framer-motion";
import { useSyncExternalStore } from "react";
import { ArrowLeft, Download, LayoutGrid, List, RotateCcw, SquareStack, type LucideIcon } from "lucide-react";
import { SiCurseforge, SiModrinth } from "react-icons/si";
import { Hint } from "@/components/hint";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { ProjectIcon } from "@/components/admin-modrinth-browser";
import { LoaderChips } from "@/components/loader-chips";
import { formatCount } from "@/services/modrinth-explore";

import { t, tr } from "@/i18n";
// Small pieces shared by both branches of Explorar (Modrinth in pages/explore.tsx,
// CurseForge in components/explore-curseforge.tsx).

/** Frosted-glass look shared by the bar's controls: blur, a light sheen from the top, a 1px inner
 *  highlight on the top edge and a soft drop shadow. */
const GLASS =
  "backdrop-blur-md bg-gradient-to-b from-white/[0.10] to-white/[0.02] shadow-[inset_0_1px_0_rgba(255,255,255,0.10),0_6px_16px_-8px_rgba(0,0,0,0.7)]";

/**
 * One filter of the Explorar bar: icon + what it filters ("Versión") + the chosen value. A filter
 * that isn't on its "any" option lights up in the accent, so it's clear at a glance what's narrowing
 * the list. `optionIcon` puts a mark next to each option (loader logos, category icons).
 */
export function FilterSelect({
  value,
  onChange,
  options,
  icon: Icon,
  label,
  anyId = "any",
  optionIcon,
  accentClass = "text-accent",
  activeClass = "border-accent/35 bg-accent/10",
}: {
  value: string;
  onChange: (v: string) => void;
  options: { id: string; label: string }[];
  icon: LucideIcon;
  label: string;
  /** The "no filter" option; null for selects that always have a value (the order). */
  anyId?: string | null;
  optionIcon?: (id: string) => React.ReactNode;
  accentClass?: string;
  activeClass?: string;
}) {
  const active = anyId !== null && value !== anyId;
  const current = options.find((o) => o.id === value);
  const shown = anyId !== null && value === anyId ? t("Cualquiera") : current?.label ?? value;
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        aria-label={label}
        className={cn(
          "h-9 w-auto gap-2 rounded-md border px-3 text-xs focus:ring-0 transition-colors",
          GLASS,
          active ? activeClass : "border-white/15 bg-white/[0.03] hover:from-white/[0.16] hover:border-white/25"
        )}
      >
        {/* A div, not a span: the trigger clamps direct <span> children (line-clamp), which
            stacked these pieces on two lines. */}
        <div className="flex items-center gap-2 min-w-0 whitespace-nowrap">
          <Icon className={cn("h-3.5 w-3.5 shrink-0", active ? accentClass : "text-muted-foreground")} />
          <span className="text-muted-foreground">{label}</span>
          <span className="h-3.5 w-px shrink-0 bg-white/15" aria-hidden />
          {optionIcon && value !== anyId && <span className="shrink-0 flex items-center">{optionIcon(value)}</span>}
          <span className={cn("font-semibold truncate max-w-[11rem]", active ? "text-white" : "text-gray-200")}>{shown}</span>
        </div>
      </SelectTrigger>
      <SelectContent className="max-h-72 border-white/15 bg-gray-950/70 backdrop-blur-xl shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_16px_40px_-12px_rgba(0,0,0,0.8)]">
        {options.map((o) => (
          <SelectItem key={o.id} value={o.id} className="text-xs">
            <span className="flex items-center gap-2">
              {optionIcon && o.id !== anyId && <span className="shrink-0 flex items-center">{optionIcon(o.id)}</span>}
              {o.label}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Thin vertical line between the order and the filters. */
export function FilterDivider() {
  return <span className="mx-1 h-5 w-px bg-gradient-to-b from-transparent via-white/25 to-transparent" aria-hidden />;
}

/** "Quitar filtros": shown only while some filter is on. */
export function ResetFilters({ onReset }: { onReset: () => void }) {
  return (
    <button
      type="button"
      onClick={onReset}
      className={cn(
        "h-9 flex items-center gap-1.5 rounded-md border border-white/10 px-2.5 text-xs text-muted-foreground hover:text-white hover:border-white/25 transition-colors",
        GLASS
      )}
    >
      <RotateCcw className="h-3.5 w-3.5" />
      {t("Quitar filtros")}
    </button>
  );
}

/** Result count at the right end of the bar: the figure in bold, then the word. */
export function ResultCount({ total, children }: { total: string; children?: React.ReactNode }) {
  return (
    <span className={cn("flex items-center gap-2.5 rounded-md border border-white/15 bg-white/[0.03] px-3 h-9 text-xs text-muted-foreground", GLASS)}>
      {children}
      {tr("{total} resultados", { total: <b className="font-bold text-white tabular-nums">{total}</b> })}
    </span>
  );
}

export function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <Hint label={t("Volver")}>
      <button
        type="button"
        onClick={onBack}
        className="h-8 w-8 shrink-0 flex items-center justify-center rounded-full text-gray-400 hover:bg-white/10 hover:text-white transition-colors"
        aria-label={t("Volver")}
      >
        <ArrowLeft className="h-4 w-4" />
      </button>
    </Hint>
  );
}

export function SideBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md bg-white/[0.04] p-3 space-y-1.5">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

/** The sites' own marks (Simple Icons, via react-icons), in their brand colors unless a class overrides it. */
export function ModrinthLogo({ className }: { className?: string }) {
  return <SiModrinth className={cn("text-[#1bd96a]", className)} aria-hidden />;
}
export function CurseForgeBrandLogo({ className }: { className?: string }) {
  return <SiCurseforge className={cn("text-[#F16436]", className)} aria-hidden />;
}

/** The section tabs of Explorar (Inicio, Modpacks, Mods…). */
export function ExploreTabBar<T extends string>({
  tabs,
  value,
  onChange,
  indicatorClass = "bg-accent",
}: {
  tabs: { id: T; label: string }[];
  value: T;
  onChange: (t: T) => void;
  indicatorClass?: string;
}) {
  return (
    <div className="flex items-center gap-1 overflow-x-auto">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => onChange(t.id)}
          className={cn(
            "relative px-2.5 pb-2 pt-1 text-sm font-medium whitespace-nowrap transition-colors",
            value === t.id ? "text-foreground" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {t.label}
          {value === t.id && <motion.span layoutId="explore-tab" className={cn("absolute inset-x-0 -bottom-px h-0.5 rounded-full", indicatorClass)} />}
        </button>
      ))}
    </div>
  );
}

// ─── Result views: Cuadrícula · Lista · Bloques ─────────────────────────────

export type ExploreView = "grid" | "list" | "blocks";
const VIEW_KEY = "alaunchi_explore_view";
const viewListeners = new Set<() => void>();
let currentView: ExploreView = (() => {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return v === "list" || v === "blocks" ? v : "grid";
  } catch {
    return "grid";
  }
})();

/** The chosen result view, shared by Todo / Modrinth / CurseForge and remembered on this computer. */
export function useExploreView(): [ExploreView, (v: ExploreView) => void] {
  const view = useSyncExternalStore(
    (l) => {
      viewListeners.add(l);
      return () => viewListeners.delete(l);
    },
    () => currentView
  );
  const set = (v: ExploreView) => {
    currentView = v;
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* private window: just for this session */
    }
    viewListeners.forEach((l) => l());
  };
  return [view, set];
}

const VIEWS: { id: ExploreView; label: string; icon: LucideIcon }[] = [
  { id: "grid", label: t("Cuadrícula"), icon: LayoutGrid },
  { id: "list", label: t("Lista"), icon: List },
  { id: "blocks", label: t("Bloques"), icon: SquareStack },
];

/** Three icon buttons in one glass box, next to the result count. */
export function ViewToggle({ value, onChange }: { value: ExploreView; onChange: (v: ExploreView) => void }) {
  return (
    <div className={cn("flex items-center gap-0.5 rounded-md border border-white/15 bg-white/[0.03] p-0.5 h-9", GLASS)} role="group" aria-label={t("Vista")}>
      {VIEWS.map(({ id, label, icon: Icon }) => (
        <Hint key={id} label={label}>
          <button
            type="button"
            onClick={() => onChange(id)}
            aria-label={label}
            aria-pressed={value === id}
            className={cn(
              "h-full w-8 flex items-center justify-center rounded-[4px] transition-colors",
              value === id ? "bg-accent/20 text-accent shadow-[inset_0_0_0_1px_hsl(var(--accent)/0.35)]" : "text-muted-foreground hover:text-white hover:bg-white/[0.06]"
            )}
          >
            <Icon className="h-4 w-4" />
          </button>
        </Hint>
      ))}
    </div>
  );
}

/** Container for the results in each view. */
export function ResultsLayout({ view, children }: { view: ExploreView; children: React.ReactNode }) {
  if (view === "list") return <div className="flex flex-col gap-1.5">{children}</div>;
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${view === "blocks" ? 210 : 380}px, 1fr))` }}>
      {children}
    </div>
  );
}

/**
 * One result in any of the three views. The callers fill in what differs between sites
 * (author link, site marks, accent color); the layout lives here.
 */
export function ExploreCard({
  view,
  onOpen,
  iconUrl,
  title,
  titleHoverClass = "group-hover:text-accent",
  badge,
  author,
  description,
  loaders,
  downloads,
  downloadsIconClass = "text-accent",
}: {
  view: ExploreView;
  onOpen: () => void;
  iconUrl: string | null;
  title: string;
  titleHoverClass?: string;
  /** Small marks next to the title (where it comes from). */
  badge?: React.ReactNode;
  /** "de X", already built (a link on Modrinth). */
  author?: React.ReactNode;
  description: string;
  loaders: string[];
  downloads: number;
  downloadsIconClass?: string;
}) {
  const card = "group rounded-md bg-white/[0.04] text-left hover:bg-white/[0.08] transition-colors cursor-pointer";
  const open = {
    role: "button" as const,
    tabIndex: 0,
    onClick: onOpen,
    onKeyDown: (e: React.KeyboardEvent) => e.key === "Enter" && onOpen(),
  };
  const dl = (
    <span className="flex items-center gap-1 shrink-0 rounded-md border border-white/10 bg-white/[0.08] px-1.5 py-0.5 text-[11px] text-gray-200 tabular-nums" title={t("Descargas")}>
      <Download className={cn("h-3 w-3", downloadsIconClass)} /> {formatCount(downloads)}
    </span>
  );
  const titleEl = <p className={cn("font-semibold text-sm text-white truncate transition-colors", titleHoverClass)}>{title}</p>;

  if (view === "list") {
    return (
      <div {...open} className={cn(card, "flex items-center gap-3 px-3 py-2")}>
        <ProjectIcon url={iconUrl} title={title} className="h-11 w-11 rounded-md shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2 min-w-0">
            {titleEl}
            {author && <span className="text-[11px] text-muted-foreground truncate shrink min-w-0">{author}</span>}
          </div>
          <p className="text-xs text-gray-300 truncate">{description}</p>
        </div>
        <div className="hidden md:flex items-center gap-1.5 text-[11px] shrink-0">
          <LoaderChips loaders={loaders} max={3} />
        </div>
        {dl}
        {badge && <span className="shrink-0 flex items-center gap-1">{badge}</span>}
      </div>
    );
  }

  if (view === "blocks") {
    return (
      <div {...open} className={cn(card, "flex flex-col p-3")}>
        <div className="flex items-start gap-2">
          <ProjectIcon url={iconUrl} title={title} className="h-16 w-16 rounded-md shrink-0 shadow-lg" />
          <div className="ml-auto flex flex-col items-end gap-1.5">
            {badge && <span className="flex items-center gap-1">{badge}</span>}
            {dl}
          </div>
        </div>
        <div className="mt-2.5 min-w-0">{titleEl}</div>
        {author && <div className="text-[11px] text-muted-foreground truncate">{author}</div>}
        <p className="mt-1 min-h-12 text-xs leading-4 text-gray-300 line-clamp-3">{description}</p>
        <div className="mt-auto pt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <LoaderChips loaders={loaders} max={3} />
        </div>
      </div>
    );
  }

  return (
    <div {...open} className={cn(card, "flex gap-3 p-3")}>
      <ProjectIcon url={iconUrl} title={title} className="h-16 w-16 rounded-md shrink-0" />
      <div className="min-w-0 flex-1 flex flex-col">
        <div className="flex items-center gap-1.5 min-w-0">
          {titleEl}
          {badge && <span className="ml-auto flex items-center gap-1 shrink-0">{badge}</span>}
        </div>
        {author && <div className="text-[11px] text-muted-foreground truncate">{author}</div>}
        <p className="mt-1 min-h-8 text-xs leading-4 text-gray-300 line-clamp-2">{description}</p>
        <div className="mt-auto pt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="order-last ml-auto">{dl}</span>
          <LoaderChips loaders={loaders} />
        </div>
      </div>
    </div>
  );
}
