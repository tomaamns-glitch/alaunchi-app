import { lazy, Suspense, useEffect, useMemo, useRef } from "react";
import { AnimatePresence, motion, type Variants } from "framer-motion";
import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import Login from "@/pages/login";
import Home from "@/pages/home";
import Hub from "@/pages/hub";
import { prefetchHeavyChunks } from "@/components/lazy-heavy";

// Rendimiento: only the screens the app can start on (Hub, Inicio, Login) are in
// the startup bundle; every other page — and what only it uses (schematic and
// emote viewers, admin publishing, servers…) — is its own chunk, fetched in the
// background once the app is idle (prefetchLazyPages below), so navigating to
// it later is still instant. Same routes, same components.
const loadModpackDetail = () => import("@/pages/modpack-detail");
const loadOnlineInstance = () => import("@/pages/online-instance");
const loadSettings = () => import("@/pages/settings");
const loadProfile = () => import("@/pages/profile");
const loadPublicProfile = () => import("@/pages/public-profile");
const loadFriends = () => import("@/pages/friends");
const loadServers = () => import("@/pages/servers");
const loadExplore = () => import("@/pages/explore");
const loadAdmin = () => import("@/pages/admin");
const loadAdminModpack = () => import("@/pages/admin-modpack");
const loadAdminLibrary = () => import("@/pages/admin-library");
const loadAdminReports = () => import("@/pages/admin-reports");
const ModpackDetail = lazy(loadModpackDetail);
const OnlineInstance = lazy(loadOnlineInstance);
const Settings = lazy(loadSettings);
const Profile = lazy(loadProfile);
const PublicProfile = lazy(loadPublicProfile);
const Friends = lazy(loadFriends);
const Servers = lazy(loadServers);
const Explore = lazy(loadExplore);
const Admin = lazy(loadAdmin);
const AdminModpack = lazy(loadAdminModpack);
const AdminLibrary = lazy(loadAdminLibrary);
const AdminReports = lazy(loadAdminReports);

function prefetchLazyPages() {
  // Most-visited first.
  const loaders = [
    loadModpackDetail,
    loadOnlineInstance,
    loadSettings,
    loadProfile,
    loadPublicProfile,
    loadFriends,
    loadServers,
    loadExplore,
    loadAdmin,
    loadAdminModpack,
    loadAdminLibrary,
  ];
  for (const load of loaders) load().catch(() => {});
  prefetchHeavyChunks();
}
import { Titlebar } from "@/components/titlebar";
import { AppSidebar } from "@/components/app-sidebar";
import { Snowfall } from "@/components/christmas-decorations";
import { OnboardingTour } from "@/components/onboarding-tour";
import { OnlineTour } from "@/components/online-tour";
import { OptionalGroupsDialog } from "@/components/optional-groups-dialog";
import { CrashWatcher } from "@/components/crash-watcher";
import { InstanceJoinWatcher } from "@/components/instance-join-watcher";
import { ErrorBoundary } from "@/components/error-boundary";
import { getLastViewPath, setLastView } from "@/lib/last-view";
import { useAuth } from "@/hooks/use-auth";
import { useChatHeads, useHeaderOverlay } from "@/hooks/use-chat-heads";
import { useInvites } from "@/hooks/use-invites";
import { useBlocks } from "@/hooks/use-blocks";
import { useFirebaseSession } from "@/services/firebase-session";
import { notifyAppReady, onContentLockPurged, onUpdateInstalled } from "@/services/electron";
import { useModpacks } from "@/hooks/use-modpacks";
import { toast } from "@/lib/toast";

import { t } from "@/i18n";
const queryClient = new QueryClient();

// Shown while the initial session check (reading the persisted Microsoft/MC
// auth from disk) is in flight, so a returning user never sees a flash of the
// login screen before landing back on the home page.
function AppSplash() {
  return (
    <div className="h-full w-full flex flex-col items-center justify-center gap-4 bg-background">
      <img
        src="./logo.png"
        alt={t("ALaunchi")}
        className="h-14 object-contain opacity-90"
        onError={(e) => {
          e.currentTarget.style.display = "none";
        }}
      />
      <Loader2 className="h-5 w-5 animate-spin text-accent" />
    </div>
  );
}

// Tracks the last "home view" (see src/lib/last-view.ts) and, on the first
// launch of the session, drops you back on it.
function StartupView() {
  const [location, setLocation] = useLocation();
  const authChecked = useAuth((s) => s.authChecked);
  const uuid = useAuth((s) => s.uuid);
  const restored = useRef(false);

  // Chat (messages + friend-request notifications) and instance invitations
  // listen from here, for the whole session — this used to start only when
  // the carousel mounted, so starting on the Hub left them silent.
  // Only once signed in to Firebase for this account (see App).
  const firebaseReady = useFirebaseSession((s) => !!uuid && s.readyFor === uuid);
  useEffect(() => {
    if (!uuid || !firebaseReady) return;
    useChatHeads.getState().init(uuid);
    useInvites.getState().init(uuid);
    useBlocks.getState().init(uuid);
  }, [uuid, firebaseReady]);
  const previousLocation = useRef(location);

  // Only once the startup view has been restored — otherwise the initial "/"
  // gets saved first and the restore below would always read back "home"
  // (and a first-ever launch would never land on the Hub). Must stay ABOVE
  // the restore effect: effects run in order within a commit, and with it
  // below, the restore flipped `restored` and this one then saved the
  // still-initial "/" in that same commit — so every first launch ended up
  // on the carousel after logging in.
  useEffect(() => {
    if (restored.current) setLastView(location);
  }, [location, authChecked]);

  useEffect(() => {
    if (restored.current || !authChecked) return;
    restored.current = true;
    if (location === "/" && getLastViewPath() === "/hub") {
      setLocation("/hub", { replace: true });
    }
  }, [authChecked, location, setLocation]);

  // A chat panel/presence popup lives in global state (useChatHeads/
  // useHeaderOverlay), not tied to whichever page mounted it — without this,
  // switching between Inicio and Hub left it "stuck" open instead of closing,
  // since the new page's own copy of the component just picks up the same
  // still-open state. Scoped to exactly that pair of routes (not "any
  // navigation"): friends.tsx/public-profile.tsx call openChat(uuid) and then
  // navigate to /hub to show it, and that transition must NOT be undone here.
  useEffect(() => {
    const prev = previousLocation.current;
    const isHomeHubSwitch = (prev === "/" && location === "/hub") || (prev === "/hub" && location === "/");
    if (isHomeHubSwitch) {
      useChatHeads.getState().minimizeChat();
      useHeaderOverlay.getState().close();
    }
    previousLocation.current = location;
  }, [location]);

  return null;
}

/**
 * Screen transitions, by "depth":
 *   0 — carousel (/) and Hub (/hub): sliding between them horizontally, the
 *       carousel on the left;
 *   1 — an instance's content (/modpack/:id), Ajustes, Admin, perfiles,
 *       amigos, servers;
 *   2 — a modpack inside Admin (/admin/:id).
 * Going deeper zooms in, coming back zooms out, and anything else (same depth,
 * the login screen, or entering/leaving /modpack/:id) cross-fades.
 */
type TransitionKind = "toHub" | "toHome" | "forward" | "back" | "fade" | "none";

function routeDepth(path: string): number | null {
  if (path === "/" || path === "/hub") return 0;
  if (path.startsWith("/admin/")) return 2;
  if (
    path.startsWith("/modpack/") ||
    path.startsWith("/online/") ||
    path === "/settings" ||
    path === "/servers" ||
    path === "/friends" ||
    path === "/admin" ||
    path === "/profile" ||
    path.startsWith("/profile/")
  ) {
    return 1;
  }
  return null; // login, not found
}

function transitionFor(from: string, to: string): TransitionKind {
  if (from === "/" && to === "/hub") return "toHub";
  if (from === "/hub" && to === "/") return "toHome";
  // Entering or leaving an instance's content manager: a plain cross-fade,
  // no zoom — it's the most frequent jump and the zoom felt heavy there.
  if (from.startsWith("/modpack/") || to.startsWith("/modpack/")) return "fade";
  const a = routeDepth(from);
  const b = routeDepth(to);
  if (a === null || b === null || a === b) return "fade";
  return b > a ? "forward" : "back";
}

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

const EXIT = { duration: 0.14, ease: "easeIn" } as const;

const screenVariants: Variants = {
  initial: (k: TransitionKind) =>
    k === "toHub" ? { opacity: 0, x: 48 }
    : k === "toHome" ? { opacity: 0, x: -48 }
    : k === "forward" ? { opacity: 0, scale: 0.97, y: 10 }
    : k === "back" ? { opacity: 0, scale: 1.02 }
    : k === "fade" ? { opacity: 0 }
    : { opacity: 1 },
  animate: (k: TransitionKind) => ({
    opacity: 1,
    x: 0,
    y: 0,
    scale: 1,
    transition: k === "none" ? { duration: 0 } : { duration: k === "fade" ? 0.2 : 0.26, ease: EASE_OUT },
  }),
  exit: (k: TransitionKind) =>
    k === "toHub" ? { opacity: 0, x: -48, transition: EXIT }
    : k === "toHome" ? { opacity: 0, x: 48, transition: EXIT }
    : k === "forward" ? { opacity: 0, scale: 1.02, transition: EXIT }
    : k === "back" ? { opacity: 0, scale: 0.97, y: 10, transition: EXIT }
    : k === "fade" ? { opacity: 0, transition: { duration: 0.12, ease: "easeIn" } }
    : { opacity: 0, transition: { duration: 0 } },
};

function Router() {
  const [location] = useLocation();
  // Which transition the change to `location` gets. StartupView restoring the
  // last screen (/ → /hub right after the app opens) isn't a navigation the
  // user made, so that one doesn't animate.
  const previous = useRef(location);
  const mountedAt = useRef(Date.now());
  const kind = useMemo<TransitionKind>(() => {
    const from = previous.current;
    if (from === location) return "none";
    const isStartupRestore = from === "/" && location === "/hub" && Date.now() - mountedAt.current < 1500;
    return isStartupRestore ? "none" : transitionFor(from, location);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location]);
  useEffect(() => {
    previous.current = location;
  }, [location]);

  return (
    // mode="wait": the old screen leaves before the new one mounts, so two
    // full pages (WebGL viewers, Firebase listeners…) never run at once.
    // Each screen renders its own frozen `location`, which keeps the leaving
    // one on its route while it animates out.
    <AnimatePresence mode="wait" initial={false} custom={kind}>
      <motion.div
        key={location}
        custom={kind}
        variants={screenVariants}
        initial="initial"
        animate="animate"
        exit="exit"
        className="h-full"
      >
        {/* A lazy page still on its way renders nothing for that moment (it's
            prefetched in the background, so in practice it's already here). */}
        <Suspense fallback={null}>
          <RouteSwitch location={location} />
        </Suspense>
      </motion.div>
    </AnimatePresence>
  );
}

function RouteSwitch({ location }: { location: string }) {
  return (
    <Switch location={location}>
      <Route path="/" component={Home} />
      <Route path="/login" component={Login} />
      <Route path="/admin" component={Admin} />
      <Route path="/admin/library" component={AdminLibrary} />
      <Route path="/admin/reports" component={AdminReports} />
      <Route path="/admin/:id" component={AdminModpack} />
      <Route path="/servers" component={Servers} />
      <Route path="/explore" component={Explore} />
      <Route path="/settings" component={Settings} />
      <Route path="/profile" component={Profile} />
      <Route path="/profile/:uuid" component={PublicProfile} />
      <Route path="/friends" component={Friends} />
      <Route path="/hub" component={Hub} />
      <Route path="/modpack/:id" component={ModpackDetail} />
      <Route path="/online/:id" component={OnlineInstance} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  const authChecked = useAuth((s) => s.authChecked);
  // Signed in to Firebase (services/firebase-session.ts) before any page or
  // listener starts: the database rules need auth.uid, and a listener refused
  // for lack of it is never retried.
  const isAuthenticated = useAuth((s) => s.isAuthenticated);
  const authUuid = useAuth((s) => s.uuid);
  const firebaseReady = useFirebaseSession((s) => !!authUuid && s.readyFor === authUuid);
  const appReady = authChecked && (!isAuthenticated || firebaseReady);
  const loadPersistedAuth = useAuth((s) => s.loadPersistedAuth);

  useEffect(() => {
    loadPersistedAuth();
  }, [loadPersistedAuth]);

  // Lets main close the startup splash and show the window only now, so the
  // AppSplash below is never seen on a normal start (main has a fallback
  // timer in case this never arrives).
  useEffect(() => {
    if (appReady) notifyAppReady();
  }, [appReady]);

  // Bloqueo de contenido: main removed files a player dropped into a locked
  // instance's folders while the launcher was running — say so.
  useEffect(
    () =>
      onContentLockPurged(({ modpackId, deleted }) => {
        const name = useModpacks.getState().modpacks.find((m) => m.id === modpackId)?.name ?? modpackId;
        toast.warning(t("{name}: contenido bloqueado por el creador — se quitaron {deletedCount} archivo(s) añadidos a mano.", { name, deletedCount: deleted.length }));
      }),
    []
  );

  // Once the first screen is up and the app is idle, fetch the other pages'
  // chunks in the background (see the lazy imports above).
  useEffect(() => {
    if (!authChecked) return;
    const w = window as any;
    if (typeof w.requestIdleCallback === "function") {
      const id = w.requestIdleCallback(prefetchLazyPages, { timeout: 4000 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(prefetchLazyPages, 2000);
    return () => window.clearTimeout(t);
  }, [authChecked]);

  // Little "ta-da" the moment the silently-updated app reopens — see
  // onUpdateInstalled's doc comment. Fires at most once per launch, and never
  // on a normal cold start (no update happened).
  useEffect(() => {
    return onUpdateInstalled(() => {
      // Relative, not "/sounds/..." — the packaged app loads index.html via
      // file://, where a leading slash resolves against the filesystem root
      // instead of the dist/ folder next to this document.
      const audio = new Audio("./sounds/update-ready.mp3");
      audio.volume = 0.5;
      audio.play().catch(() => {});
    });
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter hook={useHashLocation}>
          <div className="h-screen flex flex-col overflow-hidden">
            <StartupView />
            <Titlebar />
            <OnboardingTour />
            <OnlineTour />
            <OptionalGroupsDialog />
            <CrashWatcher />
            <InstanceJoinWatcher />
            <div className="flex-1 min-h-0 flex">
              {/* Barra lateral (prueba de diseño, lib/side-nav.ts): renders
                  nothing when it's off, signed out or on the login screen. */}
              {appReady && <AppSidebar />}
              <div className="flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden">
                <ErrorBoundary>
                  {appReady ? <Router /> : <AppSplash />}
                </ErrorBoundary>
              </div>
            </div>
          </div>
        </WouterRouter>
        <Toaster />
        {/* December: falling snow over everything (lib/christmas.ts). */}
        <Snowfall />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
