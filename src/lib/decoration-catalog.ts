import type { SkinEffect } from "@/components/skin-viewer-animated";

import { t } from "@/i18n";
// The profile cosmetics library. Two independent slots the owner picks from in
// the "Personalizar" dialog; the choice syncs to the public profile so friends
// see it too.
//
//  - avatarDecoration → SkinViewerAnimated's `effect` prop (same ids)
//  - frame            → <ProfileFrame> around the profile card
//  - iconDecoration   → <DecoratedIcon> around the player's head icon

export interface AvatarDecoration {
  id: string;
  label: string;
  description: string;
}

export interface FrameDecoration {
  id: string;
  label: string;
  description: string;
  /** Not available yet: shown with a padlock in Personalizar, can't be picked,
   *  and a saved one is drawn as "none" (toIconDecoration). */
  locked?: boolean;
}

export const AVATAR_DECORATIONS: AvatarDecoration[] = [
  { id: "none", label: t("Sin decoración"), description: t("El personaje sin efectos.") },
  { id: "cherry-petals", label: t("Pétalos de cerezo"), description: t("Pétalos rosas cayendo por detrás.") },
  { id: "fireflies", label: t("Luciérnagas"), description: t("Luciérnagas de noche parpadeando alrededor.") },
  // Overworld
  { id: "pale-garden", label: t("Jardín pálido"), description: t("Hojas de roble pálido cayendo.") },
  { id: "falling-leaves", label: t("Hojas de árbol"), description: t("Hojas verdes cayendo, como bajo cualquier árbol.") },
  { id: "spore-blossom", label: t("Flor de esporas"), description: t("Esporas flotando, como en las cuevas frondosas.") },
  { id: "snowfall", label: t("Nevada"), description: t("Copos de nieve cayendo.") },
  // Nether
  { id: "crimson-spores", label: t("Bosque carmesí"), description: t("Esporas rojas flotando.") },
  { id: "warped-spores", label: t("Bosque distorsionado"), description: t("Esporas turquesa subiendo.") },
  { id: "ash", label: t("Ceniza"), description: t("Ceniza cayendo, como en el valle de almas y los deltas de basalto.") },
  { id: "souls", label: t("Almas"), description: t("Almas escapando hacia arriba, como con velocidad de alma.") },
  // Magia y bloques
  { id: "enchant", label: t("Runas de encantamiento"), description: t("Runas volando hacia ti, como en la mesa de encantamientos.") },
  { id: "portal", label: t("Portal"), description: t("Partículas moradas del portal del Nether y los endermen.") },
  { id: "end-rod", label: t("Vara del End"), description: t("Destellos blancos flotando y parpadeando.") },
  { id: "glow", label: t("Calamar brillante"), description: t("Destellos turquesa brillando en la oscuridad.") },
  { id: "sculk-souls", label: t("Sculk"), description: t("Almas de sculk escapando, como del catalizador.") },
  { id: "notes", label: t("Notas musicales"), description: t("Notas de colores, como las de un bloque musical.") },
  { id: "electric-spark", label: t("Chispas eléctricas"), description: t("Chispazos como los de un pararrayos de cobre.") },
  // Eventos
  { id: "hearts", label: t("Corazones"), description: t("Corazones subiendo, como al criar o domesticar.") },
  { id: "dragon-breath", label: t("Aliento del dragón"), description: t("Nube morada a tus pies.") },
  { id: "campfire", label: t("Hoguera"), description: t("Llamas y humo de hoguera.") },
];

export const FRAME_DECORATIONS: FrameDecoration[] = [
  { id: "none", label: t("Sin marco"), description: t("Borde normal de la tarjeta.") },
  { id: "electric", label: t("Borde eléctrico"), description: t("Ondas de corriente naranja recorriendo el borde.") },
  { id: "traced", label: t("Trazo"), description: t("Una línea verde y naranja que dibuja el borde y se vuelve a borrar.") },
];

export const ICON_DECORATIONS: FrameDecoration[] = [
  { id: "none", label: t("Sin decoración"), description: t("Tu cabeza tal cual.") },
  { id: "traced", label: t("Trazo"), description: t("Una línea verde y naranja que dibuja el borde del icono.") },
  { id: "vines", label: t("Enredadera"), description: t("Una enredadera que crece rodeando tu cabeza."), locked: true },
  { id: "orange-run", label: t("Recorrido"), description: t("Dos trazos naranjas que rellenan el borde desde esquinas opuestas.") },
  { id: "flames", label: t("Fuego"), description: t("Un marco en llamas.") },
  { id: "blue-hud", label: t("Interfaz azul"), description: t("Aros azules de interfaz futurista; tu cabeza se ve redonda dentro."), locked: true },
  { id: "circuit", label: t("Circuito"), description: t("Aros de circuitos alrededor; tu cabeza se ve redonda dentro."), locked: true },
  { id: "orange-ring", label: t("Segmento"), description: t("Un trazo naranja que da la vuelta al icono hasta cerrarlo.") },
  { id: "wings-1", label: t("Alas I"), description: t("Aro dorado con alas y una estrella; tu cabeza se ve redonda dentro."), locked: true },
  { id: "wings-2", label: t("Alas II"), description: t("Aro dorado con alas y dos estrellas; tu cabeza se ve redonda dentro."), locked: true },
  { id: "wings-3", label: t("Alas III"), description: t("Aro dorado con alas y tres estrellas; tu cabeza se ve redonda dentro."), locked: true },
  { id: "gold-stars", label: t("Alas doradas"), description: t("Aro dorado con estrellas; tu cabeza se ve redonda dentro."), locked: true },
];

/** Whether an icon decoration is locked (not available yet). */
export function isIconDecorationLocked(id: string | undefined): boolean {
  return !!id && ICON_DECORATIONS.some((d) => d.id === id && d.locked);
}

/** Narrows a stored id to a known, available icon decoration ("none" otherwise). */
export function toIconDecoration(id: string | undefined): string {
  return id && ICON_DECORATIONS.some((d) => d.id === id && !d.locked) ? id : "none";
}

export function avatarDecorationLabel(id: string | undefined): string {
  return AVATAR_DECORATIONS.find((d) => d.id === id)?.label ?? AVATAR_DECORATIONS[0].label;
}

export function frameLabel(id: string | undefined): string {
  return FRAME_DECORATIONS.find((d) => d.id === id)?.label ?? FRAME_DECORATIONS[0].label;
}

/** Narrows a stored decoration id to SkinViewerAnimated's prop type. */
export function toSkinEffect(id: string | undefined): SkinEffect {
  return id && id !== "none" && AVATAR_DECORATIONS.some((d) => d.id === id) ? (id as SkinEffect) : "none";
}
