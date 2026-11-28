import { t } from "@/i18n";
const eAPI = (window as any).electronAPI;

export interface MojangSkin {
  id: string;
  state: "ACTIVE" | "INACTIVE";
  url: string;
  variant: "SLIM" | "CLASSIC";
  alias?: string;
}

export interface MojangCape {
  id: string;
  state: "ACTIVE" | "INACTIVE";
  url: string;
  alias?: string;
}

export interface SkinProfile {
  skins: MojangSkin[];
  capes: MojangCape[];
}

export interface LibrarySkin {
  id: string;
  name: string;
  variant: "slim" | "classic";
  addedAt: string;
  fileBase64: string;
  /** Absent (undefined/null) for skins saved before sha1 tracking was added. */
  sha1?: string | null;
}

function requireElectron() {
  if (!eAPI) throw new Error(t("El gestor de skins solo está disponible en la app de escritorio."));
}

/** Current skin/cape state of the signed-in Mojang account. */
export async function getSkinProfile(mcToken: string): Promise<SkinProfile> {
  requireElectron();
  return eAPI.getSkinProfile({ mcToken });
}

/** Uploads and equips a new skin on the real Mojang account. */
export async function changeSkin(
  mcToken: string,
  variant: "slim" | "classic",
  fileBase64: string
): Promise<SkinProfile> {
  requireElectron();
  return eAPI.changeSkin({ mcToken, variant, fileBase64 });
}

/** Activates a cape by id, or pass null to unequip whatever cape is active. */
export async function setCape(mcToken: string, capeId: string | null): Promise<SkinProfile> {
  requireElectron();
  return eAPI.setCape({ mcToken, capeId });
}

/** The local library of saved skins — independent of what's currently equipped. */
export async function listSkinLibrary(): Promise<LibrarySkin[]> {
  requireElectron();
  return eAPI.skinLibraryList();
}

export async function saveToSkinLibrary(
  name: string,
  variant: "slim" | "classic",
  fileBase64: string
): Promise<LibrarySkin> {
  requireElectron();
  return eAPI.skinLibrarySave({ name, variant, fileBase64 });
}

export async function deleteFromSkinLibrary(id: string): Promise<void> {
  requireElectron();
  await eAPI.skinLibraryDelete({ id });
}

/**
 * Fetches a textures.minecraft.net URL through the main process and returns it
 * as a data: URL — textures.minecraft.net sends no CORS headers, so loading it
 * directly into a WebGL texture from here would fail.
 */
export async function fetchTextureAsDataUrl(url: string): Promise<string> {
  requireElectron();
  const { base64 } = await eAPI.fetchTextureB64({ url });
  return `data:image/png;base64,${base64}`;
}

/** A player's skin from main's disk cache (`mc:get-player-skin`): instant when
 *  cached; `refresh` asks Mojang again. `base64` is null for players with the
 *  default skin. Null when there's no copy and Mojang couldn't be reached. */
export interface CachedPlayerSkin {
  skinUrl: string | null;
  variant: "SLIM" | "CLASSIC" | null;
  base64: string | null;
  fetchedAt: number;
}

export async function getCachedPlayerSkin(uuid: string, refresh = false): Promise<CachedPlayerSkin | null> {
  requireElectron();
  return eAPI.getPlayerSkin({ uuid, refresh });
}

/** Reads a File (e.g. from an <input type="file">) as a base64 string. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export interface ResolvedSkin {
  skinUrl: string;
  variant: "SLIM" | "CLASSIC";
}

/** Resolves any player's currently-equipped skin texture URL via Mojang's public
 *  session server — works for any UUID, not just the signed-in account, and (unlike
 *  a third-party mirror) always reflects whatever is equipped right now. */
export async function getSkinUrlForUuid(uuid: string): Promise<ResolvedSkin | null> {
  requireElectron();
  const { skinUrl, variant } = await eAPI.getSkinUrlForUuid({ uuid });
  return skinUrl ? { skinUrl, variant: variant ?? "CLASSIC" } : null;
}

/** Resolves a Minecraft username to its UUID via Mojang's public API. */
export async function getUuidForUsername(username: string): Promise<string | null> {
  requireElectron();
  const { uuid } = await eAPI.getUuidForUsername({ username });
  return uuid ?? null;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(t("No se pudo decodificar la textura de skin.")));
    img.src = src;
  });
}

/** Crops the face plus its hat-layer overlay out of a full skin texture and
 *  returns a square PNG data URL — the standard "player head" avatar render,
 *  done locally instead of depending on a third-party mirror to do it for us. */
export async function renderHeadIcon(skinDataUrl: string, size = 64): Promise<string> {
  const img = await loadImageElement(skinDataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(t("Canvas 2D no disponible."));
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 8, 8, 8, 8, 0, 0, size, size);
  ctx.drawImage(img, 40, 8, 8, 8, 0, 0, size, size);
  return canvas.toDataURL("image/png");
}

const bodyIconCache = new Map<string, Promise<string>>();
let bodyIconQueue: Promise<unknown> = Promise.resolve();

/** A small full-body figure of a skin (slightly turned, standing), rendered once
 *  with skinview3d on an offscreen canvas and returned as a PNG data URL.
 *  Renders run one at a time and the viewer is disposed right after, so a grid of
 *  saved skins never holds more than one WebGL context. Cached per skin+variant. */
export function renderBodyIcon(
  skinDataUrl: string,
  variant: "slim" | "classic" | "auto-detect" = "auto-detect",
  width = 72,
  height = 108
): Promise<string> {
  const key = `${variant}|${width}x${height}|${skinDataUrl}`;
  let p = bodyIconCache.get(key);
  if (!p) {
    p = bodyIconQueue.then(async () => {
      const { SkinViewer } = await import("skinview3d");
      // Double resolution for crisp edges when the img is shown at 1x.
      const canvas = document.createElement("canvas");
      const viewer = new SkinViewer({
        canvas,
        width: width * 2,
        height: height * 2,
        preserveDrawingBuffer: true,
        renderPaused: true,
      });
      try {
        // skinview3d calls the non-slim model "default" where the app says "classic".
        await viewer.loadSkin(skinDataUrl, { model: variant === "classic" ? "default" : variant });
        viewer.animation = null;
        viewer.autoRotate = false;
        viewer.zoom = 0.95;
        viewer.playerObject.rotation.y = 0.5;
        viewer.render();
        return canvas.toDataURL("image/png");
      } finally {
        viewer.dispose();
      }
    });
    bodyIconQueue = p.catch(() => {});
    p.catch(() => bodyIconCache.delete(key));
    bodyIconCache.set(key, p);
  }
  return p;
}

/** Crops the outer (back-facing, the one with the design) 10×16 face out of a
 *  cape texture. Cape textures are 64×32 or an HD multiple of it, so the crop
 *  is scaled by width/64; `scale` is output pixels per texture pixel. */
export async function renderCapeIcon(capeDataUrl: string, scale = 5): Promise<string> {
  const img = await loadImageElement(capeDataUrl);
  const k = img.width / 64;
  const canvas = document.createElement("canvas");
  canvas.width = 10 * scale;
  canvas.height = 16 * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(t("Canvas 2D no disponible."));
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 1 * k, 1 * k, 10 * k, 16 * k, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}
