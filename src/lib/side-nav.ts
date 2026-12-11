import { create } from "zustand";

/**
 * Barra lateral de navegación (components/app-sidebar.tsx) — PRUEBA DE DISEÑO.
 *
 * Una barra fija a la izquierda, en todas las páginas, con las secciones
 * principales (Inicio, Explorar, Mis instancias, Amigos, Admin, Ajustes), un
 * grupo que cambia según la página (las pestañas de Explorar, las páginas del
 * panel de admin) y tu cuenta abajo. Siempre plegada a iconos; se despliega al
 * pasar el cursor. Por equipo: se enciende/apaga en Personalizar ("Barra lateral").
 *
 * Para quitarla del todo: SIDE_NAV_AVAILABLE = false (la app vuelve a la
 * navegación de siempre: titlebar + botones de cada página).
 */
export const SIDE_NAV_AVAILABLE = true;

const ENABLED_KEY = "alaunchi_side_nav";
// Left over from when the bar could be pinned open; it's ignored now.
const OLD_COLLAPSED_KEY = "alaunchi_side_nav_collapsed";
try {
  localStorage.removeItem(OLD_COLLAPSED_KEY);
} catch {
  /* nada que limpiar */
}

/** Explorar's tabs, shared so the sidebar can show and switch them. */
export type ExploreNavTab = "home" | "modpack" | "mod" | "shader" | "resourcepack" | "datapack" | "creators";

function readBool(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

function writeBool(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    /* solo una preferencia */
  }
}

interface SideNavState {
  /** On by default while it's being tried out. */
  enabled: boolean;
  setEnabled: (v: boolean) => void;
  exploreTab: ExploreNavTab;
  setExploreTab: (tab: ExploreNavTab) => void;
  /** Explorar's site switch (Todo / Modrinth / CurseForge): "Creadores" is Modrinth-only. */
  exploreSource: "all" | "modrinth" | "curseforge" | "alaunchi";
  setExploreSource: (s: "all" | "modrinth" | "curseforge" | "alaunchi") => void;
}

export const useSideNav = create<SideNavState>((set) => ({
  enabled: SIDE_NAV_AVAILABLE && readBool(ENABLED_KEY, true),
  setEnabled: (v) => {
    writeBool(ENABLED_KEY, v);
    set({ enabled: SIDE_NAV_AVAILABLE && v });
  },
  exploreTab: "home",
  setExploreTab: (tab) => set({ exploreTab: tab }),
  exploreSource: "modrinth",
  setExploreSource: (s) => set({ exploreSource: s }),
}));

/** The sidebar is on: the navigation it carries (Inicio, Explorar, Mis
 *  instancias, Explorar's tabs, Admin's pages, Ajustes) is hidden from the
 *  titlebar and the pages so nothing shows twice. Off → everything as before. */
export function useSideNavOn(): boolean {
  return useSideNav((s) => s.enabled);
}
