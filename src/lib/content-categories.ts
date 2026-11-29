import {
  Aperture,
  Apple,
  BookOpen,
  Blocks,
  Box,
  Bug,
  Camera,
  Castle,
  ClipboardList,
  Cog,
  Coins,
  Compass,
  Feather,
  Flame,
  Globe,
  Layers,
  Rocket,
  ScrollText,
  Map as MapPin,
  Cloud,
  Leaf,
  Trophy,
  Cpu,
  Gamepad2,
  Gauge,
  Ghost,
  GraduationCap,
  Hammer,
  Map as MapIcon,
  Mountain,
  Package,
  Paintbrush,
  Clapperboard,
  CaseSensitive,
  CircuitBoard,
  Palette,
  PawPrint,
  Puzzle,
  Shapes,
  Shield,
  Skull,
  SlidersHorizontal,
  Sofa,
  Sparkles,
  Square,
  Swords,
  Tag,
  TrainFront,
  Users,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { t } from "@/i18n";

/** Modrinth's genre tags (the "categories" header of /tag/category) with a label and an icon.
 *  Labels go through t() when read: the tag names themselves are ids, never shown. */
const CATEGORY_INFO: Record<string, { label: string; icon: LucideIcon }> = {
  // Mods
  adventure: { label: "Aventura", icon: Compass },
  cursed: { label: "Rarezas", icon: Skull },
  decoration: { label: "Decoración y estética", icon: Sofa },
  economy: { label: "Economía", icon: Coins },
  equipment: { label: "Equipamiento", icon: Shield },
  food: { label: "Comida", icon: Apple },
  "game-mechanics": { label: "Mecánicas de juego", icon: Cog },
  library: { label: "Librerías", icon: BookOpen },
  magic: { label: "Magia", icon: Sparkles },
  management: { label: "Gestión", icon: ClipboardList },
  minigame: { label: "Minijuegos", icon: Gamepad2 },
  mobs: { label: "Criaturas", icon: PawPrint },
  optimization: { label: "Optimización", icon: Gauge },
  social: { label: "Social", icon: Users },
  storage: { label: "Almacenamiento", icon: Package },
  technology: { label: "Tecnología", icon: Cpu },
  transportation: { label: "Transporte", icon: TrainFront },
  utility: { label: "Utilidades", icon: Wrench },
  worldgen: { label: "Generación de mundo", icon: Mountain },
  // Shaders
  cartoon: { label: "Caricaturesco", icon: Palette },
  fantasy: { label: "Fantasía", icon: Castle },
  realistic: { label: "Realista", icon: Camera },
  "semi-realistic": { label: "Semirrealista", icon: Aperture },
  "vanilla-like": { label: "Estilo vanilla", icon: Box },
  // Resource packs
  combat: { label: "Combate", icon: Swords },
  modded: { label: "Para mods", icon: Puzzle },
  simplistic: { label: "Simplista", icon: Square },
  themed: { label: "Temático", icon: Paintbrush },
  tweaks: { label: "Retoques", icon: SlidersHorizontal },
  // Modpacks (Modrinth)
  challenging: { label: "Desafiante", icon: Flame },
  "kitchen-sink": { label: "De todo un poco", icon: Layers },
  lightweight: { label: "Ligero", icon: Feather },
  multiplayer: { label: "Multijugador", icon: Users },
  quests: { label: "Misiones", icon: ScrollText },
  // Modpacks (only on CurseForge)
  exploration: { label: "Exploración", icon: Globe },
  scifi: { label: "Ciencia ficción", icon: Rocket },
  skyblock: { label: "Skyblock", icon: Cloud },
  "vanilla-plus": { label: "Vanilla+", icon: Leaf },
  "map-based": { label: "Basado en un mapa", icon: MapPin },
  ftb: { label: "FTB oficial", icon: Trophy },
  // Only on CurseForge (keys "cf-<category id>")
  "cf-4558": { label: "Redstone", icon: CircuitBoard },
  "cf-423": { label: "Mapas e información", icon: MapIcon },
  "cf-10775": { label: "Terror", icon: Ghost },
  "cf-426": { label: "Complementos de mods", icon: Blocks },
  "cf-6821": { label: "Corrección de errores", icon: Bug },
  "cf-5299": { label: "Educación", icon: GraduationCap },
  "cf-4906": { label: "MCreator", icon: Hammer },
  "cf-425": { label: "Miscelánea", icon: Shapes },
  "cf-404": { label: "Animados", icon: Clapperboard },
  "cf-5244": { label: "Fuentes", icon: CaseSensitive },
};

export type SearchContentType = "mods" | "shaderpacks" | "resourcepacks";

/** CurseForge categories that match each Modrinth tag (same meaning), per content type. A tag
 *  missing here only exists on Modrinth; the "cf-<id>" keys only exist on CurseForge. */
const CURSEFORGE_IDS: Record<SearchContentType, Record<string, number[]>> = {
  mods: {
    adventure: [422],
    magic: [419],
    technology: [412],
    storage: [420],
    food: [436],
    worldgen: [406],
    mobs: [411],
    equipment: [434],
    library: [421],
    optimization: [6814],
    utility: [5191],
    transportation: [414],
    management: [435],
    decoration: [424],
    "cf-4558": [4558],
    "cf-423": [423],
    "cf-10775": [10775],
    "cf-426": [426],
    "cf-6821": [6821],
    "cf-5299": [5299],
    "cf-4906": [4906],
    "cf-425": [425],
  },
  shaderpacks: {
    realistic: [6553],
    fantasy: [6554],
    "vanilla-like": [6555],
  },
  resourcepacks: {
    realistic: [400],
    "vanilla-like": [403],
    modded: [4465],
    themed: [399, 401, 402],
    "cf-404": [404],
    "cf-5244": [5244],
  },
};

/** Where to search for a unified category: its Modrinth tag (null = not on Modrinth) and its
 *  CurseForge category ids (empty = not on CurseForge). No category → both sites, unfiltered. */
export function categorySources(type: SearchContentType, key: string | null): { modrinthTag: string | null; curseForgeIds: number[] } {
  if (!key) return { modrinthTag: null, curseForgeIds: [] };
  return { modrinthTag: key.startsWith("cf-") ? null : key, curseForgeIds: CURSEFORGE_IDS[type][key] ?? [] };
}

/** The unified list for a content type: Modrinth's tags plus the categories only CurseForge has. */
export function unifiedCategories(type: SearchContentType, modrinthTags: string[]): string[] {
  const cfOnly = Object.keys(CURSEFORGE_IDS[type]).filter((k) => k.startsWith("cf-"));
  return [...modrinthTags, ...cfOnly];
}

/** CurseForge category names (what a CurseForge project lists) → the unified key, so a project's
 *  tags read the same whichever site it comes from. Subcategories go to their parent's key. */
const CURSEFORGE_NAME_TO_KEY: Record<string, string> = {
  "Adventure and RPG": "adventure",
  Magic: "magic",
  Technology: "technology",
  Processing: "technology",
  Energy: "technology",
  "Energy, Fluid, and Item Transport": "technology",
  Farming: "technology",
  Genetics: "technology",
  Automation: "technology",
  "Player Transport": "transportation",
  Storage: "storage",
  Food: "food",
  "World Gen": "worldgen",
  Biomes: "worldgen",
  "Ores and Resources": "worldgen",
  Structures: "worldgen",
  Dimensions: "worldgen",
  Mobs: "mobs",
  "Armor, Tools, and Weapons": "equipment",
  "API and Library": "library",
  Performance: "optimization",
  "Utility & QoL": "utility",
  "Server Utility": "management",
  Cosmetic: "decoration",
  Redstone: "cf-4558",
  "Map and Information": "cf-423",
  Horror: "cf-10775",
  Addons: "cf-426",
  "Bug Fixes": "cf-6821",
  Education: "cf-5299",
  MCreator: "cf-4906",
  Miscellaneous: "cf-425",
  Realistic: "realistic",
  "Photo Realistic": "realistic",
  Fantasy: "fantasy",
  Vanilla: "vanilla-like",
  Traditional: "vanilla-like",
  "Mod Support": "modded",
  Steampunk: "themed",
  Modern: "themed",
  Medieval: "themed",
  Animated: "cf-404",
  "Font Packs": "cf-5244",
  // Modpacks
  Tech: "technology",
  Quests: "quests",
  Hardcore: "challenging",
  "Small / Light": "lightweight",
  "Extra Large": "kitchen-sink",
  "Combat / PvP": "combat",
  Multiplayer: "multiplayer",
  Exploration: "exploration",
  "Sci-Fi": "scifi",
  "Mini Game": "minigame",
  Skyblock: "skyblock",
  "Vanilla+": "vanilla-plus",
  "Map Based": "map-based",
  "FTB Official Pack": "ftb",
};

/** A project's tags (Modrinth tags or CurseForge names) as unified keys, without repeats. */
export function projectCategoryKeys(tags: string[]): string[] {
  return [...new Set(tags.map((tag) => CURSEFORGE_NAME_TO_KEY[tag] ?? tag))];
}

/** Label in the app's language; a tag we don't know yet shows its name, tidied up. */
export function categoryLabel(tag: string): string {
  const info = CATEGORY_INFO[CURSEFORGE_NAME_TO_KEY[tag] ?? tag];
  if (info) return t(info.label);
  const words = tag.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function categoryIcon(tag: string): LucideIcon {
  return CATEGORY_INFO[CURSEFORGE_NAME_TO_KEY[tag] ?? tag]?.icon ?? Tag;
}

/** Tags sorted by their label in the app's language. */
export function sortCategoriesByLabel(tags: string[], locale?: string): string[] {
  return [...tags].sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b), locale));
}

export interface MergedCategory {
  key: string;
  label: string;
  /** Modrinth tag to filter by; null = only CurseForge has it. */
  modrinth: string | null;
  /** CurseForge category id; null = only Modrinth has it. */
  curseForgeId: number | null;
}

/** Joins both sites' category lists for one project type: a CurseForge category that means the
 *  same as a Modrinth tag (by name, CURSEFORGE_NAME_TO_KEY) becomes one entry with both; the rest
 *  stay as entries of their own site. Sorted by label in the app's language. */
export function mergeSiteCategories(modrinthTags: string[], curseForge: Array<{ id: number; name: string }>, locale?: string): MergedCategory[] {
  const byKey = new Map<string, MergedCategory>();
  for (const tag of modrinthTags) byKey.set(tag, { key: tag, label: categoryLabel(tag), modrinth: tag, curseForgeId: null });
  for (const c of curseForge) {
    const key = CURSEFORGE_NAME_TO_KEY[c.name];
    const twin = key ? byKey.get(key) : undefined;
    if (twin && twin.curseForgeId === null) twin.curseForgeId = c.id;
    else if (!twin) byKey.set(key ?? `cf-${c.id}`, { key: key ?? `cf-${c.id}`, label: categoryLabel(c.name), modrinth: null, curseForgeId: c.id });
  }
  return [...byKey.values()].sort((a, b) => a.label.localeCompare(b.label, locale));
}
