import { Hint } from "@/components/hint";
import { CurseForgeBrandLogo, ModrinthLogo, SourceLogo } from "@/components/explore-ui";
import { memo, useDeferredValue, useEffect, useLayoutEffect, useState, useCallback, useRef, useMemo } from "react";
import { useLocation, useParams } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import { createPortal } from "react-dom";
import { useModpacks } from "@/hooks/use-modpacks";
import { useCustomInstances } from "@/hooks/use-custom-instances";
import { InstanceSettingsDialog } from "@/components/instance-settings-dialog";
import { FlipList } from "@/components/flip-list";
import { ShareImageDialog, type ShareableImage } from "@/components/share-image-dialog";
import { ShareInstanceDialog } from "@/components/share-instance-dialog";
import { ManagerTour } from "@/components/manager-tour";
import { ContentContextMenu, RenameContentDialog, ShareContentDialog, type ContentToShare } from "@/components/content-context-menu";
import { DuplicateInstanceDialog } from "@/components/duplicate-instance-dialog";
import { addToGallery, saveContent, showInstanceFile, type SavedContentCategory } from "@/services/personal-library";
import { onContentLockPurged } from "@/services/electron";
import { getMySource, sameRepo } from "@/lib/sources";
import {
  fetchLibraryMod,
  identifyLibraryFiles,
  isLibraryProjectId,
  isLibraryVersionId,
  libraryBuildAsUpdate,
  libraryModIdOf,
  libraryProjectDetail,
  libraryVersionsFor,
  libraryProjectId,
  compatibleBuild,
  subscribeLibraryMods,
  type LibraryBuild,
  type LibraryMod,
} from "@/services/mod-library";
import { InstanceProgressChip } from "@/components/instance-progress-chip";
import { useInstanceProgress } from "@/hooks/use-instance-progress";
import { ListScrollbar } from "@/components/list-scrollbar";
import { openCrashDiagnosis, useCrashDiagnosis } from "@/lib/crash-diagnosis";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Switch } from "@/components/ui/switch";
import { isFavorite, toggleFavorite } from "@/services/favorites";
import {
  ArrowLeft,
  ArrowUpDown,
  ArrowDown,
  ArrowUp,
  AlertTriangle,
  Layers,
  Check,
  X,
  Loader2,
  Package,
  Sparkles,
  Image as ImageIcon,
  FileQuestion,
  FileText,
  History,
  List,
  Download,
  Lock,
  RefreshCw,
  Play,
  Heart,
  MoreVertical,
  Settings2,
  Stethoscope,
  FolderOpen,
  Send,
  Share2,
  Copy,
  Smile,
  Store,
  Box,
  Eye,
  Globe,
  WifiOff,
  UploadCloud,
  Camera,
  Trash2,
  Square,
  Link2,
  CornerUpLeft,
  Gamepad2,
  Clock,
  Puzzle,
} from "lucide-react";
import {
  cachedCurseForgeProject,
  curseForgeDependencies,
  curseForgeModIdOf,
  curseForgeProjectId,
  curseForgeProjects,
  curseForgeVersionId,
  getCurseForgeDetail,
  identifyCurseForgeFiles,
  isCurseForgeId,
  latestCurseForgeVersion,
  listCurseForgeVersions,
  searchCurseForge,
  modrinthTwins,
  curseForgeIconsBySlug,
  type CurseForgeMatch,
  type CurseForgeSearchHit,
} from "@/services/curseforge";
import { SnapshotEntry, fetchSnapshot, snapshotBaseUrl, type SnapshotManifest } from "@/services/github";
import { OptionalContentView } from "@/components/optional-content-view";
import { ModDisclosuresBadge, ModSideBadge } from "@/components/mod-env-badges";
import { InfoCard, InfoList, InfoTip, infoCardSurface } from "@/components/info-card";
import { splitOptionalGroups } from "@/components/optional-groups-dialog";
import {
  identifyModrinthFiles,
  getLatestVersion,
  getLatestVersionsByHash,
  getProjectFlags,
  getProjectDetail,
  getProjectAuthor,
  getProjectsInfo,
  getRequiredDependencies,
  getVersionsByIds,
  listVersions,
  searchProjects,
  fetchCategoryTags,
  categoryOf,
  categorize,
  fileName,
  guessTitle,
  SEARCH_PAGE_SIZE,
  type ModrinthMatch,
  type ModrinthProjectFlags,
  type ModrinthUpdate,
  type ModrinthProjectDetail,
  type ModrinthSearchHit,
  type ModrinthDependency,
  type ModrinthSort,
  type InstallableCategory,
} from "@/services/modrinth";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  ContentSearchCompactFilters,
  ContentSearchSidebar,
  ContentSearchSummary,
  ModInfoCompact,
  ModInfoSidebar,
  type ModInfoProps,
} from "@/components/content-search-filters";
import { categorySources, sortCategoriesByLabel, unifiedCategories } from "@/lib/content-categories";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import { HTML_SANITIZE_SCHEMA } from "@/lib/markdown-schema";
import { ModrinthSummary } from "@/components/modrinth-summary";
import { ModrinthVersions } from "@/components/modrinth-versions";
import { DownloadedPackDetails } from "@/components/downloaded-pack-details";
import {
  listInstanceFiles,
  deleteInstanceFile,
  updateInstanceFile,
  downloadInstanceFile,
  getInstalledModpacksMeta,
  openInstanceFolder,
  listEmotes,
  listSchematics,
  listScreenshots,
  readInstanceFile,
  renameInstanceFile,
  classifyDroppedFile,
  writeInstanceFile,
  deleteInstance as deleteInstanceIpc,
  setModEnabled,
  DISABLED_SUFFIX,
  installSnapshot,
  type OptionalGroupChoice,
  type InstanceFile,
  type EmoteFile,
  type SchematicFile,
  type ScreenshotFile,
  type ContentClassification,
  getDeclaredModDeps,
  getModJarIds,
  type DeclaredModDeps,
} from "@/services/electron";
import { announceDependencyProblems, installRequiredDependencies, normName, type InstalledDependency } from "@/lib/mod-dependencies";
import { ImageLightbox, listNav } from "@/components/image-lightbox";
import { resolveContentConflict, resolveNoIdentityConflict, type ConflictResolution } from "@/lib/content-conflict";
import { translateHtmlAwareToAppLanguage } from "@/services/translate";
import { useLaunchModpack } from "@/hooks/use-launch-modpack";
import { runStateBusyLabel } from "@/hooks/use-instance-run-state";
import { useDynamicAccent } from "@/hooks/use-dynamic-accent";
import { useAuth } from "@/hooks/use-auth";
import { usePlayerSkinUrl } from "@/hooks/use-player-head";
import { useEmotePreview } from "@/hooks/use-emote-preview";
import { bytesToBase64 } from "@/lib/emotecraft";
import { EmotePreviewDialog } from "@/components/emote-preview-dialog";
import { useSchematicPreview } from "@/hooks/use-schematic-preview";
import { useSchematicResources } from "@/hooks/use-schematic-resources";
import { SchematicViewer3D } from "@/components/schematic-viewer-3d";
import { getSchematicThumbnail } from "@/lib/schematic-thumbnail";
import type { Resources, Structure } from "deepslate";
import { resourcesForStructure } from "@/lib/schematic-mod-resources";
import {
  searchSchematicsOnline,
  getSchematicPostDetail,
  listSchematicFiles,
  targetPathForSchematicFile,
  type MinemevSearchHit,
  type MinemevPostDetail,
  type MinemevFile,
} from "@/services/minemev";
import { findPackSource, requirePackSource } from "@/hooks/use-modpacks";
import { ContentSidePanels } from "@/components/content-side-panels";
import { contentColumns, useOnlinePanels, useWideLayout, type PanelColumn } from "@/lib/online-panels";
import { getLastViewPath } from "@/lib/last-view";
import SwellLight from "@/components/swell-light";
import { StaticGlow } from "@/components/static-glow";
import { useAnimatedBackground } from "@/lib/animated-background";
import { useTheme } from "@/lib/theme";
import { extractDominantColor, type HSL } from "@/lib/dominant-color";
import { useAdaptiveColor } from "@/lib/adaptive-color";
import { loadRecentUpdates, recordRecentUpdate, type RecentUpdates } from "@/lib/recent-updates";
import { formatBytes, formatPlaytime, formatPlaytimeShort } from "@/lib/format";
import { toast, notify } from "@/lib/toast";

import { t, tn, localeTag } from "@/i18n";
type Category = InstallableCategory;
/** Download counts in search results: "1,2 M" (the exact figure goes in the tooltip). */
const compactNumber = new Intl.NumberFormat(localeTag(), { notation: "compact", maximumFractionDigits: 1 });
type ModDetailTab = "description" | "gallery" | "versions" | "dependencies";

const CATEGORY_META: Record<Category, { label: string; icon: typeof Package }> = {
  mods: { label: t("Mods"), icon: Package },
  shaderpacks: { label: t("Shaders"), icon: Sparkles },
  resourcepacks: { label: t("Resource Packs"), icon: ImageIcon },
};

// Mod descriptions on Modrinth often embed raw HTML (social-button rows, centered
// banners) — HTML_SANITIZE_SCHEMA keeps the inline style/align they rely on.
// Module constants: new arrays on every render made react-markdown redo work.
const MD_REMARK = [remarkGfm];
const MD_REHYPE: any[] = [rehypeRaw, [rehypeSanitize, HTML_SANITIZE_SCHEMA]];
const MD_COMPONENTS = {
  // Off the main thread and only when scrolled to: a long page carries dozens.
  img: ({ node: _node, ...props }: any) => <img {...props} loading="lazy" decoding="async" />,
};

/**
 * A description in markdown (+ the page's raw HTML), for a mod's page and an
 * online schematic. Memoized: parsing a long Modrinth page (markdown, raw
 * HTML, sanitize) takes tens of ms and used to run again on EVERY render of
 * the manager — scrolling, hovering the tabs band, any state change. Deferred:
 * the first pass is empty and the real one is a low-priority render React can
 * interrupt, so it doesn't freeze the panel's slide-in; switching between the
 * translation and the original keeps the old text until the new one is ready.
 */
const MarkdownDescription = memo(function MarkdownDescription({ text }: { text: string }) {
  const shown = useDeferredValue(text, "");
  return (
    <div
      // Images inside a paragraph or a link go back to being inline, as on
      // Modrinth's own page: Tailwind's base CSS makes every <img> a block, so a
      // centered row of social buttons (<p align="center"><a><img>…) or of
      // shields.io badges stacked one per line. Big banners still take their own
      // line (they fill the width). Linked ones lose prose's 1.7em top/bottom
      // margin (their inline style, if any, still wins).
      className={`prose prose-sm prose-invert max-w-none prose-img:rounded-md prose-a:text-accent select-text [&_p_img]:inline-block [&_p_img]:align-middle [&_a_img]:inline-block [&_a_img]:align-middle [&_a_img]:my-0 transition-opacity duration-200 ${
        shown ? "opacity-100" : "opacity-0"
      }`}
    >
      {shown && (
        <ReactMarkdown remarkPlugins={MD_REMARK} rehypePlugins={MD_REHYPE} components={MD_COMPONENTS}>
          {shown}
        </ReactMarkdown>
      )}
    </div>
  );
});


// Stability color scale for a version's release channel — green is the most
// stable (release), red the least (alpha) — with a single-letter badge.
const VERSION_TYPE_META: Record<"release" | "beta" | "alpha", { letter: string; label: string; className: string }> = {
  release: { letter: "R", label: t("Estable (release)"), className: "bg-green-500/15 text-green-400 border-green-500/30" },
  beta: { letter: "B", label: t("Beta: puede tener fallos"), className: "bg-amber-500/15 text-amber-400 border-amber-500/30" },
  alpha: { letter: "A", label: t("Alfa: experimental"), className: "bg-red-500/15 text-red-400 border-red-500/30" },
};

/** Hides X-ray-named content from the add-content search when the pack has
 *  antiXray enabled — matches "xray" as a substring, case-insensitive, so
 *  "yumpXray" is caught too, not just an exact "xray" name. */
/** A search result: from Modrinth, (`curseforge` set, projectId "cf:<id>") a
 *  CurseForge project that isn't on Modrinth, or (`alaunchi` set, projectId
 *  "lib:<id>") one of ALaunchi's own mods with a build for this instance. */
type SearchHit = ModrinthSearchHit & {
  curseforge?: CurseForgeSearchHit;
  alaunchi?: { mod: LibraryMod; build: LibraryBuild };
  /** A Modrinth project that's also on CurseForge (shown once, installed from Modrinth). */
  alsoOnCurseForge?: boolean;
};

const normTitle = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");

function filterAntiXray<T extends { title: string }>(hits: T[], antiXray: boolean | undefined): T[] {
  if (!antiXray) return hits;
  return hits.filter((h) => !h.title.toLowerCase().includes("xray"));
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(localeTag(), { day: "2-digit", month: "short", year: "numeric" });
}

const sweepVariants = {
  enter: (dir: number) => ({ opacity: 0, x: dir * 18 }),
  center: { opacity: 1, x: 0 },
  exit: (dir: number) => ({ opacity: 0, x: -dir * 18 }),
};

interface ContentRow {
  path: string;
  size: number;
  mandatory: boolean;
  /** Turned off by the player (on disk as "<path>.disabled"; `path` stays the
   *  enabled name so every map keyed by path keeps working). */
  disabled: boolean;
  /** An optional pack file that isn't on disk. */
  notInstalled: boolean;
}

interface InstalledContentRowProps {
  path: string;
  category: Category;
  mandatory: boolean;
  /** Not from Modrinth nor ALaunchi's library (looked up by hash): the launcher can't update or download it. */
  external: boolean;
  title: string;
  match: ModrinthMatch | undefined;
  /** Not on Modrinth but recognised by CurseForge (only when `match` is unset). */
  curseforge: CurseForgeMatch | undefined;
  /** Where it runs + what its author declares (Modrinth), once fetched. */
  flags: ModrinthProjectFlags | undefined;
  update: ModrinthUpdate | undefined;
  busy: boolean;
  /** Titles of the installed mods that require this one, if any. */
  dependentTitles: string[] | undefined;
  /** Required dependencies of this mod that aren't installed. */
  missingDeps: MissingDep[] | undefined;
  /** Shows the on/off switch (optional mods of an unlocked instance). */
  canToggle: boolean;
  /** Set when the switch is shown but can't be turned off — why not. */
  toggleLockedReason: string | undefined;
  /** Optional pack file not on disk (unpicked optional group / deleted). */
  notInstalled: boolean;
  disabled: boolean;
  onToggle: (path: string, enabled: boolean) => void;
  onOpen: (path: string) => void;
  onUpdate: (category: Category, path: string) => void;
  onDelete: (category: Category, path: string) => void;
  /** Right-click: save a copy to the personal library / send it to a friend. */
  onSave: (category: Category, path: string) => void;
  onShare: (category: Category, path: string) => void;
  /** Ticked in the row's check (shown on hover, always while ticked). */
  marked: boolean;
  /** Something in the list is ticked: every row shows its check. */
  selecting: boolean;
  onMarkToggle: (path: string) => void;
  onInstallMissing: (deps: MissingDep[]) => Promise<void>;
}

interface MissingDep {
  projectId: string;
  title: string;
  iconUrl: string | null;
  /** Modrinth calls it required, but the jar itself only recommends it: the game starts without it. */
  optional?: boolean;
}

/** Dependency slug → mods (slug or jar id, `-` for `_`) that replace it under another name:
 *  a mod asking for the original is satisfied by the replacement. */
const DEP_SUBSTITUTES: Record<string, string[]> = {
  // Origins has no NeoForge build for several MC versions; NeoOrigins takes its place.
  origins: ["neoorigins", "neo-origins"],
  // Fabric mods on (Neo)Forge through Sinytra Connector get Fabric API from its port.
  "fabric-api": ["forgified-fabric-api"],
};

/** Yellow warning next to a mod's name when some of its required dependencies
 *  aren't installed. Opens on hover (like a tooltip) and on click; a Popover
 *  rather than a Tooltip so the install buttons inside stay reachable — closing
 *  is delayed a bit so the pointer can travel from the icon into the panel. */
function MissingDepsWarning({
  deps,
  onInstall,
}: {
  deps: MissingDep[];
  onInstall: (deps: MissingDep[]) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  // Once everything installs this whole warning unmounts; the flag only needs
  // resetting when something couldn't be installed.
  const [installing, setInstalling] = useState(false);
  const closeTimer = useRef<number | undefined>(undefined);
  const show = () => {
    window.clearTimeout(closeTimer.current);
    setOpen(true);
  };
  const hideSoon = () => {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setOpen(false), 150);
  };
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  // Required = the jar can't start without it. Recommended = Modrinth's page says required but
  // the jar only recommends it (it adds features, the game opens anyway).
  const required = deps.filter((d) => !d.optional);
  const recommended = deps.filter((d) => d.optional);
  const onlyRecommended = required.length === 0;
  const install = async (list: MissingDep[]) => {
    setInstalling(true);
    try {
      await onInstall(list);
    } finally {
      setInstalling(false);
    }
  };
  const depList = (list: MissingDep[]) => (
    <div className="flex flex-col gap-1 rounded-md border border-white/10 bg-white/[0.03] p-1.5">
      {list.map((d) => (
        <div key={d.projectId} className="flex items-center gap-2 min-w-0 px-1 py-0.5">
          {d.iconUrl ? (
            <img src={d.iconUrl} alt="" className="h-6 w-6 rounded shrink-0 object-cover bg-black/30" />
          ) : (
            <div className="h-6 w-6 rounded shrink-0 bg-black/30 flex items-center justify-center">
              <Package className="h-3.5 w-3.5 text-muted-foreground" />
            </div>
          )}
          <span className="text-xs text-gray-200 truncate">{d.title}</span>
        </div>
      ))}
    </div>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* No Hint tooltip: the card itself opens on hover and says it all. */}
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
          onPointerEnter={show}
          onPointerLeave={hideSoon}
          aria-label={onlyRecommended ? t("Mods complementarios recomendados") : t("Faltan dependencias")}
          className={`h-5 w-5 flex items-center justify-center rounded shrink-0 ${
            onlyRecommended ? "text-accent/80 hover:bg-accent/15" : "text-yellow-400 hover:bg-yellow-400/15"
          }`}
        >
          {onlyRecommended ? <Puzzle className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={6}
        className={infoCardSurface(onlyRecommended ? "info" : "warning")}
        onPointerEnter={show}
        onPointerLeave={hideSoon}
        onClick={(e) => e.stopPropagation()}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {onlyRecommended ? (
          <InfoCard
            tone="info"
            icon={Puzzle}
            title={tn(recommended.length, "Recomienda otro mod", "Recomienda {n} mods")}
          >
            {tn(
              recommended.length,
              "No hace falta para abrir el juego: el propio mod lo marca como recomendado. Instálalo si quieres las funciones que añade.",
              "No hacen falta para abrir el juego: el propio mod los marca como recomendados. Instálalos si quieres las funciones que añaden."
            )}
          </InfoCard>
        ) : (
          <InfoCard
            tone="warning"
            icon={AlertTriangle}
            title={tn(required.length, "Le falta una dependencia", "Le faltan {n} dependencias")}
          >
            {tn(
              required.length,
              "Sin ella este mod no arranca y el juego puede cerrarse al abrirlo.",
              "Sin ellas este mod no arranca y el juego puede cerrarse al abrirlo."
            )}
          </InfoCard>
        )}
        <div className="mt-3">{depList(onlyRecommended ? recommended : required)}</div>
        {!onlyRecommended && recommended.length > 0 && (
          <>
            <p className="mt-3 mb-1.5 text-[11px] font-medium text-muted-foreground">{t("También recomienda (opcional):")}</p>
            {depList(recommended)}
          </>
        )}
        <Button size="sm" className="mt-3 w-full h-8 text-xs bg-accent text-accent-foreground hover:bg-accent/90" disabled={installing}
          onClick={() => install(onlyRecommended ? recommended : required)}
        >
          {installing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Download className="mr-1.5 h-3.5 w-3.5" />}
          {(onlyRecommended ? recommended : required).length === 1 ? t("Instalar") : t("Instalar todas")}
        </Button>
        {!onlyRecommended && recommended.length > 0 && (
          <Button size="sm" variant="ghost" className="mt-1.5 w-full h-7 text-xs text-muted-foreground" disabled={installing} onClick={() => install(deps)}>
            {t("Instalar también las recomendadas")}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

const SCHEMATIC_EXT = /\.(litematic|schematic|schem|nbt)$/i;

const SCHEMATIC_TYPE: Record<string, string> = {
  litematic: t("Archivo .litematic"),
  schem: t("Archivo .schem (Sponge)"),
  schematic: t("Archivo .schematic (MCEdit)"),
  nbt: t("Archivo .nbt (estructura)"),
};

/** The schematic's thumbnail (a render of the structure, made once and cached),
 *  only asked for once the row is on screen; the generic icon until then, or
 *  for good if the file is too big or unreadable. */
function SchematicThumb({
  modpackId,
  file,
  mcVersion,
  resources,
}: {
  modpackId: string;
  file: SchematicFile;
  mcVersion: string | undefined;
  resources: Resources | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setVisible(true);
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    setSrc(null);
    if (!visible || !resources || !mcVersion) return;
    let cancelled = false;
    void getSchematicThumbnail({ modpackId, path: file.path, size: file.size, sha1: file.sha1 }, mcVersion, resources).then((url) => {
      if (!cancelled) setSrc(url);
    });
    return () => {
      cancelled = true;
    };
  }, [visible, resources, mcVersion, modpackId, file.path, file.size, file.sha1]);

  return (
    <div ref={ref} className="h-11 w-11 rounded shrink-0 bg-black/30 flex items-center justify-center overflow-hidden">
      {src ? (
        <img src={src} alt="" draggable={false} className="h-full w-full object-contain p-0.5 animate-in fade-in duration-300" />
      ) : (
        <Box className="h-5 w-5 text-muted-foreground" />
      )}
    </div>
  );
}

/** One installed schematic, laid out like a mod/shader row (InstalledContentRow):
 *  icon, name + format, the file's path in mono, and the same action capsule. */
function SchematicRow({
  modpackId,
  mcVersion,
  resources,
  file,
  busy,
  onOpen,
  onDelete,
  onSave,
  onShare,
  onRename,
}: {
  modpackId: string;
  mcVersion: string | undefined;
  resources: Resources | null;
  file: SchematicFile;
  busy: boolean;
  onOpen: () => void;
  onDelete: () => void;
  onSave: () => void;
  onShare: () => void;
  onRename: () => void;
}) {
  const base = file.path.slice(file.path.lastIndexOf("/") + 1);
  const ext = base.match(SCHEMATIC_EXT)?.[1]?.toLowerCase();
  const name = base.replace(SCHEMATIC_EXT, "");
  return (
    <ContentContextMenu onSave={onSave} onShare={onShare} onRename={onRename}>
    <div className="flex items-center gap-3 px-3 py-2.5 text-xs bg-card/50 rounded-md w-full [content-visibility:auto] [contain-intrinsic-size:auto_66px] relative border border-accent/15 hover:border-accent/35 transition-colors before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:content-[''] before:bg-[linear-gradient(to_right,transparent,hsl(var(--accent)/0.55),transparent)]">
      <div onClick={onOpen} className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
        <SchematicThumb modpackId={modpackId} file={file} mcVersion={mcVersion} resources={resources} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <p className="text-gray-100 font-medium text-base truncate">{name}</p>
            <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-accent shrink-0">
              {file.source === "worldedit" ? t("WorldEdit") : t("Litematica")}
            </span>
          </div>
          {/* Where a mod shows its file name: the schematic's file type. */}
          <p className="text-muted-foreground text-[11px] truncate" title={file.path}>
            {ext ? SCHEMATIC_TYPE[ext] ?? `.${ext}` : t("Esquema")}
          </p>
        </div>
      </div>
      <div className="flex items-center shrink-0 rounded-lg border border-white/15 bg-white/[0.03] p-0.5">
        <Hint label={t("Ver en 3D")}>
          <button
            type="button"
            onClick={onOpen}
            className="h-7 w-7 flex items-center justify-center rounded-md text-muted-foreground hover:bg-white/10 hover:text-foreground transition-colors"
          >
            <Eye className="h-4 w-4" />
          </button>
        </Hint>
        <span className="mx-1 h-4 w-px bg-white/15" aria-hidden />
        <Hint label={t("Eliminar")}>
          <button
            type="button"
            onClick={onDelete}
            disabled={busy}
            className="h-7 w-7 flex items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/15 hover:text-destructive transition-colors disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
          </button>
        </Hint>
      </div>
    </div>
    </ContentContextMenu>
  );
}

/** One row of the installed-content list. Memoized (with stable callbacks from
 *  the page) so a 200-mod list doesn't re-render on every unrelated state change
 *  of the page. No framer-motion inside: plain elements, opened with a click. */
const InstalledContentRow = memo(function InstalledContentRow({
  path,
  category,
  mandatory,
  external,
  title,
  match,
  curseforge,
  flags,
  update,
  busy,
  dependentTitles,
  missingDeps,
  canToggle,
  toggleLockedReason,
  notInstalled,
  disabled,
  onToggle,
  onOpen,
  onUpdate,
  onDelete,
  onSave,
  onShare,
  onInstallMissing,
  marked,
  selecting,
  onMarkToggle,
}: InstalledContentRowProps) {
  // The mark check shows on hover through CSS (group-hover), no state.
  const showCheck = marked || selecting;
  const CategoryIcon = CATEGORY_META[category].icon;
  const isDependency = !!dependentTitles?.length;
  return (
    <ContentContextMenu onSave={() => onSave(category, path)} onShare={() => onShare(category, path)}>
    <div
      data-flip-key={path}
      className="group/row flex items-center gap-3 px-3 py-2.5 text-xs bg-card/50 rounded-md w-full [content-visibility:auto] [contain-intrinsic-size:auto_66px] relative border border-accent/15 hover:border-accent/35 transition-colors before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:content-[''] before:bg-[linear-gradient(to_right,transparent,hsl(var(--accent)/0.55),transparent)]"
    >
      {/* The mark check: no width while hidden (the -mr cancels the row's gap),
          so on hover the icon and name slide right to make room for it. */}
      <div
        className={`shrink-0 flex items-center overflow-hidden transition-[width,margin,opacity] duration-200 ease-out ${
          showCheck ? "w-4 opacity-100" : "w-0 -mr-3 opacity-0 group-hover/row:w-4 group-hover/row:mr-0 group-hover/row:opacity-100"
        }`}
      >
        <Checkbox
          checked={marked}
          onCheckedChange={() => onMarkToggle(path)}
          tabIndex={showCheck ? 0 : -1}
          aria-label={marked ? t("Desmarcar") : t("Marcar")}
          // The instance's accent (like Jugar), not the theme's orange primary.
          className="border-white/40 data-[state=checked]:bg-accent data-[state=checked]:border-accent data-[state=checked]:text-accent-foreground [&_svg]:h-3.5 [&_svg]:w-3.5"
        />
      </div>
      <div
        onClick={() => match && onOpen(path)}
        className={`flex items-center gap-3 min-w-0 flex-1 transition-opacity ${match ? "cursor-pointer" : ""} ${
          disabled || notInstalled ? "opacity-45 grayscale" : ""
        }`}
      >
        {/* Dependency: a chain seal on the icon's corner (who needs it: the counter by the name). */}
        <div className="relative shrink-0">
        {match?.iconUrl ? (
          <img
            src={match.iconUrl}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="h-11 w-11 rounded shrink-0 object-cover bg-black/30"
          />
        ) : match ? (
          <div className="h-11 w-11 rounded shrink-0 bg-black/30 flex items-center justify-center">
            <CategoryIcon className="h-5 w-5 text-muted-foreground" />
          </div>
        ) : curseforge?.iconUrl ? (
          <img
            src={curseforge.iconUrl}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="h-11 w-11 rounded shrink-0 object-cover bg-black/30"
          />
        ) : (
          <div className="h-11 w-11 rounded shrink-0 bg-black/30 flex items-center justify-center">
            <CategoryIcon className="h-5 w-5 text-muted-foreground" />
          </div>
        )}
        {isDependency && (
          <span
            aria-hidden
            className="pointer-events-none absolute -right-1.5 -bottom-1.5 h-[18px] w-[18px] rounded-full bg-accent text-accent-foreground ring-2 ring-card flex items-center justify-center"
          >
            <Link2 className="h-2.5 w-2.5" strokeWidth={3} />
          </span>
        )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <p className="text-gray-100 font-medium text-base truncate">{title}</p>
            {curseforge && !notInstalled && (
              <Tooltip>
                <TooltipTrigger asChild>
                  {curseforge.pageUrl ? (
                    <a
                      href={curseforge.pageUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => e.stopPropagation()}
                      className="rounded-full border border-[#f16436]/40 bg-[#f16436]/15 px-2 py-0.5 text-[10px] font-semibold text-[#f68a65] shrink-0 hover:bg-[#f16436]/25"
                    >
                      {t("CurseForge")}
                    </a>
                  ) : (
                    <span className="rounded-full border border-[#f16436]/40 bg-[#f16436]/15 px-2 py-0.5 text-[10px] font-semibold text-[#f68a65] shrink-0 cursor-default">
                      {t("CurseForge")}
                    </span>
                  )}
                </TooltipTrigger>
                <TooltipContent side="bottom" className="max-w-xs">
                  {t("De CurseForge: {versionName}.", { versionName: curseforge.versionName })}
                </TooltipContent>
              </Tooltip>
            )}
            {external && !notInstalled && (
              <InfoTip
                tone="danger"
                icon={AlertTriangle}
                title={t("Fuera del catálogo")}
                trigger={
                  <span className="inline-flex shrink-0 cursor-default text-red-500" aria-label={t("No es de Modrinth ni de ALaunchi")}>
                    <AlertTriangle className="h-4 w-4" strokeWidth={2.5} />
                  </span>
                }
              >
                {t("Este archivo no es de Modrinth ni de ALaunchi: el launcher no puede buscarle actualizaciones ni volver a descargarlo.")}
              </InfoTip>
            )}
            {(disabled || notInstalled) && (
              <span className="rounded-full border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] font-medium text-muted-foreground shrink-0">
                {notInstalled ? t("No instalado") : t("Desactivado")}
              </span>
            )}
            {!disabled && !notInstalled && !!missingDeps?.length && (
              <MissingDepsWarning deps={missingDeps} onInstall={onInstallMissing} />
            )}
            {flags && <ModDisclosuresBadge disclosures={flags.disclosures} />}
            {flags && category === "mods" && <ModSideBadge environment={flags.environment} source={curseforge ? "curseforge" : "modrinth"} />}
            {isDependency && (
              <InfoTip
                tone="info"
                icon={Link2}
                title={tn(dependentTitles!.length, "Lo necesita 1 mod", "Lo necesitan {n} mods")}
                trigger={
                  <span className="inline-flex items-center gap-1 rounded-md border border-white/15 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground hover:text-gray-200 hover:border-white/25 transition-colors shrink-0 cursor-default">
                    <CornerUpLeft className="h-3 w-3 shrink-0" />
                    {dependentTitles!.length === 1 ? t("1 mod") : t("{count} mods", { count: dependentTitles!.length })}
                  </span>
                }
              >
                {t("Si lo quitas o lo desactivas, estos dejarán de funcionar:")}
                <InfoList items={dependentTitles!} />
              </InfoTip>
            )}
          </div>
          <p className="text-muted-foreground text-[11px] font-mono truncate select-text">{fileName(path)}</p>
        </div>
      </div>
      {/* Update · on/off · delete as one capsule with lines between them (like
          the ⋮ menu). Every slot is always there so the columns line up row
          after row: ↻ is faint until there's a new version (then an accent
          dot marks it), and on files the modpack requires ✕ becomes a lock. */}
      {(category === "mods" || (!mandatory && !notInstalled)) && (
        <div className="flex items-center shrink-0 rounded-lg border border-white/15 bg-white/[0.03] p-0.5">
          <button
            onClick={() => onUpdate(category, path)}
            disabled={busy || mandatory || notInstalled || !update}
            title={update && !mandatory && !notInstalled ? t("Actualizar a v{versionNumber}", { versionNumber: update.versionNumber }) : t("Sin actualizaciones")}
            className="relative h-7 w-7 flex items-center justify-center rounded-md text-muted-foreground hover:bg-white/10 hover:text-foreground transition-colors disabled:pointer-events-none"
          >
            {busy && update ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className={`h-4 w-4 ${update && !mandatory && !notInstalled ? "" : "opacity-30"}`} strokeWidth={2.75} />
            )}
            {update && !mandatory && !notInstalled && !busy && (
              <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
            )}
          </button>
          <span className="mx-1 h-4 w-px bg-white/15" aria-hidden />
          {/* Mods: the switch's slot is always there (empty when the row can't
              be toggled), so every switch lines up. */}
          {category === "mods" && (
            <>
              <span className="w-11 flex items-center justify-center">
                {canToggle && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="flex items-center">
                        <Switch
                          checked={!disabled}
                          disabled={busy || !!toggleLockedReason}
                          onCheckedChange={(on) => onToggle(path, on)}
                          aria-label={disabled ? t("Activar mod") : t("Desactivar mod")}
                          // The instance's accent (like Jugar), not the theme's orange primary.
                          className="data-[state=checked]:bg-accent data-[state=unchecked]:bg-white/20"
                        />
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="max-w-xs">
                      {toggleLockedReason ?? (disabled ? t("Activar mod") : t("Desactivar mod (no se carga al jugar)"))}
                    </TooltipContent>
                  </Tooltip>
                )}
              </span>
              <span className="mx-1 h-4 w-px bg-white/15" aria-hidden />
            </>
          )}
          {mandatory || notInstalled ? (
            <span
              data-tour={mandatory ? "manager-locked" : undefined}
              title={mandatory ? t("Obligatorio del modpack") : undefined}
              className="h-7 w-7 flex items-center justify-center text-muted-foreground"
            >
              {mandatory && <Lock className="h-3.5 w-3.5 opacity-40" strokeWidth={2.75} />}
            </span>
          ) : (
            <Hint label={t("Eliminar")}>
              <button
                onClick={() => onDelete(category, path)}
                disabled={busy}
                data-tour="manager-optional"
                className="h-7 w-7 flex items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/20 hover:text-destructive transition-colors disabled:opacity-50"
              >
                <X className="h-4 w-4" strokeWidth={2.75} />
              </button>
            </Hint>
          )}
        </div>
      )}
    </div>
    </ContentContextMenu>
  );
});

/** A content file staged for writing, once classified/hashed/conflict-checked —
 *  either "write it now" (no conflict) or waiting on the user's choice in the
 *  version-conflict dialog. */
interface StagedContentWrite {
  category: Category;
  targetPath: string;
  size: number;
  sha1: string;
  write: { fileBase64: string };
  modrinthMatch: ModrinthMatch | null;
}

const EMPTY_CATEGORIES: Record<Category, any[]> = { mods: [], shaderpacks: [], resourcepacks: [] };

/**
 * The instance manager (/modpack/:id — ModpackDetail is the route). With `embeddedId` it renders inside
 * another page instead (the online instance page's middle column): no banner,
 * no animated background, full width, and the pack's own header card hidden
 * (that page has its own) — the mod detail / search headers still show. The
 * parent element must be the scroll container.
 */
export default function ModpackDetail() {
  return <ModpackManager />;
}

/** Width (px) the Play group grows to, leftwards, while installing/opening. */
const PLAY_PROGRESS_WIDTH = 360;

/** Elements of the embedding page that receive the manager's Play group and
 *  "Contenido adicional" card (see playGroup/extrasCard). */
export interface ManagerHeaderSlots {
  actions: HTMLElement | null;
  extras: HTMLElement | null;
}

const EMOTE_STORE_URL = "https://emotes.redlance.org/";
const EMOTE_STORE_NOTICE_KEY = "alaunchi_emote_store_notice_seen";
/** Per-instance "don't show again" for the drag-and-drop hint (`<prefix><instanceId>`). */
const DROP_HINT_HIDDEN_PREFIX = "alaunchi_drop_hint_hidden:";

function readDropHintHidden(instanceId: string | undefined): boolean {
  if (!instanceId) return false;
  try {
    return localStorage.getItem(DROP_HINT_HIDDEN_PREFIX + instanceId) === "1";
  } catch {
    return false;
  }
}

export function ModpackManager({ embeddedId, slots }: { embeddedId?: string; slots?: ManagerHeaderSlots }) {
  const params = useParams<{ id: string }>();
  const id = embeddedId ?? params.id;
  const embedded = !!embeddedId;
  const outerRef = useRef<HTMLDivElement | null>(null);
  const [, setLocation] = useLocation();
  const { modpacks, pastModpacks, loadModpacks } = useModpacks();
  const { instances, loadInstances } = useCustomInstances();
  const movedPanels = useOnlinePanels((s) => s.moved);
  const contentLayout = useOnlinePanels((s) => s.contentLayout);
  const wideWindow = useWideLayout();
  const myUsername = useAuth((s) => s.username);

  const pack =
    modpacks.find((p) => p.id === id) ??
    instances.find((p) => p.id === id) ??
    pastModpacks.find((p) => p.id === id && p.installed);
  const { busy: playBusy, running: playRunning, runState: playRunState, toggle: playToggle } = useLaunchModpack(pack);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const playProgress = useInstanceProgress(pack?.id);
  // While installing/opening, the Play group widens to the LEFT (its right edge
  // stays put, the pack info gives up the room) so the whole phase label reads
  // well. (Embedded, the Play group lives in another page's header.)
  const progressWide = playProgress.active && !embedded;
  useDynamicAccent(pack?.bannerUrl || pack?.imageUrl);

  // Animated background (same SwellLight as the Hub's "Mis instancias"), tinted
  // with the dominant color of the instance's icon — not the banner — so every
  // instance gets its own. null until the color is known, so it never flashes
  // the default blue first.
  const theme = useTheme((s) => s.theme);
  const animatedBackground = useAnimatedBackground((s) => s.enabled);
  const [iconHsl, setIconHsl] = useState<HSL | null>(null);
  const adaptiveColor = useAdaptiveColor((s) => s.enabled);
  useEffect(() => {
    let cancelled = false;
    setIconHsl(null);
    extractDominantColor(pack?.imageUrl).then((hsl) => {
      if (!cancelled) setIconHsl(hsl ?? { h: 205, s: 90, l: 55 }); // --accent's default
    });
    return () => {
      cancelled = true;
    };
  }, [pack?.id, pack?.imageUrl, adaptiveColor]);
  const swellColors = useMemo(() => {
    if (!iconHsl) return null;
    const { h, s, l } = iconHsl;
    // Same idea as the Hub's light/dark pair: on a light background the light
    // needs a darker tone and dark highlights to show; on dark, a mid tone with
    // pale highlights. Lightness is clamped so very dark/pale icons still glow.
    return theme === "light"
      ? { color: `hsl(${h} ${s}% ${Math.min(l, 44)}%)`, glint: `hsl(${h} ${s}% 18%)` }
      : { color: `hsl(${h} ${Math.max(s, 55)}% ${Math.min(Math.max(l, 45), 62)}%)`, glint: `hsl(${h} ${s}% 78%)` };
  }, [iconHsl, theme]);

  const [loading, setLoading] = useState(false);
  const [content, setContent] = useState<Record<Category, SnapshotEntry[]> | null>(null);
  const [optionalContent, setOptionalContent] = useState<Record<Category, InstanceFile[]>>(EMPTY_CATEGORIES);
  // Mods the player turned off, by their enabled path ("mods/foo.jar") — on
  // disk they're "mods/foo.jar.disabled" (see diskPath below).
  const [disabledMods, setDisabledMods] = useState<Set<string>>(new Set());
  // Optional pack files missing from disk (unpicked optional group / deleted).
  const [notInstalled, setNotInstalled] = useState<Set<string>>(new Set());
  // "Contenido adicional" screen: the live manifest (its optional groups),
  // what's on disk, and the group choice saved in the instance's meta.
  const [extrasOpen, setExtrasOpen] = useState(false);
  const [packManifest, setPackManifest] = useState<SnapshotManifest | null>(null);
  const [localPaths, setLocalPaths] = useState<Set<string>>(new Set());
  const [savedGroupChoice, setSavedGroupChoice] = useState<OptionalGroupChoice | null>(null);
  // Bumped to re-run the content load (after applying a new group choice).
  const [contentReloadKey, setContentReloadKey] = useState(0);
  // "Actualizar todo" running for the current category.
  const [updatingAll, setUpdatingAll] = useState(false);
  // A crash diagnosis fix disabled mods / reset a config: show the change.
  const crashFixesApplied = useCrashDiagnosis((s) => s.fixesApplied);
  useEffect(() => {
    if (crashFixesApplied) setContentReloadKey((k) => k + 1);
  }, [crashFixesApplied]);
  useEffect(() => setExtrasOpen(false), [id]);
  /** Where a listed file actually is on disk. */
  const diskPath = (path: string) => (disabledMods.has(path) ? `${path}${DISABLED_SUFFIX}` : path);
  const forgetDisabled = (...paths: (string | undefined)[]) =>
    setDisabledMods((prev) => {
      if (!paths.some((p) => p && prev.has(p))) return prev;
      const next = new Set(prev);
      for (const p of paths) if (p) next.delete(p);
      return next;
    });
  const [modrinthMatches, setModrinthMatches] = useState<Map<string, ModrinthMatch>>(new Map());
  // Files Modrinth and the library don't know, identified on CurseForge by
  // fingerprint (display only: name, icon, link — no updates/downloads yet).
  const [curseforgeMatches, setCurseforgeMatches] = useState<Map<string, CurseForgeMatch>>(new Map());
  const [updates, setUpdates] = useState<Map<string, ModrinthUpdate>>(new Map());
  // Where each identified project runs (client/server) and what its author
  // declares (AI, telemetry, paid features) — by projectId, one batched
  // search for every project not fetched yet.
  const [projectFlags, setProjectFlags] = useState<Record<string, ModrinthProjectFlags>>({});
  useEffect(() => {
    const ids = Array.from(
      new Set(
        Array.from(modrinthMatches.values())
          .map((m) => m.projectId)
          .filter((pid) => pid && !isLibraryProjectId(pid) && !isCurseForgeId(pid) && !(pid in projectFlags))
      )
    );
    if (ids.length === 0) return;
    let cancelled = false;
    getProjectFlags(ids).then((found) => {
      if (cancelled || Object.keys(found).length === 0) return;
      setProjectFlags((prev) => ({ ...prev, ...found }));
    });
    return () => {
      cancelled = true;
    };
    // projectFlags is read only to skip ids already fetched.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modrinthMatches]);
  // For each installed mod (by path), the projectIds its current version
  // requires — drives the "Requerido por…" badge, the delete warning and the
  // orphaned-dependency cleanup offer on the installed list.
  const [modRequires, setModRequires] = useState<Map<string, string[]>>(new Map());
  // A pending delete of a mod other installed mods still require.
  const [depDeleteConfirm, setDepDeleteConfirm] = useState<{ c: Category; path: string; dependents: string[] } | null>(null);
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState<{ c: Category; paths: string[]; neededBy: string[] } | null>(null);
  const [sortAsc, setSortAsc] = useState(true);
  // Extra sort keys of the installed list, applied before the name order:
  // dependencies to the top/bottom (mods only), and pending updates first with
  // recently updated items sunk to the very end in the order they were updated.
  const [dependencySort, setDependencySort] = useState<"off" | "first" | "last">("off");
  const [updatesSort, setUpdatesSort] = useState(false);
  const [recentUpdates, setRecentUpdates] = useState<RecentUpdates>({});
  useEffect(() => {
    setRecentUpdates(id ? loadRecentUpdates(id) : {});
  }, [id]);
  const [busyPaths, setBusyPaths] = useState<Set<string>>(new Set());
  const [totalPlaytimeMs, setTotalPlaytimeMs] = useState(0);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingInstance, setDeletingInstance] = useState(false);
  const [keepInstanceFiles, setKeepInstanceFiles] = useState(false);

  // Drag-and-drop / file-picker content adding — works from anywhere on the page,
  // auto-detecting mod/shader/resourcepack/emote/schematic and routing accordingly.
  const [dropActive, setDropActive] = useState(false);
  // The hint can be dismissed per instance — it comes back in every other one.
  const [dropHintHidden, setDropHintHidden] = useState(() => readDropHintHidden(id));
  useEffect(() => {
    setDropHintHidden(readDropHintHidden(id));
  }, [id]);
  const hideDropHint = () => {
    setDropHintHidden(true);
    if (!id) return;
    try {
      localStorage.setItem(DROP_HINT_HIDDEN_PREFIX + id, "1");
    } catch {
      /* storage unavailable: hidden for this visit only */
    }
  };
  const [versionChoice, setVersionChoice] = useState<{
    staged: StagedContentWrite;
    existingPath: string;
    existingLabel: string;
  } | null>(null);

  // The tabs band's height is NOT kept in state: it changes on every frame while its
  // rows fold, and a state update per frame re-rendered this whole page (choppy
  // animation). Nothing needs it since the sort row moved inside the band.
  const tabsElRef = useRef<HTMLDivElement | null>(null);
  const tabsRowRef = useCallback((node: HTMLDivElement | null) => {
    tabsElRef.current = node;
  }, []);
  const sortRowElRef = useRef<HTMLDivElement | null>(null);
  // Contenido/Capturas don't fold with a height animation any more (it re-laid out
  // the whole list and repainted the band's blur every frame, and the browser's
  // scroll anchoring fought the wheel — choppy). The band sticks at
  // `top: -sectionFold` instead: the row scrolls away with the content like any
  // other line and the rest of the band stays pinned, with no layout change at all.
  // sectionFold = the row's height + the band's gap-3.
  const [sectionFold, setSectionFold] = useState(0);
  const sectionRoRef = useRef<ResizeObserver | null>(null);
  const sectionRowRef = useCallback((node: HTMLDivElement | null) => {
    sectionRoRef.current?.disconnect();
    sectionRoRef.current = null;
    if (!node) {
      setSectionFold(0);
      return;
    }
    const ro = new ResizeObserver(() => setSectionFold(node.offsetHeight + 12));
    ro.observe(node);
    sectionRoRef.current = ro;
  }, []);

  // The content card is fixed and scrolls inside, also embedded (the band sticks to
  // the card's top). Scrolled down in it → the sort row folds away after a while
  // (Contenido/Capturas just scroll out, see sectionFold).
  const [contentScrolled, setContentScrolled] = useState(false);
  // Mirrors of the two states read on every scroll / pointer move: setState is
  // only called when the value actually flips, so scrolling doesn't queue a
  // render of this (huge) component per event.
  const contentScrolledRef = useRef(false);
  const pointerNearBandRef = useRef(false);
  // …and 2 s after that, the sort/filter row folds away too (back at the top it returns).
  const [sortRowHidden, setSortRowHidden] = useState(false);
  // The cursor over the band or just under it (24px) brings the folded row back.
  const [pointerNearBand, setPointerNearBand] = useState(false);
  useEffect(() => {
    if (!contentScrolled) {
      setSortRowHidden(false);
      return;
    }
    const t = setTimeout(() => setSortRowHidden(true), 2000);
    return () => clearTimeout(t);
  }, [contentScrolled]);
  // The card that scrolls — for the floating "back to top" button.
  const cardScrollRef = useRef<HTMLDivElement>(null);
  /** Re-sorting while scrolled down: back to the list's first rows, but not to 0 —
   *  just past Contenido/Capturas (sectionFold), so the band stays as it was. */
  const scrollListToFirst = () => {
    if (contentScrolled) cardScrollRef.current?.scrollTo({ top: Math.max(1, sectionFold), behavior: "smooth" });
  };

  // Mod detail view (opened by clicking a row's icon/name).
  const [selectedModPath, setSelectedModPath] = useState<string | null>(null);
  const [panelDirection, setPanelDirection] = useState(1);
  // The list and a mod's page (or Contenido adicional) share the card's
  // scroll. Leaving the list keeps where it was; the other view starts at its top
  // and coming back puts the list where it was (applied once the sweep swaps the
  // content — AnimatePresence's onExitComplete below).
  const inCardList = !selectedModPath && !extrasOpen;
  const inCardListRef = useRef(inCardList);
  inCardListRef.current = inCardList;
  const listScrollTopRef = useRef(0);
  const wasInCardListRef = useRef(true);
  useEffect(() => {
    if (wasInCardListRef.current && !inCardList) listScrollTopRef.current = cardScrollRef.current?.scrollTop ?? 0;
    wasInCardListRef.current = inCardList;
  }, [inCardList]);
  // One mod's page to another (a dependency link): same view, so no swap — reset here.
  const prevSelectedModRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevSelectedModRef.current && selectedModPath && prevSelectedModRef.current !== selectedModPath) {
      cardScrollRef.current?.scrollTo({ top: 0 });
    }
    prevSelectedModRef.current = selectedModPath;
  }, [selectedModPath]);
  const restoreCardScroll = () => {
    const el = cardScrollRef.current;
    if (el) el.scrollTop = inCardListRef.current ? listScrollTopRef.current : 0;
  };
  // The card's views: the pack's content list, a mod's page, Contenido
  // adicional. The list is NEVER unmounted while you look at a mod — it's
  // swept out and hidden (display:none), and shown again on the way back.
  // Re-mounting a 150-mod list cost ~200–300 ms of blocked main thread right in
  // the middle of the sweep (measured): that was the stutter going in and out.
  // `packShown` lags behind the target view: false only once the list's
  // sweep-out ended, true again once the other view's sweep-out ended.
  const [packShown, setPackShown] = useState(true);
  const cardTargetViewRef = useRef<"pack" | "mod" | "extras">("pack");
  const packShownMountedRef = useRef(false);
  useLayoutEffect(() => {
    if (!packShownMountedRef.current) {
      packShownMountedRef.current = true;
      return;
    }
    // Back on the list: where it was; on another view: its top.
    restoreCardScroll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packShown]);
  const [modDetailTab, setModDetailTab] = useState<ModDetailTab>("description");
  const [modDetailLoading, setModDetailLoading] = useState(false);
  const [projectDetail, setProjectDetail] = useState<ModrinthProjectDetail | null>(null);
  const [modVersions, setModVersions] = useState<ModrinthUpdate[]>([]);
  const [translatedDescription, setTranslatedDescription] = useState<string | null>(null);
  const [showOriginalDescription, setShowOriginalDescription] = useState(false);
  const [dependencies, setDependencies] = useState<ModrinthDependency[]>([]);
  const [dependenciesLoading, setDependenciesLoading] = useState(false);
  const [isModFavorited, setIsModFavorited] = useState(false);

  // Browse/search Modrinth to install new content into the active category.
  const [activeCategory, setActiveCategory] = useState<Category>("mods");
  const [searchMode, setSearchMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchHit[]>([]);
  const [popularResults, setPopularResults] = useState<SearchHit[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [resultsOffset, setResultsOffset] = useState(0);
  const [hasMoreResults, setHasMoreResults] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const [sortBy, setSortBy] = useState<ModrinthSort>("downloads");
  const [genreFilter, setGenreFilter] = useState<string | null>(null);
  const [availableGenres, setAvailableGenres] = useState<string[]>([]);

  // A mod counts as present whether it ships with the pack (mandatory) or the
  // player added it themselves (optional) — private instances have no manifest,
  // so everything there is optional. Matches the jar name or the Modrinth title.
  const hasMod = (pattern: RegExp) =>
    [...(content?.mods ?? []), ...optionalContent.mods].some(
      (f) => pattern.test(fileName(f.path)) || pattern.test(modrinthMatches.get(f.path)?.title ?? curseforgeMatches.get(f.path)?.title ?? "")
    );

  // Emotecraft emotes — a separate, read-only tab alongside mods/shaders/resourcepacks,
  // shown when that mod is installed (mandatory or optional).
  const [emotesOpen, setEmotesOpen] = useState(false);
  const [emotes, setEmotes] = useState<EmoteFile[]>([]);
  const [emotesLoading, setEmotesLoading] = useState(false);
  const [selectedEmote, setSelectedEmote] = useState<EmoteFile | null>(null);
  const [emoteStoreNoticeOpen, setEmoteStoreNoticeOpen] = useState(false);
  // The emote "store" is RedlanceEmotes' own site, in the default browser: its
  // downloads need a Redlance sign-in behind a Cloudflare check that blocks
  // any embedded browser. The first time, say so — and how to import.
  const openEmoteStore = () => {
    let seen = false;
    try {
      seen = localStorage.getItem(EMOTE_STORE_NOTICE_KEY) === "1";
    } catch {
      /* no storage: just show the notice */
    }
    if (seen) window.open(EMOTE_STORE_URL, "_blank");
    else setEmoteStoreNoticeOpen(true);
  };
  const emotecraftInstalled = hasMod(/emotecraft/i);

  // Schematics (.litematic/.schem/.schematic/.nbt) — same read-only-tab pattern as
  // emotes. The button shows when Litematica (or its Forge port Forgematica) is
  // installed, or when the recursive folder scan (below, tied to instance load)
  // already found files (e.g. WorldEdit schematics without Litematica).
  const litematicaInstalled = hasMod(/litematica|forgematica/i);
  const [schematicsOpen, setSchematicsOpen] = useState(false);
  const [schematics, setSchematics] = useState<SchematicFile[]>([]);
  const [selectedSchematic, setSelectedSchematic] = useState<SchematicFile | null>(null);

  // Vanilla F2 screenshots — same read-only-tab pattern as Emotes/Esquemas, but
  // always shown (once the pack is installed) since screenshots are a vanilla
  // feature, not gated behind any mod or prior content.
  const [screenshotsOpen, setScreenshotsOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryActionsEl, setSummaryActionsEl] = useState<HTMLDivElement | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  // A top-level section other than Contenido: its tabs and actions don't apply.
  const otherSectionOpen = screenshotsOpen || summaryOpen || versionsOpen;
  /** Emotes / Esquemas / Capturas / Resumen / Versiones instead of a content list. */
  const sectionOpen = emotesOpen || schematicsOpen || otherSectionOpen;
  /** Content lists already shown for this instance: they stay mounted (hidden)
   *  from then on — see where the lists are rendered. */
  const visitedCategoriesRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    visitedCategoriesRef.current = new Set();
  }, [id]);
  const [screenshots, setScreenshots] = useState<ScreenshotFile[]>([]);
  const [screenshotsLoading, setScreenshotsLoading] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; title?: string } | null>(null);
  const [lightboxLoading, setLightboxLoading] = useState(false);
  // The Modrinth gallery the open image came from (a mod's, or the modpack's
  // Resumen) — for the viewer's prev/next. Null for screenshots.
  const [lightboxList, setLightboxList] = useState<{ src: string; title?: string }[] | null>(null);
  // Latest screenshot asked for: moving through them quickly must not let an
  // older, slower read overwrite the one on screen.
  const screenshotLoadRef = useRef(0);
  const openScreenshot = async (shot: ScreenshotFile) => {
    const token = ++screenshotLoadRef.current;
    setLightboxList(null);
    setLightboxImage({ src: shot.thumbnailDataUrl ?? "", title: shot.fileName });
    setLightboxLoading(true);
    try {
      const base64 = await readInstanceFile(id!, `screenshots/${shot.fileName}`);
      if (token !== screenshotLoadRef.current) return;
      setLightboxImage({ src: `data:image/png;base64,${base64}`, title: shot.fileName });
    } catch (e: any) {
      if (token === screenshotLoadRef.current) toast.error(e?.message || t("No se pudo cargar la captura."));
    } finally {
      if (token === screenshotLoadRef.current) setLightboxLoading(false);
    }
  };

  // Online schematic search (unofficial aggregator API, see src/services/minemev.ts)
  // — a sub-mode inside the Esquemas panel, not a separate top-level entry.
  const [schematicOnlineMode, setSchematicOnlineMode] = useState(false);
  const [schematicQuery, setSchematicQuery] = useState("");
  const [schematicResults, setSchematicResults] = useState<MinemevSearchHit[]>([]);
  const [schematicSearchLoading, setSchematicSearchLoading] = useState(false);
  const [schematicBackendDown, setSchematicBackendDown] = useState(false);
  const [schematicPage, setSchematicPage] = useState(1);
  const [schematicHasMore, setSchematicHasMore] = useState(true);
  const [schematicLoadingMore, setSchematicLoadingMore] = useState(false);
  const schematicSentinelRef = useRef<HTMLDivElement | null>(null);

  const [selectedOnlinePost, setSelectedOnlinePost] = useState<MinemevSearchHit | null>(null);
  const [onlinePostDetail, setOnlinePostDetail] = useState<MinemevPostDetail | null>(null);
  const [onlinePostFiles, setOnlinePostFiles] = useState<MinemevFile[]>([]);
  const [onlineDetailLoading, setOnlineDetailLoading] = useState(false);
  const [downloadingFileId, setDownloadingFileId] = useState<number | null>(null);

  const myUuid = useAuth((s) => s.uuid);
  const myPreviewSkinUrl = usePlayerSkinUrl(myUuid);
  const selectedEmoteData = useEmotePreview(id, selectedEmote?.fileName);

  const { structure: selectedSchematicStructure, error: selectedSchematicError } = useSchematicPreview(id, selectedSchematic?.path);
  // Kick off resource loading as soon as the panel opens (not just once a file is
  // picked) so the slow first-time-per-version jar extraction has a head start.
  const schematicMcVersion = schematicsOpen || selectedSchematic ? pack?.minecraftVersion : undefined;
  const { resources: schematicResources, progress: schematicProgress, error: schematicResourcesError } =
    useSchematicResources(schematicMcVersion);
  // The open schematic's resources: vanilla + its modded blocks from this
  // instance's mods/ jars. Tied to the structure so a stale set is never shown.
  const [schematicViewerRes, setSchematicViewerRes] = useState<{ structure: Structure; resources: Resources } | null>(null);
  useEffect(() => {
    if (!schematicResources || !selectedSchematicStructure) return;
    let cancelled = false;
    void resourcesForStructure(schematicResources, id, selectedSchematicStructure).then((resources) => {
      if (!cancelled) setSchematicViewerRes({ structure: selectedSchematicStructure, resources });
    });
    return () => {
      cancelled = true;
    };
  }, [schematicResources, selectedSchematicStructure, id]);
  const schematicViewerResources =
    schematicViewerRes && schematicViewerRes.structure === selectedSchematicStructure ? schematicViewerRes.resources : null;

  // Debounced search — fires as soon as the online sub-tab opens (an empty query
  // returns a general "browse latest" feed rather than nothing) and again whenever
  // the query changes, resetting pagination each time.
  useEffect(() => {
    if (!schematicOnlineMode) return;
    let cancelled = false;
    setSchematicSearchLoading(true);
    setSchematicPage(1);
    setSchematicBackendDown(false);
    const delay = schematicQuery.trim() ? 350 : 0;
    const timer = setTimeout(() => {
      searchSchematicsOnline(schematicQuery, 1).then(({ hits, hasMore, ok }) => {
        if (cancelled) return;
        setSchematicResults(hits);
        setSchematicHasMore(hasMore);
        setSchematicBackendDown(!ok);
        setSchematicSearchLoading(false);
      });
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [schematicOnlineMode, schematicQuery]);

  const loadMoreSchematicResults = useCallback(() => {
    if (schematicLoadingMore || schematicSearchLoading || !schematicHasMore) return;
    const nextPage = schematicPage + 1;
    setSchematicLoadingMore(true);
    searchSchematicsOnline(schematicQuery, nextPage).then(({ hits, hasMore, ok }) => {
      if (ok) setSchematicResults((prev) => [...prev, ...hits]);
      setSchematicPage(nextPage);
      setSchematicHasMore(hasMore);
      setSchematicLoadingMore(false);
    });
  }, [schematicLoadingMore, schematicSearchLoading, schematicHasMore, schematicPage, schematicQuery]);

  useEffect(() => {
    if (!schematicOnlineMode || !schematicHasMore) return;
    const el = schematicSentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) loadMoreSchematicResults();
      },
      { rootMargin: "300px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [schematicOnlineMode, schematicHasMore, loadMoreSchematicResults]);

  useEffect(() => {
    if (!selectedOnlinePost) {
      setOnlinePostDetail(null);
      setOnlinePostFiles([]);
      return;
    }
    let cancelled = false;
    setOnlineDetailLoading(true);
    Promise.all([
      getSchematicPostDetail(selectedOnlinePost.vendor, selectedOnlinePost.uuid),
      listSchematicFiles(selectedOnlinePost.vendor, selectedOnlinePost.uuid),
    ]).then(([detail, files]) => {
      if (cancelled) return;
      setOnlinePostDetail(detail);
      setOnlinePostFiles(files);
      setOnlineDetailLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedOnlinePost]);

  const handleDownloadSchematicFile = async (file: MinemevFile) => {
    if (!pack || !selectedOnlinePost) return;
    setDownloadingFileId(file.id);
    try {
      const existing = new Set(schematics.map((s) => s.path));
      const targetPath = targetPathForSchematicFile(file, selectedOnlinePost.uuid, existing);
      await downloadInstanceFile(pack.id, targetPath, file.downloadUrl);
      setSchematics((prev) => [...prev, { path: targetPath, size: file.fileSize, source: "litematica", sha1: null }]);
      toast.success(t("{fileName} descargado.", { fileName: file.fileName }));
    } catch (e: any) {
      toast.error(e?.message || t("No se pudo descargar el esquema."));
    } finally {
      setDownloadingFileId(null);
    }
  };

  useEffect(() => {
    if (!emotesOpen || !id) return;
    let cancelled = false;
    setEmotesLoading(true);
    listEmotes(id)
      .then((result) => {
        if (cancelled) return;
        setEmotes(result);
        setEmotesLoading(false);
      })
      .catch((e: any) => {
        if (cancelled) return;
        setEmotes([]);
        setEmotesLoading(false);
        toast.error(e?.message || t("No se pudo leer la carpeta de emotes."));
      });
    return () => {
      cancelled = true;
    };
  }, [emotesOpen, id]);

  useEffect(() => {
    if (!screenshotsOpen || !id) return;
    let cancelled = false;
    setScreenshotsLoading(true);
    listScreenshots(id)
      .then((result) => {
        if (cancelled) return;
        setScreenshots(result);
        setScreenshotsLoading(false);
      })
      .catch((e: any) => {
        if (cancelled) return;
        setScreenshots([]);
        setScreenshotsLoading(false);
        toast.error(e?.message || t("No se pudo leer la carpeta de capturas."));
      });
    return () => {
      cancelled = true;
    };
  }, [screenshotsOpen, id]);

  // Mods opened from another mod's Dependencias tab, so "back" returns to the
  // mod you came from instead of all the way to the list.
  const [modHistory, setModHistory] = useState<string[]>([]);
  // ALaunchi's own mods (services/mod-library.ts): searched locally, shown first
  // among the add-content results, like a third site next to Modrinth and CurseForge.
  const [libraryMods, setLibraryMods] = useState<LibraryMod[]>([]);
  useEffect(() => subscribeLibraryMods(setLibraryMods, () => setLibraryMods([])), []);
  const [shareImage, setShareImage] = useState<ShareableImage | null>(null);
  const [shareContent, setShareContent] = useState<ContentToShare | null>(null);
  // "Cambiar nombre" on an emote / schematic: its name is its file's name.
  const [renaming, setRenaming] = useState<{ kind: "emote" | "schematic"; path: string; currentName: string } | null>(null);
  // Bloqueo de contenido: main removed files from this instance — keep the list in sync.
  useEffect(
    () =>
      onContentLockPurged(({ modpackId, deleted }) => {
        if (modpackId !== id) return;
        const gone = (p: string) => deleted.some((d) => p === d || p.startsWith(`${d}/`));
        setOptionalContent((prev) => ({
          ...prev,
          mods: prev.mods.filter((f) => !gone(f.path)),
          shaderpacks: prev.shaderpacks.filter((f) => !gone(f.path)),
          resourcepacks: prev.resourcepacks.filter((f) => !gone(f.path)),
        }));
      }),
    [id]
  );
  const [sharingInstance, setSharingInstance] = useState(false);
  const [duplicatingInstance, setDuplicatingInstance] = useState(false);
  const openMod = (path: string) => {
    setPanelDirection(1);
    setSelectedModPath(path);
    setModHistory([]);
  };
  const closeMod = () => {
    setPanelDirection(-1);
    if (modHistory.length > 0) {
      setSelectedModPath(modHistory[modHistory.length - 1]);
      setModHistory(modHistory.slice(0, -1));
      return;
    }
    setSelectedModPath(null);
  };

  useEffect(() => {
    if (modpacks.length === 0) loadModpacks();
    if (instances.length === 0) loadInstances();
  }, []);

  // Refetched on window focus too, so coming back from playing (alt-tab, or the
  // launcher regaining focus) shows the just-finished session without needing
  // to leave and re-enter this page.
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    const refresh = async () => {
      const meta = await getInstalledModpacksMeta();
      if (!cancelled) setTotalPlaytimeMs(meta[id]?.totalPlaytimeMs || 0);
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refresh);
    };
  }, [id]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    setModrinthMatches(new Map());
    setUpdates(new Map());
    setOptionalContent(EMPTY_CATEGORIES);
    setDisabledMods(new Set());
    setNotInstalled(new Set());
    setSelectedModPath(null);
    setEmotesOpen(false);
    setEmotes([]);
    setSchematicsOpen(false);
    setSchematics([]);
    setSchematicOnlineMode(false);
    setSchematicResults([]);
    setSelectedOnlinePost(null);
    setScreenshotsOpen(false);
    setSummaryOpen(false);
    setVersionsOpen(false);
    setScreenshots([]);

    (async () => {
      const source = findPackSource(pack ?? id);
      const manifest = source ? await fetchSnapshot(source.repoUrl, id, source.token) : null;
      if (cancelled) return;
      const manifestFiles = manifest?.files ?? [];
      setContent(categorize(manifestFiles));
      setPackManifest(manifest);

      let optionalFiles: InstanceFile[] = [];
      if (pack?.installed) {
        const [rawLocalFiles, schematicFiles] = await Promise.all([listInstanceFiles(id), listSchematics(id)]);
        // Disabled mods are listed under their enabled name, so a pack's own
        // optional mod that's switched off still lines up with its manifest
        // entry instead of showing twice.
        const disabled = new Set<string>();
        const localFiles = rawLocalFiles.map((f) => {
          if (!f.path.startsWith("mods/") || !f.path.endsWith(DISABLED_SUFFIX)) return f;
          const enabledPath = f.path.slice(0, -DISABLED_SUFFIX.length);
          disabled.add(enabledPath);
          return { ...f, path: enabledPath };
        });
        const mandatoryPaths = new Set(manifestFiles.map((f) => f.path));
        optionalFiles = localFiles.filter((f) => !mandatoryPaths.has(f.path));
        // Pack files that aren't on disk: an optional group the player didn't
        // pick, or an optional file they deleted.
        const onDisk = new Set(localFiles.map((f) => f.path));
        const missing = new Set(
          manifestFiles.filter((f) => f.required === false && categoryOf(f.path) && !onDisk.has(f.path)).map((f) => f.path)
        );
        const meta = await getInstalledModpacksMeta().catch(() => ({} as Record<string, any>));
        if (cancelled) return;
        setLocalPaths(onDisk);
        setSavedGroupChoice(meta[id]?.optionalGroupChoice ?? null);
        setNotInstalled(missing);
        setDisabledMods(disabled);
        setOptionalContent(categorize(optionalFiles));
        setSchematics(schematicFiles);
      }

      const allFiles = [...manifestFiles, ...optionalFiles];
      const [modrinthFound, libraryFound] = await Promise.all([
        identifyModrinthFiles(allFiles),
        identifyLibraryFiles(allFiles),
      ]);
      if (cancelled) return;
      // Our own library's jars aren't on Modrinth; Modrinth wins if both match.
      const matches = new Map([...libraryFound, ...modrinthFound]);
      setModrinthMatches(matches);

      // What neither knows: ask CurseForge, in the background (only files on
      // disk). They join the match map as "cf:" ids, so the mod page, versions
      // and updates work like Modrinth's.
      setCurseforgeMatches(new Map());
      setUpdates((prev) => new Map([...prev].filter(([, u]) => !isCurseForgeId(u.versionId))));
      if (pack?.installed) {
        const unknown = allFiles.filter((f) => categoryOf(f.path) && !matches.has(f.path)).map((f) => f.path);
        if (unknown.length > 0) {
          const optionalPaths = new Set(optionalFiles.map((f) => f.path));
          identifyCurseForgeFiles(id, unknown).then(async (found) => {
            if (cancelled || found.size === 0) return;
            setCurseforgeMatches(found);
            setModrinthMatches((prev) => {
              const next = new Map(prev);
              for (const [path, m] of found) {
                if (!next.has(path)) {
                  next.set(path, {
                    title: m.title,
                    iconUrl: m.iconUrl,
                    projectId: curseForgeProjectId(m.modId),
                    versionId: curseForgeVersionId(m.fileId),
                    versionNumber: m.versionName,
                  });
                }
              }
              return next;
            });
            if (!pack) return;
            const found2 = await Promise.all(
              [...found]
                .filter(([path]) => optionalPaths.has(path))
                .map(async ([path, m]) => {
                  const cat = categoryOf(path);
                  if (!cat) return null;
                  const latest = await latestCurseForgeVersion(m.modId, cat, pack.loaderType, pack.minecraftVersion);
                  return latest && latest.url && latest.versionId !== curseForgeVersionId(m.fileId) ? ([path, latest] as const) : null;
                })
            );
            if (cancelled) return;
            setUpdates((prev) => {
              const next = new Map(prev);
              for (const e of found2) if (e) next.set(e[0], e[1]);
              return next;
            });
          });
        }
      }

      if (pack && optionalFiles.length > 0) {
        const updateEntries = new Map<string, ModrinthUpdate>();
        // Modrinth files: every latest version in one batched request (by
        // hash); our own library's mods aren't on Modrinth, one by one.
        const fromModrinth: Array<{ path: string; sha1: string; category: InstallableCategory }> = [];
        const fromLibrary: Array<{ path: string; projectId: string }> = [];
        for (const f of optionalFiles) {
          const match = matches.get(f.path);
          const cat = categoryOf(f.path);
          if (!match || !cat) continue;
          if (isLibraryProjectId(match.projectId)) fromLibrary.push({ path: f.path, projectId: match.projectId });
          else if (f.sha1) fromModrinth.push({ path: f.path, sha1: f.sha1, category: cat });
        }
        const [latestByHash] = await Promise.all([
          getLatestVersionsByHash(fromModrinth, pack.loaderType, pack.minecraftVersion),
          Promise.all(
            fromLibrary.map(async ({ path, projectId }) => {
              const latest = (await libraryVersionsFor(projectId, pack.minecraftVersion, pack.loaderType))[0] ?? null;
              if (latest && latest.versionId !== matches.get(path)?.versionId) updateEntries.set(path, latest);
            })
          ),
        ]);
        for (const { path, sha1 } of fromModrinth) {
          const latest = latestByHash.get(sha1);
          if (latest && latest.versionId !== matches.get(path)?.versionId) updateEntries.set(path, latest);
        }
        // Keeps the CurseForge updates, which arrive on their own.
        if (!cancelled)
          setUpdates((prev) => {
            const next = new Map(updateEntries);
            for (const [path, u] of prev) if (isCurseForgeId(u.versionId) && !next.has(path)) next.set(path, u);
            return next;
          });
      }
    })().catch((e) => {
      if (!cancelled) toast.error(e?.message || t("No se pudo cargar el contenido del modpack."));
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [id, pack?.installed, contentReloadKey]);

  // Fetch description/gallery/versions when a mod is opened.
  useEffect(() => {
    if (!selectedModPath || !pack) {
      setProjectDetail(null);
      setModVersions([]);
      return;
    }
    const match = modrinthMatches.get(selectedModPath);
    if (!match) return;
    let cancelled = false;
    setModDetailLoading(true);
    setModDetailTab("description");
    const cat = categoryOf(selectedModPath) ?? activeCategory;
    const libraryModId = libraryModIdOf(match.projectId);
    const cfModId = curseForgeModIdOf(match.projectId);
    const load: Promise<[ModrinthProjectDetail | null, ModrinthUpdate[]]> = cfModId
      ? Promise.all([
          getCurseForgeDetail(cfModId),
          listCurseForgeVersions(cfModId, cat, pack.loaderType, pack.minecraftVersion),
        ])
      : libraryModId
      ? fetchLibraryMod(libraryModId)
          .catch(() => null)
          .then((mod): [ModrinthProjectDetail | null, ModrinthUpdate[]] => {
            const build = mod ? compatibleBuild(mod, pack.minecraftVersion, pack.loaderType) : null;
            return [mod ? libraryProjectDetail(mod) : null, mod && build ? [libraryBuildAsUpdate(mod, build)] : []];
          })
      : Promise.all([
          getProjectDetail(match.projectId),
          listVersions(match.projectId, pack.loaderType, pack.minecraftVersion, cat),
        ]);
    load
      .then(([detail, versions]) => {
        if (cancelled) return;
        setProjectDetail(detail);
        setModVersions(versions);
        // Modrinth's project doesn't say who publishes it: its organization or team owner, after.
        if (detail && !cfModId && !libraryModId && !detail.author) {
          getProjectAuthor(match.projectId, !!detail.organizationId).then((author) => {
            if (!cancelled && author) setProjectDetail((d) => (d === detail ? { ...detail, author } : d));
          });
        }
      })
      .finally(() => {
        if (!cancelled) setModDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedModPath]);

  useEffect(() => {
    const match = selectedModPath ? modrinthMatches.get(selectedModPath) : null;
    setIsModFavorited(match ? isFavorite(match.projectId) : false);
  }, [selectedModPath]);

  // Auto-translates the long-form description to the app's language once it loads (not in English); falls back
  // to the original silently if translation fails (unofficial keyless endpoint).
  // HTML-aware: tags (badge images, <br>, <details>...) are left untouched, only
  // the text between them gets translated.
  useEffect(() => {
    setShowOriginalDescription(false);
    setTranslatedDescription(null);
    const text = projectDetail?.body;
    if (!text || !text.trim()) return;
    if (selectedModPath && isLibraryProjectId(modrinthMatches.get(selectedModPath)?.projectId)) return;
    let cancelled = false;
    translateHtmlAwareToAppLanguage(text).then((translated) => {
      if (!cancelled) setTranslatedDescription(translated);
    });
    return () => {
      cancelled = true;
    };
  }, [projectDetail]);

  // Resolves the required-dependency projects for whichever version is "current"
  // (the installed one if there is one, otherwise the latest compatible version).
  useEffect(() => {
    if (modVersions.length === 0) {
      setDependencies([]);
      return;
    }
    const currentVersionId = selectedModPath ? modrinthMatches.get(selectedModPath)?.versionId : undefined;
    const current = modVersions.find((v) => v.versionId === currentVersionId) ?? modVersions[0];
    let cancelled = false;
    setDependenciesLoading(true);
    (current.curseforgeRequiredModIds
      ? curseForgeDependencies(current.curseforgeRequiredModIds)
      : getRequiredDependencies(current.dependencies)
    ).then((deps) => {
      if (cancelled) return;
      setDependencies(deps);
      setDependenciesLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [modVersions, selectedModPath, modrinthMatches]);

  // Genre category chips (adventure, magic, technology...) offered for whichever
  // category tab is active — reset the chosen filter when the tab changes since
  // the tag list is different per project type.
  useEffect(() => {
    if (!searchMode) return;
    fetchCategoryTags(activeCategory).then(setAvailableGenres);
  }, [searchMode, activeCategory]);
  useEffect(() => {
    setGenreFilter(null);
  }, [activeCategory]);
  const sortedGenres = useMemo(
    () => sortCategoriesByLabel(unifiedCategories(activeCategory, availableGenres), localeTag()),
    [availableGenres, activeCategory]
  );
  // The chosen category in each site's terms; a category only one site has searches only that one.
  const genreSources = categorySources(activeCategory, genreFilter);
  const genreOnlyOn: "modrinth" | "curseforge" | undefined = !genreFilter
    ? undefined
    : !genreSources.modrinthTag
      ? "curseforge"
      : genreSources.curseForgeIds.length === 0
        ? "modrinth"
        : undefined;
  const searchFilterProps = {
    sort: sortBy,
    onSortChange: (s: ModrinthSort) => setSortBy(s),
    categories: sortedGenres,
    category: genreFilter,
    onCategoryChange: (c: string | null) => setGenreFilter(c),
  };

  // Search and browse ask Modrinth and CurseForge at once and show one list. A project published on
  // both shows once, from Modrinth (downloads go there), marked "also on CurseForge"; CurseForge's
  // own entries carry its badge. A genre filter is a unified category (content-categories.ts): each
  // site is asked with its own equivalent, and a category only one site has asks only that one.
  // Each site keeps its own paging; `seenRef` remembers what the list already has across pages.
  const seenRef = useRef<{ projectIds: Set<string>; slugs: Set<string>; titles: Set<string> }>({
    projectIds: new Set(),
    slugs: new Set(),
    titles: new Set(),
  });
  const [cfIndex, setCfIndex] = useState(0);
  const [cfHasMore, setCfHasMore] = useState(false);

  /** One page from both sites, merged and without duplicates (against earlier pages too). */
  const fetchMergedPage = async (mrOffset: number, cfOffset: number, withCurseForge: boolean) => {
    if (!pack) return { hits: [] as SearchHit[], mrFull: false, cfFull: false };
    const { modrinthTag, curseForgeIds } = categorySources(activeCategory, genreFilter);
    const withModrinth = !genreFilter || modrinthTag !== null;
    const [rawMr, rawCf] = await Promise.all([
      withModrinth
        ? searchProjects(activeCategory, searchQuery, pack.loaderType, pack.minecraftVersion, mrOffset, SEARCH_PAGE_SIZE, sortBy, modrinthTag)
        : Promise.resolve([] as Awaited<ReturnType<typeof searchProjects>>),
      withCurseForge
        ? searchCurseForge(activeCategory, searchQuery, pack.loaderType, pack.minecraftVersion, sortBy, SEARCH_PAGE_SIZE, cfOffset, curseForgeIds).catch((e) => {
            console.warn("[curseforge] Búsqueda fallida:", e);
            return null;
          })
        : Promise.resolve([] as CurseForgeSearchHit[]),
    ]);
    const seen = seenRef.current;
    const mr: SearchHit[] = filterAntiXray(rawMr, pack.antiXray).filter((h) => !seen.projectIds.has(h.projectId));
    for (const h of mr) {
      seen.projectIds.add(h.projectId);
      if (h.slug) seen.slugs.add(h.slug.toLowerCase());
      seen.titles.add(normTitle(h.title));
    }
    const mrBySlug = new Map(mr.filter((h) => h.slug).map((h) => [h.slug!.toLowerCase(), h]));
    const mrByTitle = new Map(mr.map((h) => [normTitle(h.title), h]));

    // CurseForge entries: the same project on Modrinth (this page or an earlier one) → only the
    // Modrinth one, marked; else look its slug up on Modrinth: if it's there and fits the instance,
    // the Modrinth project takes its place; if not, it stays as a CurseForge entry.
    const cfHits = filterAntiXray(rawCf ?? [], pack.antiXray);
    const unmatched: CurseForgeSearchHit[] = [];
    const alsoOnCf = new Set<string>();
    for (const h of cfHits) {
      const twin = mrBySlug.get(h.slug.toLowerCase()) ?? mrByTitle.get(normTitle(h.title));
      if (twin) alsoOnCf.add(twin.projectId);
      else if (!seen.slugs.has(h.slug.toLowerCase()) && !seen.titles.has(normTitle(h.title))) unmatched.push(h);
    }
    const twins = await modrinthTwins(
      unmatched.map((h) => h.slug),
      pack.loaderType,
      pack.minecraftVersion,
      activeCategory === "mods"
    );
    const cf: SearchHit[] = [];
    for (const h of unmatched) {
      const twin = twins.get(h.slug.toLowerCase());
      if (twin?.compatible) {
        if (seen.projectIds.has(twin.projectId)) continue;
        cf.push({ ...twin, iconUrl: twin.iconUrl ?? h.iconUrl, alsoOnCurseForge: true });
        seen.projectIds.add(twin.projectId);
      } else {
        cf.push({
          projectId: curseForgeProjectId(h.modId),
          slug: h.slug,
          title: h.title,
          description: h.description,
          iconUrl: h.iconUrl,
          downloads: h.downloads,
          follows: h.follows,
          curseforge: h,
        });
        seen.projectIds.add(curseForgeProjectId(h.modId));
      }
      seen.slugs.add(h.slug.toLowerCase());
      seen.titles.add(normTitle(h.title));
    }
    // Modrinth projects without an icon: the one they have on CurseForge (same slug), if any.
    const cfIconBySlug = new Map(cfHits.filter((h) => h.iconUrl).map((h) => [h.slug.toLowerCase(), h.iconUrl!]));
    const noIcon = mr.filter((h) => !h.iconUrl && h.slug && !cfIconBySlug.has(h.slug.toLowerCase())).map((h) => h.slug!);
    for (const [slug, url] of await curseForgeIconsBySlug(noIcon, activeCategory)) cfIconBySlug.set(slug, url);
    const mrMarked = mr.map((h) => {
      const iconUrl = h.iconUrl ?? (h.slug ? cfIconBySlug.get(h.slug.toLowerCase()) ?? null : null);
      return { ...h, iconUrl, ...(alsoOnCf.has(h.projectId) ? { alsoOnCurseForge: true } : {}) };
    });

    // By downloads: one ranking for both. Otherwise each site's own order, taking turns.
    let hits: SearchHit[];
    if (sortBy === "downloads") {
      hits = [...mrMarked, ...cf].sort((a, b) => b.downloads - a.downloads);
    } else {
      hits = [];
      for (let i = 0; i < Math.max(mrMarked.length, cf.length); i++) {
        if (mrMarked[i]) hits.push(mrMarked[i]);
        if (cf[i]) hits.push(cf[i]);
      }
    }
    // Several CurseForge categories come back joined: a page can hold more than SEARCH_PAGE_SIZE.
    return { hits, mrFull: rawMr.length === SEARCH_PAGE_SIZE, cfFull: (rawCf?.length ?? 0) >= SEARCH_PAGE_SIZE };
  };

  // Browse (empty query) or search for the active category, debounced while typing.
  // Resets pagination — this is always page one of a fresh query/category/sort/filter.
  useEffect(() => {
    if (!searchMode || !pack) return;
    let cancelled = false;
    setSearchLoading(true);
    setResultsOffset(0);
    setCfIndex(0);
    setHasMoreResults(true);
    const delay = searchQuery.trim() ? 350 : 0;
    const timer = setTimeout(() => {
      seenRef.current = { projectIds: new Set(), slugs: new Set(), titles: new Set() };
      const withCurseForge = !genreFilter || categorySources(activeCategory, genreFilter).curseForgeIds.length > 0;
      fetchMergedPage(0, 0, withCurseForge).then(({ hits, mrFull, cfFull }) => {
        if (cancelled) return;
        if (searchQuery.trim()) setSearchResults(hits);
        else setPopularResults(hits);
        setCfHasMore(withCurseForge && cfFull);
        setHasMoreResults(mrFull || (withCurseForge && cfFull));
        setSearchLoading(false);
      });
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchMode, searchQuery, activeCategory, pack?.loaderType, pack?.minecraftVersion, sortBy, genreFilter]);

  // Fetches the next page of both sites and appends it — the catalogs are much larger than one
  // page, so browsing/searching keeps loading instead of capping at 20.
  const loadMoreResults = useCallback(() => {
    if (!pack || loadingMore || searchLoading || !hasMoreResults) return;
    const nextOffset = resultsOffset + SEARCH_PAGE_SIZE;
    const nextCf = cfIndex + SEARCH_PAGE_SIZE;
    setLoadingMore(true);
    fetchMergedPage(nextOffset, nextCf, cfHasMore).then(({ hits, mrFull, cfFull }) => {
      if (searchQuery.trim()) setSearchResults((prev) => [...prev, ...hits]);
      else setPopularResults((prev) => [...prev, ...hits]);
      setResultsOffset(nextOffset);
      setCfIndex(nextCf);
      setCfHasMore(cfHasMore && cfFull);
      setHasMoreResults(mrFull || (cfHasMore && cfFull));
      setLoadingMore(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pack, loadingMore, searchLoading, hasMoreResults, resultsOffset, cfIndex, cfHasMore, activeCategory, searchQuery, sortBy, genreFilter]);

  // Auto-loads more results as the sentinel at the bottom of the list scrolls into view.
  useEffect(() => {
    if (!searchMode || !hasMoreResults) return;
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => { if (entries[0].isIntersecting) loadMoreResults(); },
      { rootMargin: "300px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [searchMode, hasMoreResults, loadMoreResults]);

  /** A dependency lib/mod-dependencies.ts just downloaded: its row, without reloading the list. */
  const addInstalledDependencyRow = (dep: InstalledDependency) => {
    setOptionalContent((prev) =>
      prev.mods.some((f) => f.path === dep.path)
        ? prev
        : { ...prev, mods: [...prev.mods, { path: dep.path, size: dep.size, sha1: dep.sha1 }] }
    );
    setModrinthMatches((prev) => {
      const next = new Map(prev);
      next.set(dep.path, {
        title: dep.title,
        iconUrl: dep.iconUrl,
        projectId: dep.projectId,
        versionId: dep.versionId,
        versionNumber: dep.versionNumber,
      });
      return next;
    });
    const cf = dep.curseforge;
    if (cf) {
      setCurseforgeMatches((prev) => {
        const next = new Map(prev);
        next.set(dep.path, {
          modId: cf.modId,
          fileId: cf.fileId,
          title: dep.title,
          iconUrl: dep.iconUrl,
          versionName: dep.versionNumber,
          pageUrl: cf.pageUrl,
          slug: cf.slug,
          environment: [],
          requiredModIds: cf.requiredModIds,
          optionalModIds: [],
        });
        return next;
      });
    }
  };

  /** Installs a just-installed mod's required dependencies (and theirs), from Modrinth or
   *  CurseForge, in the background. What the instance already has — under ANY name: the
   *  other site's copy, a pack-shipped (mandatory) jar, a jar neither site knows — is left
   *  alone, which is also what keeps the modpack's own versions from being overridden.
   *  Reads the instance from disk (lib/mod-dependencies.ts), never this page's state:
   *  that one lags behind installs still running. */
  const installDependenciesOf = async (version: ModrinthUpdate, projectId: string) => {
    if (!pack) return;
    const modrinthIds = version.dependencies
      .filter((d) => d.dependencyType === "required" && d.projectId)
      .map((d) => d.projectId as string);
    const cfModIds = version.curseforgeRequiredModIds ?? [];
    if (modrinthIds.length === 0 && cfModIds.length === 0) return;
    const cfModId = curseForgeModIdOf(projectId);
    const report = await installRequiredDependencies(
      pack,
      {
        modrinthIds,
        cfModIds,
        self: {
          modrinthId: cfModId ? null : projectId,
          cfModId,
          slug: cfModId ? cachedCurseForgeProject(cfModId)?.slug : null,
        },
      },
      { onInstalled: addInstalledDependencyRow }
    );
    if (report.installed.length > 0) {
      notify.info(tn(report.installed.length, "{n} dependencia instalada automáticamente.", "{n} dependencias instaladas automáticamente."));
    }
    announceDependencyProblems(report);
  };

  /** Downloads a chosen version into the instance — replacing an existing file, or a fresh install
   *  if `path` is a not-yet-installed search result (synthetic "search:<projectId>" key). */
  const handleInstallVersion = async (
    c: Category,
    path: string,
    version: ModrinthUpdate,
    matchInfo: { title: string; iconUrl: string | null; projectId: string },
    /** "Actualizar todo": no toast per file (one at the end). */
    quiet = false
  ): Promise<boolean> => {
    if (!pack) return false;
    const isFresh = path.startsWith("search:");
    if (!version.url) {
      // CurseForge file whose author doesn't allow third-party downloads.
      const page = cachedCurseForgeProject(curseForgeModIdOf(matchInfo.projectId) ?? 0)?.pageUrl;
      toast.error(t("El autor de {title} no permite descargarlo fuera de CurseForge.", { title: matchInfo.title }), {
        action: page ? { label: t("Abrir en CurseForge"), onClick: () => window.open(page, "_blank") } : undefined,
      });
      return false;
    }
    setBusyPaths((s) => new Set(s).add(path));
    try {
      const newPath = `${c}/${version.filename}`;
      if (isFresh) {
        // `dedupe`: the same mod already in the folder under another name (the other
        // site's copy, a pack-shipped jar…) isn't added a second time.
        const r = await downloadInstanceFile(pack.id, newPath, version.url, version.sha1, { dedupe: true });
        if (r.skipped) {
          if (!quiet) notify.info(t("{title} ya está instalado en {name}.", { title: matchInfo.title, name: pack.name }));
          return true;
        }
        setOptionalContent((prev) => ({
          ...prev,
          [c]: [...prev[c].filter((f) => f.path !== newPath), { path: newPath, size: version.size, sha1: version.sha1 }],
        }));
      } else {
        // A disabled mod stays disabled after updating it.
        const wasDisabled = disabledMods.has(path);
        await updateInstanceFile(
          pack.id,
          diskPath(path),
          wasDisabled ? `${newPath}${DISABLED_SUFFIX}` : newPath,
          version.url,
          version.sha1
        );
        if (wasDisabled && newPath !== path) {
          setDisabledMods((prev) => {
            const next = new Set(prev);
            next.delete(path);
            next.add(newPath);
            return next;
          });
        }
        setOptionalContent((prev) =>
          prev[c].some((f) => f.path === path)
            ? { ...prev, [c]: prev[c].map((f) => (f.path === path ? { path: newPath, size: version.size, sha1: version.sha1 } : f)) }
            : prev
        );
      }
      setModrinthMatches((prev) => {
        const next = new Map(prev);
        next.delete(path);
        next.set(newPath, {
          title: matchInfo.title,
          iconUrl: matchInfo.iconUrl,
          projectId: matchInfo.projectId,
          versionId: version.versionId,
          versionNumber: version.versionNumber,
        });
        return next;
      });
      setUpdates((prev) => {
        const next = new Map(prev);
        next.delete(path);
        return next;
      });
      if (selectedModPath === path) setSelectedModPath(newPath);
      if (!isFresh) setRecentUpdates(recordRecentUpdate(pack.id, matchInfo.projectId));
      if (!quiet) toast.success(isFresh ? t("{title} instalado.", { title: matchInfo.title }) : t("Cambiado a v{versionNumber}.", { versionNumber: version.versionNumber }));
      // Fire-and-forget — the mod just installed above updates its own UI
      // immediately; any dependencies it needs install in the background.
      const cfModId = curseForgeModIdOf(matchInfo.projectId);
      if (cfModId) {
        const known = curseforgeMatches.get(path);
        setCurseforgeMatches((prev) => {
          const next = new Map(prev);
          next.delete(path);
          next.set(newPath, {
            modId: cfModId,
            fileId: Number(version.versionId.slice(3)),
            title: matchInfo.title,
            iconUrl: matchInfo.iconUrl,
            versionName: version.versionNumber,
            pageUrl: known?.pageUrl ?? cachedCurseForgeProject(cfModId)?.pageUrl ?? null,
            slug: known?.slug ?? cachedCurseForgeProject(cfModId)?.slug ?? "",
            // The new file's tags aren't known until the next identification; the project's rarely change.
            environment: known?.environment ?? [],
            requiredModIds: version.curseforgeRequiredModIds ?? [],
            optionalModIds: [],
          });
          return next;
        });
      }
      if (c === "mods") void installDependenciesOf(version, matchInfo.projectId);
      return true;
    } catch (e: any) {
      toast.error(e?.message || t("Error al instalar."));
      return false;
    } finally {
      setBusyPaths((s) => {
        const next = new Set(s);
        next.delete(path);
        return next;
      });
    }
  };

  /** Installs the latest compatible version of each given mod, one after another
   *  (their own required dependencies follow via autoInstallDependencies). */
  const installDependencies = async (deps: { projectId: string; title: string; iconUrl: string | null }[]) => {
    if (!pack) return;
    for (const dep of deps) {
      const cfModId = curseForgeModIdOf(dep.projectId);
      if (cfModId) {
        await installFromCurseForge("mods", { modId: cfModId, title: dep.title, iconUrl: dep.iconUrl }, `search:${dep.projectId}`);
        continue;
      }
      const version = await getLatestVersion(dep.projectId, pack.loaderType, pack.minecraftVersion, "mods");
      if (!version) {
        toast.error(t("{title}: no hay versión compatible con este pack.", { title: dep.title }));
        continue;
      }
      await handleInstallVersion("mods", `search:${dep.projectId}`, version, dep);
    }
  };

  /** From a mod's Dependencias tab: open the dependency's own page — the real
   *  installed row if it's installed, the not-installed (installable) view if not —
   *  remembering where we came from for the back button. */
  const openDependency = (dep: { projectId: string; title: string; iconUrl: string | null }) => {
    const back = selectedModPath ? [...modHistory, selectedModPath] : modHistory;
    const installedPath = installedPathFor(dep.projectId);
    openModFromSearch(
      { projectId: dep.projectId, title: dep.title, iconUrl: dep.iconUrl, description: "", downloads: 0, follows: 0 },
      installedPath ? { path: installedPath, mandatory: false } : undefined
    );
    setModHistory(back); // after openMod, which resets it
  };

  /** Installs the newest compatible file of a CurseForge project (releases
   *  first). handleInstallVersion does the rest, its required dependencies
   *  included (from Modrinth when they're there). */
  const installFromCurseForge = async (
    c: Category,
    cf: { modId: number; title: string; iconUrl: string | null },
    busyKey: string
  ): Promise<boolean> => {
    if (!pack) return false;
    setBusyPaths((s) => new Set(s).add(busyKey));
    let version: ModrinthUpdate | null;
    try {
      version = await latestCurseForgeVersion(cf.modId, c, pack.loaderType, pack.minecraftVersion);
    } finally {
      setBusyPaths((s) => {
        const next = new Set(s);
        next.delete(busyKey);
        return next;
      });
    }
    if (!version) {
      toast.error(t("{title}: no hay versión compatible con este pack.", { title: cf.title }));
      return false;
    }
    return handleInstallVersion(c, busyKey, version, { title: cf.title, iconUrl: cf.iconUrl, projectId: curseForgeProjectId(cf.modId) });
  };

  const handleInstallFromSearch = async (hit: SearchHit) => {
    if (!pack) return;
    if (hit.curseforge) {
      await installFromCurseForge(activeCategory, hit.curseforge, `search:${hit.projectId}`);
      return;
    }
    if (hit.alaunchi) {
      await handleInstallVersion(activeCategory, `search:${hit.projectId}`, libraryBuildAsUpdate(hit.alaunchi.mod, hit.alaunchi.build), hit);
      return;
    }
    const version = await getLatestVersion(hit.projectId, pack.loaderType, pack.minecraftVersion, activeCategory);
    if (!version) {
      toast.error(t("No hay versión compatible con este pack."));
      return;
    }
    await handleInstallVersion(activeCategory, `search:${hit.projectId}`, version, hit);
  };

  const openModFromSearch = (hit: SearchHit, installed?: { path: string; mandatory: boolean }) => {
    if (installed) {
      // Already installed (mandatory or optional) — open the real row so the
      // panel's "installed"/"locked" logic (which keys off the real path) works,
      // instead of a synthetic search:<id> path that never matches anything.
      openMod(installed.path);
      return;
    }
    setModrinthMatches((prev) => {
      const next = new Map(prev);
      next.set(`search:${hit.projectId}`, {
        title: hit.title,
        iconUrl: hit.iconUrl,
        projectId: hit.projectId,
        versionId: "",
        versionNumber: "",
      });
      return next;
    });
    openMod(`search:${hit.projectId}`);
  };

  const handleDelete = async (c: Category, path: string, opts: { skipDependencyCheck?: boolean } = {}) => {
    if (!pack) return;
    if (c === "mods" && !opts.skipDependencyCheck) {
      const dependents = dependentsOf(path);
      if (dependents.length > 0) {
        setDepDeleteConfirm({ c, path, dependents });
        return;
      }
    }
    // Snapshot before deleting: which of this mod's requirements nothing else
    // needs anymore — offered for removal afterwards, never removed silently
    // (the user may have installed a library on purpose).
    const orphans = c === "mods" ? orphanedBy(path) : [];
    setBusyPaths((s) => new Set(s).add(path));
    try {
      await deleteInstanceFile(pack.id, diskPath(path));
      forgetDisabled(path);
      setOptionalContent((prev) => ({ ...prev, [c]: prev[c].filter((f) => f.path !== path) }));
      setContent((prev) => (prev ? { ...prev, [c]: prev[c].filter((f) => f.path !== path) } : prev));
      if (selectedModPath === path) closeMod();
      toast.success(t("{path} eliminado.", { path: fileName(path) }));
      if (orphans.length > 0) {
        const names = orphans.map(titleFor).join(", ");
        toast.info(
          orphans.length === 1
            ? t("{names} ya no lo necesita ningún mod.", { names })
            : t("{names} ya no los necesita ningún mod.", { names }),
          {
            duration: 10000,
            action: {
              label: orphans.length === 1 ? t("Quitar") : t("Quitar ({orphansCount})", { orphansCount: orphans.length }),
              onClick: () => {
                for (const o of orphans) void handleDelete("mods", o, { skipDependencyCheck: true });
              },
            },
          }
        );
      }
    } catch (e: any) {
      toast.error(e?.message || t("Error al eliminar el archivo."));
    } finally {
      setBusyPaths((s) => {
        const next = new Set(s);
        next.delete(path);
        return next;
      });
    }
  };

  const modPaths = useMemo(
    () => [...(content?.mods ?? []).map((f) => f.path), ...optionalContent.mods.map((f) => f.path)],
    [content, optionalContent]
  );

  // Batch-fetches every installed mod's current version (one request via
  // getVersionsByIds instead of one listVersions() call each) to record what
  // each installed mod requires — drives dependentsOf/orphanedBy below.
  useEffect(() => {
    if (!pack?.installed) {
      setModRequires(new Map());
      return;
    }
    let cancelled = false;
    const pathByVersion = new Map<string, string>();
    for (const path of modPaths) {
      const versionId = modrinthMatches.get(path)?.versionId;
      if (versionId && !isLibraryVersionId(versionId) && !isCurseForgeId(versionId)) pathByVersion.set(versionId, path);
    }
    getVersionsByIds(Array.from(pathByVersion.keys())).then((versions) => {
      if (cancelled) return;
      const next = new Map<string, string[]>();
      for (const v of versions) {
        const path = pathByVersion.get(v.versionId);
        if (!path) continue;
        const ids = v.dependencies
          .filter((d) => d.dependencyType === "required" && d.projectId)
          .map((d) => d.projectId as string);
        if (ids.length > 0) next.set(path, Array.from(new Set(ids)));
      }
      setModRequires(next);
    });
    return () => {
      cancelled = true;
    };
  }, [modPaths, modrinthMatches, pack?.installed]);

  // Installed Modrinth projects without an icon (BadOptimizations, playerAnimator… have none there)
  // get their CurseForge logo, found by slug. Asked once per project and session; what's found is
  // kept here and put back whenever the content reloads (the match map is rebuilt then).
  const iconAskedRef = useRef(new Set<string>());
  const cfIconsRef = useRef(new Map<string, string>());
  useEffect(() => {
    const fillIcons = () =>
      setModrinthMatches((prev) => {
        let changed = false;
        const next = new Map(prev);
        for (const [path, m] of prev) {
          const url = !m.iconUrl ? cfIconsRef.current.get(m.projectId) : undefined;
          if (url) {
            next.set(path, { ...m, iconUrl: url });
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    const toAsk = new Map<string, InstallableCategory>();
    let known = false;
    for (const [path, m] of modrinthMatches) {
      const cat = categoryOf(path);
      if (m.iconUrl || !cat || isCurseForgeId(m.projectId) || isLibraryProjectId(m.projectId)) continue;
      if (cfIconsRef.current.has(m.projectId)) known = true;
      else if (!iconAskedRef.current.has(m.projectId) && (cat === "mods" || cat === "shaderpacks" || cat === "resourcepacks")) {
        toAsk.set(m.projectId, cat);
      }
    }
    if (known) fillIcons();
    if (toAsk.size === 0) return;
    for (const pid of toAsk.keys()) iconAskedRef.current.add(pid);
    // No cancelling: it only fills icons that are still missing (by project).
    void (async () => {
      const info = await getProjectsInfo([...toAsk.keys()]);
      for (const cat of new Set(toAsk.values())) {
        const pids = [...toAsk].filter(([, c]) => c === cat).map(([pid]) => pid);
        const found = await curseForgeIconsBySlug(pids.map((pid) => info[pid]?.slug).filter((x): x is string => !!x), cat);
        for (const pid of pids) {
          const slug = info[pid]?.slug;
          const url = slug ? found.get(slug.toLowerCase()) : undefined;
          if (url) cfIconsRef.current.set(pid, url);
        }
      }
      fillIcons();
    })();
  }, [modrinthMatches]);

  // What every installed mod requires: Modrinth's version data (modRequires) plus, for the ones
  // identified on CurseForge, their file's required dependencies (as "cf:<modId>" project ids).
  const allRequires = useMemo(() => {
    const out = new Map(modRequires);
    for (const [path, m] of curseforgeMatches) {
      if (m.requiredModIds.length) out.set(path, m.requiredModIds.map(curseForgeProjectId));
    }
    return out;
  }, [modRequires, curseforgeMatches]);

  // Installed mods by projectId (first file wins if a project shows up twice).
  const installedModByProject = useMemo(() => {
    const out = new Map<string, string>();
    for (const path of modPaths) {
      const id = modrinthMatches.get(path)?.projectId;
      if (id && !out.has(id)) out.set(id, path);
    }
    return out;
  }, [modPaths, modrinthMatches]);

  // Slugs of the installed mods, to match a dependency across sites: a CurseForge mod asks for
  // Fabric API by its CurseForge id while it is installed from Modrinth (and the other way round).
  // Most projects published on both keep the slug. Modrinth's are only fetched when CurseForge is
  // in the picture.
  const [modrinthSlugs, setModrinthSlugs] = useState<Record<string, string>>({});
  useEffect(() => {
    if (curseforgeMatches.size === 0) return;
    const wanted = Array.from(installedModByProject.keys()).filter(
      (pid) => !isCurseForgeId(pid) && !isLibraryProjectId(pid) && !(pid in modrinthSlugs)
    );
    if (wanted.length === 0) return;
    let cancelled = false;
    getProjectsInfo(wanted).then((info) => {
      if (cancelled) return;
      // Unknown ones stay "" so they're not asked again.
      setModrinthSlugs((prev) => ({ ...prev, ...Object.fromEntries(wanted.map((pid) => [pid, info[pid]?.slug ?? ""])) }));
    });
    return () => {
      cancelled = true;
    };
    // modrinthSlugs is read only to skip ids already asked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [installedModByProject, curseforgeMatches]);
  const installedBySlug = useMemo(() => {
    const out = new Map<string, string>();
    for (const [pid, path] of installedModByProject) {
      const slug = isCurseForgeId(pid) ? curseforgeMatches.get(path)?.slug : modrinthSlugs[pid];
      if (slug && !out.has(slug.toLowerCase())) out.set(slug.toLowerCase(), path);
    }
    return out;
  }, [installedModByProject, curseforgeMatches, modrinthSlugs]);

  // Required dependencies not installed under the same project id, per mod: candidates, until
  // their slug (depProjectInfo) shows whether the other site's copy is installed.
  const unresolvedIdsByPath = useMemo(() => {
    const out = new Map<string, string[]>();
    for (const [path, ids] of allRequires) {
      if (!modPaths.includes(path)) continue;
      const missing = ids.filter((pid) => !installedModByProject.has(pid));
      if (missing.length > 0) out.set(path, missing);
    }
    return out;
  }, [allRequires, modPaths, installedModByProject]);

  // Title, icon and slug of those dependencies, from Modrinth or CurseForge.
  const [depProjectInfo, setDepProjectInfo] = useState<Record<string, { title: string; iconUrl: string | null; slug: string | null }>>({});
  useEffect(() => {
    const wanted = Array.from(new Set(Array.from(unresolvedIdsByPath.values()).flat())).filter((pid) => !depProjectInfo[pid]);
    if (wanted.length === 0) return;
    let cancelled = false;
    const cfIds = wanted.map(curseForgeModIdOf).filter((n): n is number => n !== null);
    Promise.all([
      getProjectsInfo(wanted.filter((pid) => !isCurseForgeId(pid))),
      cfIds.length > 0
        ? curseForgeProjects(cfIds).catch(() => new Map<number, CurseForgeSearchHit>())
        : Promise.resolve(new Map<number, CurseForgeSearchHit>()),
    ]).then(([mr, cf]) => {
      if (cancelled) return;
      const info: Record<string, { title: string; iconUrl: string | null; slug: string | null }> = { ...mr };
      for (const [modId, h] of cf) info[curseForgeProjectId(modId)] = { title: h.title, iconUrl: h.iconUrl, slug: h.slug };
      if (Object.keys(info).length > 0) setDepProjectInfo((prev) => ({ ...prev, ...info }));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unresolvedIdsByPath]);

  // The mod ids each jar declares itself (fabric.mod.json, mods.toml…), from main (cached
  // there): a dependency is also fulfilled by a jar neither site recognises, or whose
  // project has another slug, as long as it declares the dependency's id.
  const [jarIdsByPath, setJarIdsByPath] = useState<Record<string, string[]>>({});
  useEffect(() => {
    if (!id || !pack?.installed) return;
    let cancelled = false;
    getModJarIds(id).then((found) => {
      if (!cancelled) setJarIdsByPath(found);
    });
    return () => {
      cancelled = true;
    };
  }, [id, pack?.installed, modPaths]);
  const installedByJarId = useMemo(() => {
    const listed = new Set(modPaths);
    const out = new Map<string, string>();
    for (const [diskPath, ids] of Object.entries(jarIdsByPath)) {
      const path = diskPath.endsWith(DISABLED_SUFFIX) ? diskPath.slice(0, -DISABLED_SUFFIX.length) : diskPath;
      if (!listed.has(path)) continue;
      for (const jarId of ids) if (!out.has(normName(jarId))) out.set(normName(jarId), path);
    }
    return out;
  }, [jarIdsByPath, modPaths]);

  /** The installed file that fulfils a dependency: same project, the same slug on the other
   *  site, or a jar that declares that mod id. */
  const installedPathFor = useCallback(
    (pid: string) => {
      const direct = installedModByProject.get(pid);
      if (direct) return direct;
      const slug = depProjectInfo[pid]?.slug?.toLowerCase();
      if (!slug) return undefined;
      const same = installedBySlug.get(slug) ?? installedByJarId.get(normName(slug));
      if (same) return same;
      // A port that replaces the original under another id (NeoOrigins for Origins on NeoForge).
      for (const sub of DEP_SUBSTITUTES[slug] ?? []) {
        const bySlug = installedBySlug.get(sub) ?? installedByJarId.get(normName(sub));
        if (bySlug) return bySlug;
        const byFile = modPaths.find((p) => fileName(p).toLowerCase().replace(/_/g, "-").startsWith(`${sub}-`));
        if (byFile) return byFile;
      }
      return undefined;
    },
    [installedModByProject, installedBySlug, installedByJarId, depProjectInfo, modPaths]
  );

  // Required dependencies that no installed mod provides, per mod. Can't see a dependency shipped
  // as a jar neither site recognises: such a mod would be flagged even though it's satisfied.
  const missingIdsByPath = useMemo(() => {
    const out = new Map<string, string[]>();
    for (const [path, ids] of unresolvedIdsByPath) {
      const missing = ids.filter((pid) => !installedPathFor(pid));
      if (missing.length > 0) out.set(path, missing);
    }
    return out;
  }, [unresolvedIdsByPath, installedPathFor]);

  // Inverse of allRequires, computed once per change instead of per row:
  // installed mod path → paths of the installed mods that require it.
  const dependentsByPath = useMemo(() => {
    const pathsByProject = new Map<string, string[]>();
    for (const path of modPaths) {
      const pid = modrinthMatches.get(path)?.projectId;
      if (pid) pathsByProject.set(pid, [...(pathsByProject.get(pid) ?? []), path]);
    }
    const installed = new Set(modPaths);
    const out = new Map<string, string[]>();
    for (const [requirer, ids] of allRequires) {
      if (!installed.has(requirer)) continue;
      for (const pid of ids) {
        const targets = new Set(pathsByProject.get(pid) ?? []);
        const viaSlug = installedPathFor(pid);
        if (viaSlug) targets.add(viaSlug);
        for (const target of targets) {
          if (target === requirer) continue;
          const list = out.get(target) ?? [];
          if (!list.includes(requirer)) out.set(target, [...list, requirer]);
        }
      }
    }
    return out;
  }, [modPaths, modrinthMatches, allRequires, installedPathFor]);

  const dependentTitlesByPath = useMemo(() => {
    const out = new Map<string, string[]>();
    for (const [path, dependents] of dependentsByPath) {
      out.set(
        path,
        dependents.map((d) => modrinthMatches.get(d)?.title ?? guessTitle(fileName(d)))
      );
    }
    return out;
  }, [dependentsByPath, modrinthMatches]);

  // What the jars with a "missing" dependency declare themselves: authors often mark on Modrinth
  // as required what the jar only recommends (Jewelry → Trinkets), and the game starts fine.
  const [declaredDeps, setDeclaredDeps] = useState<Record<string, DeclaredModDeps | null>>({});
  useEffect(() => {
    if (!id) return;
    const wanted = Array.from(missingIdsByPath.keys()).filter((p) => !(p in declaredDeps));
    if (wanted.length === 0) return;
    let cancelled = false;
    getDeclaredModDeps(id, wanted).then((found) => {
      if (cancelled) return;
      // Paths main couldn't read stay null so they're not asked again.
      setDeclaredDeps((prev) => ({ ...prev, ...Object.fromEntries(wanted.map((p) => [p, found[p] ?? null])) }));
    });
    return () => {
      cancelled = true;
    };
    // declaredDeps is read only to skip paths already asked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingIdsByPath, id]);

  const missingDepsByPath = useMemo(() => {
    const out = new Map<string, MissingDep[]>();
    // Mod ids and slugs mostly match, give or take - vs _ (Forge ids can't have dashes).
    const norm = (s: string) => s.toLowerCase().replace(/_/g, "-");
    for (const [path, ids] of missingIdsByPath) {
      const declared = declaredDeps[path];
      const optionalIds = new Set((declared?.optional ?? []).map(norm));
      const requiredIds = new Set((declared?.required ?? []).map(norm));
      out.set(
        path,
        ids.map((pid) => {
          const slug = depProjectInfo[pid]?.slug;
          return {
            projectId: pid,
            title: depProjectInfo[pid]?.title ?? t("Dependencia desconocida"),
            iconUrl: depProjectInfo[pid]?.iconUrl ?? null,
            optional: !!slug && optionalIds.has(norm(slug)) && !requiredIds.has(norm(slug)),
          };
        })
      );
    }
    return out;
  }, [missingIdsByPath, depProjectInfo, declaredDeps]);

  // Where a CurseForge mod runs (its file's Client/Server tags), shaped like Modrinth's flags.
  // CurseForge has no author disclosures (AI, telemetry, paid features).
  const curseforgeFlags = useMemo(() => {
    const out = new Map<string, ModrinthProjectFlags>();
    for (const [path, m] of curseforgeMatches) out.set(path, { environment: m.environment, disclosures: [] });
    return out;
  }, [curseforgeMatches]);

  // Stable callbacks for the memoized rows; they forward to the latest handlers
  // (reassigned every render below), so rows never re-render just because the
  // page re-created its handler closures.
  const rowActionsRef = useRef<{
    toggle: (path: string, enabled: boolean) => void;
    open: (path: string) => void;
    update: (c: Category, path: string) => void;
    remove: (c: Category, path: string) => void;
    save: (c: Category, path: string) => void;
    share: (c: Category, path: string) => void;
    installMissing: (deps: MissingDep[]) => Promise<void>;
  }>({ toggle: () => {}, open: () => {}, update: () => {}, remove: () => {}, save: () => {}, share: () => {}, installMissing: async () => {} });
  const onRowSave = useCallback((c: Category, path: string) => rowActionsRef.current.save(c, path), []);
  const onRowShare = useCallback((c: Category, path: string) => rowActionsRef.current.share(c, path), []);
  const onRowToggle = useCallback((path: string, enabled: boolean) => rowActionsRef.current.toggle(path, enabled), []);
  const onRowOpen = useCallback((path: string) => rowActionsRef.current.open(path), []);
  const onRowUpdate = useCallback((c: Category, path: string) => rowActionsRef.current.update(c, path), []);
  const onRowDelete = useCallback((c: Category, path: string) => rowActionsRef.current.remove(c, path), []);
  const onRowInstallMissing = useCallback((deps: MissingDep[]) => rowActionsRef.current.installMissing(deps), []);
  // Rows ticked in the content list (by path; paths never repeat across
  // categories). Cleared on switching category: the marks belong to one list.
  const [markedPaths, setMarkedPaths] = useState<Set<string>>(() => new Set());
  const onRowMarkToggle = useCallback((path: string) => {
    setMarkedPaths((prev) => {
      const next = new Set(prev);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }, []);
  useEffect(() => {
    setMarkedPaths((prev) => (prev.size ? new Set() : prev));
  }, [activeCategory]);

  const dragCounterRef = useRef(0);

  if (!pack) {
    return (
      <div className="min-h-full bg-background text-foreground flex flex-col items-center justify-center gap-4">
        <p className="text-muted-foreground">{t("Modpack no encontrado.")}</p>
        <Button variant="outline" onClick={() => setLocation(getLastViewPath())}>
          <ArrowLeft className="mr-2 h-4 w-4" /> {t("Volver")}
        </Button>
      </div>
    );
  }

  // Once the pack is installed, always offer all 3 tabs (even empty ones) so the
  // user can navigate to e.g. Shaders and install their first one. Before that,
  // only show tabs for what the published manifest actually contains.
  const categories: Category[] = pack.installed
    ? (Object.keys(CATEGORY_META) as Category[])
    : (Object.keys(CATEGORY_META) as Category[]).filter((c) => (content?.[c]?.length ?? 0) > 0);

  const rowsFor = (c: Category): ContentRow[] => [
    ...(content?.[c] ?? []).map(
      (f): ContentRow => ({
        path: f.path,
        size: f.size,
        mandatory: f.required !== false,
        disabled: disabledMods.has(f.path),
        notInstalled: notInstalled.has(f.path),
      })
    ),
    ...optionalContent[c].map(
      (f): ContentRow => ({
        path: f.path,
        size: f.size,
        mandatory: false,
        disabled: disabledMods.has(f.path),
        notInstalled: false,
      })
    ),
  ];

  const titleFor = (path: string) =>
    modrinthMatches.get(path)?.title ?? curseforgeMatches.get(path)?.title ?? guessTitle(fileName(path));

  const hasPendingUpdate = (r: ContentRow) => !r.mandatory && updates.has(r.path);
  const pendingUpdateCount = (c: Category) => rowsFor(c).filter(hasPendingUpdate).length;
  /** When the row was updated from here in the last days (see lib/recent-updates), else undefined. */
  const recentUpdateTime = (path: string): number | undefined => {
    const projectId = modrinthMatches.get(path)?.projectId;
    return projectId ? recentUpdates[projectId] : undefined;
  };
  /** "Actualizaciones" order: pending updates → the rest → recently updated,
   *  the latter in update order (the most recent one last). 0 = tie. */
  const compareByUpdates = (a: ContentRow, b: ContentRow): number => {
    const ta = recentUpdateTime(a.path);
    const tb = recentUpdateTime(b.path);
    const group = (r: ContentRow, t: number | undefined) => (hasPendingUpdate(r) ? 0 : t !== undefined ? 2 : 1);
    const diff = group(a, ta) - group(b, tb);
    if (diff !== 0) return diff;
    if (ta !== undefined && tb !== undefined) return ta - tb;
    return 0;
  };

  /** Paths of the installed mods whose current version requires `path`'s project. */
  const dependentsOf = (path: string): string[] => dependentsByPath.get(path) ?? [];

  /** Optional mods required by `path` that no other installed mod requires —
   *  i.e. what would be left orphaned if `path` were removed. Pack-shipped
   *  (mandatory) files are never offered: they can't be removed anyway. */
  const orphanedBy = (path: string): string[] => {
    if (!allRequires.get(path)?.length) return [];
    return rowsFor("mods")
      .filter((r) => !r.mandatory && r.path !== path)
      .map((r) => r.path)
      .filter((p) => {
        const dependents = dependentsOf(p);
        return dependents.includes(path) && dependents.every((d) => d === path);
      });
  };

  // Online pack with optional groups → the "Contenido adicional" box/screen.
  const extraGroups = packManifest ? splitOptionalGroups(packManifest) : null;
  const hasExtras =
    pack.source !== "custom" && !!pack.installed && !!extraGroups &&
    extraGroups.groups.length + extraGroups.selectable.length > 0;
  // Which view the card should end up on (see `packShown`).
  const cardTargetView: "pack" | "mod" | "extras" = selectedModPath ? "mod" : extrasOpen && hasExtras ? "extras" : "pack";
  cardTargetViewRef.current = cardTargetView;

  /** Re-runs the snapshot install with the new group choice: downloads the
   *  newly picked groups, removes the dropped ones (see mc:install-snapshot). */
  const applyGroupChoice = async (choice: OptionalGroupChoice) => {
    if (!packManifest) return;
    try {
      const { repoUrl, token } = requirePackSource(pack);
      await installSnapshot(
        pack.id,
        packManifest,
        snapshotBaseUrl(repoUrl, packManifest),
        { name: pack.name, minecraftVersion: pack.minecraftVersion, loaderType: pack.loaderType },
        token || undefined,
        choice
      );
      useModpacks.getState().updateModpackStatus(pack.id, {
        installed: true,
        installedVersion: packManifest.version,
        updateAvailable: false,
      });
      toast.success(t("Contenido adicional actualizado."));
      setContentReloadKey((k) => k + 1);
    } catch (e: any) {
      toast.error(e?.message || t("No se pudo aplicar el cambio."));
    }
  };

  /** Every mod reachable from `path` by repeatedly following `next` (BFS),
   *  `path` itself excluded. */
  const collectChain = (path: string, next: (p: string) => string[]): string[] => {
    const seen = new Set([path]);
    const queue = [path];
    const out: string[] = [];
    while (queue.length) {
      for (const p of next(queue.shift()!)) {
        if (seen.has(p)) continue;
        seen.add(p);
        out.push(p);
        queue.push(p);
      }
    }
    return out;
  };

  /** Enabled mods that (directly or through others) need `path` — switched
   *  off together with it so none is left without its dependency. */
  const enabledDependentsChain = (path: string) =>
    collectChain(path, (p) => dependentsOf(p).filter((d) => !disabledMods.has(d)));

  /** Disabled mods that `path` (directly or through others) needs — switched
   *  back on together with it. */
  const disabledDependenciesChain = (path: string) =>
    collectChain(path, (p) => modPaths.filter((q) => disabledMods.has(q) && dependentsOf(q).includes(p)));

  /** Disabling a dependency in use also disables the mods that need it (see
   *  handleToggleMod) — except when one of those is a mandatory file of the
   *  online pack, which has no switch: then this one can't be turned off. */
  const toggleLockedReason = (row: ContentRow): string | undefined => {
    if (row.disabled) return undefined;
    const rows = rowsFor("mods");
    const blocking = enabledDependentsChain(row.path).filter((d) => rows.find((r) => r.path === d)?.mandatory);
    if (blocking.length === 0) return undefined;
    const names = blocking.map(titleFor);
    return tn(names.length, "No se puede desactivar: lo necesita {join}, que forma parte del modpack.", "No se puede desactivar: lo necesitan {join}, que forman parte del modpack.", { join: names.join(", ") });
  };

  /** Switches several mods at once (a mod plus its dependents/dependencies). */
  const setModsEnabled = async (paths: string[], enabled: boolean) => {
    setBusyPaths((s) => new Set([...s, ...paths]));
    const done: string[] = [];
    try {
      for (const p of paths) {
        await setModEnabled(pack.id, p, enabled);
        done.push(p);
      }
    } finally {
      setDisabledMods((prev) => {
        const next = new Set(prev);
        for (const p of done) {
          if (enabled) next.delete(p);
          else next.add(p);
        }
        return next;
      });
      setBusyPaths((s) => {
        const next = new Set(s);
        for (const p of paths) next.delete(p);
        return next;
      });
    }
  };

  const handleToggleMod = async (path: string, enabled: boolean) => {
    const rows = rowsFor("mods");
    if (!enabled) {
      const row = rows.find((r) => r.path === path);
      const locked = row && toggleLockedReason(row);
      if (locked) {
        toast.error(locked);
        return;
      }
    }
    // Off: also every enabled mod that needs it. On: also every disabled mod
    // it needs. Only rows that actually have a switch.
    const switchable = (p: string) => {
      const r = rows.find((x) => x.path === p);
      return !!r && !r.mandatory && !r.notInstalled;
    };
    const extra = (enabled ? disabledDependenciesChain(path) : enabledDependentsChain(path)).filter(switchable);
    try {
      await setModsEnabled([path, ...extra], enabled);
    } catch (e: any) {
      toast.error(e?.message || t("No se pudo cambiar el mod."));
      return;
    }
    if (extra.length === 0) return;
    const names = extra.map(titleFor).join(", ");
    if (enabled) {
      notify.info(t("{title} activado, junto con lo que necesita: {names}.", { title: titleFor(path), names }), { duration: 6000 });
    } else {
      toast.info(
        t("{path} desactivado. También se desactivó lo que depende de él: {names}.", { path: titleFor(path), names }),
        {
          duration: 8000,
          action: {
            label: t("Deshacer"),
            onClick: () => void setModsEnabled([path, ...extra], true).catch(() => toast.error(t("No se pudo reactivar."))),
          },
        }
      );
    }
  };

  rowActionsRef.current = {
    toggle: (path, enabled) => void handleToggleMod(path, enabled),
    open: openMod,
    update: (c, path) => {
      const update = updates.get(path);
      const match = modrinthMatches.get(path);
      if (update && match) void handleInstallVersion(c, path, update, match);
    },
    remove: (c, path) => void handleDelete(c, path),
    save: (c, path) => void saveRowToLibrary(c, path),
    share: (c, path) => void shareRow(c, path),
    installMissing: installDependencies,
  };

  /** Right-click → "Guardar en la biblioteca" (mods, shaders, resource packs and schematics). */
  const saveFileToLibrary = async (
    category: SavedContentCategory,
    diskFilePath: string,
    name: string,
    meta: { displayName: string; iconUrl: string | null; modrinthProjectId?: string; schematicSource?: "litematica" | "worldedit" }
  ) => {
    try {
      const { alreadySaved } = await saveContent({ category, sourceName: pack.name, ...meta }, name, {
        kind: "instance",
        modpackId: pack.id,
        path: diskFilePath,
      });
      toast.success(alreadySaved ? t("Ya estaba en tu biblioteca.") : t("{displayName} guardado en la biblioteca.", { displayName: meta.displayName }));
    } catch (e: any) {
      toast.error(e?.message || t("No se pudo guardar en la biblioteca."));
    }
  };
  const saveRowToLibrary = async (c: Category, path: string) => {
    if (notInstalled.has(path)) return void toast.error(t("Ese archivo no está instalado."));
    const match = modrinthMatches.get(path);
    await saveFileToLibrary(c, diskPath(path), fileName(path), {
      displayName: titleFor(path),
      iconUrl: match?.iconUrl ?? null,
      modrinthProjectId: isCurseForgeId(match?.projectId) ? undefined : match?.projectId,
    });
  };
  const shareRow = async (c: Category, path: string) => {
    if (notInstalled.has(path)) return void toast.error(t("Ese archivo no está instalado."));
    const dp = diskPath(path);
    const file = (await listInstanceFiles(pack.id).catch(() => [])).find((f) => f.path === dp);
    if (!file?.sha1) return void toast.error(t("No se pudo leer el archivo."));
    const match = modrinthMatches.get(path);
    setShareContent({
      modpackId: pack.id,
      path: dp,
      sha1: file.sha1,
      size: file.size,
      category: c,
      displayName: titleFor(path),
      fileName: fileName(path),
      iconUrl: match?.iconUrl ?? null,
      modrinthProjectId: isCurseForgeId(match?.projectId) ? undefined : match?.projectId,
    });
  };
  const schematicName = (sch: SchematicFile) => fileName(sch.path).replace(SCHEMATIC_EXT, "");
  /** The listing may not have a hash for the file: take it from the bytes. */
  const sha1OrCompute = async (known: string | null, path: string): Promise<string> => {
    if (known) return known;
    const base64 = await readInstanceFile(pack.id, path);
    const digest = await crypto.subtle.digest("SHA-1", Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0)));
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  };
  const applyRename = async (newName: string) => {
    if (!renaming) return;
    const newPath = await renameInstanceFile(pack.id, renaming.path, newName);
    if (renaming.kind === "emote") {
      const newFile = fileName(newPath);
      setEmotes((prev) =>
        prev.map((e) =>
          `emotes/${e.fileName}` === renaming.path
            ? { ...e, fileName: newFile, displayName: newFile.replace(/\.emotecraft$/i, "").trim() }
            : e
        )
      );
    } else {
      setSchematics((prev) => prev.map((s) => (s.path === renaming.path ? { ...s, path: newPath } : s)));
    }
    toast.success(t("Nombre cambiado."));
  };
  const shareEmote = async (emote: EmoteFile) => {
    try {
      const path = `emotes/${emote.fileName}`;
      setShareContent({
        modpackId: pack.id,
        path,
        sha1: await sha1OrCompute(emote.sha1, path),
        // The listing has no size: ~3/4 of the base64 length is the file's.
        size: Math.floor(((await readInstanceFile(pack.id, path)).length * 3) / 4),
        category: "emotes",
        displayName: emote.displayName,
        fileName: emote.fileName,
        iconUrl: emote.thumbnailBase64 ? `data:image/png;base64,${emote.thumbnailBase64}` : null,
      });
    } catch (e: any) {
      toast.error(e?.message || t("No se pudo leer el archivo."));
    }
  };
  const shareSchematic = async (sch: SchematicFile) => {
    try {
      const sha1 = await sha1OrCompute(sch.sha1, sch.path);
      setShareContent({
        modpackId: pack.id,
        path: sch.path,
        sha1,
        size: sch.size,
        category: "schematics",
        displayName: schematicName(sch),
        fileName: fileName(sch.path),
        iconUrl: null,
        schematicSource: sch.source,
      });
    } catch (e: any) {
      toast.error(e?.message || t("No se pudo leer el archivo."));
    }
  };

  /** Every pending update of the category, three at a time, one toast at the end. */
  const handleUpdateAll = async (c: Category) => {
    const pending = rowsFor(c)
      .filter(hasPendingUpdate)
      .map((r) => ({ path: r.path, update: updates.get(r.path), match: modrinthMatches.get(r.path) }))
      .filter((x) => x.update && x.match);
    if (pending.length === 0) return;
    setUpdatingAll(true);
    let ok = 0;
    let next = 0;
    const worker = async () => {
      while (next < pending.length) {
        const item = pending[next++];
        if (await handleInstallVersion(c, item.path, item.update!, item.match!, true)) ok++;
      }
    };
    try {
      await Promise.all([worker(), worker(), worker()]);
    } finally {
      setUpdatingAll(false);
    }
    if (ok > 0) toast.success(ok === 1 ? t("1 archivo actualizado.") : t("{ok} archivos actualizados.", { ok }));
  };

  /** Deletes the ticked rows at once (one toast); asked first in bulkDeleteConfirm. */
  const handleBulkDelete = async (c: Category, paths: string[]) => {
    setBusyPaths((s) => new Set([...s, ...paths]));
    const done: string[] = [];
    let failed = 0;
    for (const p of paths) {
      try {
        await deleteInstanceFile(pack.id, diskPath(p));
        forgetDisabled(p);
        done.push(p);
      } catch {
        failed++;
      }
    }
    const gone = new Set(done);
    setOptionalContent((prev) => ({ ...prev, [c]: prev[c].filter((f) => !gone.has(f.path)) }));
    setContent((prev) => (prev ? { ...prev, [c]: prev[c].filter((f) => !gone.has(f.path)) } : prev));
    if (selectedModPath && gone.has(selectedModPath)) closeMod();
    setBusyPaths((s) => {
      const next = new Set(s);
      for (const p of paths) next.delete(p);
      return next;
    });
    setMarkedPaths((prev) => new Set([...prev].filter((p) => !gone.has(p))));
    if (done.length > 0) toast.success(done.length === 1 ? t("{fileName} eliminado.", { fileName: fileName(done[0]) }) : t("{doneCount} archivos eliminados.", { doneCount: done.length }));
    if (failed > 0) toast.error(failed === 1 ? t("No se pudo eliminar 1 archivo.") : t("No se pudieron eliminar {failed} archivos.", { failed }));
  };

  /** Switches the ticked mods on/off, dragging dependents/dependencies along
   *  like the row's own switch (see handleToggleMod). */
  const handleBulkToggle = async (paths: string[], enabled: boolean) => {
    const rows = rowsFor("mods");
    const rowOf = (p: string) => rows.find((r) => r.path === p);
    const switchable = (p: string) => {
      const r = rowOf(p);
      return !!r && !r.mandatory && !r.notInstalled && /\.jar$/i.test(p);
    };
    let targets = paths.filter((p) => switchable(p) && rowOf(p)!.disabled === enabled);
    const locked = enabled ? [] : targets.filter((p) => !!toggleLockedReason(rowOf(p)!));
    targets = targets.filter((p) => !locked.includes(p));
    const extra = [
      ...new Set(targets.flatMap((p) => (enabled ? disabledDependenciesChain(p) : enabledDependentsChain(p)))),
    ].filter((p) => switchable(p) && !targets.includes(p));
    const all = [...targets, ...extra];
    if (all.length > 0) {
      try {
        await setModsEnabled(all, enabled);
      } catch (e: any) {
        toast.error(e?.message || t("No se pudieron cambiar los mods."));
        return;
      }
      const head =
        targets.length === 1
          ? enabled
            ? t("{title} activado", { title: titleFor(targets[0]) })
            : t("{title} desactivado", { title: titleFor(targets[0]) })
          : enabled
            ? t("{count} mods activados", { count: targets.length })
            : t("{count} mods desactivados", { count: targets.length });
      const tail = extra.length
        ? enabled
          ? t(", junto con lo que necesitan: {join}.", { join: extra.map(titleFor).join(", ") })
          : t(". También se desactivó lo que depende de ellos: {join}.", { join: extra.map(titleFor).join(", ") })
        : ".";
      toast.info(head + tail, {
        duration: 8000,
        action: {
          label: t("Deshacer"),
          onClick: () => void setModsEnabled(all, !enabled).catch(() => toast.error(t("No se pudo deshacer."))),
        },
      });
    }
    if (locked.length > 0) {
      toast.error(
        tn(locked.length, "{names}: no se puede desactivar, lo necesita contenido del modpack.", "{names}: no se pueden desactivar, lo necesita contenido del modpack.", { names: locked.map(titleFor).join(", ") })
      );
    }
  };

  /** Floating bar under the list while something in it is ticked: mark all ·
   *  activar/desactivar (mods) · eliminar. Only rows still in the list count. */
  const renderMarkedBar = (c: Category, rows: ContentRow[]) => {
    const marked = rows.filter((r) => markedPaths.has(r.path));
    const deletable = marked.filter((r) => !r.mandatory && !r.notInstalled).map((r) => r.path);
    const toggleable =
      c === "mods" && !contentLocked
        ? marked.filter((r) => !r.mandatory && !r.notInstalled && /\.jar$/i.test(r.path))
        : [];
    // Off if any ticked mod is on; on only when all of them are off.
    const enableAll = toggleable.length > 0 && toggleable.every((r) => r.disabled);
    const busy = marked.some((r) => busyPaths.has(r.path));
    const allMarked = rows.length > 0 && marked.length === rows.length;
    return (
      <AnimatePresence>
        {marked.length > 0 && (
          <motion.div
            key="marked-bar"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="sticky bottom-3 z-20 mx-auto mb-3 w-fit flex items-center gap-1 rounded-lg bg-gray-500/15 backdrop-blur-xl p-1 pl-3 text-xs shadow-[0_8px_24px_rgba(0,0,0,0.35)]"
          >
            <Checkbox
              checked={allMarked ? true : "indeterminate"}
              onCheckedChange={() => setMarkedPaths(allMarked ? new Set() : new Set(rows.map((r) => r.path)))}
              aria-label={allMarked ? t("Desmarcar todo") : t("Marcar todo")}
              title={allMarked ? t("Desmarcar todo") : t("Marcar todo")}
              className="border-white/40 data-[state=checked]:bg-accent data-[state=checked]:border-accent data-[state=checked]:text-accent-foreground data-[state=indeterminate]:bg-accent data-[state=indeterminate]:border-accent data-[state=indeterminate]:text-accent-foreground [&_svg]:h-3.5 [&_svg]:w-3.5"
            />
            <span className="ml-1 mr-2 text-gray-200 whitespace-nowrap">
              {marked.length === 1 ? t("1 marcado") : t("{markedCount} marcados", { markedCount: marked.length })}
            </span>
            {toggleable.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void handleBulkToggle(toggleable.map((r) => r.path), enableAll)}
                className="h-7 px-2.5 text-xs hover:bg-white/10"
              >
                {enableAll ? t("Activar") : t("Desactivar")}
              </Button>
            )}
            {deletable.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  const set = new Set(deletable);
                  const neededBy =
                    c === "mods" ? [...new Set(deletable.flatMap((p) => dependentsOf(p)).filter((d) => !set.has(d)))] : [];
                  setBulkDeleteConfirm({ c, paths: deletable, neededBy });
                }}
                className="h-7 px-2.5 text-xs text-destructive hover:bg-destructive/15 hover:text-destructive"
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                {(deletable.length !== marked.length ? t("Eliminar ({count})", { count: deletable.length }) : t("Eliminar"))}
              </Button>
            )}
            <span className="mx-0.5 h-4 w-px bg-white/15" aria-hidden />
            <Hint label={t("Quitar marcas")}>
              <button
                type="button"
                onClick={() => setMarkedPaths(new Set())}
                className="h-7 w-7 flex items-center justify-center rounded-md text-muted-foreground hover:bg-white/10 hover:text-foreground transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </Hint>
          </motion.div>
        )}
      </AnimatePresence>
    );
  };

  // Bloqueo de contenido (Admin → Ajustes): the creator decided this instance's
  // mods/shaders/resource packs are exactly the modpack's — every way of adding
  // or swapping one is hidden here (main also removes anything dropped in by
  // hand). Never applies to the creator, nor to private instances.
  const contentLocked = !!pack.lockContent && pack.source !== "custom" && !sameRepo(pack.repoUrl, getMySource()?.repoUrl);

  const effectiveCategory = categories.includes(activeCategory) ? activeCategory : categories[0];
  if (!searchMode && !sectionOpen && effectiveCategory) visitedCategoriesRef.current.add(effectiveCategory);
  const visitedCategories = visitedCategoriesRef.current;
  const selectedCategory = selectedModPath ? categoryOf(selectedModPath) ?? effectiveCategory : null;
  const selectedMatch = selectedModPath ? modrinthMatches.get(selectedModPath) : null;
  // Downloads and tags of the open mod, shown in the left card (not for the group's mod library).
  const modInfo: ModInfoProps | null =
    cardTargetView === "mod" && selectedMatch && !isLibraryProjectId(selectedMatch.projectId) && projectDetail
      ? {
          downloads: projectDetail.downloads ?? 0,
          categories: projectDetail.categories ?? [],
          author: projectDetail.author ?? null,
          curseForgeUrl: isCurseForgeId(selectedMatch.projectId)
            ? cachedCurseForgeProject(curseForgeModIdOf(selectedMatch.projectId) ?? 0)?.pageUrl ??
              (selectedModPath ? curseforgeMatches.get(selectedModPath)?.pageUrl : null) ??
              null
            : null,
        }
      : null;
  const selectedRow =
    selectedModPath && selectedCategory ? rowsFor(selectedCategory).find((r) => r.path === selectedModPath) : null;
  const selectedLocked = !!selectedRow?.mandatory;
  const selectedUpdate =
    selectedModPath && selectedRow && !selectedLocked && !contentLocked ? updates.get(selectedModPath) : undefined;
  const selectedUpToDate = !!selectedRow && !selectedLocked && !selectedUpdate;
  const selectedActionable = !selectedLocked && !selectedUpToDate && !contentLocked;
  // Locked content: nothing to install, so no button for a mod that isn't installed.
  // Our group library's mods aren't Modrinth projects: no favorites for them.
  const canFavoriteSelected = !!selectedModPath && !!selectedMatch && !isLibraryProjectId(selectedMatch.projectId);
  const showHeaderAction = !!selectedModPath && !!selectedMatch && !!selectedCategory && !(contentLocked && !selectedRow);
  const selectedBusy = selectedModPath ? busyPaths.has(selectedModPath) : false;

  const handleHeaderInstallClick = () => {
    if (!selectedActionable || !selectedMatch || !selectedModPath || !selectedCategory) return;
    if (selectedRow && selectedUpdate) {
      handleInstallVersion(selectedCategory, selectedModPath, selectedUpdate, selectedMatch);
    } else if (!selectedRow) {
      const latest = modVersions[0];
      if (!latest) {
        toast.error(t("No hay versión compatible con este pack."));
        return;
      }
      handleInstallVersion(selectedCategory, selectedModPath, latest, selectedMatch);
    }
  };

  // ─── Drag-and-drop / file-picker content adding ──────────────────────────

  const contentTargetPath = (classification: ContentClassification, name: string): string => {
    if (classification.category === "schematics") {
      const folder = classification.schematicRoot === "worldedit" ? "config/worldedit/schematics" : "schematics";
      return `${folder}/${name}`;
    }
    return `${classification.category}/${name}`;
  };

  /** Actually writes a staged mod/shader/resourcepack, replacing existingPath's
   *  entry if this came from the "use the new version" choice. */
  const writeStagedContent = async (staged: StagedContentWrite, existingPath?: string) => {
    try {
      await writeInstanceFile(pack.id, staged.targetPath, staged.write);
      if (existingPath && existingPath !== staged.targetPath) {
        await deleteInstanceFile(pack.id, diskPath(existingPath));
      }
      forgetDisabled(existingPath, staged.targetPath);
      setOptionalContent((prev) => ({
        ...prev,
        [staged.category]: [
          ...prev[staged.category].filter((f) => f.path !== existingPath && f.path !== staged.targetPath),
          { path: staged.targetPath, size: staged.size, sha1: staged.sha1 },
        ],
      }));
      setModrinthMatches((prev) => {
        const next = new Map(prev);
        if (existingPath) next.delete(existingPath);
        if (staged.modrinthMatch) next.set(staged.targetPath, staged.modrinthMatch);
        return next;
      });
      setActiveCategory(staged.category);
      setEmotesOpen(false);
      setSchematicsOpen(false);
      toast.success(t("{value} añadido.", { value: staged.modrinthMatch?.title ?? fileName(staged.targetPath) }));
    } catch (e: any) {
      toast.error(e?.message || t("No se pudo añadir el archivo."));
    }
  };

  /** Shared entry point for drag-and-drop — classifies, resolves any conflict
   *  against what's already installed, and either writes, skips, blocks, or
   *  (mods/shaders/resourcepacks only) stages a version-choice prompt.
   *  Emotes/schematics never prompt — see resolveNoIdentityConflict. */
  const processIncomingFile = async (
    name: string,
    sha1: string,
    classification: ContentClassification | null,
    write: { fileBase64: string },
    size: number
  ) => {
    if (!classification) {
      toast.error(t("{name}: tipo de archivo no soportado.", { name }));
      return;
    }
    const targetPath = contentTargetPath(classification, name);

    if (classification.category === "emotes") {
      if (!emotecraftInstalled) {
        toast.error(t("Este modpack no tiene Emotecraft instalado; no se pueden añadir emotes."));
        return;
      }
      const existingPaths = new Set(emotes.map((e) => `emotes/${e.fileName}`));
      const existingHashes = new Map(emotes.filter((e) => e.sha1).map((e) => [`emotes/${e.fileName}`, e.sha1 as string]));
      const resolution = resolveNoIdentityConflict(targetPath, sha1, existingPaths, existingHashes);
      if (resolution.kind === "skip") {
        notify(resolution.reason);
        return;
      }
      if (resolution.kind !== "write") return; // never "block"/"prompt" for emotes
      try {
        await writeInstanceFile(pack.id, resolution.targetPath, write);
        const addedName = resolution.targetPath.slice(resolution.targetPath.lastIndexOf("/") + 1);
        setEmotes((prev) => [
          ...prev,
          { fileName: addedName, displayName: addedName.replace(/\.emotecraft$/i, "").trim(), thumbnailBase64: null, sha1 },
        ]);
        setEmotesOpen(true);
        setSchematicsOpen(false);
        toast.success(t("{addedName} añadido.", { addedName }));
      } catch (e: any) {
        toast.error(e?.message || t("No se pudo añadir el emote."));
      }
      return;
    }

    if (classification.category === "schematics") {
      const existingPaths = new Set(schematics.map((s) => s.path));
      const resolution = resolveNoIdentityConflict(targetPath, sha1, existingPaths, new Map());
      if (resolution.kind === "skip") {
        notify(resolution.reason);
        return;
      }
      if (resolution.kind !== "write") return;
      try {
        await writeInstanceFile(pack.id, resolution.targetPath, write);
        setSchematics((prev) => [
          ...prev,
          { path: resolution.targetPath, size, source: classification.schematicRoot === "worldedit" ? "worldedit" : "litematica", sha1 },
        ]);
        setSchematicsOpen(true);
        setEmotesOpen(false);
        toast.success(t("{name} añadido.", { name }));
      } catch (e: any) {
        toast.error(e?.message || t("No se pudo añadir el esquema."));
      }
      return;
    }

    // mods / shaderpacks / resourcepacks
    if (contentLocked) {
      toast.error(t("El creador de esta instancia ha bloqueado añadir mods, shaders y resource packs."));
      return;
    }
    const category = classification.category as Category;
    const [modrinthFound, libraryFound] = await Promise.all([
      identifyModrinthFiles([{ path: targetPath, sha1 }]).catch(() => new Map<string, ModrinthMatch>()),
      identifyLibraryFiles([{ path: targetPath, sha1 }]),
    ]);
    const match = modrinthFound.get(targetPath) ?? libraryFound.get(targetPath) ?? null;
    const rows = rowsFor(category);
    const resolution = resolveContentConflict({
      targetPath,
      modrinthProjectId: match?.projectId ?? null,
      modrinthVersionId: match?.versionId ?? null,
      existingRows: rows,
      existingModrinthMatches: modrinthMatches,
    });
    const staged: StagedContentWrite = { category, targetPath, size, sha1, write, modrinthMatch: match };

    if (resolution.kind === "block") {
      toast.error(resolution.reason);
    } else if (resolution.kind === "skip") {
      notify(resolution.reason);
    } else if (resolution.kind === "prompt") {
      setVersionChoice({ staged, existingPath: resolution.existingPath, existingLabel: resolution.existingLabel });
    } else {
      await writeStagedContent(staged);
    }
  };

  const handleContentDrop = async (files: File[]) => {
    for (const file of files) {
      try {
        const buf = await file.arrayBuffer();
        const base64 = bytesToBase64(new Uint8Array(buf));
        const { classification, sha1 } = await classifyDroppedFile(base64, file.name);
        await processIncomingFile(file.name, sha1, classification, { fileBase64: base64 }, file.size);
      } catch (e: any) {
        toast.error(e?.message || t("No se pudo procesar {name}.", { name: file.name }));
      }
    }
  };

  const handleVersionChoice = async (choice: "keep-existing" | "use-new") => {
    if (!versionChoice) return;
    const { staged, existingPath } = versionChoice;
    setVersionChoice(null);
    if (choice === "use-new") await writeStagedContent(staged, existingPath);
  };

  const handlePageDragEnter = (e: React.DragEvent) => {
    if (!pack.installed) return;
    e.preventDefault();
    dragCounterRef.current++;
    setDropActive(true);
  };
  const handlePageDragOver = (e: React.DragEvent) => {
    if (pack.installed) e.preventDefault(); // required for onDrop to fire at all
  };
  const handlePageDragLeave = () => {
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setDropActive(false);
  };
  const handlePageDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setDropActive(false);
    if (!pack.installed) return;
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) handleContentDrop(files);
  };

  const swellLayer = (
    <AnimatePresence>
      {swellColors && (
        <motion.div
          key={`${pack.id}-${theme}`}
          className="absolute inset-0"
          initial={{ opacity: 0 }}
          animate={{ opacity: theme === "light" ? 0.6 : 0.9 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.6 }}
        >
          {animatedBackground ? (
            <SwellLight
              color={swellColors.color}
              glintColor={swellColors.glint}
              contrast={2.2}
              glint={0.3}
              cursorSize={18}
              cursorStrength={0.6}
              trail={0.9}
            />
          ) : (
            <StaticGlow color={swellColors.color} />
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );

  // ⋮ + Play (+ playtime) and the "Contenido adicional" card. Inline in the
  // header; embedded (the online instance page) they're portaled into that
  // page's own header card instead, so they're shown on every view.
  // Downloaded instances: the logo goes on its own, as tall as the header card, in
  // a column left of the header and content cards (130px + 12px of gap). It hangs out of the
  // max-w-5xl column as far as the window allows; the rest comes out of those
  // cards' left padding, so they always start right after it.
  const logoCard = !!pack.isDownloaded && !embedded;
  // The instance's banner across the top of the page, fading into the background;
  // the header card overlaps its lower part.
  const showBanner = !!pack.bannerUrl && !embedded;
  // Online instance: Novedades in a column of its own, left of both the header and
  // the content card (embedded, the host page already has it). The other two keep
  // their full width and stay centered in the window while there's room for it.
  // 19.25rem = 1rem window margin + 18rem panel + 1.25rem gap − the columns' own 1rem
  // padding (the gap is the same 20px as between header and card); 64rem = max-w-5xl.
  // The panel's left follows them, so it sits next to the card rather than the window edge.
  // Panels moved here from Inicio's footer (right click → "Mover a Contenido") join the
  // same layout, in the order and column the player left them (ContentSidePanels). The
  // reserves: 19.25rem as above, 25.25rem = the right column's 24rem + the same gaps.
  const novedadesColumn = !embedded && !!pack.repoUrl && !pack.outOfNetwork;
  const sideColumns = contentColumns(
    contentLayout,
    [
      ...(movedPanels.includes("changelog") ? (["changelog"] as const) : []),
      ...(movedPanels.includes("members") ? (["members"] as const) : []),
      ...(myUuid && movedPanels.includes("groupChat") ? (["groupChat"] as const) : []),
    ],
    wideWindow
  );
  const leftReserve = sideColumns.left.length > 0 ? "19.25rem" : "0rem";
  const rightReserve = sideColumns.right.length > 0 ? "25.25rem" : "0rem";
  const centerWidth = `min(64rem, calc(100% - ${leftReserve} - ${rightReserve}))`;
  const centerLeft = `max(${leftReserve}, min(calc((100% - var(--center-w)) / 2), calc(100% - var(--center-w) - ${rightReserve})))`;
  const centerVar = { "--center-w": centerWidth } as React.CSSProperties;
  const besideNovedades: React.CSSProperties | undefined = novedadesColumn
    ? { ...centerVar, width: "var(--center-w)", marginLeft: centerLeft }
    : undefined;
  // Next to the content card; an empty column (only there while dragging) at the window's edge.
  const sideColumnStyles: Record<PanelColumn, React.CSSProperties> = {
    left: sideColumns.left.length > 0 ? { ...centerVar, left: `calc(${centerLeft} - 18.25rem)` } : { left: "1rem" },
    right: sideColumns.right.length > 0 ? { ...centerVar, left: `calc(${centerLeft} + var(--center-w) + 0.25rem)` } : { right: "1rem" },
  };
  const packLogo = (
    <div className={`${logoCard ? "h-[130px] w-[130px] min-[1056px]:-ml-7 min-[1120px]:-ml-12 min-[1280px]:-ml-[142px]" : "h-24 w-24"} rounded-md border-2 border-background bg-black/70 overflow-hidden shrink-0 shadow-2xl`}>
      {pack.imageUrl ? (
        <img src={pack.imageUrl} alt="" className="w-full h-full object-cover" />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-4xl font-black text-accent/60">
          {pack.name.charAt(0)}
        </div>
      )}
    </div>
  );

  const playGroup = pack.installed ? (
    // items-start, not center: the Play column has the playtime under
    // the button, and centering against the whole column left the ⋮
    // lower than the button itself. Both are h-9, so tops line up.
    <motion.div
      className={`flex items-start shrink-0 max-w-full ${embedded ? "gap-2" : "gap-1.5"}`}
      initial={false}
      animate={{ width: progressWide ? PLAY_PROGRESS_WIDTH : "auto" }}
      transition={{ duration: 0.3, ease: "easeOut" }}
    >
      {/* While installing/opening, the ⋮ goes away and the progress chip takes
          its place too: one piece, square on the left, round on the right. */}
      {!playProgress.active && (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            // Glass: translucent fill and a blur, no lighter border frame (like the cards),
            // for whatever is behind (the header card itself, or the online page's banner).
            className={`shrink-0 rounded-md border border-transparent bg-white/[0.07] backdrop-blur-md text-gray-200 hover:bg-white/[0.14] hover:text-white data-[state=open]:bg-white/[0.14] data-[state=open]:text-white ${embedded ? "h-11 w-11" : ""}`}
            aria-label={t("Más opciones")}
          >
            <MoreVertical className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        {/* Glass like the header card (gray-500 at 15% + blur; no lighter border frame), and a translucent
            highlight instead of the solid accent (Eliminar keeps its red). Highlights and lines
            run edge to edge (no inner padding/rounding), so every layer is the same width. */}
        <DropdownMenuContent
          align="end"
          className="p-0 bg-gray-500/15 backdrop-blur-xl border-transparent shadow-[0_8px_24px_rgba(0,0,0,0.35)] [&_[role=menuitem]]:rounded-none [&_[role=menuitem]]:px-3 [&_[role=menuitem]]:py-2 [&_[role=separator]]:m-0 [&_[role=menuitem]]:focus:bg-white/10 [&_[role=menuitem]]:focus:text-foreground [&_[role=menuitem].text-destructive]:focus:bg-destructive/15 [&_[role=menuitem].text-destructive]:focus:text-destructive"
        >
          <DropdownMenuItem onSelect={() => setTimeout(() => setSettingsOpen(true), 0)}>
            <Settings2 className="mr-2 h-4 w-4" />
            {t("Configuración")}
          </DropdownMenuItem>
          {/* A line between every option. */}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            // Next tick, like Configuración: the menu has to finish closing before a dialog opens.
            onSelect={() =>
              setTimeout(() =>
                openCrashDiagnosis({
                  modpackId: pack.id,
                  name: pack.name,
                  mcVersion: pack.minecraftVersion,
                  loaderType: pack.loaderType,
                }),
                0
              )
            }
          >
            <Stethoscope className="mr-2 h-4 w-4" />
            {t("Diagnosticar crasheos")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={async () => {
              try {
                await openInstanceFolder(pack.id);
              } catch (e: any) {
                toast.error(e?.message || t("No se pudo abrir la carpeta."));
              }
            }}
          >
            <FolderOpen className="mr-2 h-4 w-4" />
            {t("Abrir carpeta")}
          </DropdownMenuItem>
          {pack.source === "custom" && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setTimeout(() => setSharingInstance(true), 0)}>
                <Share2 className="mr-2 h-4 w-4" />
                {t("Compartir")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setTimeout(() => setDuplicatingInstance(true), 0)}>
                <Copy className="mr-2 h-4 w-4" />
                {t("Duplicar")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-destructive focus:text-destructive"
                onClick={() => {
                  setKeepInstanceFiles(false);
                  setDeleteConfirmOpen(true);
                }}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                {t("Eliminar instancia")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      )}
      <div className={`flex flex-col items-center gap-1 ${progressWide ? "flex-1 min-w-0" : "shrink-0"}`}>
        {playProgress.active ? (
          <InstanceProgressChip
            entry={playProgress.entry}
            runState={playProgress.runState}
            status={playProgress.status}
            installed={!!pack.installed}
            online={pack.source !== "custom"}
            size={embedded ? 44 : 36}
            // Embedded: 15rem + the ⋮ button and the gap it leaves free. Inline:
            // the whole Play group, widened to PLAY_PROGRESS_WIDTH.
            className={embedded ? "w-[calc(15rem+3.25rem)]" : "w-full"}
            // Left corners: the same curve as the Play/Cerrar button (rounded-md).
            style={{ borderRadius: `var(--radius-md) ${embedded ? 12 : 10}px ${embedded ? 12 : 10}px var(--radius-md)` }}
          />
        ) : (
        <Button
          onClick={playToggle}
          disabled={playBusy}
          className={`shrink-0 border-transparent font-bold gap-1.5 ${embedded ? "h-11 px-6 text-base" : ""} ${
            playRunning
              ? "bg-red-600 hover:bg-red-500 text-white"
              : "bg-accent hover:bg-accent/90 text-accent-foreground"
          }`}
        >
          {playBusy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : playRunning ? (
            <Square className="h-4 w-4 fill-current" />
          ) : (
            <Play className="h-4 w-4 fill-current" />
          )}
          {playBusy
            ? runStateBusyLabel(playRunState)
            : playRunning
              ? t("CERRAR")
              : pack.updateAvailable
                ? t("ACTUALIZAR Y JUGAR")
                : t("JUGAR")}
        </Button>
        )}
        {/* On the normal page it's a badge in the header (clock); embedded there's no such header. */}
        {embedded && totalPlaytimeMs > 0 && (
          <span className="text-[10px] text-muted-foreground whitespace-nowrap">
            {formatPlaytime(totalPlaytimeMs)}
          </span>
        )}
      </div>
      <AlertDialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen}>
        <AlertDialogContent className="border-transparent bg-gray-500/15 backdrop-blur-xl shadow-[0_8px_24px_rgba(0,0,0,0.35)] sm:rounded-md">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("¿Eliminar \"{name}\"?", { name: pack.name })}</AlertDialogTitle>
            <AlertDialogDescription>
              {keepInstanceFiles
                ? t("La instancia dejará de aparecer en la app, pero sus archivos (mods, partidas guardadas, configuración) se quedarán en el equipo.")
                : t("Se borrará toda la instancia (mods, partidas guardadas, configuración) de este equipo. Esta acción no se puede deshacer.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer select-none">
            <Checkbox
              checked={keepInstanceFiles}
              onCheckedChange={(v) => setKeepInstanceFiles(v === true)}
              disabled={deletingInstance}
            />
            {t("Conservar los archivos de la instancia")}
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingInstance} className="border-transparent bg-white/[0.07] hover:bg-white/[0.14]">
              {t("Cancelar")}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={deletingInstance}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async (e) => {
                e.preventDefault();
                setDeletingInstance(true);
                try {
                  // Call the IPC directly rather than the store's deleteInstance
                  // action — that also removes the instance from the shared
                  // Zustand array, which would flip `pack` to undefined while
                  // this page is still mounted and crash the hook count (there
                  // are hooks declared after the `if (!pack) return` above).
                  // Navigating away first, then letting the Hub's own mount
                  // effect reload the list, sidesteps that entirely.
                  await deleteInstanceIpc(pack.id, keepInstanceFiles);
                  toast.success(
                    keepInstanceFiles
                      ? t("{name} quitada de la app (archivos conservados).", { name: pack.name })
                      : t("{name} eliminada.", { name: pack.name })
                  );
                  setLocation("/hub");
                } catch (err: any) {
                  toast.error(err?.message || t("No se pudo eliminar la instancia."));
                } finally {
                  setDeletingInstance(false);
                  setDeleteConfirmOpen(false);
                }
              }}
            >
              {deletingInstance && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {keepInstanceFiles ? t("Quitar") : t("Eliminar")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </motion.div>
  ) : null;
  const extrasCard =
    hasExtras && extraGroups ? (
    <div className={`${embedded ? "flex h-full w-80" : "hidden md:flex flex-1"} relative overflow-hidden min-w-0 items-center gap-3 bg-gray-500/10 backdrop-blur-md border border-transparent rounded-md p-4`}>
      {/* Accent line along the top, like the account menu's cards. */}
      <div
        aria-hidden
        className="pointer-events-none absolute top-0 inset-x-0 h-px bg-[linear-gradient(to_right,transparent,hsl(var(--accent)/0.7),transparent)]"
      />
      <div className="h-11 w-11 shrink-0 rounded-md bg-accent/15 text-accent flex items-center justify-center shadow-[0_0_14px_hsl(var(--accent)/0.25)]">
        <Layers className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-white truncate">{t("Contenido adicional")}</p>
        <p className="text-[11px] text-muted-foreground truncate">
          {tn(extraGroups.groups.length + extraGroups.selectable.length, "{n} grupo opcional", "{n} grupos opcionales")}
        </p>
      </div>
      <Button
        variant="ghost"
        onClick={() => {
          // Embedded the card stays visible from a mod's page or the search too.
          setSelectedModPath(null);
          setSearchMode(false);
          setEmotesOpen(false);
          setSchematicsOpen(false);
          setScreenshotsOpen(false);
          setSummaryOpen(false);
          setVersionsOpen(false);
          setExtrasOpen((v) => !v);
        }}
        className={`h-9 px-4 shrink-0 text-xs font-semibold border border-transparent ${
          extrasOpen
            ? "bg-white/[0.14] text-white hover:bg-white/[0.2]"
            : "bg-accent/70 text-white shadow-[0_4px_16px_hsl(var(--accent)/0.25)] hover:bg-accent/85"
        }`}
      >
        {extrasOpen ? t("Cerrar") : t("Ver")}
      </Button>
    </div>
    ) : null;

  return (
    <div
      ref={outerRef}
      // It doesn't scroll as a whole — the header and the content card stay put and only
      // the card's inside scrolls. Embedded it fills the host page's column.
      className={`flex flex-col overflow-hidden text-foreground relative ${embedded ? "flex-1 min-h-0" : "h-full bg-background"}`}
      onDragEnter={handlePageDragEnter}
      onDragOver={handlePageDragOver}
      onDragLeave={handlePageDragLeave}
      onDrop={handlePageDrop}
    >
      {!embedded && <ManagerTour kind={pack.source === "custom" ? "private" : "online"} ready={!!pack.installed} />}
      {/* Sticky + negative margin: stays pinned to the viewport while the page
          scrolls, without taking any space in the flow. Under everything below
          (the content wrapper is z-10, the header group z-30). */}
      {!embedded && (
        <div className="pointer-events-none sticky top-0 z-0 h-screen -mb-[100vh] shrink-0 overflow-hidden" aria-hidden>
          {swellLayer}
        </div>
      )}
      {/* The instance's banner, same trick: pinned, taking no space, over the
          background and under everything else — it reaches down behind the header
          and the top of the content card (both glass) and fades into the page. */}
      {showBanner && (
        <div className="pointer-events-none sticky top-0 z-0 h-64 -mb-64 shrink-0 overflow-hidden" aria-hidden>
          <img
            src={pack.bannerUrl}
            alt=""
            className="w-full h-full object-cover"
            style={{
              maskImage: "linear-gradient(to bottom, black 35%, transparent 100%)",
              WebkitMaskImage: "linear-gradient(to bottom, black 35%, transparent 100%)",
            }}
          />
        </div>
      )}
      {dropActive && (
        <div className="fixed inset-0 z-50 pointer-events-none bg-accent/10 border-4 border-dashed border-accent/50 flex items-center justify-center">
          <div className="bg-card/90 rounded-lg px-6 py-4 flex items-center gap-3 text-white">
            <UploadCloud className="h-6 w-6 text-accent" />
            <span className="font-semibold">{t("Suelta el archivo para añadirlo")}</span>
          </div>
        </div>
      )}
      {/* Reminder that content can simply be dragged onto this page — here and in
          the online-instance page (which embeds this manager). Shown except while
          dragging (the drop overlay says it then) or once dismissed for THIS
          instance — hovering it unfolds a "No mostrar más" button. */}
      <AnimatePresence>
        {pack.installed && !dropActive && !dropHintHidden && (
          <motion.div
            key="drop-hint"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.25, ease: "easeOut", delay: 0.6 }}
            className="group absolute bottom-5 left-5 z-40 w-[264px] overflow-hidden rounded-md border border-accent/20 bg-gray-500/15 backdrop-blur-xl shadow-[0_8px_24px_rgba(0,0,0,0.35)]"
          >
            <div
              aria-hidden
              className="pointer-events-none absolute top-0 inset-x-0 h-px bg-[linear-gradient(to_right,transparent,hsl(var(--accent)/0.8),transparent)]"
            />
            <div className="flex items-start gap-3 p-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent/15 text-accent shadow-[0_0_14px_hsl(var(--accent)/0.25)]">
                <UploadCloud className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white">{t("Arrastra y suelta")}</p>
                <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                  {contentLocked
                    ? t("Puedes añadir emotes o esquemas arrastrando el archivo a esta página.")
                    : t("Puedes añadir mods, shaders, resource packs, emotes o esquemas arrastrando el archivo a esta página.")}
                </p>
              </div>
            </div>
            <div className="grid grid-rows-[0fr] transition-[grid-template-rows] duration-200 ease-out group-hover:grid-rows-[1fr] group-focus-within:grid-rows-[1fr]">
              <div className="overflow-hidden">
                <div className="flex justify-start px-3 pb-3">
                  <button
                    type="button"
                    onClick={hideDropHint}
                    className="rounded-md border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-accent/40 hover:bg-accent/15 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                  >
                    {t("No mostrar más")}
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* With a banner (the background layer above) the header card sits 4rem
          down over it, and there's no blur: it would blur the banner, and nothing
          scrolls under the header anyway (the list scrolls inside its card).
          Without one the group is just frosted glass, no fill. The blur is a layer
          of its own that fades out over its last 40px — ending sharp, it drew a
          visible seam across the page's background glow at the header's bottom edge. */}
      <div className="sticky top-0 z-30 shrink-0">
        {!showBanner && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 -z-10 backdrop-blur-xl [mask-image:linear-gradient(to_bottom,black_calc(100%-40px),transparent)]"
          />
        )}
        <div className={embedded ? (!selectedModPath && !searchMode ? "hidden" : "w-full") : "max-w-5xl mx-auto w-full"} style={besideNovedades}>
        <div className={`px-4 pb-2 relative z-10 flex items-stretch gap-3 ${showBanner ? "pt-16" : "pt-8"}`}>
          {logoCard && packLogo}
          <div
            className={`w-full min-w-0 flex items-center justify-between gap-4 mr-auto transition-[max-width] duration-300 ease-out bg-gray-500/10 backdrop-blur-md border border-transparent rounded-md p-4 ${!selectedModPath && !searchMode ? "" : "max-w-full"}`}
            style={
              !selectedModPath && !searchMode
                ? {
                    // As wide as the content card below. 42rem (the old max-w-2xl) only
                    // when the "Contenido adicional" card needs the room on its right.
                    maxWidth: !extrasCard ? "100%" : "42rem",
                  }
                : undefined
            }
          >
            {selectedModPath && selectedMatch ? (
                // A plain fade + small rise (transform/opacity only). It used to
                // fly the row's icon and title up here with shared-layout ids:
                // framer had to measure both ends and swap elements on press,
                // and it never looked smooth next to the card's sweep.
                <motion.div
                  key={`mod-header-${selectedModPath}`}
                  className="flex items-center gap-4 min-w-0 flex-1"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, ease: "easeOut" }}
                >
                  <Hint label={t("Volver al pack")}>
                    <button
                      onClick={closeMod}
                      className="h-8 w-8 flex items-center justify-center rounded-full text-gray-400 hover:bg-white/10 hover:text-white transition-colors shrink-0"
                      aria-label={t("Volver al pack")}
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                  </Hint>
                  <div className="h-20 w-20 rounded-md border-2 border-background bg-black/70 overflow-hidden shrink-0 shadow-2xl">
                    {selectedMatch.iconUrl ? (
                      <img src={selectedMatch.iconUrl} alt="" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-3xl font-black text-accent/60">
                        {selectedMatch.title.charAt(0)}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-baseline gap-2 min-w-0">
                      <h2 className="text-2xl font-bold text-white truncate">{selectedMatch.title}</h2>
                      {selectedRow && (
                        <span className="text-sm text-muted-foreground shrink-0">v{selectedMatch.versionNumber}</span>
                      )}
                    </div>
                    {!!projectDetail?.description && (
                      <p className="text-sm text-gray-300 select-text">{projectDetail.description}</p>
                    )}
                    {isLibraryProjectId(selectedMatch.projectId) ? (
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <SourceLogo source="alaunchi" className="h-3.5 w-3.5" /> {t("Mod de ALaunchi")}
                      </div>
                    ) : null}
                    {/* Downloads and tags live in the left card (modInfo), or above the tabs when there's no room. */}
                  </div>
                </motion.div>
              ) : searchMode ? (
                <motion.div
                  key="search-header"
                  className="flex items-center gap-3 min-w-0 flex-1"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                >
                  <Hint label={t("Volver al pack")}>
                    <button
                      onClick={() => {
                        setSearchMode(false);
                        setSearchQuery("");
                      }}
                      className="h-8 w-8 flex items-center justify-center rounded-full text-gray-400 hover:bg-white/10 hover:text-white transition-colors shrink-0"
                      aria-label={t("Volver al pack")}
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                  </Hint>
                  <Input
                    autoFocus
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t("Buscar {toLowerCase}", { toLowerCase: CATEGORY_META[effectiveCategory].label.toLowerCase() })}
                    className="flex-1 bg-background/50 border-white/10 text-white h-10 text-base"
                  />
                </motion.div>
              ) : (
                <motion.div
                  key="pack-header"
                  className="flex items-center gap-4 min-w-0"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                >
                  {!logoCard && packLogo}
                  {/* As tall as the icon: the name at its top with a divider line right under it,
                      the badges at its bottom. */}
                  <div className="min-w-0 min-h-24 self-stretch flex flex-col gap-2">
                    <div className="flex items-baseline gap-2 min-w-0 leading-none">
                      {/* pb: truncate clips at the line box, and leading-none leaves no room for descenders. */}
                      <h2 className="text-4xl font-bold text-white truncate leading-none pb-1.5">{pack.name}</h2>
                      {pack.source !== "custom" && (
                        <span className="text-sm font-normal text-muted-foreground shrink-0">{pack.version}v</span>
                      )}
                    </div>
                    <div className="h-px w-full bg-white/10" aria-hidden />
                    {!!pack.description && <p className="text-sm text-gray-300 max-w-3xl">{pack.description}</p>}
                    <div className="mt-auto flex flex-wrap gap-2">
                      <Badge variant="secondary" className="gap-1.5" title={t("Versión de Minecraft")}>
                        <Gamepad2 className="h-3.5 w-3.5" />
                        {pack.minecraftVersion}
                      </Badge>
                      {/* The loader and its version in one badge. */}
                      <Badge variant="secondary" className="gap-1.5" title={t("Modloader")}>
                        <span className="uppercase">{pack.loaderType}</span>
                        {pack.source === "custom" && pack.loaderVersion && (
                          <span className="font-normal opacity-75">{pack.loaderVersion}</span>
                        )}
                      </Badge>
                      {pack.totalSizeMb > 0 && <Badge variant="outline">{t("{totalSizeMb} MB", { totalSizeMb: pack.totalSizeMb })}</Badge>}
                      {totalPlaytimeMs > 0 && (
                        <Badge variant="secondary" className="gap-1.5" title={t("Tiempo jugado")}>
                          <Clock className="h-3.5 w-3.5" />
                          {formatPlaytimeShort(totalPlaytimeMs)}
                        </Badge>
                      )}
                    </div>
                  </div>
                </motion.div>
              )}
            {/* Favorite + install/update, side by side (the size under install). */}
            {(showHeaderAction || canFavoriteSelected) && (
              <div className="flex items-start gap-2 shrink-0">
              {canFavoriteSelected && selectedMatch && (
                <div className="flex flex-col items-center gap-1 shrink-0">
                <Hint label={isModFavorited ? t("Quitar de favoritos") : t("Añadir a favoritos")}>
                  <Button
                    size="icon"
                    onClick={() => {
                      const next = toggleFavorite({
                        projectId: selectedMatch.projectId,
                        title: selectedMatch.title,
                        iconUrl: selectedMatch.iconUrl ?? undefined,
                        category: selectedCategory ?? effectiveCategory,
                      });
                      setIsModFavorited(next);
                    }}
                    aria-label={isModFavorited ? t("Quitar de favoritos") : t("Añadir a favoritos")}
                    aria-pressed={isModFavorited}
                    // Always red (not the instance's accent), like a "like" anywhere.
                    className={`h-10 w-10 border transition-colors ${
                      isModFavorited
                        ? "bg-red-500/15 hover:bg-red-500/25 text-red-500 border-red-500/35"
                        : "bg-white/5 hover:bg-white/10 text-gray-300 hover:text-red-400 border-white/10"
                    }`}
                  >
                    <Heart className={`h-4 w-4 ${isModFavorited ? "fill-current" : ""}`} />
                  </Button>
                </Hint>
                </div>
              )}
              {showHeaderAction && (
              <div className="flex flex-col items-center gap-1 shrink-0">
                <Button
                  size="icon"
                  onClick={handleHeaderInstallClick}
                  disabled={selectedBusy || !selectedActionable}
                  aria-label={selectedLocked ? t("Instalado (obligatorio)") : selectedUpToDate ? t("Instalado") : selectedUpdate ? t("Actualizar") : t("Instalar")}
                  className={`h-10 w-10 self-center ${
                    selectedActionable
                      ? "bg-accent/15 hover:bg-accent/25 text-accent border border-accent/30"
                      : "bg-white/5 text-muted-foreground"
                  }`}
                >
                  {selectedBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : selectedLocked ? (
                    <Lock className="h-4 w-4" />
                  ) : selectedUpToDate ? (
                    <Check className="h-4 w-4" />
                  ) : selectedUpdate ? (
                    <RefreshCw className="h-4 w-4" />
                  ) : (
                    <ArrowDown className="h-4 w-4 text-white" />
                  )}
                </Button>
                {selectedRow && (
                  <span className="text-[10px] text-muted-foreground whitespace-nowrap">{formatBytes(selectedRow.size)}</span>
                )}
              </div>
              )}
              </div>
            )}
            {!embedded && !selectedModPath && !searchMode && playGroup}
          </div>
          {/* Contenido adicional: its own card in the free space right of the
              pack header (only on the pack's main view, like the Play group). */}
          {!embedded && !selectedModPath && !searchMode && extrasCard}
        </div>
        </div>
      </div>

      {/* Shares its box with the side columns, so they start where the content card does
          (top-3 = its pt-3) and end where it ends, whatever the header's height. */}
      <div className="relative flex-1 min-h-0 flex flex-col">
      {novedadesColumn && (
        <ContentSidePanels
          pack={pack}
          myUuid={myUuid}
          myUsername={myUsername ?? ""}
          columns={sideColumns}
          wide={wideWindow}
          styles={sideColumnStyles}
          // Level with the header card: 4rem down over the banner, or 2rem without one.
          topClassName={showBanner ? "top-[3.75rem]" : "top-7"}
          // No chat window on this page (no footer): Inicio shows the private chat.
          onChatOpened={() => setLocation("/")}
        />
      )}
      <div className={`relative z-10 w-full flex-1 min-h-0 flex flex-col ${embedded ? "" : "max-w-5xl mx-auto"}`} style={besideNovedades}>
        <div className={`relative flex-1 min-h-0 flex flex-col ${embedded ? "" : "px-4 pt-3 pb-4"} ${logoCard ? "pl-[158px] min-[1056px]:pl-[130px] min-[1120px]:pl-[110px] min-[1280px]:pl-4" : ""}`}>
          {/* Under the logo, in the same column (same x as its negative margins). */}
          {logoCard && (
            <div className="absolute top-3 left-4 min-[1056px]:-left-3 min-[1120px]:-left-8 min-[1280px]:-left-[126px] w-[130px] max-h-[calc(100%-1.75rem)] overflow-y-auto">
              <DownloadedPackDetails pack={pack} />
            </div>
          )}
          {/* No backdrop-blur here (unlike the header card): a blurred ancestor stops the
              sticky tabs/sort band inside from blurring the rows that scroll under it. */}
          {/* Our own scrollbar, next to the list only (from under the tabs/filters band). */}
          <ListScrollbar scrollRef={cardScrollRef} bandRefs={[tabsElRef, sortRowElRef]} />
          {/* Floating "back to top", centered at the bottom of the card while scrolled down. */}
          <AnimatePresence>
            {contentScrolled && (
              <Hint label={t("Volver arriba")} key="back-to-top">
                <motion.button

                  type="button"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 12 }}
                  transition={{ duration: 0.18, ease: "easeOut" }}
                  onClick={() => cardScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
                  aria-label={t("Volver arriba")}
                  className={`absolute bottom-8 ${logoCard ? "left-[calc(50%+71px)] min-[1056px]:left-[calc(50%+57px)] min-[1120px]:left-[calc(50%+47px)] min-[1280px]:left-1/2" : "left-1/2"} z-30 -ml-5 h-10 w-10 flex items-center justify-center rounded-full bg-accent text-accent-foreground shadow-lg shadow-black/40 hover:brightness-110 transition-[filter]`}
                >
                  <ArrowUp className="h-5 w-5" strokeWidth={2.75} />
                </motion.button>
              </Hint>
            )}
          </AnimatePresence>
          {/* Search: sort and categories in their own card to the left of the results
              (the "filters" container also decides when the results show dropdowns instead). */}
          <div className="@container/filters flex-1 min-h-0 flex gap-3">
          {!embedded && (modInfo || searchMode) && (
            <div className="hidden @3xl/filters:block w-56 shrink-0 min-h-0 overflow-y-auto bg-gray-500/10 border border-accent/15 rounded-md p-2 [scrollbar-width:thin]">
              {modInfo ? <ModInfoSidebar {...modInfo} /> : <ContentSearchSidebar {...searchFilterProps} />}
            </div>
          )}
          <div
            ref={cardScrollRef}
            className="bg-gray-500/10 border border-accent/15 rounded-md flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden"
            onPointerMove={(e) => {
              // Only matters while the sort row is folded away.
              if (!sortRowHidden && !pointerNearBandRef.current) return;
              const band = tabsElRef.current?.getBoundingClientRect();
              const near = !!band && e.clientY >= band.top && e.clientY <= band.bottom + 24;
              if (near !== pointerNearBandRef.current) {
                pointerNearBandRef.current = near;
                setPointerNearBand(near);
              }
            }}
            onPointerLeave={() => {
              if (!pointerNearBandRef.current) return;
              pointerNearBandRef.current = false;
              setPointerNearBand(false);
            }}
            // Hides past 16px, shows again only at the very top (no flicker around one threshold).
            onScroll={(e) => {
              const top = e.currentTarget.scrollTop;
              const was = contentScrolledRef.current;
              const next = was ? top > 0 : top > 16;
              if (next !== was) {
                contentScrolledRef.current = next;
                setContentScrolled(next);
              }
            }}
          >
            {/* Thin accent line along the top, like the emote viewer dialog. Sticky
                (and above the sticky tabs band) so it stays put while the list scrolls. */}
            <div
              aria-hidden
              className="pointer-events-none sticky top-0 z-30 -mb-px h-px bg-[linear-gradient(to_right,transparent,hsl(var(--accent)/0.7),transparent)]"
            />
            {/* The padding lives one layer in. On the scroll container itself the
                browser sticks the tabs band below the padding (16px under the card's top
                edge); here the band can reach the edge. */}
            <div className="p-4">
            {/* This card is the scroll container — the sticky tabs/sort band sticks to its top. */}
            <AnimatePresence
              mode="wait"
              initial={false}
              custom={panelDirection}
              onExitComplete={() => {
                if (cardTargetViewRef.current === "pack") setPackShown(true);
                else restoreCardScroll();
              }}
            >
              {!packShown && cardTargetView !== "pack" && (
              <motion.div
                key={cardTargetView}
                custom={panelDirection}
                variants={sweepVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.22, ease: "easeOut" }}
              >
            {cardTargetView === "mod" && selectedModPath && selectedCategory ? (
              <Tabs value={modDetailTab} onValueChange={(v) => setModDetailTab(v as ModDetailTab)}>
                {modInfo && (
                  <div className={`mb-3 ${embedded ? "" : "@3xl/filters:hidden"}`}>
                    <ModInfoCompact {...modInfo} />
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <TabsList className="bg-card/50 border border-white/5">
                    <TabsTrigger value="description" className="data-[state=active]:bg-accent data-[state=active]:text-accent-foreground gap-1.5">
                      <FileText className="h-3.5 w-3.5" /> {t("Descripción")}
                    </TabsTrigger>
                    <TabsTrigger value="gallery" className="data-[state=active]:bg-accent data-[state=active]:text-accent-foreground gap-1.5">
                      <ImageIcon className="h-3.5 w-3.5" /> {t("Imágenes")}
                    </TabsTrigger>
                    <TabsTrigger value="versions" className="data-[state=active]:bg-accent data-[state=active]:text-accent-foreground gap-1.5">
                      <List className="h-3.5 w-3.5" /> {t("Versiones")}
                    </TabsTrigger>
                    <TabsTrigger value="dependencies" className="data-[state=active]:bg-accent data-[state=active]:text-accent-foreground gap-1.5">
                      <Package className="h-3.5 w-3.5" /> {t("Dependencias")}
                    </TabsTrigger>
                  </TabsList>
                  <AnimatePresence>
                    {modDetailTab === "description" && translatedDescription && (
                      <motion.button
                        key="toggle-original"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        onClick={() => setShowOriginalDescription((v) => !v)}
                        className="text-xs font-medium text-sky-400/90 hover:text-sky-300 transition-colors shrink-0"
                      >
                        {showOriginalDescription ? t("Mostrar traducción") : t("Mostrar original")}
                      </motion.button>
                    )}
                  </AnimatePresence>
                </div>

                <TabsContent value="description" className="mt-4">
                  {modDetailLoading ? (
                    <div className="flex items-center justify-center py-16 text-muted-foreground">
                      <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("Cargando...")}
                    </div>
                  ) : projectDetail?.body ? (
                    <MarkdownDescription
                      text={showOriginalDescription ? projectDetail.body : translatedDescription ?? projectDetail.body}
                    />
                  ) : (
                    <p className="text-sm text-gray-300">{t("Sin descripción.")}</p>
                  )}
                </TabsContent>

                <TabsContent value="gallery" className="mt-4">
                  {modDetailLoading ? (
                    <div className="flex items-center justify-center py-16 text-muted-foreground">
                      <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("Cargando...")}
                    </div>
                  ) : !projectDetail?.gallery.length ? (
                    <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
                      <ImageIcon className="h-6 w-6" />
                      <p className="text-sm">{t("No hay imágenes.")}</p>
                    </div>
                  ) : (
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {projectDetail.gallery.map((g) => (
                        <button
                          type="button"
                          key={g.url}
                          onClick={() => {
                            setLightboxList(projectDetail.gallery.map((x) => ({ src: x.rawUrl || x.url, title: x.title })));
                            setLightboxImage({ src: g.rawUrl || g.url, title: g.title });
                          }}
                          className="block"
                        >
                          <img
                            src={g.url}
                            alt={g.title || ""}
                            loading="lazy"
                            decoding="async"
                            className="w-full aspect-video object-cover rounded-md border border-white/10 hover:border-white/30 transition-colors"
                          />
                        </button>
                      ))}
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="versions" className="mt-4">
                  {modDetailLoading ? (
                    <div className="flex items-center justify-center py-16 text-muted-foreground">
                      <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("Cargando...")}
                    </div>
                  ) : modVersions.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
                      <FileQuestion className="h-6 w-6" />
                      <p className="text-sm">{t("No hay versiones compatibles.")}</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {/* Same columns as the rows below (px-3, gap-3, the state column
                          as wide as its label, the badge centered in it). */}
                      <div className="flex items-center gap-3 px-3 text-[10px] uppercase tracking-wide text-muted-foreground font-semibold">
                        <span className="w-12 text-center shrink-0">{t("Estado")}</span>
                        <span className="flex-1">{t("Nombre")}</span>
                        <span className="w-24 shrink-0">{t("Fecha")}</span>
                        <span className="w-16 shrink-0">{t("Descargas")}</span>
                        <span className="w-7 shrink-0" />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        {modVersions.map((v) => {
                          const isInstalled = v.versionId === selectedMatch?.versionId;
                          const busy = busyPaths.has(selectedModPath!);
                          const locked = (!!selectedRow && selectedRow.mandatory && !isInstalled) || (contentLocked && !isInstalled);
                          const typeMeta = VERSION_TYPE_META[v.versionType];
                          return (
                            <div
                              key={v.versionId}
                              className="flex items-center gap-3 px-3 py-2.5 text-xs bg-card/50 rounded-md w-full relative border border-accent/15 hover:border-accent/35 transition-colors before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:content-[''] before:bg-[linear-gradient(to_right,transparent,hsl(var(--accent)/0.55),transparent)]"
                            >
                              <span className="w-12 flex justify-center shrink-0">
                                <Hint label={typeMeta.label}>
                                  <span
                                    className={`h-6 w-6 flex items-center justify-center rounded-md border text-[11px] font-bold cursor-default ${typeMeta.className}`}
                                  >
                                    {typeMeta.letter}
                                  </span>
                                </Hint>
                              </span>
                              <p className="text-gray-100 font-medium text-sm truncate flex-1 min-w-0">v{v.versionNumber}</p>
                              <span className="text-muted-foreground text-[11px] w-24 shrink-0">{formatDate(v.datePublished)}</span>
                              <span className="text-muted-foreground text-[11px] w-16 shrink-0 flex items-center gap-0.5">
                                {v.downloads.toLocaleString()}
                                <ArrowDown className="h-2.5 w-2.5" />
                              </span>
                              <div className="w-7 shrink-0 flex items-center justify-center">
                                {isInstalled ? (
                                  <Check className="h-4 w-4 text-accent" />
                                ) : locked ? (
                                  <Lock className="h-4 w-4 text-muted-foreground" />
                                ) : (
                                  <button
                                    onClick={() =>
                                      selectedMatch &&
                                      handleInstallVersion(selectedCategory!, selectedModPath!, v, selectedMatch)
                                    }
                                    disabled={busy}
                                    title={selectedRow ? t("Cambiar a v{versionNumber}", { versionNumber: v.versionNumber }) : t("Instalar v{versionNumber}", { versionNumber: v.versionNumber })}
                                    className="h-7 w-7 flex items-center justify-center rounded-full text-white hover:bg-white/10 transition-colors disabled:opacity-50"
                                  >
                                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowDown className="h-4 w-4" />}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="dependencies" className="mt-4">
                  {dependenciesLoading ? (
                    <div className="flex items-center justify-center py-16 text-muted-foreground">
                      <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("Cargando...")}
                    </div>
                  ) : dependencies.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
                      <Package className="h-6 w-6" />
                      <p className="text-sm">{t("Este contenido no necesita otros mods para funcionar.")}</p>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {dependencies.map((dep) => {
                        const installed = !!installedPathFor(dep.projectId);
                        const busy = busyPaths.has(`search:${dep.projectId}`);
                        return (
                          <div
                            key={dep.projectId}
                            role="button"
                            tabIndex={0}
                            onClick={() => openDependency(dep)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                openDependency(dep);
                              }
                            }}
                            className="flex items-center gap-3 px-3 py-2.5 text-xs bg-card/50 rounded-md w-full cursor-pointer hover:bg-white/5 transition-colors relative border border-accent/15 hover:border-accent/35 before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:content-[''] before:bg-[linear-gradient(to_right,transparent,hsl(var(--accent)/0.55),transparent)]"
                          >
                            {dep.iconUrl ? (
                              <img src={dep.iconUrl} alt="" className="h-8 w-8 rounded shrink-0 object-cover bg-black/30" />
                            ) : (
                              <div className="h-8 w-8 rounded shrink-0 bg-black/30 flex items-center justify-center">
                                <Package className="h-4 w-4 text-muted-foreground" />
                              </div>
                            )}
                            <p className="text-gray-100 font-medium text-sm truncate flex-1 min-w-0">{dep.title}</p>
                            <Badge variant="outline" className="text-[10px] shrink-0">{t("Obligatoria")}</Badge>
                            {installed ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-accent shrink-0">
                                <Check className="h-3.5 w-3.5" /> {t("Instalada")}
                              </span>
                            ) : pack.installed && !contentLocked ? (
                              <Button
                                size="sm"
                                className="h-7 text-xs shrink-0"
                                disabled={busy}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void installDependencies([dep]);
                                }}
                              >
                                {busy ? (
                                  <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Download className="mr-1 h-3.5 w-3.5" />
                                )}
                                {t("Instalar")}
                              </Button>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </TabsContent>
              </Tabs>
            ) : cardTargetView === "extras" && packManifest ? (
              <OptionalContentView
                key={contentReloadKey}
                manifest={packManifest}
                savedChoice={savedGroupChoice}
                installedPaths={localPaths}
                pendingUpdateVersion={pack.updateAvailable ? packManifest.version : undefined}
                onApply={applyGroupChoice}
                onBack={() => setExtrasOpen(false)}
              />
            ) : null}
              </motion.div>
              )}
            </AnimatePresence>
            <motion.div
              custom={panelDirection}
              variants={sweepVariants}
              initial={false}
              animate={packShown && cardTargetView === "pack" ? "center" : "exit"}
              transition={{ duration: 0.22, ease: "easeOut" }}
              onAnimationComplete={(def) => {
                if (def === "exit" && cardTargetViewRef.current !== "pack") setPackShown(false);
              }}
              style={packShown ? undefined : { display: "none" }}
            >
            {loading ? (
              <div className="flex items-center justify-center py-16 text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("Cargando contenido...")}
              </div>
            ) : categories.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
                <FileQuestion className="h-6 w-6" />
                <p className="text-sm">{t("Sin manifiesto publicado todavía.")}</p>
              </div>
            ) : (
              <Tabs
                // An empty value matches no real category, so Radix stops marking
                // whichever tab was last active while the Emotes/Esquemas sibling
                // panels (which aren't part of this Tabs' value space) are open.
                value={emotesOpen || schematicsOpen || otherSectionOpen ? "" : effectiveCategory}
                onValueChange={(v) => {
                  setEmotesOpen(false);
                  setSchematicsOpen(false);
                  setScreenshotsOpen(false);
                  setActiveCategory(v as Category);
                }}
              >
                {!searchMode && (
                  <div
                    ref={tabsRowRef}
                    // A permanent gray panel across the top of the card (with the sort row
                    // below): out to the card's padding edge (-16px, back as padding) — no
                    // further, or the card (a scroll container) would scroll sideways; the
                    // card's rounded clip rounds its top corners. px 15 (+1px border) = 16px in, like the
                    // header card's p-4: its content and this band's start and end at the same x. The sort row lives inside
                    // it too, so tabs + filters are one block with one line under it.
                    // Sticks with Contenido/Capturas above the card's edge (only in
                    // Contenido; the other sections keep them), see sectionFold.
                    style={{ top: otherSectionOpen ? 0 : -sectionFold }}
                    className="sticky z-20 flex flex-col gap-3 border pt-3 -mx-4 -mt-4 px-[15px] pb-2 mb-0 rounded-none bg-gray-500/10 backdrop-blur-xl border-transparent border-b-white/10"
                  >
                    {/* Top level: the instance's content vs. its screenshots —
                        screenshots used to sit among the content tabs. */}
                    {pack.installed && (
                      <div
                        ref={sectionRowRef}
                        className="flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-1 p-1 rounded-md bg-gray-500/10 backdrop-blur-md border border-transparent">
                          {([
                            { id: "content", label: t("Contenido"), icon: Package },
                            ...(pack.modrinthProjectId ? ([{ id: "summary", label: t("Resumen"), icon: FileText }] as const) : []),
                            { id: "screenshots", label: t("Capturas"), icon: Camera },
                            ...(pack.modrinthProjectId ? ([{ id: "versions", label: t("Versiones"), icon: History }] as const) : []),
                          ] as const).map(({ id: sectionId, label, icon: SectionIcon }) => {
                            const active =
                              sectionId === "screenshots"
                                ? screenshotsOpen
                                : sectionId === "summary"
                                  ? summaryOpen
                                  : sectionId === "versions"
                                    ? versionsOpen
                                    : !otherSectionOpen;
                            return (
                              <button
                                key={sectionId}
                                type="button"
                                onClick={() => {
                                  if (sectionId !== "content") {
                                    setEmotesOpen(false);
                                    setSchematicsOpen(false);
                                  }
                                  setScreenshotsOpen(sectionId === "screenshots");
                                  setSummaryOpen(sectionId === "summary");
                                  setVersionsOpen(sectionId === "versions");
                                  // Only Contenido folds this row while scrolled.
                                  cardScrollRef.current?.scrollTo({ top: 0 });
                                }}
                                className={`relative inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-sm font-semibold transition-colors ${
                                  active ? "text-accent-foreground" : "text-muted-foreground hover:text-foreground"
                                }`}
                              >
                                {active && (
                                  <motion.span
                                    layoutId="section-pill"
                                    transition={{ type: "spring", stiffness: 500, damping: 40 }}
                                    className="absolute inset-0 rounded-md bg-accent shadow"
                                  />
                                )}
                                <SectionIcon className="relative h-4 w-4" />
                                <span className="relative">{label}</span>
                              </button>
                            );
                          })}
                        </div>
                        {/* ModrinthSummary portals its translation toggle here. */}
                        {summaryOpen && <div ref={setSummaryActionsEl} className="shrink-0" />}
                      </div>
                    )}
                    <AnimatePresence initial={false}>
                    {!otherSectionOpen && (
                    <motion.div
                      key="category-row"
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.2, ease: "easeOut" }}
                      className="flex items-center justify-between gap-2 flex-wrap"
                    >
                    {/* Second level: underlined, so it doesn't compete with Contenido/Capturas. */}
                    <TabsList data-tour="manager-categories" className="h-auto justify-start gap-2 rounded-none border-b border-white/10 bg-transparent p-0">
                      {categories.map((c) => {
                        const Icon = CATEGORY_META[c].icon;
                        return (
                          <TabsTrigger
                            key={c}
                            value={c}
                            onClick={() => {
                              setEmotesOpen(false);
                              setSchematicsOpen(false);
                              setScreenshotsOpen(false);
                            }}
                            className="relative rounded-none px-2 pb-2 pt-1 data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:text-foreground text-muted-foreground hover:text-foreground gap-1.5"
                          >
                            {c === effectiveCategory && !emotesOpen && !schematicsOpen && (
                              <motion.span
                                layoutId="category-pill"
                                transition={{ type: "spring", stiffness: 500, damping: 40 }}
                                className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-accent"
                              />
                            )}
                            <Icon className="relative h-3.5 w-3.5" />
                            <span className="relative">{CATEGORY_META[c].label}</span>
                            <span className="relative opacity-50">{rowsFor(c).length}</span>
                          </TabsTrigger>
                        );
                      })}
                      {emotecraftInstalled && (
                        <button
                          type="button"
                          onClick={() => {
                            setSchematicsOpen(false);
                            setScreenshotsOpen(false);
                            setEmotesOpen(true);
                          }}
                          className={`relative inline-flex items-center justify-center whitespace-nowrap px-2 pb-2 pt-1 text-sm font-medium gap-1.5 transition-colors ${
                            emotesOpen ? "text-foreground" : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {emotesOpen && (
                            <motion.span
                              layoutId="category-pill"
                              transition={{ type: "spring", stiffness: 500, damping: 40 }}
                              className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-accent"
                            />
                          )}
                          <Smile className="relative h-3.5 w-3.5" />
                          <span className="relative">{t("Emotes")}</span>
                        </button>
                      )}
                      {(litematicaInstalled || schematics.length > 0) && (
                        <button
                          type="button"
                          onClick={() => {
                            setEmotesOpen(false);
                            setScreenshotsOpen(false);
                            setSchematicsOpen(true);
                          }}
                          className={`relative inline-flex items-center justify-center whitespace-nowrap px-2 pb-2 pt-1 text-sm font-medium gap-1.5 transition-colors ${
                            schematicsOpen ? "text-foreground" : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {schematicsOpen && (
                            <motion.span
                              layoutId="category-pill"
                              transition={{ type: "spring", stiffness: 500, damping: 40 }}
                              className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-accent"
                            />
                          )}
                          <Box className="relative h-3.5 w-3.5" />
                          <span className="relative">{t("Esquemas")}</span>
                        </button>
                      )}
                    </TabsList>
                    {pack.installed && (
                      <div className="flex items-center gap-2">
                        {!emotesOpen && !schematicsOpen && !otherSectionOpen && contentLocked && (
                          <span
                            data-tour="manager-locked-badge"
                            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-white/10 bg-white/5 text-xs font-semibold text-muted-foreground"
                            title={t("El creador de esta instancia no permite añadir mods, shaders ni resource packs.")}
                          >
                            <Lock className="h-3.5 w-3.5" />
                            {t("Contenido bloqueado")}
                          </span>
                        )}
                        {!emotesOpen && !schematicsOpen && !otherSectionOpen && !contentLocked && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setSearchMode(true)}
                            data-tour="manager-install"
                            className="border-accent/50 bg-transparent text-accent hover:bg-accent/10 hover:text-accent font-semibold gap-1.5"
                          >
                            <Download className="h-3.5 w-3.5" />
                            {t("Instalar {label}", { label: CATEGORY_META[effectiveCategory].label })}
                          </Button>
                        )}
                        {/* Emotes: the Redlance store lives where "Instalar …" is for the other tabs. */}
                        {emotesOpen && !otherSectionOpen && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={openEmoteStore}
                            title={t("Abre RedlanceEmotes en tu navegador")}
                            className="border-accent/50 bg-transparent text-accent hover:bg-accent/10 hover:text-accent font-semibold gap-1.5"
                          >
                            <Store className="h-3.5 w-3.5" />
                            {t("Tienda de emotes")}
                          </Button>
                        )}
                        {/* Esquemas: its online search lives where "Instalar …" is for the other tabs. */}
                        {schematicsOpen && !otherSectionOpen && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setSchematicOnlineMode((v) => !v)}
                            className="border-accent/50 bg-transparent text-accent hover:bg-accent/10 hover:text-accent font-semibold gap-1.5"
                          >
                            {schematicOnlineMode ? <ArrowLeft className="h-3.5 w-3.5" /> : <Globe className="h-3.5 w-3.5" />}
                            {schematicOnlineMode ? t("Ver instalados") : t("Buscar online")}
                          </Button>
                        )}
                      </div>
                    )}
                    </motion.div>
                    )}
                    </AnimatePresence>
                    {/* Sort / filter row of the list, inside the band (one block with the tabs). */}
                    <AnimatePresence initial={false}>
                    {!emotesOpen && !schematicsOpen && !otherSectionOpen && !(sortRowHidden && !pointerNearBand) && (
                      <motion.div
                        key="sort-row"
                        // marginTop: -12 cancels the band's gap-3 while it folds.
                        initial={{ opacity: 0, height: 0, marginTop: -12 }}
                        animate={{ opacity: 1, height: "auto", marginTop: 0 }}
                        exit={{ opacity: 0, height: 0, marginTop: -12 }}
                        transition={{ duration: 0.2, ease: "easeOut" }}
                        // -5px out (on the clipping box, so hover backgrounds at the ends aren't cut):
                        // keeps "Nombre" under "Mods" and "Actualizar todo" under the last button.
                        className="overflow-hidden -mx-[5px]"
                      >
                      <div
                        ref={sortRowElRef}
                        className="flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => {
                              setSortAsc((v) => !v);
                              scrollListToFirst();
                            }}
                            className="h-7 flex items-center gap-1.5 px-3 text-[11px] font-semibold rounded-md border border-transparent text-muted-foreground hover:text-white transition-colors"
                          >
                            {t("Nombre")}
                            <ArrowUpDown className="h-3 w-3" />
                          </button>
                          {effectiveCategory === "mods" && (
                            <button
                              onClick={() => {
                                setDependencySort((v) => (v === "off" ? "first" : v === "first" ? "last" : "off"));
                                scrollListToFirst();
                              }}
                              title={
                                dependencySort === "off"
                                  ? t("Llevar las dependencias arriba")
                                  : dependencySort === "first"
                                  ? t("Llevar las dependencias abajo")
                                  : t("Quitar orden por dependencias")
                              }
                              className={`h-7 flex items-center gap-1.5 px-3 text-[11px] font-semibold rounded-md border transition-colors ${
                                dependencySort !== "off"
                                  ? "bg-accent/15 text-accent border-accent/30"
                                  : "border-transparent text-muted-foreground hover:text-white"
                              }`}
                            >
                              <Link2 className="h-3 w-3" />
                              {t("Dependencias")}
                              <span className="w-3 flex justify-center">
                                {dependencySort === "first" ? (
                                  <ArrowUp className="h-3 w-3" />
                                ) : dependencySort === "last" ? (
                                  <ArrowDown className="h-3 w-3" />
                                ) : null}
                              </span>
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setUpdatesSort((v) => !v);
                              scrollListToFirst();
                            }}
                            title={t("Pendientes de actualizar primero; las actualizadas recientemente, al final")}
                            className={`h-7 flex items-center gap-1.5 px-3 text-[11px] font-semibold rounded-md border transition-colors ${
                              updatesSort
                                ? "bg-accent/15 text-accent border-accent/30"
                                : "border-transparent text-muted-foreground hover:text-white"
                            }`}
                          >
                            <RefreshCw className="h-3 w-3" />
                            {t("Actualizaciones")}
                            {pendingUpdateCount(effectiveCategory) > 0 && (
                              <span className="rounded-full bg-accent text-accent-foreground px-1.5 text-[10px] leading-4">
                                {pendingUpdateCount(effectiveCategory)}
                              </span>
                            )}
                          </button>
                        </div>
                        {pack.installed && !contentLocked && pendingUpdateCount(effectiveCategory) > 0 && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleUpdateAll(effectiveCategory)}
                            disabled={updatingAll}
                            className="h-6 shrink-0 gap-1 px-2 text-[11px] font-semibold text-muted-foreground hover:text-foreground mr-1"
                          >
                            {updatingAll ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" strokeWidth={2.75} />}
                            {t("Actualizar todo ({effectiveCategory})", { effectiveCategory: pendingUpdateCount(effectiveCategory) })}
                          </Button>
                        )}
                      </div>
                      </motion.div>
                    )}
                    </AnimatePresence>
                  </div>
                )}

                {searchMode &&
                  (() => {
                    const siteResults = searchQuery.trim() ? searchResults : popularResults;
                    // ALaunchi's mods first: only mods, and only without a genre filter (they have no categories).
                    const q = searchQuery.trim().toLowerCase();
                    const alaunchiResults: SearchHit[] =
                      effectiveCategory !== "mods" || genreFilter || !pack
                        ? []
                        : libraryMods.flatMap((mod) => {
                            const build = compatibleBuild(mod, pack.minecraftVersion, pack.loaderType);
                            if (!build) return [];
                            if (q && !mod.name.toLowerCase().includes(q) && !mod.description.toLowerCase().includes(q)) return [];
                            if (pack.antiXray && /xray/i.test(mod.name)) return [];
                            return [{
                              projectId: libraryProjectId(mod.id),
                              title: mod.name,
                              description: mod.description,
                              iconUrl: mod.icon || null,
                              downloads: 0,
                              follows: 0,
                              alaunchi: { mod, build },
                            }];
                          });
                    const results = alaunchiResults.length ? [...alaunchiResults, ...siteResults] : siteResults;
                    const CategoryIcon = CATEGORY_META[effectiveCategory].icon;
                    return (
                    <div className="flex flex-col gap-3">
                    {/* Dropdowns only when the left filters card isn't there. */}
                    <div className={embedded ? "" : "@3xl/filters:hidden"}>
                      <ContentSearchCompactFilters {...searchFilterProps} />
                    </div>
                    {pack && (
                      <ContentSearchSummary
                        loader={pack.loaderType}
                        minecraftVersion={pack.minecraftVersion}
                        filtersByLoader={effectiveCategory === "mods"}
                        category={genreFilter}
                        onClearCategory={() => setGenreFilter(null)}
                        categoryOnlyOn={genreOnlyOn}
                      />
                    )}
                    {searchLoading ? (
                      <div className="flex items-center justify-center py-16 text-muted-foreground">
                        <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("Buscando...")}
                      </div>
                    ) : results.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
                        <FileQuestion className="h-6 w-6" />
                        <p className="text-sm">{t("Sin resultados.")}</p>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {(() => {
                          const installedByProject = new Map<string, { path: string; mandatory: boolean }>();
                          // The same project installed from the other site (a Modrinth hit for a
                          // mod that came from CurseForge, or the other way round), by slug.
                          const installedBySlug = new Map<string, { path: string; mandatory: boolean }>();
                          for (const row of rowsFor(effectiveCategory)) {
                            const match = modrinthMatches.get(row.path);
                            if (match) installedByProject.set(match.projectId, { path: row.path, mandatory: row.mandatory });
                            const slug = isCurseForgeId(match?.projectId) ? curseforgeMatches.get(row.path)?.slug : match ? modrinthSlugs[match.projectId] : undefined;
                            if (slug) installedBySlug.set(slug.toLowerCase(), { path: row.path, mandatory: row.mandatory });
                          }
                          return results.map((hit) => {
                            const installed = installedByProject.get(hit.projectId) ?? (hit.slug ? installedBySlug.get(hit.slug.toLowerCase()) : undefined);
                            const locked = installed?.mandatory ?? false;
                            const update = installed && !locked ? updates.get(installed.path) : undefined;
                            const upToDate = !!installed && !locked && !update;
                            const busyKey = installed ? installed.path : `search:${hit.projectId}`;
                            const busy = busyPaths.has(busyKey);
                            const actionable = !locked && !upToDate;
                            return (
                              <div key={hit.projectId} className="flex items-center gap-4 p-4 bg-card/50 rounded-md w-full [content-visibility:auto] [contain-intrinsic-size:auto_96px] relative border border-accent/15 hover:border-accent/35 transition-colors before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:content-[''] before:bg-[linear-gradient(to_right,transparent,hsl(var(--accent)/0.55),transparent)]">
                                <div
                                  onClick={() => openModFromSearch(hit, installed)}
                                  className="flex items-center gap-4 min-w-0 flex-1 cursor-pointer"
                                >
                                  {hit.iconUrl ? (
                                    <img src={hit.iconUrl} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" className="h-14 w-14 rounded shrink-0 object-cover bg-black/30" />
                                  ) : (
                                    <div className="h-14 w-14 rounded shrink-0 bg-black/30 flex items-center justify-center">
                                      <CategoryIcon className="h-6 w-6 text-muted-foreground" />
                                    </div>
                                  )}
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <p className="text-gray-100 font-semibold text-lg truncate">{hit.title}</p>
                                      {/* Where it comes from: results of both sites are mixed, and each keeps its credit. */}
                                      <span className="shrink-0" title={hit.alaunchi ? t("Mod de ALaunchi") : hit.curseforge ? t("CurseForge") : t("Modrinth")}>
                                        <SourceLogo source={hit.alaunchi ? "alaunchi" : hit.curseforge ? "curseforge" : "modrinth"} className="h-3.5 w-3.5" />
                                      </span>
                                    </div>
                                    <p className="text-muted-foreground text-sm">{hit.description}</p>
                                  </div>
                                </div>
                                <div className="flex items-center gap-3 shrink-0">
                                  {/* No likes count: CurseForge gives none (always 0), so neither site shows one. */}
                                  <div className="w-28 flex flex-col items-stretch gap-1.5">
                                    <Button
                                      size="sm"
                                      onClick={() => {
                                        if (!actionable) return;
                                        if (installed && update) handleInstallVersion(activeCategory, installed.path, update, hit);
                                        else handleInstallFromSearch(hit);
                                      }}
                                      disabled={busy || !actionable}
                                      className={`w-full h-8 px-3 text-xs font-bold ${
                                        actionable
                                          ? "bg-accent/15 hover:bg-accent/25 text-accent border border-accent/30"
                                          : "bg-white/5 text-muted-foreground"
                                      }`}
                                    >
                                      {busy ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : locked ? (
                                        <><Lock className="h-3.5 w-3.5 mr-1" />{t("Instalado")}</>
                                      ) : upToDate ? (
                                        <><Check className="h-3.5 w-3.5 mr-1" />{t("Instalado")}</>
                                      ) : update ? (
                                        <><RefreshCw className="h-3.5 w-3.5 mr-1" />{t("Actualizar")}</>
                                      ) : (
                                        <><Download className="h-3.5 w-3.5 mr-1" />{t("Instalar")}</>
                                      )}
                                    </Button>
                                    <span
                                      title={t("{downloads} descargas", { downloads: hit.downloads.toLocaleString(localeTag()) })}
                                      className="self-end inline-flex items-center gap-1 rounded-sm border border-white/10 bg-white/5 px-1.5 py-px text-[10px] font-medium text-muted-foreground tabular-nums whitespace-nowrap"
                                    >
                                      <Download className="h-2.5 w-2.5 text-accent/80" />
                                      {compactNumber.format(hit.downloads)}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            );
                          });
                        })()}
                        {hasMoreResults && (
                          <div ref={sentinelRef} className="flex items-center justify-center h-10 text-muted-foreground">
                            {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
                          </div>
                        )}
                      </div>
                    )}
                    </div>
                    );
                  })()}
                {/* Emotes, Esquemas, Capturas, Resumen, Versiones: mounted only
                    while open (they load their own content when opened). */}
                {!searchMode && sectionOpen && (
                <motion.div
                  key={versionsOpen ? "versions" : summaryOpen ? "summary" : screenshotsOpen ? "screenshots" : emotesOpen ? "emotes" : "schematics"}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                >
                {emotesOpen ? (
                  emotesLoading ? (
                    <div className="flex items-center justify-center py-16 text-muted-foreground">
                      <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("Cargando emotes...")}
                    </div>
                  ) : emotes.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
                      <Smile className="h-6 w-6" />
                      <p className="text-sm">{t("No hay emotes en la carpeta \"emotes\" de esta instancia.")}</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-4 gap-3 pt-4">
                      {emotes.map((emote) => (
                        <ContentContextMenu
                          key={emote.fileName}
                          onSave={() =>
                            void saveFileToLibrary("emotes", `emotes/${emote.fileName}`, emote.fileName, {
                              displayName: emote.displayName,
                              iconUrl: emote.thumbnailBase64 ? `data:image/png;base64,${emote.thumbnailBase64}` : null,
                            })
                          }
                          onShare={() => void shareEmote(emote)}
                          onRename={() =>
                            setRenaming({ kind: "emote", path: `emotes/${emote.fileName}`, currentName: emote.displayName })
                          }
                        >
                        <button
                          type="button"
                          onClick={() => setSelectedEmote(emote)}
                          className="group relative overflow-hidden flex flex-col items-center gap-2 p-3 rounded-md [content-visibility:auto] [contain-intrinsic-height:auto_130px] bg-gray-500/10 border border-accent/15 hover:bg-accent/10 hover:border-accent/40 transition-colors text-left"
                        >
                          {/* Thin accent line along the top, like the emote viewer dialog. */}
                          <span
                            aria-hidden
                            className="pointer-events-none absolute top-0 inset-x-0 h-px bg-[linear-gradient(to_right,transparent,hsl(var(--accent)/0.7),transparent)] opacity-70 transition-opacity group-hover:opacity-100"
                          />
                          <div className="h-16 w-16 rounded bg-black/30 overflow-hidden flex items-center justify-center shrink-0">
                            {emote.thumbnailBase64 ? (
                              <img
                                src={`data:image/png;base64,${emote.thumbnailBase64}`}
                                alt={emote.displayName}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Smile className="h-6 w-6 text-muted-foreground" />
                            )}
                          </div>
                          <span className="text-xs text-gray-200 text-center truncate w-full" title={emote.displayName}>
                            {emote.displayName}
                          </span>
                        </button>
                        </ContentContextMenu>
                      ))}
                    </div>
                  )
                ) : schematicsOpen ? (
                  <>
                    {!schematicOnlineMode ? (
                      schematics.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
                          <Box className="h-6 w-6" />
                          <p className="text-sm">{t("No hay esquemas en esta instancia.")}</p>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-2 pt-4">
                          {schematics.map((sch) => (
                            <SchematicRow
                              key={sch.path}
                              modpackId={pack?.id ?? id ?? ""}
                              mcVersion={pack?.minecraftVersion}
                              resources={schematicResources}
                              file={sch}
                              busy={busyPaths.has(sch.path)}
                              onOpen={() => setSelectedSchematic(sch)}
                              onSave={() =>
                                void saveFileToLibrary("schematics", sch.path, fileName(sch.path), {
                                  displayName: schematicName(sch),
                                  iconUrl: null,
                                  schematicSource: sch.source,
                                })
                              }
                              onShare={() => void shareSchematic(sch)}
                              onRename={() => setRenaming({ kind: "schematic", path: sch.path, currentName: schematicName(sch) })}
                              onDelete={async () => {
                                if (!pack) return;
                                setBusyPaths((prev) => new Set(prev).add(sch.path));
                                try {
                                  await deleteInstanceFile(pack.id, sch.path);
                                  setSchematics((prev) => prev.filter((x) => x.path !== sch.path));
                                  toast.success(t("{path} eliminado.", { path: fileName(sch.path) }));
                                } catch (e: any) {
                                  toast.error(e?.message || t("No se pudo eliminar el esquema."));
                                } finally {
                                  setBusyPaths((prev) => {
                                    const next = new Set(prev);
                                    next.delete(sch.path);
                                    return next;
                                  });
                                }
                              }}
                            />
                          ))}
                        </div>
                      )
                    ) : (
                      <div className="flex flex-col gap-3">
                        <Input
                          value={schematicQuery}
                          onChange={(e) => setSchematicQuery(e.target.value)}
                          placeholder={t("Buscar esquemas online...")}
                          className="h-8 bg-white/[0.07] border-transparent text-xs"
                        />
                        {schematicSearchLoading ? (
                          <div className="flex items-center justify-center py-16 text-muted-foreground">
                            <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("Buscando...")}
                          </div>
                        ) : schematicBackendDown ? (
                          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
                            <WifiOff className="h-6 w-6" />
                            <p className="text-sm">{t("No se pudo conectar con el buscador de esquemas online.")}</p>
                          </div>
                        ) : schematicResults.length === 0 ? (
                          <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
                            <FileQuestion className="h-6 w-6" />
                            <p className="text-sm">{t("Sin resultados.")}</p>
                          </div>
                        ) : (
                          <div className="flex flex-col gap-2">
                            {schematicResults.map((hit) => (
                              <button
                                type="button"
                                key={`${hit.vendor}/${hit.uuid}`}
                                onClick={() => setSelectedOnlinePost(hit)}
                                className="flex items-center gap-3 px-3 py-2.5 bg-card/50 rounded-md w-full text-left hover:bg-white/[0.07] transition-colors relative border border-accent/15 hover:border-accent/35 before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:content-[''] before:bg-[linear-gradient(to_right,transparent,hsl(var(--accent)/0.55),transparent)]"
                              >
                                {hit.thumbnailUrl ? (
                                  <img
                                    src={hit.thumbnailUrl}
                                    alt=""
                                    loading="lazy"
                                    decoding="async"
                                    className="h-14 w-14 rounded shrink-0 object-cover bg-black/30"
                                  />
                                ) : (
                                  <div className="h-14 w-14 rounded shrink-0 bg-black/30 flex items-center justify-center">
                                    <Box className="h-6 w-6 text-muted-foreground" />
                                  </div>
                                )}
                                <div className="min-w-0 flex-1">
                                  <p className="text-gray-100 font-semibold text-sm truncate">{hit.postName}</p>
                                  <p className="text-muted-foreground text-xs truncate">{hit.description}</p>
                                  <div className="flex items-center gap-2 mt-1">
                                    <Badge variant="secondary" className="text-[10px] py-0">
                                      {hit.vendor}
                                    </Badge>
                                    <span className="text-[10px] text-muted-foreground flex items-center gap-0.5">
                                      <Download className="h-2.5 w-2.5" />
                                      {hit.downloads.toLocaleString()}
                                    </span>
                                  </div>
                                </div>
                              </button>
                            ))}
                            {schematicHasMore && (
                              <div ref={schematicSentinelRef} className="flex items-center justify-center py-4">
                                {schematicLoadingMore && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                ) : summaryOpen && pack.modrinthProjectId ? (
                  <ModrinthSummary projectId={pack.modrinthProjectId} onOpenImage={(image, gallery) => {
                      setLightboxList(gallery);
                      setLightboxImage(image);
                    }} actionsEl={summaryActionsEl} />
                ) : versionsOpen && pack.modrinthProjectId ? (
                  <ModrinthVersions
                    pack={pack}
                    onChanged={async () => {
                      await loadInstances();
                      setContentReloadKey((k) => k + 1);
                    }}
                  />
                ) : screenshotsOpen ? (
                  screenshotsLoading ? (
                    <div className="flex items-center justify-center py-16 text-muted-foreground">
                      <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("Cargando...")}
                    </div>
                  ) : screenshots.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-16 text-muted-foreground gap-2">
                      <Camera className="h-6 w-6" />
                      <p className="text-sm">{t("No hay capturas en la carpeta \"screenshots\" de esta instancia.")}</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-4 gap-3">
                      {screenshots.map((shot) => (
                        <div key={shot.fileName} className="group relative [content-visibility:auto] [contain-intrinsic-height:auto_160px]">
                        <DropdownMenu>
                          <Hint label={t("Opciones de la captura")}>
                            <DropdownMenuTrigger asChild>
                              <button
                                type="button"
                                onClick={(e) => e.stopPropagation()}
                                className="absolute top-3 right-3 z-10 h-7 w-7 flex items-center justify-center rounded-md bg-black/60 text-white opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100 hover:bg-black/80 transition-opacity"
                                aria-label={t("Opciones de la captura")}
                              >
                                <MoreVertical className="h-4 w-4" />
                              </button>
                            </DropdownMenuTrigger>
                          </Hint>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => void showInstanceFile(id!, `screenshots/${shot.fileName}`)}>
                              <FolderOpen className="mr-2 h-4 w-4" /> {t("Abrir carpeta")}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={!shot.sha1}
                              onClick={() =>
                                setShareImage({
                                  fileName: shot.fileName,
                                  sha1: shot.sha1!,
                                  size: shot.size,
                                  thumbnailDataUrl: shot.thumbnailDataUrl,
                                  readBase64: () => readInstanceFile(id!, `screenshots/${shot.fileName}`),
                                })
                              }
                            >
                              <Send className="mr-2 h-4 w-4" /> {t("Compartir imagen")}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={async () => {
                                try {
                                  const { alreadySaved } = await addToGallery(
                                    { kind: "instance", modpackId: id!, path: `screenshots/${shot.fileName}` },
                                    shot.fileName,
                                    { kind: "instance", name: pack.name }
                                  );
                                  toast.success(alreadySaved ? t("Ya estaba en tu galería.") : t("Añadida a tu galería."));
                                } catch (e: any) {
                                  toast.error(e?.message || t("No se pudo añadir a la galería."));
                                }
                              }}
                            >
                              <ImageIcon className="mr-2 h-4 w-4" /> {t("Agregar a la galería")}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                        <button
                          type="button"
                          onClick={() => openScreenshot(shot)}
                          className="w-full flex flex-col items-center gap-2 p-2 rounded-md bg-gray-500/10 border border-transparent hover:bg-white/10 hover:border-white/20 transition-colors"
                        >
                          <div className="h-24 w-full rounded bg-black/30 overflow-hidden flex items-center justify-center shrink-0">
                            {shot.thumbnailDataUrl ? (
                              <img src={shot.thumbnailDataUrl} alt={shot.fileName} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                            ) : (
                              <Camera className="h-6 w-6 text-muted-foreground" />
                            )}
                          </div>
                          <span className="text-[10px] text-gray-200 text-center truncate w-full" title={shot.fileName}>
                            {shot.fileName}
                          </span>
                        </button>
                        </div>
                      ))}
                    </div>
                  )
                ) : null}
                </motion.div>
                )}
                {/* The content lists (Mods, Shaders, Resource packs) stay mounted
                    once seen, hidden while another tab, a section or the search is
                    showing: re-mounting a 150-mod list took ~200–300 ms of blocked
                    main thread (measured) on every tab switch and on leaving the
                    search. Showing one again only replays the small fade-in. */}
                <div className={searchMode || sectionOpen ? "hidden" : undefined}>
                {categories.map((c) => {
                  const listActive = !searchMode && !sectionOpen && c === effectiveCategory;
                  if (!listActive && !visitedCategories.has(c)) return null;
                  return (
                  <TabsContent key={c} value={c} forceMount className="mt-0 data-[state=inactive]:hidden">
                    <motion.div
                      data-tour={listActive ? "manager-list" : undefined}
                      initial={false}
                      animate={listActive ? { opacity: 1, y: 0 } : { opacity: 0, y: 6, transition: { duration: 0 } }}
                      transition={{ duration: 0.2, ease: "easeOut" }}
                    >
                      {(() => {
                        const sorted = rowsFor(c)
                          .map((row) => ({ row, title: titleFor(row.path) }))
                          .sort((a, b) => {
                            if (updatesSort) {
                              const diff = compareByUpdates(a.row, b.row);
                              if (diff !== 0) return diff;
                            }
                            if (c === "mods" && dependencySort !== "off") {
                              const isDep = (r: ContentRow) => (dependentsOf(r.path).length > 0 ? 1 : 0);
                              const diff = isDep(b.row) - isDep(a.row);
                              if (diff !== 0) return dependencySort === "first" ? diff : -diff;
                            }
                            const cmp = a.title.localeCompare(b.title);
                            return sortAsc ? cmp : -cmp;
                          });
                        return (
                      <>
                      <FlipList orderKey={sorted.map((r) => r.row.path).join("|")} className="flex flex-col gap-1.5 px-0 pb-3 pt-3">
                        {sorted.map(({ row, title }) => (
                            <InstalledContentRow
                              key={row.path}
                              path={row.path}
                              category={c}
                              mandatory={row.mandatory}
                              external={!loading && !modrinthMatches.has(row.path)}
                              title={title}
                              match={modrinthMatches.get(row.path)}
                              curseforge={isCurseForgeId(modrinthMatches.get(row.path)?.projectId) ? curseforgeMatches.get(row.path) : undefined}
                              flags={(() => {
                                const pid = modrinthMatches.get(row.path)?.projectId;
                                if (isCurseForgeId(pid)) return curseforgeFlags.get(row.path);
                                return pid ? projectFlags[pid] : undefined;
                              })()}
                              update={contentLocked ? undefined : updates.get(row.path)}
                              busy={busyPaths.has(row.path)}
                              dependentTitles={c === "mods" ? dependentTitlesByPath.get(row.path) : undefined}
                              missingDeps={c === "mods" && !contentLocked ? missingDepsByPath.get(row.path) : undefined}
                              canToggle={c === "mods" && !row.mandatory && !row.notInstalled && !contentLocked && /\.jar$/i.test(row.path)}
                              notInstalled={row.notInstalled}
                              toggleLockedReason={c === "mods" ? toggleLockedReason(row) : undefined}
                              disabled={row.disabled}
                              onToggle={onRowToggle}
                              onInstallMissing={onRowInstallMissing}
                              onOpen={onRowOpen}
                              onUpdate={onRowUpdate}
                              onDelete={onRowDelete}
                              onSave={onRowSave}
                              onShare={onRowShare}
                              marked={markedPaths.has(row.path)}
                              selecting={markedPaths.size > 0}
                              onMarkToggle={onRowMarkToggle}
                            />
                          ))}
                      </FlipList>
                      {renderMarkedBar(c, sorted.map((r) => r.row))}
                      </>
                        );
                      })()}
                    </motion.div>
                  </TabsContent>
                  );
                })}
                </div>
              </Tabs>
            )}
            </motion.div>
            </div>
          </div>
          </div>
        </div>
      </div>
      </div>

      <ShareImageDialog image={shareImage} onOpenChange={(o) => !o && setShareImage(null)} />
      <ShareContentDialog item={shareContent} onOpenChange={(o) => !o && setShareContent(null)} />
      <RenameContentDialog target={renaming} onOpenChange={(o) => !o && setRenaming(null)} onRename={applyRename} />
      <ShareInstanceDialog instance={sharingInstance ? pack : null} onOpenChange={(o) => !o && setSharingInstance(false)} />
      <DuplicateInstanceDialog instance={duplicatingInstance ? pack : null} onOpenChange={(o) => !o && setDuplicatingInstance(false)} />


      <AlertDialog open={!!depDeleteConfirm} onOpenChange={(open) => !open && setDepDeleteConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("¿Quitar {value}?", { value: depDeleteConfirm ? titleFor(depDeleteConfirm.path) : "" })}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  {depDeleteConfirm && depDeleteConfirm.dependents.length === 1
                    ? t("Este mod lo necesita:")
                    : t("Este mod lo necesitan:")}
                </p>
                <ul className="list-disc pl-5 text-foreground">
                  {depDeleteConfirm?.dependents.map((d) => (
                    <li key={d}>{titleFor(d)}</li>
                  ))}
                </ul>
                <p>{t("Si lo quitas, probablemente el juego no arranque.")}</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (!depDeleteConfirm) return;
                const { c, path } = depDeleteConfirm;
                setDepDeleteConfirm(null);
                void handleDelete(c, path, { skipDependencyCheck: true });
              }}
            >
              {t("Quitar igualmente")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!bulkDeleteConfirm} onOpenChange={(open) => !open && setBulkDeleteConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {bulkDeleteConfirm?.paths.length === 1
                ? t("¿Eliminar {titleFor}?", { titleFor: titleFor(bulkDeleteConfirm.paths[0]) })
                : t("¿Eliminar {value} archivos?", { value: bulkDeleteConfirm?.paths.length ?? 0 })}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>{t("Se borrarán de la instancia. Esta acción no se puede deshacer.")}</p>
                {!!bulkDeleteConfirm?.neededBy.length && (
                  <>
                    <p>{t("Otros mods que no has marcado los necesitan:")}</p>
                    <ul className="list-disc pl-5 text-foreground">
                      {bulkDeleteConfirm.neededBy.map((d) => (
                        <li key={d}>{titleFor(d)}</li>
                      ))}
                    </ul>
                    <p>{t("Si los quitas, probablemente el juego no arranque.")}</p>
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (!bulkDeleteConfirm) return;
                const { c, paths } = bulkDeleteConfirm;
                setBulkDeleteConfirm(null);
                void handleBulkDelete(c, paths);
              }}
            >
              {t("Eliminar")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={emoteStoreNoticeOpen} onOpenChange={setEmoteStoreNoticeOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Tienda de emotes")}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  {t("Los emotes se descargan desde")} <span className="font-semibold text-foreground">{t("RedlanceEmotes")}</span>{t("(emotes.redlance.org), una página externa a ALaunchi. Se abrirá en tu navegador, y para descargar puede pedirte iniciar sesión allí.")}
                </p>
                <p>
                  {t("Después tienes que")} <span className="font-semibold text-foreground">{t("importarlos")}</span> {t("a la instancia: arrastra el archivo")} <span className="font-mono text-foreground">{t(".emotecraft")}</span> {t("descargado a esta ventana, en la pestaña Emotes.")}
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                try {
                  localStorage.setItem(EMOTE_STORE_NOTICE_KEY, "1");
                } catch {
                  /* it'll just show again next time */
                }
                window.open(EMOTE_STORE_URL, "_blank");
              }}
            >
              {t("Abrir la página")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <EmotePreviewDialog
        emote={selectedEmote}
        data={selectedEmoteData}
        skinUrl={myPreviewSkinUrl}
        onClose={() => setSelectedEmote(null)}
      />

      <Dialog open={!!selectedSchematic} onOpenChange={(open) => !open && setSelectedSchematic(null)}>
        <DialogContent className="border-transparent bg-gray-500/15 backdrop-blur-xl shadow-[0_8px_24px_rgba(0,0,0,0.35)] text-foreground sm:max-w-2xl sm:rounded-md p-0 gap-0 overflow-hidden">
          {/* Thin accent line along the top, like the account menu's cards. */}
          <div
            aria-hidden
            className="pointer-events-none absolute top-0 inset-x-0 h-px bg-[linear-gradient(to_right,transparent,hsl(var(--accent)/0.8),transparent)]"
          />
          {(() => {
            const path = selectedSchematic?.path ?? "";
            const base = path.slice(path.lastIndexOf("/") + 1);
            const ext = base.match(SCHEMATIC_EXT)?.[1]?.toLowerCase();
            return (
              <DialogHeader className="px-5 pt-5 pb-4 pr-12 border-b border-white/5 space-y-0">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="h-10 w-10 shrink-0 rounded-md bg-accent/15 text-accent flex items-center justify-center shadow-[0_0_14px_hsl(var(--accent)/0.25)]">
                    <Box className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <DialogTitle className="text-white text-base truncate">{base.replace(SCHEMATIC_EXT, "")}</DialogTitle>
                    <div className="mt-1 flex items-center gap-1.5 min-w-0">
                      {selectedSchematic && (
                        <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-semibold text-accent shrink-0">
                          {selectedSchematic.source === "worldedit" ? t("WorldEdit") : t("Litematica")}
                        </span>
                      )}
                      <span className="text-[11px] text-muted-foreground truncate">
                        {ext ? SCHEMATIC_TYPE[ext] ?? `.${ext}` : t("Esquema")}
                        {selectedSchematicStructure &&
                          t(" · {join} · {toLocaleString} bloques", { join: selectedSchematicStructure.getSize().join(" × "), toLocaleString: selectedSchematicStructure
                            .getBlocks()
                            .length.toLocaleString(localeTag()) })}
                      </span>
                    </div>
                  </div>
                </div>
              </DialogHeader>
            );
          })()}

          {/* Always the viewer's size, so loading → model → error never jumps. */}
          <div className="relative mx-5 mt-4 rounded-md bg-black/30 overflow-hidden flex items-center justify-center h-[420px]">
            {selectedSchematicError ? (
              // Too big or unreadable: said plainly, never an endless spinner.
              <div className="flex flex-col items-center justify-center gap-2 text-center px-6">
                <AlertTriangle className="h-7 w-7 text-amber-400" />
                <p className="max-w-sm text-sm text-gray-200">{selectedSchematicError}</p>
                <p className="text-xs text-muted-foreground">{t("Puedes abrirlo igualmente en Minecraft con Litematica o WorldEdit.")}</p>
              </div>
            ) : schematicResourcesError ? (
              <div className="flex flex-col items-center justify-center gap-2 text-center px-6">
                <AlertTriangle className="h-7 w-7 text-amber-400" />
                <p className="max-w-sm text-sm text-gray-200">{schematicResourcesError}</p>
              </div>
            ) : schematicViewerResources && selectedSchematicStructure ? (
              <SchematicViewer3D
                structure={selectedSchematicStructure}
                resources={schematicViewerResources}
                width={560}
                height={420}
                className="cursor-grab active:cursor-grabbing"
              />
            ) : (
              <div className="flex flex-col items-center gap-2 text-muted-foreground">
                <Loader2 className="h-7 w-7 animate-spin text-accent" />
                <span className="text-xs">
                  {!schematicResources
                    ? schematicProgress?.stage === "downloading_client"
                      ? t("Descargando recursos de Minecraft {version}… {progress}%", { version: pack?.minecraftVersion, progress: schematicProgress.progress })
                      : schematicProgress?.stage === "extracting"
                      ? `Extrayendo modelos y texturas… ${schematicProgress.progress}%`
                      : t("Preparando modelos y texturas…")
                    : selectedSchematicStructure
                    ? t("Cargando bloques de mods…")
                    : t("Cargando esquema…")}
                </span>
              </div>
            )}
          </div>

          {/* Controls, as small key hints. */}
          <div className="px-5 pt-3 pb-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
            {[
              ["Arrastrar", "girar"],
              ["Clic derecho", "desplazar"],
              ["Rueda", "zoom"],
            ].map(([key, action]) => (
              <span key={key} className="inline-flex items-center gap-1.5">
                <kbd className="rounded bg-white/[0.07] px-1.5 py-0.5 font-sans text-[10px] font-semibold text-gray-300">{key}</kbd>
                {action}
              </span>
            ))}
            <span className="text-muted-foreground/70">{t("Los bloques de mods pueden no mostrarse.")}</span>
          </div>
        </DialogContent>
      </Dialog>

      <ImageLightbox
        image={lightboxImage}
        loading={lightboxLoading}
        nav={
          // A Modrinth gallery (a mod's, or the modpack's Resumen), else the screenshots.
          lightboxList
            ? listNav(lightboxList, lightboxImage, setLightboxImage)
            : (() => {
            const index = lightboxImage ? screenshots.findIndex((s) => s.fileName === lightboxImage.title) : -1;
            if (index < 0 || screenshots.length < 2) return null;
            return {
              index,
              total: screenshots.length,
              onPrev: () => index > 0 && openScreenshot(screenshots[index - 1]),
              onNext: () => index < screenshots.length - 1 && openScreenshot(screenshots[index + 1]),
            };
          })()
        }
        onClose={() => {
          screenshotLoadRef.current++;
          setLightboxImage(null);
          setLightboxLoading(false);
        }}
      />

      <Dialog open={!!selectedOnlinePost} onOpenChange={(open) => !open && setSelectedOnlinePost(null)}>
        <DialogContent className="bg-card border-white/10 text-foreground sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-white flex items-center gap-2">
              {selectedOnlinePost?.postName}
              {selectedOnlinePost && (
                <Badge variant="secondary" className="text-[10px]">
                  {selectedOnlinePost.vendor}
                </Badge>
              )}
            </DialogTitle>
          </DialogHeader>
          {onlineDetailLoading ? (
            <div className="flex items-center justify-center py-16 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin mr-2" /> {t("Cargando...")}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {onlinePostDetail && (
                <>
                  <p className="text-xs text-muted-foreground">
                    {t("Por {author}", { author: onlinePostDetail.author })}
                    {onlinePostDetail.tags.length > 0 && (
                      <span className="ml-2">
                        {onlinePostDetail.tags.map((tag) => (
                          <Badge key={tag} variant="outline" className="text-[10px] mr-1">
                            {tag}
                          </Badge>
                        ))}
                      </span>
                    )}
                  </p>
                  {onlinePostDetail.descriptionMd && (
                    <MarkdownDescription text={onlinePostDetail.descriptionMd} />
                  )}
                </>
              )}

              <div className="flex flex-col gap-2">
                {onlinePostFiles.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("Este esquema no tiene archivos descargables.")}</p>
                ) : (
                  onlinePostFiles.map((file) => (
                    <div
                      key={file.id}
                      className="flex items-center gap-3 p-2.5 bg-gray-500/10 rounded-md border border-transparent"
                    >
                      <Box className="h-4 w-4 text-muted-foreground shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-gray-100 truncate select-text">{file.fileName}</p>
                        <p className="text-[10px] text-muted-foreground">{formatBytes(file.fileSize)}</p>
                      </div>
                      <Button
                        size="sm"
                        disabled={!file.supported || downloadingFileId === file.id}
                        title={file.supported ? undefined : t("Formato no compatible con el visor")}
                        onClick={() => handleDownloadSchematicFile(file)}
                        className="bg-accent hover:bg-accent/90 text-accent-foreground gap-1.5 shrink-0"
                      >
                        {downloadingFileId === file.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Download className="h-3.5 w-3.5" />
                        )}
                        {t("Descargar")}
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!versionChoice} onOpenChange={(open) => !open && setVersionChoice(null)}>
        <DialogContent className="bg-card border-white/10 text-foreground sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-white">{t("¿Con cuál versión te quedas?")}</DialogTitle>
          </DialogHeader>
          {versionChoice && (
            <div className="flex flex-col gap-4">
              <p className="text-sm text-muted-foreground">
                {t("Ya tienes instalado")} <span className="text-white font-medium">{versionChoice.existingLabel}</span>{t(". El archivo que has añadido es una versión distinta.")}
              </p>
              <div className="flex flex-col gap-2">
                <Button
                  variant="outline"
                  className="border-white/10 justify-start"
                  onClick={() => handleVersionChoice("keep-existing")}
                >
                  {t("Mantener el que ya tengo")}
                </Button>
                <Button
                  className="bg-accent hover:bg-accent/90 text-accent-foreground justify-start"
                  onClick={() => handleVersionChoice("use-new")}
                >
                  {t("Usar el nuevo")}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
      <InstanceSettingsDialog pack={pack} open={settingsOpen} onOpenChange={setSettingsOpen} />
      {embedded && slots?.actions && playGroup && createPortal(playGroup, slots.actions)}
      {embedded && slots?.extras && extrasCard && createPortal(extrasCard, slots.extras)}
    </div>
  );
}
