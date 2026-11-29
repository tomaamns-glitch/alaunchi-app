/** Liga: rank by hours played. Leagues go from Madera (start) to Netherite;
 *  each one but the first and last has three tiers (I, II, III). Past
 *  Netherite, every NETHERITE_STAR_HOURS more adds a star.
 *
 *  The hours come from the same total the profile shows (for now: what this PC
 *  tracked, or the published total if higher). Measuring them on the server is
 *  the next step — nothing here depends on where they come from. */

import { t } from "@/i18n";

/** Liga + Logros in the account menu. Off in releases until they're finished
 *  (days opened are still recorded, so progress isn't lost meanwhile). */
export const LEAGUES_ENABLED = false;

export type LeagueId = "wood" | "stone" | "iron" | "gold" | "diamond" | "netherite";

export interface League {
  id: LeagueId;
  name: string;
  /** Hours to reach each tier, lowest first. One entry = no tiers. */
  tiers: number[];
  /** Main colour of the emblem. */
  color: string;
  /** Lighter colour for the emblem's highlight. */
  light: string;
  /** What reaching it unlocks (not applied yet). */
  rewards: string[];
}

export const LEAGUES: League[] = [
  { id: "wood", name: t("Madera"), tiers: [0], color: "#9a6a3a", light: "#c8955c", rewards: [] },
  { id: "stone", name: t("Piedra"), tiers: [10, 25, 50], color: "#7d8288", light: "#b4b9be", rewards: [t("Marco de avatar de piedra")] },
  { id: "iron", name: t("Hierro"), tiers: [80, 130, 190], color: "#b9bec4", light: "#f2f4f6", rewards: [t("Decoración Alas I"), t("Tema Bosque")] },
  {
    id: "gold",
    name: t("Oro"),
    tiers: [260, 360, 480],
    color: "#e0a91f",
    light: "#ffe27a",
    rewards: [t("Decoración Alas II"), t("Tema Brasa"), t("Color de nombre dorado")],
  },
  {
    id: "diamond",
    name: t("Diamante"),
    tiers: [650, 850, 1100],
    color: "#2fc9c2",
    light: "#a8fff7",
    rewards: [t("Decoración Alas III"), t("Fuego de almas en tu personaje")],
  },
  {
    id: "netherite",
    name: "Netherite",
    tiers: [1500],
    color: "#4d4148",
    light: "#c2adbb",
    rewards: [t("Decoración Alas doradas"), t("Marco animado de Netherite"), t("Una estrella cada 750 h más")],
  },
];

export const NETHERITE_STAR_HOURS = 750;

const ROMAN = ["I", "II", "III"];

export interface LeagueStanding {
  hours: number;
  /** Index into LEAGUES. */
  leagueIndex: number;
  league: League;
  /** Index into league.tiers. */
  tier: number;
  /** Stars past Netherite (0 otherwise). */
  stars: number;
  /** "Hierro II", "Netherite ★2"… */
  label: string;
  /** Next step (tier, league or star) and how far along to it, 0–1. */
  next: { label: string; hours: number } | null;
  progress: number;
  /** Hours where the current step started. */
  stepStart: number;
}

export function tierLabel(league: League, tier: number): string {
  return league.tiers.length > 1 ? `${league.name} ${ROMAN[tier]}` : league.name;
}

function starLabel(stars: number): string {
  return stars > 0 ? `Netherite ★${stars > 1 ? stars : ""}` : "Netherite";
}

/** Every step in order: each tier of each league. */
const STEPS = LEAGUES.flatMap((league, leagueIndex) =>
  league.tiers.map((hours, tier) => ({ leagueIndex, tier, hours, label: tierLabel(league, tier) })),
);

export function leagueStanding(playtimeMs: number): LeagueStanding {
  const hours = Math.max(0, playtimeMs) / 3_600_000;
  let i = 0;
  while (i + 1 < STEPS.length && hours >= STEPS[i + 1].hours) i++;
  const step = STEPS[i];
  const league = LEAGUES[step.leagueIndex];

  if (i === STEPS.length - 1) {
    // Netherite: stars from here on.
    const stars = Math.floor((hours - step.hours) / NETHERITE_STAR_HOURS);
    const stepStart = step.hours + stars * NETHERITE_STAR_HOURS;
    const nextHours = stepStart + NETHERITE_STAR_HOURS;
    return {
      hours,
      leagueIndex: step.leagueIndex,
      league,
      tier: step.tier,
      stars,
      label: starLabel(stars),
      next: { label: `Netherite ★${stars + 1 > 1 ? stars + 1 : ""}`, hours: nextHours },
      progress: (hours - stepStart) / NETHERITE_STAR_HOURS,
      stepStart,
    };
  }

  const next = STEPS[i + 1];
  return {
    hours,
    leagueIndex: step.leagueIndex,
    league,
    tier: step.tier,
    stars: 0,
    label: step.label,
    next: { label: next.label, hours: next.hours },
    progress: (hours - step.hours) / (next.hours - step.hours),
    stepStart: step.hours,
  };
}

/** How full the line between LEAGUES[index] and the one below it is, 0–1:
 *  full once that league is reached, partly while climbing towards it. */
export function connectorFill(standing: LeagueStanding, index: number): number {
  if (index <= 0) return 0;
  if (standing.leagueIndex >= index) return 1;
  if (standing.leagueIndex !== index - 1) return 0;
  const from = LEAGUES[index - 1].tiers[0];
  const to = LEAGUES[index].tiers[0];
  return Math.min(1, Math.max(0, (standing.hours - from) / (to - from)));
}
