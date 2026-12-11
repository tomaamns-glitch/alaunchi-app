import { Hint } from "@/components/hint";
import { ChristmasLights, SantaHat } from "@/components/christmas-decorations";
import { LauncherCustomizeDialog } from "@/components/launcher-customize-dialog";
import { useEffect, useState } from "react";
import { useLocation, useRoute } from "wouter";
import { ArrowLeft, Download, GalleryHorizontal, Home, LayoutGrid, Loader2, Minus, Paintbrush, Square, Copy, X } from "lucide-react";
import { toast } from "@/lib/toast";
import { getAppUpdateState, installAppUpdate, isElectron, onAppUpdateReady } from "@/services/electron";
import { getLastViewPath } from "@/lib/last-view";
import { useIsAdmin } from "@/hooks/use-is-admin";
import { useCarouselModpacks, useModpacks } from "@/hooks/use-modpacks";
import { useAuth } from "@/hooks/use-auth";
import { useSideNav } from "@/lib/side-nav";
import { ONLINE_DRAWER_AVAILABLE, useOnlineViewMode } from "@/lib/online-view-mode";

import { t } from "@/i18n";
const api = (window as any).electronAPI;

const dragStyle = { WebkitAppRegion: "drag" } as React.CSSProperties;
const noDragStyle = { WebkitAppRegion: "no-drag" } as React.CSSProperties;

/** "Nueva actualización" + Instalar, once a new ALaunchi version finished
 *  downloading in the background while the launcher is open. Without the
 *  click it still installs on the next full quit (or idle in the tray). */
function AppUpdateBanner() {
  const [version, setVersion] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    getAppUpdateState()
      .then((s) => {
        if (s.ready) {
          setReady(true);
          setVersion(s.version);
        }
      })
      .catch(() => {});
    return onAppUpdateReady((info) => {
      setReady(true);
      setVersion(info.version);
    });
  }, []);

  if (!ready) return null;

  const install = async () => {
    setInstalling(true);
    const result = await installAppUpdate().catch(() => ({ ok: false, reason: t("No se pudo iniciar la instalación.") }));
    if (!result.ok) {
      toast.error(result.reason || t("No se pudo iniciar la instalación."));
      setInstalling(false);
    }
    // ok: the launcher closes and reopens on its own — nothing else to do.
  };

  return (
    <>
      <div className="h-full flex items-center gap-2 px-3">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-accent" />
        </span>
        <span className="text-[11px] font-semibold text-gray-100 whitespace-nowrap">{t("Nueva actualización")}</span>
        {version && <span className="text-[10px] font-mono text-muted-foreground">v{version}</span>}
        <button
          type="button"
          onClick={install}
          disabled={installing}
          className="h-6 px-2.5 flex items-center gap-1 rounded bg-accent text-accent-foreground text-[11px] font-bold hover:bg-accent/90 transition-colors disabled:opacity-70"
        >
          {installing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
          {installing ? t("Instalando…") : t("Instalar")}
        </button>
      </div>
      <div className="w-px h-4 bg-white/10" />
    </>
  );
}

export function Titlebar() {
  const [maximized, setMaximized] = useState(false);
  const [location, setLocation] = useLocation();
  const [onModpackDetail] = useRoute("/modpack/:id");
  const [onOnlineInstance] = useRoute("/online/:id");
  const [onHub] = useRoute("/hub");
  const [onProfile] = useRoute("/profile");
  const [onPublicProfile] = useRoute("/profile/:uuid");
  const [onFriends] = useRoute("/friends");
  const [onServers] = useRoute("/servers");
  const [onExplore] = useRoute("/explore");
  const [onSettings] = useRoute("/settings");
  const [onAdmin] = useRoute("/admin");
  // The admin's sub-pages (a modpack, the mod library) go back to the panel,
  // not all the way out.
  const onAdminSubpage = location.startsWith("/admin/");
  const [onHome] = useRoute("/");
  const showBack =
    onModpackDetail || onOnlineInstance || onHub || onProfile || onPublicProfile || onFriends || onServers || onExplore || onSettings || onAdmin || onAdminSubpage;
  const backTarget = onAdminSubpage || onServers ? "/admin" : getLastViewPath();
  const isAdmin = useIsAdmin();
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const onlineViewMode = useOnlineViewMode((s) => s.mode);
  const toggleOnlineViewMode = useOnlineViewMode((s) => s.toggle);
  const { loadModpacks } = useModpacks();
  const isAuthenticated = useAuth((s) => s.isAuthenticated);
  // The Hub's "go to the carousel" button only exists when the carousel has
  // something to show — otherwise that spot is just the app's logo. Dev
  // builds always show it, so the empty online view stays reachable.
  const hasCarousel = useCarouselModpacks().length > 0 || import.meta.env.DEV;
  // With the sidebar on (lib/side-nav.ts) Inicio and Mis instancias are in it:
  // the left button is only "Volver", and on those two pages just the logo.
  const sideNavOn = useSideNav((s) => s.enabled) && isAuthenticated;

  useEffect(() => {
    if (!isElectron) return;
    api.isMaximized().then(setMaximized);
    const off = api.onMaximizedChange(setMaximized);
    return off;
  }, []);

  // Starting on the Hub never loads the catalog (only Home does) — load it
  // once here so hasCarousel is known wherever the app opens.
  useEffect(() => {
    if (!isAuthenticated) return;
    const { loaded, loading } = useModpacks.getState();
    if (!loaded && !loading) loadModpacks();
  }, [isAuthenticated, loadModpacks]);

  if (!isElectron) return null;

  return (
    <>
      <div
        style={dragStyle}
        className="relative z-30 h-11 shrink-0 flex items-center justify-between bg-black/40 border-b border-white/5 select-none"
      >
        {/* December: a string of lights along the bottom edge (lib/christmas.ts). */}
        <ChristmasLights />
        <div className="flex items-center gap-1 px-2">
          {(onHub && !hasCarousel) || (sideNavOn && !showBack) || (sideNavOn && onHub) ? (
            <div className="h-7 w-7 flex items-center justify-center" data-tour="titlebar-carousel">
              <img src="./logo.png" alt={t("ALaunchi")} className="h-5 w-5 object-contain" draggable={false} />
            </div>
          ) : (
            <Hint label={onHub ? t("Instancias online") : showBack ? t("Volver") : t("Panel")}>
              <button
                style={noDragStyle}
                data-tour="titlebar-carousel"
                onClick={() => setLocation(onHub ? "/" : showBack ? backTarget : "/hub")}
                className="h-7 w-7 flex items-center justify-center rounded text-gray-400 hover:bg-white/10 hover:text-white transition-colors"
                aria-label={onHub ? t("Ir a las instancias online") : showBack ? t("Volver") : t("Panel")}
              >
                {onHub ? (
                  <GalleryHorizontal className="h-4 w-4" />
                ) : showBack ? (
                  <ArrowLeft className="h-4 w-4" />
                ) : (
                  <Home className="h-4 w-4" />
                )}
              </button>
            </Hint>
          )}
          <span className="relative font-bold tracking-tight text-white text-sm">
            {/* December: a Santa hat tipped over the "A" (lib/christmas.ts). */}
            <SantaHat className="absolute -left-[7px] -top-[11px] h-[15px] w-[17px] -rotate-[18deg]" />
            <span className="text-accent">{t("AL")}</span>{t("aunchi")}
          </span>
        </div>
        <div style={noDragStyle} className="flex items-center h-full">
          <AppUpdateBanner />
          {/* ADMIN: only for creators (GitHub repo + tokens verified in Ajustes), on
              every view. Servers lives inside the admin panel. */}
          {isAdmin && !sideNavOn && (
            <>
              <button
                onClick={() => setLocation("/admin")}
                className="h-full px-3 flex items-center justify-center text-[10px] font-mono font-bold text-gray-400 hover:bg-white/10 hover:text-white transition-colors"
              >
                {t("ADMIN")}
              </button>
              <div className="w-px h-4 bg-white/10" />
            </>
          )}
          {/* Personalizar: the launcher's look (theme, background, sounds) in a window. */}
          <Hint label={t("Personalizar")}>
            <button
              onClick={() => setCustomizeOpen(true)}
              aria-label={t("Personalizar")}
              className="h-full w-11 flex items-center justify-center text-gray-400 hover:bg-white/10 hover:text-white transition-colors"
            >
              <Paintbrush className="h-3.5 w-3.5" />
            </button>
          </Hint>
          <div className="w-px h-4 bg-white/10" />
          {onHome && ONLINE_DRAWER_AVAILABLE && (
            <>
              {/* Carousel ⇄ drawer view of the online instances (lib/online-view-mode.ts).
                  The icon is the view you'd switch to. */}
              <Hint label={onlineViewMode === "carousel" ? t("Ver como cajón") : t("Ver como carrusel")}>
                <button
                  onClick={toggleOnlineViewMode}
                  data-tour="titlebar-view-mode"
                  className="h-full w-11 flex items-center justify-center text-gray-400 hover:bg-white/10 hover:text-white transition-colors"
                  aria-label={onlineViewMode === "carousel" ? t("Ver como cajón") : t("Ver como carrusel")}
                >
                  {onlineViewMode === "carousel" ? <LayoutGrid className="h-3.5 w-3.5" /> : <GalleryHorizontal className="h-3.5 w-3.5" />}
                </button>
              </Hint>
              <div className="w-px h-4 bg-white/10" />
            </>
          )}
          <Hint label={t("Minimizar")}>
            <button
              onClick={() => api.minimize()}
              className="h-full w-11 flex items-center justify-center text-gray-400 hover:bg-white/10 hover:text-white transition-colors"
              aria-label={t("Minimizar")}
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
          </Hint>
          <Hint label={maximized ? t("Restaurar") : t("Pantalla completa")}>
            <button
              onClick={() => api.maximize()}
              className="h-full w-11 flex items-center justify-center text-gray-400 hover:bg-white/10 hover:text-white transition-colors"
              aria-label={maximized ? t("Restaurar") : t("Pantalla completa")}
            >
              {maximized ? <Copy className="h-3 w-3" /> : <Square className="h-3 w-3" />}
            </button>
          </Hint>
          <Hint label={t("Cerrar")}>
            <button
              onClick={() => api.close()}
              className="h-full w-11 flex items-center justify-center text-gray-400 hover:bg-red-600 hover:text-white transition-colors"
              aria-label={t("Cerrar")}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </Hint>
        </div>
      </div>
      <LauncherCustomizeDialog open={customizeOpen} onOpenChange={setCustomizeOpen} />
    </>
  );
}
