import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { useLocation } from "wouter";
import {
  Box,
  Braces,
  Compass,
  Flag,
  Home,
  LayoutList,
  Package,
  Palette,
  Puzzle,
  Server,
  Settings,
  ShieldCheck,
  Sparkles,
  SunMedium,
  Users,
  UserRoundSearch,
} from "lucide-react";
import { AccountMenuButton } from "@/components/account-menu-button";
import { SidebarChatButton } from "@/components/chat-button";
import { ChatWindow } from "@/components/chat-window";
import { InviteCard } from "@/components/invite-bubbles";
import { useInvites } from "@/hooks/use-invites";
import { useChatContext } from "@/lib/instance-context";
import { useAuth } from "@/hooks/use-auth";
import { useChatHeads, useHeaderOverlay } from "@/hooks/use-chat-heads";
import { useIsAdmin } from "@/hooks/use-is-admin";
import { isModerator } from "@/lib/moderation";
import { isModLibraryOwner } from "@/services/mod-library";
import { ALaunchiLogo } from "@/components/source-logos";
import { useSideNav, type ExploreNavTab } from "@/lib/side-nav";

import { t } from "@/i18n";

/**
 * Barra lateral de navegación — PRUEBA DE DISEÑO (lib/side-nav.ts): se apaga en
 * Personalizar → "Barra lateral" o del todo con SIDE_NAV_AVAILABLE.
 *
 * Siempre plegada (solo iconos y tu cabeza abajo); se despliega al pasar el
 * cursor, POR ENCIMA del contenido (la página no se mueve), y se vuelve a
 * plegar al salir tras un momento. Arriba las secciones de la app (Ajustes
 * incluido); debajo de un separador, lo de la página abierta (pestañas de
 * Explorar, páginas del panel de admin); abajo tu cuenta. Ligera a propósito:
 * solo iconos de lucide y un SVG, nada que pese en el arranque.
 */

type Icon = ComponentType<{ className?: string; strokeWidth?: number }>;

const EXPANDED_W = 212;
const COLLAPSED_W = 64;
/** Hover timing: a short wait before opening (crossing the bar on the way
 *  somewhere doesn't open it) and a longer one before closing (no flicker). */
const OPEN_DELAY_MS = 90;
const CLOSE_DELAY_MS = 160;

const EXPLORE_ITEMS: { id: ExploreNavTab; label: string; icon: Icon }[] = [
  { id: "home", label: t("Novedades"), icon: Sparkles },
  { id: "modpack", label: t("Modpacks"), icon: Package },
  { id: "mod", label: t("Mods"), icon: Puzzle },
  { id: "shader", label: t("Shaders"), icon: SunMedium },
  { id: "resourcepack", label: t("Resource packs"), icon: Palette },
  { id: "datapack", label: t("Data packs"), icon: Braces },
  { id: "creators", label: t("Creadores"), icon: UserRoundSearch },
];

function NavItem({
  icon: IconCmp,
  label,
  active,
  collapsed,
  variant = "primary",
  onClick,
}: {
  icon: Icon;
  label: string;
  active: boolean;
  collapsed: boolean;
  variant?: "primary" | "sub";
  onClick: () => void;
}) {
  // Same padding folded or not (13px centres the icon in the 44px folded row),
  // so the icons never move while the bar opens — only the labels fade in.
  const base =
    "group relative w-full flex items-center gap-3 rounded-md pl-[13px] pr-3 text-sm whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-accent/60";
  const size = variant === "primary" ? "h-10" : "h-9";
  const look = active
    ? variant === "primary"
      ? "bg-accent text-accent-foreground font-semibold shadow-[0_4px_14px_hsl(var(--accent)/0.35)]"
      : "bg-white/[0.09] text-white font-medium"
    : "text-gray-300 hover:bg-white/[0.06] hover:text-white";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      className={`${base} ${size} ${look}`}
    >
      {/* Sub-items: a thin accent bar on the left marks the active one. */}
      {variant === "sub" && active && (
        <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-full bg-accent" aria-hidden />
      )}
      <IconCmp
        className={`h-[18px] w-[18px] shrink-0 ${
          active ? (variant === "primary" ? "" : "text-accent") : "text-gray-400 group-hover:text-white"
        }`}
        strokeWidth={1.9}
      />
      <span
        className={`flex-1 min-w-0 truncate text-left transition-opacity duration-150 ${collapsed ? "opacity-0" : "opacity-100 delay-75"}`}
      >
        {label}
      </span>
    </button>
  );
}

function GroupLabel({ children, collapsed }: { children: ReactNode; collapsed: boolean }) {
  // Kept in the layout while folded (just invisible), so nothing shifts down on opening.
  return (
    <div
      className={`px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] whitespace-nowrap text-muted-foreground/80 transition-opacity duration-150 ${
        collapsed ? "opacity-0" : "opacity-100"
      }`}
    >
      {children}
    </div>
  );
}

/** Faint blocky forest along the bottom, in the accent (like the screenshot's
 *  landscape). Pure SVG rects — two layers of pixel pines over stepped hills. */
function Landscape() {
  // [x, baseline, size] — size in 4px blocks.
  const back: [number, number, number][] = [
    [6, 118, 5], [34, 112, 6], [70, 116, 4], [96, 110, 7], [138, 114, 5], [170, 108, 6], [200, 114, 4],
  ];
  const front: [number, number, number][] = [
    [18, 140, 7], [58, 136, 5], [88, 142, 8], [126, 138, 6], [160, 140, 7], [196, 136, 5],
  ];
  const pine = (x: number, base: number, size: number, key: string) => {
    const u = 4;
    const rects: ReactNode[] = [];
    // trunk
    rects.push(<rect key={`${key}t`} x={x - u / 2} y={base - u * 2} width={u} height={u * 2} />);
    // tiers: widest at the bottom, narrowing by one block per row
    for (let row = 0; row < size; row++) {
      const half = Math.max(1, Math.ceil((size - row) * 0.75));
      rects.push(
        <rect key={`${key}r${row}`} x={x - half * u} y={base - u * 3 - row * u} width={half * 2 * u} height={u} />
      );
    }
    rects.push(<rect key={`${key}top`} x={x - u / 2} y={base - u * 3 - size * u} width={u} height={u} />);
    return rects;
  };
  return (
    <svg
      viewBox="0 0 212 160"
      preserveAspectRatio="xMinYMax slice"
      className="pointer-events-none absolute left-0 bottom-0 h-44 text-accent"
      style={{ width: EXPANDED_W }}
      aria-hidden
    >
      <defs>
        <linearGradient id="side-nav-landscape-fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="white" stopOpacity="0" />
          <stop offset="0.55" stopColor="white" stopOpacity="1" />
        </linearGradient>
        <mask id="side-nav-landscape-mask">
          <rect x="0" y="0" width="212" height="160" fill="url(#side-nav-landscape-fade)" />
        </mask>
      </defs>
      <g mask="url(#side-nav-landscape-mask)" fill="currentColor">
        {/* far hills */}
        <g opacity="0.07">
          <rect x="0" y="120" width="60" height="40" />
          <rect x="40" y="112" width="70" height="48" />
          <rect x="100" y="118" width="60" height="42" />
          <rect x="150" y="110" width="62" height="50" />
          {back.flatMap(([x, b, s], i) => pine(x, b, s, `b${i}`))}
        </g>
        {/* near ground + pines */}
        <g opacity="0.13">
          <rect x="0" y="144" width="212" height="16" />
          <rect x="0" y="140" width="48" height="4" />
          <rect x="104" y="140" width="52" height="4" />
          {front.flatMap(([x, b, s], i) => pine(x, b, s, `f${i}`))}
        </g>
      </g>
    </svg>
  );
}

export function AppSidebar() {
  const [location, setLocation] = useLocation();
  const isAuthenticated = useAuth((s) => s.isAuthenticated);
  const uuid = useAuth((s) => s.uuid);
  const username = useAuth((s) => s.username);
  const isAdmin = useIsAdmin();
  const enabled = useSideNav((s) => s.enabled);
  const exploreTab = useSideNav((s) => s.exploreTab);
  const setExploreTab = useSideNav((s) => s.setExploreTab);
  const exploreSource = useSideNav((s) => s.exploreSource);
  // The account menu opens out of the bar, over the page — and the pages'
  // footers stack above z-20, so the bar rises above them while it's open.
  const accountMenuOpen = useHeaderOverlay((s) => s.active === "profile");
  // The chat (and an invitation's card) open beside the bar, so it stays open
  // under them like it does under the account menu.
  const chatOpen = useChatHeads((s) => s.panelOpen);
  const inviteOpen = useInvites((s) => !!s.openKey);
  const chatMode = useChatContext((s) => s.mode);
  const pinned = accountMenuOpen || chatOpen || inviteOpen;
  const panelRef = useRef<HTMLDivElement | null>(null);

  // Folded unless the pointer is over it — or the account menu, which opens out
  // of it, is open (so it doesn't fold away under the menu).
  const [hovered, setHovered] = useState(false);
  const timer = useRef<number | null>(null);
  const hoverTo = (next: boolean) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setHovered(next);
    }, next ? OPEN_DELAY_MS : CLOSE_DELAY_MS);
  };
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    []
  );
  const collapsed = !(hovered || pinned);

  // The popups' full-screen backdrops are inside the bar's DOM, so with one
  // open the pointer never "leaves" it — and once it's gone no mouseleave
  // comes either. When the last popup closes, ask where the pointer really is.
  useEffect(() => {
    if (pinned) return;
    const id = window.requestAnimationFrame(() => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      setHovered(!!panelRef.current?.matches(":hover"));
    });
    return () => window.cancelAnimationFrame(id);
  }, [pinned]);

  // Opened, the bar spreads over the page — and the pages' footers (Inicio's
  // online-instance bar, the Hub's…) sit at z-20 later in the DOM, so they'd
  // paint over it. Raised while open, and until the folding animation is over
  // (else the footer cuts across it as it shrinks).
  const [raised, setRaised] = useState(false);
  useEffect(() => {
    if (!collapsed) {
      setRaised(true);
      return;
    }
    const id = window.setTimeout(() => setRaised(false), 240);
    return () => window.clearTimeout(id);
  }, [collapsed]);

  if (!enabled || !isAuthenticated || location === "/login") return null;

  const onExplore = location.startsWith("/explore");
  const onAdminArea = location === "/admin" || location.startsWith("/admin/") || location === "/servers";
  const showLibrary = isModLibraryOwner(uuid);
  const showReports = isModerator(uuid);

  const primary: { label: string; icon: Icon; to: string; active: boolean; show?: boolean }[] = [
    { label: t("Inicio"), icon: Home, to: "/", active: location === "/" || location.startsWith("/online/") },
    { label: t("Explorar"), icon: Compass, to: "/explore", active: onExplore },
    { label: t("Mis instancias"), icon: Box, to: "/hub", active: location === "/hub" || location.startsWith("/modpack/") },
    { label: t("Amigos"), icon: Users, to: "/friends", active: location === "/friends" },
    { label: t("Admin"), icon: ShieldCheck, to: "/admin", active: onAdminArea, show: isAdmin },
    { label: t("Ajustes"), icon: Settings, to: "/settings", active: location === "/settings" },
  ];

  const go = (to: string) => {
    if (location !== to) setLocation(to);
  };

  const contextual =
    onExplore && exploreSource !== "alaunchi" ? (
      <>
        <GroupLabel collapsed={collapsed}>{t("Explorar")}</GroupLabel>
        <div className="space-y-0.5">
          {EXPLORE_ITEMS.filter((item) => item.id !== "creators" || exploreSource === "modrinth").map((item) => (
            <NavItem
              key={item.id}
              icon={item.icon}
              label={item.label}
              variant="sub"
              collapsed={collapsed}
              active={exploreTab === item.id}
              onClick={() => setExploreTab(item.id)}
            />
          ))}
        </div>
      </>
    ) : onAdminArea && isAdmin ? (
      <>
        <GroupLabel collapsed={collapsed}>{t("Panel de administración")}</GroupLabel>
        <div className="space-y-0.5">
          <NavItem
            icon={LayoutList}
            label={t("Instancias online")}
            variant="sub"
            collapsed={collapsed}
            active={location === "/admin" || (location.startsWith("/admin/") && !location.startsWith("/admin/library") && !location.startsWith("/admin/reports"))}
            onClick={() => go("/admin")}
          />
          <NavItem icon={Server} label={t("Servers")} variant="sub" collapsed={collapsed} active={location === "/servers"} onClick={() => go("/servers")} />
          {showLibrary && (
            <NavItem
              icon={ALaunchiLogo}
              label={t("Mods de ALaunchi")}
              variant="sub"
              collapsed={collapsed}
              active={location === "/admin/library"}
              onClick={() => go("/admin/library")}
            />
          )}
          {showReports && (
            <NavItem
              icon={Flag}
              label={t("Reportes")}
              variant="sub"
              collapsed={collapsed}
              active={location === "/admin/reports"}
              onClick={() => go("/admin/reports")}
            />
          )}
        </div>
      </>
    ) : null;

  return (
    // The aside keeps the folded width in the layout; the panel inside opens
    // over the page, so the page never moves.
    <aside
      style={{ width: COLLAPSED_W }}
      className={`relative ${raised || pinned ? "z-[45]" : "z-20"} shrink-0 h-full select-none`}
      aria-label={t("Navegación")}
      onMouseEnter={() => hoverTo(true)}
      onMouseLeave={() => hoverTo(false)}
      onFocus={() => hoverTo(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hoverTo(false);
      }}
    >
      <div
        ref={panelRef}
        style={{ width: collapsed ? COLLAPSED_W : EXPANDED_W }}
        className={`absolute inset-y-0 left-0 flex flex-col border-r border-white/[0.06] bg-background transition-[width,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          collapsed ? "" : "shadow-[10px_0_30px_rgba(0,0,0,0.35)]"
        }`}
      >
        {/* No overflow-hidden on the panel: the account menu opens out of it.
            The tint, glow and landscape clip themselves. */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
          <div className="absolute inset-0 bg-black/30" />
          {/* A soft accent glow at the top, like the page headers. */}
          <div className="absolute -top-24 -left-20 h-56 w-56 rounded-full bg-accent/[0.07] blur-3xl" />
          <Landscape />
        </div>

        <div className="relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-2.5 pt-4 pb-2 [scrollbar-width:none]">
          <nav className="space-y-1">
            {primary
              .filter((item) => item.show !== false)
              .map((item) => (
                <NavItem
                  key={item.to}
                  icon={item.icon}
                  label={item.label}
                  collapsed={collapsed}
                  active={item.active}
                  onClick={() => go(item.to)}
                />
              ))}
          </nav>

          {contextual && <div className="mx-2 my-4 h-px bg-white/[0.08]" aria-hidden />}
          {contextual}
        </div>

        {/* Your account (head + name; just the head while folded): the same
            button and menu as the pages' footers, which drop theirs while the
            bar is on. The menu opens upwards from here, over the page. */}
        <div className="relative shrink-0 px-2.5 pb-3 pt-2 space-y-1.5">
          {/* Your chats: the only way into the 1:1 chat while the bar is on (the
              pages' footers drop their button, lib/side-nav.ts). */}
          {uuid && <SidebarChatButton collapsed={collapsed} />}
          <AccountMenuButton uuid={uuid} username={username} variant="sidebar" collapsed={collapsed} />
        </div>
      </div>

      {/* The chat window and an invitation's card, beside the opened bar with
          their bottom on the bar's bottom row. Outside the panel so they don't
          slide while it changes width. */}
      {uuid && (
        <div className="absolute bottom-3" style={{ left: EXPANDED_W + 10 }}>
          <ChatWindow myUuid={uuid} myUsername={username ?? ""} defaultMode={chatMode} placement="beside" />
          <InviteCard placement="beside" />
        </div>
      )}
    </aside>
  );
}
