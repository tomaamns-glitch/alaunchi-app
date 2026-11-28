/** Logros (medals). Each counter medal has three levels — bronce, plata, oro —
 *  and every level unlocks a colour; seasonal medals are one-off and unlock one.
 *  The colours are only listed for now: nothing applies them yet.
 *
 *  Progress is measured on this PC (see hooks/use-achievements.ts) and kept as
 *  the highest value ever seen, so deleting an instance or a friend never takes
 *  a medal away. Moving it to the server comes later, with the league hours. */

import { t } from "@/i18n";

export type MedalTier = "bronze" | "silver" | "gold";

export const MEDAL_TIERS: { id: MedalTier; name: string; color: string; light: string }[] = [
  { id: "bronze", name: t("Bronce"), color: "#a0602e", light: "#e7a56b" },
  { id: "silver", name: t("Plata"), color: "#8f99a3", light: "#eef2f5" },
  { id: "gold", name: t("Oro"), color: "#d49b16", light: "#ffe27a" },
];

export interface RewardColor {
  name: string;
  hex: string;
}

export type AchievementId =
  | "builder"
  | "explorer"
  | "social"
  | "together"
  | "stylist"
  | "loyal"
  | "christmas"
  | "reyes";

export interface CounterAchievement {
  kind: "counter";
  id: AchievementId;
  name: string;
  /** "{n}" is replaced by the goal. */
  goal: string;
  /** Count needed for bronce, plata, oro. */
  levels: [number, number, number];
  /** Colour unlocked by each level. */
  rewards: [RewardColor, RewardColor, RewardColor];
}

export interface SeasonalAchievement {
  kind: "seasonal";
  id: AchievementId;
  name: string;
  goal: string;
  reward: RewardColor;
}

export type Achievement = CounterAchievement | SeasonalAchievement;

export const ACHIEVEMENTS: Achievement[] = [
  {
    kind: "counter",
    id: "builder",
    name: t("Constructor"),
    goal: t("Crea {n} instancias propias"),
    levels: [1, 5, 10],
    rewards: [
      { name: t("Arcilla"), hex: "#c2703d" },
      { name: t("Ladrillo"), hex: "#a8483a" },
      { name: t("Terracota"), hex: "#d9824b" },
    ],
  },
  {
    kind: "counter",
    id: "explorer",
    name: t("Explorador"),
    goal: t("Juega a {n} instancias distintas"),
    levels: [3, 10, 25],
    rewards: [
      { name: t("Musgo"), hex: "#6b8f3a" },
      { name: t("Selva"), hex: "#2f9e5b" },
      { name: t("Esmeralda"), hex: "#17c964" },
    ],
  },
  {
    kind: "counter",
    id: "social",
    name: t("Sociable"),
    goal: t("Ten {n} amigos"),
    levels: [1, 5, 15],
    rewards: [
      { name: t("Coral"), hex: "#ff7a6b" },
      { name: t("Rosa"), hex: "#f062a6" },
      { name: t("Fucsia"), hex: "#d63fd1" },
    ],
  },
  {
    kind: "counter",
    id: "together",
    name: t("En compañía"),
    goal: t("Únete a {n} instancias online"),
    levels: [1, 3, 5],
    rewards: [
      { name: t("Cielo"), hex: "#5ab4ff" },
      { name: t("Lapislázuli"), hex: "#3a64d8" },
      { name: t("Índigo"), hex: "#6a4cf0" },
    ],
  },
  {
    kind: "counter",
    id: "stylist",
    name: t("Estilista"),
    goal: t("Guarda {n} skins en tu biblioteca"),
    levels: [3, 10, 25],
    rewards: [
      { name: t("Lavanda"), hex: "#b48cf2" },
      { name: t("Amatista"), hex: "#9b59d0" },
      { name: t("Púrpura"), hex: "#7a2fbf" },
    ],
  },
  {
    kind: "counter",
    id: "loyal",
    name: t("Fiel"),
    goal: t("Abre ALaunchi {n} días distintos"),
    levels: [7, 30, 100],
    rewards: [
      { name: t("Ámbar"), hex: "#f2a516" },
      { name: t("Miel"), hex: "#e8b93a" },
      { name: t("Sol"), hex: "#ffd23f" },
    ],
  },
  {
    kind: "seasonal",
    id: "christmas",
    name: t("Espíritu navideño"),
    goal: t("Abre ALaunchi en Navidad (1 dic – 1 ene)"),
    reward: { name: t("Acebo"), hex: "#c8283c" },
  },
  {
    kind: "seasonal",
    id: "reyes",
    name: t("Noche de Reyes"),
    goal: t("Abre ALaunchi en Reyes (2 – 6 ene)"),
    reward: { name: t("Oro de Reyes"), hex: "#e3b341" },
  },
];

/** How many levels of a counter medal `count` reaches (0–3). */
export function medalLevel(a: CounterAchievement, count: number): number {
  return a.levels.filter((n) => count >= n).length;
}

export function goalText(a: Achievement, n?: number): string {
  return n === undefined ? a.goal : a.goal.replace("{n}", String(n));
}

export function isReyesSeason(date = new Date()): boolean {
  return date.getMonth() === 0 && date.getDate() >= 2 && date.getDate() <= 6;
}
