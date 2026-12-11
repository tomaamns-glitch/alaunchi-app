import { ChristmasLights } from "@/components/christmas-decorations";
import { CuriositiesCard } from "@/components/curiosities-card";
import { useAuth } from "@/hooks/use-auth";
import { useModpacks } from "@/hooks/use-modpacks";
import { useLocation } from "wouter";
import { useSideNavOn } from "@/lib/side-nav";
import { useEffect, useState, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Download,
  RefreshCw,
  Loader2,
  AlertTriangle,
  Coffee,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  Package,
  KeyRound,
  Settings,
  Square,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { installSnapshot, launchMinecraft, prepareInstanceInBackground, onClosedToTray, type OptionalGroupChoice } from "@/services/electron";
import { askOptionalGroups } from "@/components/optional-groups-dialog";
import { markOnline } from "@/services/presence";
import { markPlayingInstance } from "@/services/user-activity";
import { touchUserDirectory } from "@/services/chat";
import { getAzureClientId } from "@/services/auth";
import { toast, notify } from "@/lib/toast";
import { Modpack, SnapshotManifest, fetchSnapshot, snapshotBaseUrl, getCachedSnapshot, type OfflineReason } from "@/services/github";
import { OFFLINE_REASON_LABEL } from "@/lib/online-history";
import { Progress } from "@/components/ui/progress";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AccountMenuButton } from "@/components/account-menu-button";
import { useOnlineViewMode } from "@/lib/online-view-mode";
import { AppBackground } from "@/components/app-background";
import { useOnlinePanels, type MovablePanel } from "@/lib/online-panels";
import { OnlineNowPanel } from "@/components/online-now-panel";
import { playingNow, useInstancesPresence } from "@/hooks/use-instances-presence";
import { OnlineBannerTile } from "@/components/online-banner-tile";
import { GroupChatNotifications, InstanceGroupChat } from "@/components/instance-group-chat";
import { FooterPanelButton, HoverLabel } from "@/components/footer-panel-button";
import { InstanceMembersPanel } from "@/components/instance-members-panel";
import { ChangelogViewerDialog } from "@/components/changelog-viewer-dialog";
import { ChangelogSidePanel } from "@/components/changelog-side-panel";
import { ActivityButton } from "@/components/activity-button";
import { ChatWindow } from "@/components/chat-window";
import { ChatButton } from "@/components/chat-button";
import { usePublishChatMode, type ChatMode } from "@/lib/instance-context";
import { useChatHeads, useHeaderOverlay } from "@/hooks/use-chat-heads";
import { findPackSource, requirePackSource, useCarouselModpacks } from "@/hooks/use-modpacks";
import { reportCaughtError } from "@/services/error-reporter";
import { useIsAdmin } from "@/hooks/use-is-admin";
import { useDynamicAccent } from "@/hooks/use-dynamic-accent";
import { RedeemCodeDialog } from "@/components/redeem-code-dialog";
import {
  getInstanceRunState,
  isRunStateBusy,
  runStateBusyLabel,
  setInstancePending,
  stopInstance,
  useInstanceRunState,
} from "@/hooks/use-instance-run-state";
import { useInstanceProgress } from "@/hooks/use-instance-progress";
import { InstanceProgressChip } from "@/components/instance-progress-chip";
import { overlayLaunchInfo } from "@/lib/overlay-launch";

import { t, tn } from "@/i18n";
const api = (window as any).electronAPI;

/** Last modpack shown in the carousel, persisted so it survives app restarts
 *  and so other pages (hub.tsx) can resolve "the current pack" without a
 *  carousel of their own. */
export const CAROUSEL_POSITION_KEY = "alaunchi_carousel_pack_id";

interface ModpackActionBarProps {
  pack: Modpack;
}

function ModpackActionBar({ pack }: ModpackActionBarProps) {
  const [status, setStatus] = useState<"idle" | "installing" | "updating" | "launching">("idle");
  const [stageLabel, setStageLabel] = useState("");
  const { updateModpackStatus } = useModpacks();
  const { getValidTokenForLaunch } = useAuth();
  // Shared with every other Play button of this instance (hub tile, instance
  // manager...): busy while any of them is launching it, "Cerrar" once its
  // Minecraft window is open.
  const runState = useInstanceRunState(pack.id);
  const chip = useInstanceProgress(pack.id);

  // Update announcement — shown once per arrival at this pack in the carousel
  // (this component remounts fresh each time via `key={currentPack.id}` below,
  // so a plain on-mount fetch is exactly "once per visit", no dismiss-tracking
  // needed). Silently skipped if the publish left no title/changelog to show.
  const [updateManifest, setUpdateManifest] = useState<SnapshotManifest | null>(null);
  const [announcementDismissed, setAnnouncementDismissed] = useState(false);
  const [showChangelogViewer, setShowChangelogViewer] = useState(false);

  useEffect(() => {
    if (!pack.updateAvailable) return;
    let cancelled = false;
    const source = findPackSource(pack);
    if (!source) return;
    fetchSnapshot(source.repoUrl, pack.id, source.token)
      .then((manifest) => {
        if (!cancelled) setUpdateManifest(manifest);
      })
      // Best-effort — this only drives the optional "what's new" announcement, not the
      // update itself. A failure here (rate limit, network) just means no announcement
      // this time, not something worth surfacing as an error.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasAnnouncement = !!(updateManifest?.changelogTitle || updateManifest?.changelog);
  const showAnnouncement = pack.updateAvailable && hasAnnouncement && !announcementDismissed && !showChangelogViewer;

  // Geometry of the loading trail: a single line that starts at the button's
  // top-center, traces its border out to a bottom corner, then runs straight
  // to that side's screen edge. Measured from the DOM so it always matches
  // the button's real on-screen position/size.
  const btnWrapRef = useRef<HTMLDivElement>(null);
  const [trailGeo, setTrailGeo] = useState<{
    top: number; bottom: number; left: number; right: number; centerX: number;
    extendY: number; screenW: number;
  } | null>(null);

  useEffect(() => {
    if (!api) return;
    const offLaunch = api.onLaunchStatus((data: any) => {
      if (data.modpackId !== pack.id) return;
      if (data.stage === "error") {
        setStageLabel("Error");
        toast.error(data.message || t("Fallo al lanzar."));
        setTimeout(() => setStatus("idle"), 4000);
        return;
      }
      if (data.label) setStageLabel(data.label);
      if (data.stage === "launched") {
        setTimeout(() => setStatus("idle"), 2500);
      }
    });
    const offInstall = api.onInstallProgress((data: any) => {
      if (data.modpackId !== pack.id) return;
      setStageLabel(data.label ?? (data.stage === "done" ? "Completado" : "Descargando"));
    });
    return () => { offLaunch(); offInstall(); };
  }, [pack.id]);

  useEffect(() => {
    if (status === "idle") return;
    const el = btnWrapRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      setTrailGeo({
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
        centerX: r.left + r.width / 2,
        extendY: window.innerHeight - 80, // matches the bottom-20 row
        screenW: window.innerWidth,
      });
    };
    measure();
    // ResizeObserver fires as soon as the element's layout is actually committed
    // (including immediately on observe(), with the real settled size) — far more
    // reliable than requestAnimationFrame guessing when layout/paint has settled,
    // which could miss the button's first-ever mount on a fast fully-cached install.
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [status]);

  // The update announcement (shown when this pack was selected in the carousel)
  // already tells the player what's new before they ever reach this — no more
  // confirmation gate here, it just gets on with the update.
  const installFromSnapshot = async (mode: "installing" | "updating") => {
    setStatus(mode);
    setStageLabel(t("Obteniendo manifiesto..."));
    try {
      const { repoUrl, token } = requirePackSource(pack);
      // A code redeem pre-fetches this in the background (redeem-code-dialog.tsx)
      // so the pack's very first install can skip straight to downloading files
      // — never for "updating" though, that always needs the true latest manifest.
      const cached = mode === "installing" ? getCachedSnapshot(pack.id) : null;
      const manifest = cached ?? (await fetchSnapshot(repoUrl, pack.id, token || undefined));
      if (!manifest) throw new Error(t("No hay manifiesto publicado para este modpack todavía."));

      // First install: pick the optional groups (no dialog if the pack has
      // none). Updates reuse the choice saved in the instance's meta.
      let groupChoice: OptionalGroupChoice | undefined;
      if (mode === "installing") {
        const choice = await askOptionalGroups(manifest, pack.name);
        if (choice === null) return null;
        groupChoice = choice;
      }

      if (mode === "updating") setStageLabel("Descargando...");

      const baseUrl = snapshotBaseUrl(repoUrl, manifest);
      await installSnapshot(pack.id, manifest, baseUrl, {
        name: pack.name,
        minecraftVersion: pack.minecraftVersion,
        loaderType: pack.loaderType,
      }, token || undefined, groupChoice);
      updateModpackStatus(pack.id, {
        installed: true,
        installedVersion: manifest.version,
        updateAvailable: false,
      });
      return manifest;
    } catch (e) {
      reportCaughtError(`modpack:${mode}:${pack.id}`, e);
      throw e;
    }
  };

  const handleInstall = async () => {
    try {
      if (!(await installFromSnapshot("installing"))) return; // cancelled in the groups picker
      // Minecraft, the modloader and Java download now, not at the first "Jugar".
      prepareInstanceInBackground(pack);
      notify.success(t("{name} instalado correctamente.", { name: pack.name }));
    } catch (e: any) {
      toast.error(e?.message || t("Error al instalar."));
    } finally {
      setStatus("idle");
      setStageLabel("");
    }
  };

  const handleUpdateOnly = async () => {
    try {
      const manifest = (await installFromSnapshot("updating"))!; // updates never ask, so never null
      notify.success(t("{name} actualizado a v{version}.", { name: pack.name, version: manifest.version }));
    } catch (e: any) {
      toast.error(e?.message || t("Error al actualizar."));
    } finally {
      setStatus("idle");
      setStageLabel("");
    }
  };

  const handlePlay = async () => {
    if (getInstanceRunState(pack.id) !== "idle") return;
    setInstancePending(pack.id, true);
    try {
      if (pack.updateAvailable) {
        const manifest = (await installFromSnapshot("updating"))!; // updates never ask, so never null
        notify.success(t("{name} actualizado a v{version}.", { name: pack.name, version: manifest.version }));
      }
      setStatus("launching");
      setStageLabel("Preparando...");

      // Refresh the MC token right before launching — this is what CurseForge and other
      // launchers do to avoid "Invalid session" errors on online servers. The token stored
      // in the auth state may be hours old; silently get a fresh one if needed.
      const auth = await getValidTokenForLaunch();
      if (!auth) {
        toast.error(t("Tu sesión de Microsoft ha caducado. Por favor, inicia sesión de nuevo."));
        setStatus("idle");
        setStageLabel("");
        return;
      }
      // Hard guard: refuse to launch if critical fields are empty. Without these,
      // the game launches in offline mode and online servers reject with "Sesión
      // no válida". This catches stale/corrupted auth.json that somehow slipped
      // past getValidTokenForLaunch.
      if (!auth.mcToken || !auth.username || !auth.uuid) {
        toast.error(t("Sesión de Microsoft incompleta. Cierra sesión y vuelve a iniciar sesión."));
        setStatus("idle");
        setStageLabel("");
        return;
      }
      if (!auth.xuid) {
        toast.error(t("Falta el XUID de Xbox. Cierra sesión y vuelve a iniciar sesión para activar servidores online."));
        setStatus("idle");
        setStageLabel("");
        return;
      }

      await launchMinecraft({
        modpackId: pack.id,
        mcVersion: pack.minecraftVersion,
        loaderType: pack.loaderType,
        authToken: auth.mcToken,
        username: auth.username,
        uuid: auth.uuid,
        xuid: auth.xuid,
        clientId: getAzureClientId(),
        displayName: pack.name,
        ...overlayLaunchInfo(pack),
      });
      // Out-of-network (past) instances have no instance presence anymore.
      if (!pack.outOfNetwork) markOnline(pack.id, auth.uuid, auth.username).catch(() => {});
      markPlayingInstance(auth.uuid, auth.username, pack.id, pack.name, "github").catch(() => {});
      toast.success(t("¡{name} iniciado!", { name: pack.name }));
    } catch (e: any) {
      reportCaughtError(`modpack:launching:${pack.id}`, e);
      toast.error(e?.message || t("Error al iniciar."));
      setStatus("idle");
      setStageLabel("");
    } finally {
      setInstancePending(pack.id, false);
    }
  };

  const handleStop = async () => {
    try {
      await stopInstance(pack.id);
    } catch (e: any) {
      reportCaughtError(`modpack:stopping:${pack.id}`, e);
      toast.error(e?.message || t("No se pudo cerrar Minecraft."));
    }
  };

  const isActing = status !== "idle";
  const isRunning = !isActing && runState === "running";
  // Busy because of something this bar isn't driving itself (another button
  // launched it, the game window is still opening, or it's closing).
  const isBusyElsewhere = !isActing && isRunStateBusy(runState);
  // Downloading / updating / opening: the Call Chip takes the button's place
  // (and stays a moment after, with the check or the error).
  const showChip = isActing || isBusyElsewhere || chip.active;

  // One continuous line per side, from the button's top-center, around its
  // border to a bottom corner, then straight out to that side's screen edge.
  // Drawn with the SVG dash-offset trick (pathLength=100 normalizes it so the
  // dash offset IS the percentage) so the reveal is directly proportional to
  // the whole operation's real progress (the same as the chip's fill: main's
  // phases weighted into one 0..1, use-instance-progress.ts) — never goes back.
  const g = trailGeo;
  const leftPath = g
    ? `M ${g.centerX} ${g.top} L ${g.left} ${g.top} L ${g.left} ${g.bottom} L ${g.left} ${g.extendY} L 0 ${g.extendY}`
    : "";
  const rightPath = g
    ? `M ${g.centerX} ${g.top} L ${g.right} ${g.top} L ${g.right} ${g.bottom} L ${g.right} ${g.extendY} L ${g.screenW} ${g.extendY}`
    : "";
  const dashOffset = 100 - (chip.entry?.progress ?? 0) * 100;

  return (
    <div className="relative w-64">
      <div ref={btnWrapRef}>
        {showChip ? (
          <InstanceProgressChip
            entry={chip.entry}
            runState={chip.runState}
            status={chip.status}
            installed={!!pack.installed && status !== "installing"}
            online={pack.source !== "custom"}
            size={56}
            radius={6}
            className="text-base"
          />
        ) : (
        <Button
          data-testid={pack.installed ? `button-play-${pack.id}` : `button-install-${pack.id}`}
          className={`w-full rounded-md font-bold h-14 text-base tracking-wide transition-all border-transparent focus-visible:ring-0 focus-visible:ring-offset-0 ${
            isRunning
              ? "bg-red-600 hover:bg-red-500 text-white shadow-[0_0_15px_rgba(220,38,38,0.25)]"
              : pack.installed
              ? "bg-accent hover:bg-accent/90 text-accent-foreground shadow-[0_0_15px_hsl(var(--accent)/0.25)]"
              : "bg-white/[0.07] backdrop-blur-md hover:bg-white/[0.14] text-white"
          }`}
          onClick={isRunning ? handleStop : pack.installed ? handlePlay : handleInstall}
          disabled={isActing || isBusyElsewhere}
        >
          {isActing || isBusyElsewhere ? (
            <span className="flex items-center gap-2 min-w-0">
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              <span className="truncate text-sm">{isActing ? stageLabel : runStateBusyLabel(runState)}</span>
            </span>
          ) : isRunning ? (
            <>
              <Square className="mr-2 h-4 w-4 fill-current" />
              {t("CERRAR")}
            </>
          ) : (
            <>
              {!pack.installed && <Download className="mr-2 h-4 w-4" />}
              {pack.installed && pack.updateAvailable && <RefreshCw className="mr-2 h-4 w-4" />}
              {pack.installed ? (pack.updateAvailable ? t("ACTUALIZAR Y JUGAR") : t("JUGAR")) : t("INSTALAR")}
            </>
          )}
        </Button>
        )}
      </div>

      {!showChip && runState === "idle" && pack.installed && pack.updateAvailable && (
        <Button
          variant="ghost"
          size="sm"
          className="w-full mt-1.5 h-7 text-xs text-muted-foreground hover:text-foreground"
          onClick={handleUpdateOnly}
        >
          {t("Solo actualizar")}
        </Button>
      )}

      {!isActing && pack.outOfNetwork && <OutOfNetworkNotice reason={pack.outOfNetwork} />}

      {isActing && g && (
        <svg
          className="fixed inset-0 w-screen h-screen pointer-events-none z-20"
          viewBox={`0 0 ${g.screenW} ${window.innerHeight}`}
        >
          <path
            d={leftPath}
            fill="none"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={100}
            strokeDasharray={100}
            strokeDashoffset={dashOffset}
            className="transition-[stroke-dashoffset] duration-300 ease-out"
            style={{ stroke: "hsl(var(--accent))" }}
          />
          <path
            d={rightPath}
            fill="none"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={100}
            strokeDasharray={100}
            strokeDashoffset={dashOffset}
            className="transition-[stroke-dashoffset] duration-300 ease-out"
            style={{ stroke: "hsl(var(--accent))" }}
          />
        </svg>
      )}

      <Dialog open={showAnnouncement} onOpenChange={(open) => !open && setAnnouncementDismissed(true)}>
        <DialogContent className="border-transparent bg-gray-500/15 backdrop-blur-xl shadow-[0_8px_24px_rgba(0,0,0,0.35)] text-foreground sm:max-w-md sm:rounded-md text-center">
          <DialogHeader className="items-center">
            <DialogTitle className="text-white text-xl flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-accent" />
              {t("¡Actualización {version}!", { version: updateManifest?.version })}
            </DialogTitle>
          </DialogHeader>
          {updateManifest?.changelogTitle && (
            <p className="text-base font-medium text-gray-100">{updateManifest.changelogTitle}</p>
          )}
          <DialogFooter className="sm:justify-center gap-2">
            <Button variant="outline" onClick={() => setShowChangelogViewer(true)}>
              {t("Leer cambios")}
            </Button>
            <Button
              className="bg-accent hover:bg-accent/90 text-accent-foreground font-bold"
              onClick={() => setAnnouncementDismissed(true)}
            >
              {t("Vale")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {showChangelogViewer && updateManifest && (
        <ChangelogViewerDialog
          title={updateManifest.changelogTitle ?? ""}
          version={updateManifest.version}
          changelog={updateManifest.changelog ?? ""}
          onClose={() => {
            setShowChangelogViewer(false);
            setAnnouncementDismissed(true);
          }}
        />
      )}
    </div>
  );
}

/** Red "Instancia fuera de red" button above Play for a past online instance
 *  (you left, were removed, or it was deleted) — expands into what that means.
 *  Out of the flow, so Play stays where it always is; the explanation opens
 *  upwards from here, over the carousel. */
function OutOfNetworkNotice({ reason }: { reason: OfflineReason }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="absolute bottom-full inset-x-0 mb-1.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full h-7 flex items-center justify-center gap-1.5 rounded-md border border-red-500/40 bg-red-500/15 text-xs font-semibold text-red-400 hover:bg-red-500/25 transition-colors"
      >
        <AlertTriangle className="h-3.5 w-3.5" />
        {t("Instancia fuera de red")}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.15 }}
            className="absolute bottom-full left-1/2 -translate-x-1/2 mb-3 w-80 z-30 rounded-md border border-red-500/40 bg-background/60 backdrop-blur-xl p-4 shadow-[0_8px_24px_rgba(0,0,0,0.35)] space-y-2"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-red-400">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {t("Instancia fuera de red")}
            </div>
            <p className="text-xs text-red-300/90">{OFFLINE_REASON_LABEL[reason]}.</p>
            <p className="text-xs text-gray-300 leading-relaxed">
              {t("Esta instancia ya no está conectada a su red: no recibirás más actualizaciones y ya no tendrás el chat cooperativo con las personas de esta instancia (el panel de jugadores tampoco mostrará a quienes estaban en ella). Tus amigos y tus conversaciones con ellos se mantienen.")}
            </p>
            <p className="text-xs text-gray-400">{t("Puedes seguir jugándola con los archivos que tienes.")}</p>
            <Button size="sm" variant="outline" className="w-full h-7 text-xs" onClick={() => setOpen(false)}>
              {t("Entendido")}
            </Button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

type JavaStatus = "checking" | "ok" | "missing";
type JavaInstallStage = "idle" | "fetching" | "downloading" | "extracting" | "done";

const NO_PACKS: Modpack[] = [];

export default function Home() {
  const sideNavOnForAccount = useSideNavOn();
  const { isAuthenticated, username, uuid } = useAuth();
  const [, setLocation] = useLocation();
  const { loadModpacks, loading, error: modpacksError } = useModpacks();
  // The carousel's own list — online + past-with-files, minus archived — not the raw catalog.
  const modpacks = useCarouselModpacks();
  const movedPanels = useOnlinePanels((s) => s.moved);
  const moveToContent = (panel: MovablePanel) => {
    useOnlinePanels.getState().setMoved(panel, true);
    toast.success((panel === "members" ? t("Participantes ahora está en Contenido.") : t("El chat de grupo ahora está en Contenido.")));
  };
  const isAdmin = useIsAdmin();
  const [redeemOpen, setRedeemOpen] = useState(false);
  // Carousel (one banner at a time) or drawer (Hub-style page) — toggled from the titlebar.
  const drawerView = useOnlineViewMode((s) => s.mode) === "drawer";
  // Drawer view: live rosters of every online instance (tile counts + "Jugando ahora").
  const drawerPresence = useInstancesPresence(drawerView ? modpacks : NO_PACKS);

  const [currentIndex, setCurrentIndex] = useState(0);
  // Skin panel, players popup, "todos" dialog, and an open chat are all
  // mutually exclusive — see useHeaderOverlay/useChatHeads for the coordination.
  const activePopup = useHeaderOverlay((s) => s.active);
  const openOverlay = useHeaderOverlay((s) => s.open);
  const closeOverlay = useHeaderOverlay((s) => s.close);
  const profileOpen = activePopup === "profile";

  const [javaStatus, setJavaStatus] = useState<JavaStatus>("checking");
  const [javaInstalling, setJavaInstalling] = useState(false);
  const [javaStage, setJavaStage] = useState<JavaInstallStage>("idle");
  const [javaProgress, setJavaProgress] = useState(0);

  // Registers you in the shared player directory (chat's "who can I message")
  // once per session, as soon as we know who's logged in.
  useEffect(() => {
    if (!uuid) return;
    useChatHeads.getState().init(uuid);
  }, [uuid]);

  useEffect(() => {
    if (!uuid || !username) return;
    touchUserDirectory(uuid, username).catch(() => {});
  }, [uuid, username]);

  // Refresh the same directory entry again right as the launcher closes to
  // the tray, so "Última conexión" in the chat header reflects that moment
  // instead of staying stuck at whenever the app was last opened.
  useEffect(() => {
    if (!uuid || !username) return;
    return onClosedToTray(() => {
      touchUserDirectory(uuid, username).catch(() => {});
    });
  }, [uuid, username]);

  useEffect(() => {
    if (!isAuthenticated) {
      setLocation("/login");
    } else {
      loadModpacks();
      checkJava();
    }
  }, [isAuthenticated, setLocation, loadModpacks]);

  useEffect(() => {
    if (currentIndex >= modpacks.length) setCurrentIndex(0);
  }, [modpacks.length, currentIndex]);

  useEffect(() => {
    if (!api) return;
    const off = api.onJavaInstallProgress((data: any) => {
      setJavaStage(data.stage);
      if (data.progress !== undefined) setJavaProgress(data.progress);
      if (data.stage === "done") {
        setJavaInstalling(false);
        setJavaStatus("ok");
        notify.success(t("Java instalado correctamente."));
      }
    });
    return off;
  }, []);

  const checkJava = useCallback(async () => {
    if (!api) return;
    try {
      const result = await api.checkJava();
      setJavaStatus(result.available ? "ok" : "missing");
    } catch {
      setJavaStatus("missing");
    }
  }, []);

  const handleInstallJava = async () => {
    if (!api) return;
    setJavaInstalling(true);
    setJavaStage("fetching");
    setJavaProgress(0);
    try {
      await api.installJava();
    } catch (e: any) {
      toast.error(t("Error instalando Java: ") + (e?.message || "desconocido"));
      setJavaInstalling(false);
      setJavaStage("idle");
    }
  };

  // Remember which modpack was showing across app restarts — by id, not raw
  // index, since the carousel order can shift as modpacks are added/removed.
  const restoredIndexRef = useRef(false);
  useEffect(() => {
    if (restoredIndexRef.current || modpacks.length === 0) return;
    restoredIndexRef.current = true;
    const lastId = localStorage.getItem(CAROUSEL_POSITION_KEY);
    if (!lastId) return;
    const idx = modpacks.findIndex((m) => m.id === lastId);
    if (idx >= 0) setCurrentIndex(idx);
  }, [modpacks]);

  const currentPack = modpacks[currentIndex];
  // Shared by ChatWindow below (was also PresenceButton's) — both need "which carousel
  // pack (if any) is this page currently showing" in the same shape. A past
  // (out-of-network) instance has no instance chat/players anymore → general.
  const viewContext: ChatMode =
    !drawerView && currentPack && !currentPack.outOfNetwork
      ? { type: "carousel", pack: currentPack }
      : { type: "general" };
  // The sidebar's chat (lib/side-nav.ts) follows the carousel too.
  usePublishChatMode(viewContext);

  useEffect(() => {
    if (currentPack) localStorage.setItem(CAROUSEL_POSITION_KEY, currentPack.id);
  }, [currentPack?.id]);

  const [showDots, setShowDots] = useState(false);
  const dotsHideTimer = useRef<number | undefined>(undefined);

  const flashDots = () => {
    setShowDots(true);
    if (dotsHideTimer.current) window.clearTimeout(dotsHideTimer.current);
    dotsHideTimer.current = window.setTimeout(() => setShowDots(false), 4000);
  };

  useEffect(() => {
    return () => {
      if (dotsHideTimer.current) window.clearTimeout(dotsHideTimer.current);
    };
  }, []);

  const goToIndex = (i: number) => {
    setCurrentIndex(i);
    flashDots();
  };
  const goPrev = () => goToIndex((currentIndex - 1 + modpacks.length) % modpacks.length);
  const goNext = () => goToIndex((currentIndex + 1) % modpacks.length);

  useDynamicAccent(currentPack?.bannerUrl || currentPack?.imageUrl);
  const [brokenImages, setBrokenImages] = useState<Set<string>>(() => new Set());

  if (!isAuthenticated) return null;

  const javaStageLabel: Record<JavaInstallStage, string> = {
    idle: "",
    fetching: t("Buscando JRE 21..."),
    downloading: `Descargando Java... ${javaProgress}%`,
    extracting: "Extrayendo...",
    done: t("¡Listo!"),
  };

  return (
    <div className="min-h-full bg-background text-foreground flex flex-col">

      <AnimatePresence>
        {javaStatus === "missing" && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="bg-amber-950/60 border-b border-amber-500/30 px-6 py-3 flex items-center justify-between gap-4 shrink-0"
          >
            <div className="flex items-center gap-3">
              <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
              <span className="text-sm text-amber-200">
                {t("Java no detectado — necesario para lanzar Minecraft.")}
              </span>
            </div>
            {javaInstalling ? (
              <div className="flex items-center gap-3 min-w-[200px]">
                <Loader2 className="h-4 w-4 animate-spin text-amber-400 shrink-0" />
                <div className="flex-1">
                  <p className="text-xs text-amber-300 mb-1">{javaStageLabel[javaStage]}</p>
                  {javaStage === "downloading" && (
                    <Progress value={javaProgress} className="h-1.5" />
                  )}
                </div>
              </div>
            ) : (
              <Button
                size="sm"
                onClick={handleInstallJava}
                className="bg-amber-500 hover:bg-amber-400 text-black font-bold shrink-0"
              >
                <Coffee className="mr-2 h-3.5 w-3.5" />
                {t("Instalar Java automáticamente")}
              </Button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <main className="flex-1 relative overflow-hidden min-h-0">
        {/* Only the first load blanks the page — a reload (Recargar, a redeemed
            code) keeps the current list and the footer's open popups. */}
        {drawerView ? (
          // Drawer view: same header card as the Hub ("Mis instancias"); the
          // instances themselves come later.
          <div className="absolute inset-0 flex flex-col">
          {/* Same animated background as the Hub, under everything (z-0). */}
          <AppBackground />
          <div className="relative z-10 flex-1 min-h-0 flex flex-col px-6 pt-6 pb-4 gap-6">
            <div className="relative shrink-0 rounded-md border border-transparent bg-gray-500/10 backdrop-blur-md p-5 overflow-hidden">
              <div className="pointer-events-none absolute -top-16 -right-16 h-56 w-56 rounded-full bg-accent/10 blur-3xl" />
              <div className="relative min-w-0">
                <h1 className="text-xl font-bold leading-tight">{t("Instancias online")}</h1>
                <p className="text-xs text-muted-foreground">
                  {loading && modpacks.length === 0
                    ? t("Cargando…")
                    : tn(modpacks.length, "{n} instancia", "{n} instancias")}
                </p>
              </div>
            </div>

            <div className="flex-1 min-h-0 flex gap-4">
              <div className="flex-1 min-w-0 overflow-y-auto">
                <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(420px, 1fr))" }}>
                  {modpacks.map((pack) => (
                    <OnlineBannerTile
                      key={pack.id}
                      pack={pack}
                      playingCount={pack.outOfNetwork ? undefined : playingNow(drawerPresence[pack.id], uuid).length}
                      onClick={() => setLocation(`/online/${pack.id}`)}
                    />
                  ))}
                </div>
              </div>

              {/* Who's playing your online instances right now. */}
              <div className="w-72 shrink-0 min-h-0 flex flex-col">
                <OnlineNowPanel
                  packs={modpacks}
                  presence={drawerPresence}
                  myUuid={uuid}
                  onOpenPack={(p) => setLocation(`/online/${p.id}`)}
                />
              </div>
            </div>
          </div>
          </div>
        ) : loading && modpacks.length === 0 ? (
          // absolute inset-0 (not h-full) — same reasoning as the two states below:
          // main's real height only resolves reliably for absolutely-positioned children,
          // the same trick the loaded carousel below already relies on.
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-accent" />
          </div>
        ) : modpacks.length === 0 && modpacksError ? (
          // Distinct from the genuine "nothing published/redeemed yet" state below —
          // loadModpacks() failing (GitHub rate limit, network drop, ...) used to look
          // identical to a real empty catalog, with nothing telling the player it was
          // actually a transient error they could just retry.
          //
          // absolute inset-0 instead of h-full: main's flex-1 height doesn't reliably
          // propagate as a percentage basis through this page's nesting (AnimatePresence
          // banner + main + this wrapper), so h-full here used to resolve to this div's
          // own content height instead of the real available space — the card ended up
          // hugging the top of the window instead of sitting in the middle. Absolute
          // positioning against `main` (which has position: relative) sidesteps that
          // entirely, the same way the loaded-carousel branch further below already does.
          <div className="absolute inset-0 flex items-center justify-center px-6">
            <div className="absolute inset-0 bg-gradient-to-b from-destructive/[0.04] via-transparent to-transparent" />
            <div className="relative w-full max-w-sm rounded-md border border-transparent bg-gray-500/10 backdrop-blur-sm px-8 py-10 flex flex-col items-center text-center gap-5 shadow-xl shadow-black/20">
              <div className="h-16 w-16 rounded-md bg-destructive/10 flex items-center justify-center">
                <AlertTriangle className="h-7 w-7 text-destructive" />
              </div>
              <div className="space-y-2">
                <h2 className="text-lg font-semibold text-foreground">{t("No se pudieron cargar las instancias online")}</h2>
                <p className="text-sm text-muted-foreground leading-relaxed">{modpacksError}</p>
              </div>
              <Button className="w-full font-bold" onClick={() => loadModpacks()}>
                <RefreshCw className="mr-2 h-4 w-4" />
                {t("Reintentar")}
              </Button>
            </div>
          </div>
        ) : modpacks.length === 0 ? (
          <div className="absolute inset-0 flex items-center justify-center px-6">
            <div className="absolute inset-0 bg-gradient-to-b from-accent/[0.04] via-transparent to-transparent" />
            <div className="relative w-full max-w-sm rounded-md border border-transparent bg-gray-500/10 backdrop-blur-sm px-8 py-10 flex flex-col items-center text-center gap-5 shadow-xl shadow-black/20">
              <div className="h-16 w-16 rounded-md bg-accent/10 flex items-center justify-center">
                {isAdmin ? <Settings className="h-7 w-7 text-accent" /> : <KeyRound className="h-7 w-7 text-accent" />}
              </div>
              <div className="space-y-2">
                <h2 className="text-lg font-semibold text-foreground">
                  {isAdmin ? t("Aún no has creado instancias online") : t("Aún no tienes instancias online")}
                </h2>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {isAdmin
                    ? t("Crea la primera en ADMIN y comparte su código de acceso, o canjea el código de otra persona.")
                    : t("Pide a quien haya creado una instancia online su código de acceso y canjéalo aquí. Para crear las tuyas, conecta tu repositorio en Ajustes.")}
                </p>
              </div>
              {isAdmin ? (
                <Button className="w-full font-bold" onClick={() => setLocation("/admin")}>
                  <Settings className="mr-2 h-4 w-4" />
                  {t("Ir a ADMIN")}
                </Button>
              ) : (
                <Button className="w-full font-bold" onClick={() => setRedeemOpen(true)}>
                  <KeyRound className="mr-2 h-4 w-4" />
                  {t("Canjear código")}
                </Button>
              )}
            </div>
          </div>
        ) : (
          currentPack && (
            <div className="absolute inset-0">
              <AnimatePresence mode="wait">
                <motion.div
                  key={currentPack.id}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.3 }}
                  drag={modpacks.length > 1 ? "x" : false}
                  dragConstraints={{ left: 0, right: 0 }}
                  dragElastic={0.15}
                  onDragEnd={(_, info) => {
                    if (info.offset.x < -100) goNext();
                    else if (info.offset.x > 100) goPrev();
                  }}
                  className={`absolute inset-0 ${modpacks.length > 1 ? "cursor-grab active:cursor-grabbing" : ""}`}
                >
                  {(currentPack.bannerUrl || currentPack.imageUrl) && !brokenImages.has(currentPack.bannerUrl || currentPack.imageUrl) ? (
                    <img
                      src={currentPack.bannerUrl || currentPack.imageUrl}
                      alt={currentPack.name}
                      className="w-full h-full object-cover"
                      // A dead link (e.g. an expired Discord attachment) falls back
                      // to the same placeholder as a pack without image, instead of
                      // the browser's broken-image icon.
                      onError={() => {
                        const url = currentPack.bannerUrl || currentPack.imageUrl;
                        setBrokenImages((prev) => new Set(prev).add(url));
                      }}
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-accent/20 to-black flex items-center justify-center">
                      <span className="text-8xl font-black text-accent/30">{currentPack.name.charAt(0)}</span>
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-background via-transparent to-background/40" />
                </motion.div>
              </AnimatePresence>

              {modpacks.length > 1 && (
                <>
                  <div
                    onClick={(e) => { if (profileOpen) return; e.stopPropagation(); goPrev(); }}
                    className={`group absolute inset-y-0 left-0 w-24 flex items-center justify-start pl-4 z-10 ${
                      profileOpen ? "cursor-default pointer-events-none" : "cursor-pointer"
                    }`}
                  >
                    <div className="h-11 w-11 rounded-md bg-gray-500/15 backdrop-blur-xl flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      <ChevronLeft className="h-5 w-5 text-white" />
                    </div>
                  </div>
                  <div
                    onClick={(e) => { e.stopPropagation(); goNext(); }}
                    data-tour="online-next"
                    className="group absolute inset-y-0 right-0 w-24 flex items-center justify-end pr-4 cursor-pointer z-10"
                  >
                    <div className="h-11 w-11 rounded-md bg-gray-500/15 backdrop-blur-xl flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      <ChevronRight className="h-5 w-5 text-white" />
                    </div>
                  </div>

                  <AnimatePresence>
                    {showDots && (
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.5 }}
                        className="absolute bottom-16 left-1/2 -translate-x-1/2 flex gap-1.5 z-10"
                      >
                        {modpacks.map((m, i) => (
                          <button
                            key={m.id}
                            onClick={(e) => { e.stopPropagation(); goToIndex(i); }}
                            className={`h-1.5 rounded-full transition-all ${
                              i === currentIndex ? "w-6 bg-accent" : "w-1.5 bg-white/30 hover:bg-white/50"
                            }`}
                            aria-label={`Ir a ${m.name}`}
                          />
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </>
              )}
            </div>
          )
        )}
      <CuriositiesCard className="bottom-5 left-5" />
      </main>

      {/* Always mounted: the account menu (Instancias online included) and chats
          don't depend on the catalog, and unmounting would close whatever popup is open. */}
      <footer className="relative z-20 h-20 [transform:translateZ(0)] flex items-center justify-between px-6 shrink-0">
        {/* December: fairy lights along the top edge (lib/christmas.ts). */}
        <ChristmasLights edge="top" />
          {/* The blur in a layer of its own: on the footer itself, the chat windows
              inside it couldn't blur the page behind them (backdrop root). The
              transform keeps `fixed` descendants relative to the footer, as the blur did. */}
          <div aria-hidden className="absolute inset-0 -z-10 bg-gray-500/10 backdrop-blur-xl" />
          {/* Always here — the account menu (Skin, Ajustes…) and your chats
              don't need a selected modpack. */}
          <div className="flex items-center gap-1">
            {/* With the sidebar on, your account button lives at its bottom (lib/side-nav.ts). */}
            {!sideNavOnForAccount && <AccountMenuButton uuid={uuid} username={username} />}
            {/* With the sidebar on, the chat opens from there too. */}
            {uuid && !sideNavOnForAccount && (
              <div className="relative">
                <ChatButton />
                <ChatWindow myUuid={uuid} myUsername={username ?? ""} defaultMode={viewContext} />
              </div>
            )}
            {uuid && viewContext.type === "carousel" && (
              // Moved to Contenido: the button only comes back to say there's something unread.
              <InstanceGroupChat
                pack={viewContext.pack}
                myUuid={uuid}
                myUsername={username ?? ""}
                onlyWhenUnread={movedPanels.includes("groupChat")}
                onMoveToContent={movedPanels.includes("groupChat") ? undefined : () => moveToContent("groupChat")}
                card
              />
            )}
          </div>

          {/* Play button only once there's a modpack. */}
          {currentPack && !drawerView && (
            // z-30: it straddles the footer's top edge, over the Christmas
            // lights strung along that edge (ChristmasLights, z-20).
            <div className="absolute z-30 left-1/2 top-0 -translate-x-1/2 -translate-y-1/2" data-tour="online-play">
              <ModpackActionBar key={currentPack.id} pack={currentPack} />
            </div>
          )}

          {/* Right side: the pack's shortcuts, then Actividad always at the far right. */}
          <div className="flex items-center gap-1">
          {/* Drawer view: someone wrote in one of your online instances' group chats. */}
          {drawerView && uuid && <GroupChatNotifications myUuid={uuid} myUsername={username ?? ""} />}

          {currentPack && !drawerView && (
            <>
              <div className="flex items-center gap-1">
                {!currentPack.outOfNetwork && !!currentPack.repoUrl && !movedPanels.includes("changelog") && (
                  // Same panel as the instance manager's column; right click → Mover a Contenido.
                  <FooterPanelButton icon={Sparkles} label={t("Novedades")} iconOnly tourId="online-changelog" onMoveToContent={() => moveToContent("changelog")}>
                    <ChangelogSidePanel key={currentPack.id} pack={currentPack} className="min-h-0" />
                  </FooterPanelButton>
                )}
                {!currentPack.outOfNetwork && !movedPanels.includes("members") && (
                  // Same panel as the online instance page's.
                  <FooterPanelButton icon={Users} label={t("Participantes")} iconOnly tourId="online-members" onMoveToContent={() => moveToContent("members")}>
                    <InstanceMembersPanel key={currentPack.id} modpackId={currentPack.id} className="min-h-0" />
                  </FooterPanelButton>
                )}
                <button
                  type="button"
                  onClick={() => setLocation(`/modpack/${currentPack.id}`)}
                  data-testid="button-instance-manager"
                  data-tour="online-content"
                  aria-label={t("Contenido")}
                  className="group h-[38px] flex items-center px-[10px] rounded-md bg-white/[0.07] backdrop-blur-md border border-transparent hover:bg-white/[0.14] transition-colors text-gray-200"
                >
                  <Package className="h-4 w-4 shrink-0" />
                  <HoverLabel>{t("Contenido")}</HoverLabel>
                </button>
              </div>
            </>
          )}
          {uuid && (
            <ActivityButton
              open={activePopup === "presence"}
              onOpenChange={(next) => (next ? openOverlay("presence") : closeOverlay())}
            />
          )}
          </div>
        </footer>

      <RedeemCodeDialog open={redeemOpen} onOpenChange={setRedeemOpen} onRedeemed={() => loadModpacks()} />
    </div>
  );
}
