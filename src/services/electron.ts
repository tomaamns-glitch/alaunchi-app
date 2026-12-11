import { toast } from "@/lib/toast";
import type { SnapshotManifest } from "./github";

import { t } from "@/i18n";
const eAPI = (window as any).electronAPI;
export const isElectron = !!eAPI;

export interface LaunchOptions {
  modpackId: string;
  mcVersion: string;
  loaderType: string;
  authToken: string;
  username: string;
  uuid: string;
  xuid: string;
  clientId: string;
  /** Instance name shown in the Discord presence. */
  displayName?: string;
  /** Instance picture (https only) — icon and accent color of the in-game overlay. */
  imageUrl?: string;
  /** Online instances: their group chat room (group-chat.ts groupKeyFor) —
   *  the overlay shows that chat and the instance's Participantes. */
  groupKey?: string;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Which optional groups (manifest.optionalGroups) a player chose on first
 *  install. `all` = "experiencia completa", including groups added later. */
export interface OptionalGroupChoice {
  all: boolean;
  selected: string[];
  /** Selectable groups: groupId → the option picked (exactly one each). */
  options: Record<string, string>;
}

export async function installSnapshot(
  modpackId: string,
  manifest: SnapshotManifest,
  baseUrl: string,
  modpack?: Record<string, any>,
  token?: string,
  /** Only on first install; later updates reuse the saved choice. */
  optionalGroupChoice?: OptionalGroupChoice
): Promise<{ totalFiles: number }> {
  if (isElectron) {
    return eAPI.installSnapshot({ modpackId, manifest, baseUrl, modpack, token, optionalGroupChoice });
  }
  await delay(500);
  return { totalFiles: manifest.files.length };
}

/**
 * An `install-progress` / `launch-status` event: which phase is running (main's
 * createPhaseProgress). `stage` "done" (install), "launched" and "error"
 * (launch) close the operation. `progress` (0..100) is only sent by the older
 * instance flows (mc:install-modpack, mc:sync-modpack…) without phases.
 */
export interface InstanceProgressEvent {
  modpackId: string;
  stage: string;
  /** "Descargando Minecraft 1.20.1", "Instalando Forge"… */
  label?: string;
  /** 0..1 of the current phase, null when it has no real measure. */
  phaseProgress?: number | null;
  /** 0..1 of the whole operation; never goes backwards. */
  overallProgress?: number;
  progress?: number;
  message?: string;
}

export function onInstallProgress(callback: (e: InstanceProgressEvent) => void): () => void {
  if (!isElectron || !eAPI.onInstallProgress) return () => {};
  return eAPI.onInstallProgress(callback);
}

export function onLaunchStatus(callback: (e: InstanceProgressEvent) => void): () => void {
  if (!isElectron || !eAPI.onLaunchStatus) return () => {};
  return eAPI.onLaunchStatus(callback);
}

export async function launchMinecraft(opts: LaunchOptions): Promise<void> {
  if (isElectron) {
    return eAPI.launchMinecraft(opts);
  }
  await delay(1500);
}

export async function checkForUpdates(
  _modpackId: string,
  latestVersion: string,
  installedVersion?: string
): Promise<boolean> {
  return latestVersion !== installedVersion;
}

export async function readSettings(): Promise<Record<string, any>> {
  if (isElectron) return eAPI.readSettings();
  return {};
}

export async function writeSettings(settings: Record<string, any>): Promise<void> {
  if (isElectron) await eAPI.writeSettings(settings);
}

/** The app's language as main has it (settings.json `language`). The renderer
 *  normally reads it through src/i18n (getLanguage), which takes it straight
 *  from the preload — not from here, to keep i18n free of this module. */
export function getAppLanguage(): "es" | "en" | "ja" {
  return eAPI?.language === "en" || eAPI?.language === "ja" ? eAPI.language : "es";
}

/** Saves the language; main's own texts (tray, dialogs…) switch right away.
 *  Use src/i18n setLanguage, which also reloads the window. */
export async function setAppLanguage(lang: "es" | "en" | "ja"): Promise<void> {
  if (isElectron) await eAPI.setLanguage(lang);
}

export const DEFAULT_OVERLAY_SHORTCUT = "F10";

export interface OverlayState {
  mode: "hidden" | "toast" | "panel";
  shortcut: string;
  shortcutActive: boolean;
  /** Panel open without the focus because the game is fullscreen (it would
   *  minimize otherwise); focusTaken = the player clicked to type anyway. */
  passive: boolean;
  focusTaken: boolean;
  /** null = the "ALaunchi está activo" notice. */
  toast:
    | { kind: "message"; uuid: string; chat: string; title: string; body: string }
    | { kind: "screenshot"; fileName: string; thumbnailDataUrl: string | null }
    | null;
  toastMs: number;
  /** Newest F2 screenshot of this game session (screenshots/ of the instance). */
  screenshot: {
    modpackId: string;
    fileName: string;
    size: number;
    sha1: string;
    thumbnailDataUrl: string | null;
    takenAt: number;
  } | null;
  contentLocked: boolean;
  instance: {
    modpackId: string;
    name: string;
    mcVersion: string | null;
    loaderType: string | null;
    imageUrl: string | null;
    /** Set only for online instances. */
    groupKey: string | null;
  } | null;
}

/** Whether an Electron accelerator is valid and not already taken by another app. */
export async function checkOverlayShortcut(accelerator: string): Promise<{ ok: boolean; reason?: "invalid" | "taken" }> {
  if (!isElectron) return { ok: false, reason: "invalid" };
  return eAPI.checkOverlayShortcut(accelerator);
}

export async function getDataDir(): Promise<{ dataDir: string; isCustom: boolean } | null> {
  if (!isElectron) return null;
  return eAPI.getDataDir();
}

export async function chooseDataDir(): Promise<{ canceled: boolean; path?: string; restartRequired?: boolean }> {
  if (!isElectron) return { canceled: true };
  return eAPI.chooseDataDir();
}

export async function openDataDir(): Promise<void> {
  if (isElectron) await eAPI.openDataDir();
}

export interface InstanceFile {
  path: string;
  size: number;
  sha1: string | null;
}

/** Lists actual files under mods/shaderpacks/resourcepacks in an installed instance. */
export async function listInstanceFiles(modpackId: string): Promise<InstanceFile[]> {
  if (!isElectron) return [];
  return eAPI.listInstanceFiles({ modpackId });
}

/** CurseForge fingerprints (murmur2) of content files, by path. Disabled mods
 *  go by their enabled name. Missing/unreadable files are left out. */
export async function curseForgeFingerprints(modpackId: string, paths: string[]): Promise<Record<string, number>> {
  if (!isElectron || paths.length === 0) return {};
  return eAPI.curseForgeFingerprints({ modpackId, paths });
}

/** CurseForge fingerprints of objects already in a modpack's release (by sha256), for
 *  carried-forward publish entries that predate the CurseForge gate. Throws if a
 *  published object can't be read; `missing` = not in the release at all. */
export async function curseForgeFingerprintObjects(args: {
  owner: string;
  repo: string;
  tag: string;
  token: string;
  hashes: string[];
}): Promise<{ fingerprints: Record<string, number>; missing: string[] }> {
  if (!isElectron) throw new Error(t("Publicar solo funciona en la app de escritorio."));
  return eAPI.curseForgeFingerprintObjects(args);
}

export async function deleteInstanceFile(modpackId: string, path: string): Promise<void> {
  if (isElectron) await eAPI.deleteInstanceFile({ modpackId, path });
}

/** Disabled mods live on disk as "<name>.jar.disabled" (see mc:set-mod-enabled). */
export const DISABLED_SUFFIX = ".disabled";

/** Turns a mod on or off. `path` is always the enabled name ("mods/foo.jar"). */
export async function setModEnabled(modpackId: string, path: string, enabled: boolean): Promise<void> {
  if (isElectron) await eAPI.setModEnabled({ modpackId, path, enabled });
}

export async function updateInstanceFile(
  modpackId: string,
  oldPath: string,
  newPath: string,
  url: string,
  sha1?: string
): Promise<{ newPath: string }> {
  if (!isElectron) return { newPath };
  return eAPI.updateInstanceFile({ modpackId, oldPath, newPath, url, sha1 });
}

/** Downloads a brand-new file into the instance (no existing file to replace). */
/** Renames an emote or schematic (extension kept). Returns the new relative path. */
export async function renameInstanceFile(modpackId: string, path: string, newName: string): Promise<string> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  try {
    return (await eAPI.renameInstanceFile({ modpackId, path, newName })).path;
  } catch (e: any) {
    throw new Error(e?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") || t("No se pudo renombrar."));
  }
}

/** What a download with `dedupe` found instead of writing the file. */
export interface InstanceDownloadResult {
  /** Not written: "same-file" = those exact bytes are already in the folder;
   *  "same-mod" = a jar there already declares the same mod id (the other site's
   *  copy, another version…). */
  skipped?: "same-file" | "same-mod";
  /** The file that was already there (relative to the instance). */
  existingPath?: string;
  modIds?: string[];
}

/**
 * Downloads a brand-new file into the instance. With `dedupe` (for content: mods,
 * shaders, resource packs) main drops it when the folder already has it — same bytes
 * under any name, or for mods a jar declaring the same mod id — and says so.
 */
export async function downloadInstanceFile(
  modpackId: string,
  path: string,
  url: string,
  sha1?: string,
  opts: { dedupe?: boolean } = {}
): Promise<InstanceDownloadResult> {
  if (!isElectron) return {};
  const r = await eAPI.downloadInstanceFile({ modpackId, path, url, sha1, dedupe: !!opts.dedupe });
  return r?.skipped ? { skipped: r.skipped, existingPath: r.existingPath, modIds: r.modIds } : {};
}

/** Top-level mod ids every jar of an instance declares (on or off), by its path on disk. */
export async function getModJarIds(modpackId: string): Promise<Record<string, string[]>> {
  if (!isElectron) return {};
  try {
    return (await eAPI.getModJarIds({ modpackId })) ?? {};
  } catch {
    return {};
  }
}

/** Adds a server to an instance's Multijugador list (its servers.dat).
 *  `added: false` = that address was already in the list. Throws if the
 *  instance is open — Minecraft would overwrite the file when closing. */
export async function addServerToInstance(modpackId: string, name: string, ip: string): Promise<{ added: boolean }> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  return eAPI.addServerToInstance({ modpackId, name, ip });
}

export interface ServerStatus {
  online: boolean;
  /** PNG data URL, null if the server has no icon (or didn't answer). */
  favicon: string | null;
  players: { online: number; max: number } | null;
  version: string | null;
}

/** Server List Ping (same as Minecraft's Multijugador list), from main. */
export async function pingServer(address: string): Promise<ServerStatus> {
  if (!isElectron || !eAPI.pingServer) return { online: false, favicon: null, players: null, version: null };
  return eAPI.pingServer({ address });
}

/** Reads a file already inside an instance as base64 — used to upload the
 *  sender's own copy when sharing content in chat. */
export async function readInstanceFile(modpackId: string, path: string): Promise<string> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  const { base64 } = await eAPI.readInstanceFile({ modpackId, path });
  return base64;
}

/** Downloads a mod/shader/resource pack from an allowed CDN (Modrinth, CurseForge,
 *  Firebase Storage) through the main process — CurseForge's CDN has no CORS. */
export async function fetchContentBytes(url: string, sha1?: string | null): Promise<Uint8Array> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  return eAPI.fetchContentBytes({ url, sha1: sha1 || undefined });
}

/** Opens an installed instance's folder in the OS file explorer. */
export async function openInstanceFolder(modpackId: string): Promise<void> {
  if (isElectron) await eAPI.openInstanceFolder({ modpackId });
}

export interface CreateInstanceInput {
  name: string;
  loaderType: "vanilla" | "forge" | "neoforge" | "fabric";
  minecraftVersion: string;
  loaderVersion?: string;
  iconDataUrl?: string;
  bannerDataUrl?: string;
}

/** Creates a brand-new local instance (not backed by any GitHub catalog) and
 *  writes its alaunchi-meta.json — mirrors the shape mc:get-installed-modpacks reads. */
export async function createInstance(input: CreateInstanceInput): Promise<Record<string, any>> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  const meta = await eAPI.createInstance(input);
  prepareInstanceInBackground(meta);
  return meta;
}

// ─── Preparar una instancia nueva ───────────────────────────────────────────
// A new instance downloads what its first launch needs (Minecraft, libraries,
// assets, the modloader, Java) right away, in the background, so "Jugar" is
// instant. Its progress shows on the instance like any launch (the chip). One at
// a time: instances of the same Minecraft version share those files, and two
// downloads of the same file at once would trample each other.
let prepareQueue: Promise<unknown> = Promise.resolve();

/** Queues the download of everything `meta`'s instance needs to open. Never throws. */
export function prepareInstanceInBackground(
  meta: { id?: string; name?: string; minecraftVersion?: string; loaderType?: string } | null | undefined
): void {
  if (!isElectron || !meta?.id || !meta.minecraftVersion) return;
  const opts = {
    modpackId: meta.id,
    mcVersion: meta.minecraftVersion,
    loaderType: meta.loaderType || "vanilla",
    prepareOnly: true,
  };
  prepareQueue = prepareQueue
    .then(() => eAPI.launchMinecraft(opts))
    .catch((e: any) => {
      // Nothing is lost: the first "Jugar" downloads what's missing and retries.
      const why = String(e?.message || "").replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
      toast.error(t("No se pudo preparar {value} (se reintentará al jugar).", { value: meta.name || t("la instancia") }), { description: why || undefined });
    });
}

/** Copies a private instance (all its files) under a new name. Returns the new meta. */
export async function duplicateInstance(id: string, name: string, markAsCopy: boolean): Promise<Record<string, any>> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  try {
    return await eAPI.duplicateInstance({ id, name, markAsCopy });
  } catch (e: any) {
    throw new Error(e?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") || t("No se pudo duplicar la instancia."));
  }
}

/** Removes a locally-created instance. Refuses (in main.js) if the instance
 *  isn't source:"custom", so this can never touch a GitHub pack. With
 *  `keepFiles`, only the alaunchi-meta.json marker is removed — the instance
 *  stops appearing anywhere in the app but its folder (mods, saves, config)
 *  stays on disk untouched; without it, the whole folder is deleted. */
export async function deleteInstance(id: string, keepFiles?: boolean): Promise<void> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  await eAPI.deleteInstance({ id, keepFiles });
}

export interface MinecraftVersionEntry {
  id: string;
  releaseTime: string;
}

/** Every released Minecraft version (no snapshots/betas), newest first. */
export async function listMinecraftVersions(): Promise<MinecraftVersionEntry[]> {
  if (!isElectron) return [];
  return eAPI.listMinecraftVersions();
}

export interface ForgeVersionEntry {
  version: string;
  recommended: boolean;
  latest: boolean;
}

/** Every Forge build for a given MC version, newest first — no stable/beta split
 *  exists in Forge's own metadata, so nothing is filtered out. */
export async function listForgeVersions(minecraftVersion: string): Promise<ForgeVersionEntry[]> {
  if (!isElectron) return [];
  return eAPI.listForgeVersions({ minecraftVersion });
}

/** Every NeoForge build for a given MC version, newest first. */
export async function listNeoforgeVersions(minecraftVersion: string): Promise<{ version: string }[]> {
  if (!isElectron) return [];
  return eAPI.listNeoforgeVersions({ minecraftVersion });
}

export interface FabricVersionEntry {
  version: string;
  stable: boolean;
}

/** Every Fabric loader build for a given MC version, newest first, with a real stable flag. */
export async function listFabricVersions(minecraftVersion: string): Promise<FabricVersionEntry[]> {
  if (!isElectron) return [];
  return eAPI.listFabricVersions({ minecraftVersion });
}

export type ContentCategory = "mods" | "shaderpacks" | "resourcepacks" | "emotes" | "schematics";
export interface ContentClassification {
  category: ContentCategory;
  /** Only set when category === "schematics" — which of the two destination folders. */
  schematicRoot?: "litematica" | "worldedit";
}

/** Identifies a dropped file's content type (by extension, and for .zip by
 *  content) and its sha1 — classification only, doesn't write anything. */
export async function classifyDroppedFile(
  fileBase64: string,
  fileName: string
): Promise<{ classification: ContentClassification | null; sha1: string }> {
  if (!isElectron) return { classification: null, sha1: "" };
  return eAPI.classifyDroppedFile({ fileBase64, fileName });
}

/** Writes a dropped file's raw bytes into an instance. */
export async function writeInstanceFile(
  modpackId: string,
  targetPath: string,
  source: { fileBase64: string }
): Promise<void> {
  if (!isElectron) return;
  await eAPI.writeInstanceFile({ modpackId, targetPath, ...source });
}

export interface EmoteFile {
  fileName: string;
  displayName: string;
  /** Base64 PNG thumbnail extracted from the .emotecraft file, if it embeds one. */
  thumbnailBase64: string | null;
  sha1: string | null;
}

/** Lists the Emotecraft (.emotecraft) files in an installed instance's emotes/ folder. */
export async function listEmotes(modpackId: string): Promise<EmoteFile[]> {
  if (!isElectron) return [];
  return eAPI.listEmotes({ modpackId });
}

export interface SchematicFile {
  path: string;
  size: number;
  source: "litematica" | "worldedit";
  sha1: string | null;
}

/** Recursively lists .litematic/.schem/.schematic/.nbt files under an installed
 *  instance's schematics/ and config/worldedit/schematics/ folders. */
export async function listSchematics(modpackId: string): Promise<SchematicFile[]> {
  if (!isElectron) return [];
  return eAPI.listSchematics({ modpackId });
}

export interface ScreenshotFile {
  fileName: string;
  size: number;
  sha1: string | null;
  /** Small resized preview data URL — the lightbox fetches full-res bytes on
   *  demand via readInstanceFile instead of loading every screenshot upfront. */
  thumbnailDataUrl: string | null;
}

/** Lists the vanilla F2 screenshots (screenshots/*.png) in an installed instance. */
export async function listScreenshots(modpackId: string): Promise<ScreenshotFile[]> {
  if (!isElectron) return [];
  return eAPI.listScreenshots({ modpackId });
}

export interface SchematicAssetsBundle {
  /** "minecraft:<block>" -> blockstates JSON */
  blockstates: Record<string, unknown>;
  /** "minecraft:block/<model>" -> block model JSON */
  models: Record<string, unknown>;
  /** "minecraft:block/<texture>" -> base64 PNG */
  textures: Record<string, string>;
}

/** Extracts (and disk-caches, per MC version) the blockstates/models/textures the
 *  schematic viewer needs from that version's vanilla client jar. First call for a
 *  given version may download the jar and take a while — see onSchematicAssetsProgress. */
export async function getSchematicAssets(mcVersion: string): Promise<SchematicAssetsBundle> {
  if (!isElectron) return { blockstates: {}, models: {}, textures: {} };
  return eAPI.getSchematicAssets({ mcVersion });
}

/** Blockstates/models/textures of modded blocks (ids "ns:name"), read from the
 *  jars in the instance's mods/ folder. Same shape as the vanilla bundle; empty
 *  for blocks no installed mod provides. */
export async function getSchematicModAssets(modpackId: string, blocks: string[]): Promise<SchematicAssetsBundle> {
  if (!isElectron || blocks.length === 0) return { blockstates: {}, models: {}, textures: {} };
  return eAPI.getSchematicModAssets({ modpackId, blocks });
}

export interface SchematicAssetsProgress {
  mcVersion: string;
  stage: "downloading_client" | "extracting" | "ready";
  progress: number;
}

/** The 12 frames of Minecraft's falling cherry-petal particle as base64 PNG data
 *  URLs, read from a cached >=1.20 client jar. `null` when no such jar exists yet
 *  (or outside Electron) — callers should have their own petal fallback. */
export async function getCherryPetalFrames(): Promise<string[] | null> {
  if (!isElectron) return null;
  try {
    return (await eAPI.getCherryPetalFrames()) ?? null;
  } catch {
    return null;
  }
}

/** Any vanilla particle's frames (PNG data URLs, in the order the game plays
 *  them), read from the newest cached client jar that has that particle.
 *  `null` when none does (or outside Electron / before an app restart picks up
 *  the handler) — callers draw their own fallback. */
/** The vanilla elytra texture (data URL) from a cached client jar, null if none. */
export async function getElytraTexture(): Promise<string | null> {
  if (!isElectron || !eAPI.getElytraTexture) return null;
  try {
    return (await eAPI.getElytraTexture()) ?? null;
  } catch {
    return null;
  }
}

export async function getParticleFrames(particleId: string): Promise<string[] | null> {
  if (!isElectron || !eAPI.getParticleFrames) return null;
  try {
    return (await eAPI.getParticleFrames(particleId)) ?? null;
  } catch {
    return null;
  }
}

export interface LoaderIcons {
  minecraft: string | null;
  fabric: string | null;
  forge: string | null;
  neoforge: string | null;
}

/** Loader / Minecraft marks as base64 PNG data URLs, extracted from the loader
 *  jars the launcher already downloaded. Any entry is `null` if that loader's
 *  jar hasn't been fetched yet — the caller keeps its drawn glyph for those. */
export async function getLoaderIcons(): Promise<LoaderIcons> {
  const empty: LoaderIcons = { minecraft: null, fabric: null, forge: null, neoforge: null };
  if (!isElectron) return empty;
  try {
    return { ...empty, ...((await eAPI.getLoaderIcons()) ?? {}) };
  } catch {
    return empty;
  }
}

export function onSchematicAssetsProgress(callback: (data: SchematicAssetsProgress) => void): () => void {
  if (!isElectron) return () => {};
  return eAPI.onSchematicAssetsProgress(callback);
}

/** Deletes any "xray"-named file from an installed instance's content folders.
 *  Returns the relative paths actually removed, for a toast. */
export async function purgeXrayFiles(modpackId: string): Promise<string[]> {
  if (!isElectron) return [];
  const result = await eAPI.purgeXrayFiles({ modpackId });
  return result?.deletedFiles ?? [];
}

/** Bloqueo de contenido: the complete set of locked, installed instances. Main
 *  watches their content folders and removes anything the modpack doesn't ship
 *  (now, on every change, and before launching). Returns what it removed now. */
export async function setContentLocks(modpackIds: string[]): Promise<Record<string, string[]>> {
  if (!isElectron) return {};
  return (await eAPI.setContentLocks({ modpackIds })) ?? {};
}

export function onContentLockPurged(callback: (data: { modpackId: string; deleted: string[] }) => void): () => void {
  if (!isElectron) return () => {};
  return eAPI.onContentLockPurged(callback);
}

/** Raw per-instance metadata (installed version, playtime, etc.), keyed by modpack id. */
export async function getInstalledModpacksMeta(): Promise<Record<string, any>> {
  if (!isElectron) return {};
  return eAPI.getInstalledModpacks();
}

/** A new ALaunchi version downloaded in the background while the launcher
 *  was open (electron-updater), ready to install. */
export interface AppUpdateState {
  ready: boolean;
  version: string | null;
}

export async function getAppUpdateState(): Promise<AppUpdateState> {
  if (!isElectron) return { ready: false, version: null };
  return eAPI.getAppUpdateState();
}

export function onAppUpdateReady(callback: (info: { version: string | null }) => void): () => void {
  if (!isElectron) return () => {};
  return eAPI.onAppUpdateReady(callback);
}

/** Closes the launcher, runs the installer and reopens it. Refused (with the
 *  reason) while Minecraft or a modpack install is running. */
export async function installAppUpdate(): Promise<{ ok: boolean; reason?: string }> {
  if (!isElectron) return { ok: false, reason: t("Solo en la app de escritorio.") };
  return eAPI.installAppUpdate();
}

/** Brings the window back to the front — used when a background presence
 *  notification is clicked while the app is hidden in the tray. */
export function focusWindow(): void {
  if (isElectron) eAPI.focusWindow();
}

export async function getAppVersion(): Promise<string> {
  if (!isElectron) return "";
  return eAPI.getAppVersion();
}

let cachedAppIconDataUrl: string | null | undefined;

/** The app icon as a data: URL — for contexts like native OS notifications that
 *  need a real image source, unlike the app's own UI which just points <img> at
 *  /logo.png directly. Cached after the first call (the icon file never changes
 *  mid-session). */
export async function getAppIconDataUrl(): Promise<string | null> {
  if (!isElectron) return null;
  if (cachedAppIconDataUrl === undefined) cachedAppIconDataUrl = await eAPI.getAppIconDataUrl();
  return cachedAppIconDataUrl ?? null;
}

/** Errors caught in the main process (it has no GitHub token, so it can't report them itself). */
export function onAppError(callback: (data: { context: string; message: string; stack: string | null }) => void): () => void {
  if (!isElectron) return () => {};
  return eAPI.onAppError(callback);
}

/** Fired once, right as the main window shows, when this launch is the silent
 *  auto-update's relaunch into the now-updated app — see main.js's
 *  UPDATE_READY_FLAG. Never fires on a normal cold start. */
export function onUpdateInstalled(callback: () => void): () => void {
  if (!isElectron) return () => {};
  return eAPI.onUpdateInstalled(callback);
}

/** The app finished its startup (Microsoft session checked, Firebase signed
 *  in): main closes the startup splash and shows the window. Until then the
 *  splash stays up, so the renderer's own loading screen isn't seen. */
export function notifyAppReady(): void {
  if (!isElectron) return;
  eAPI.notifyAppReady?.();
}

/** Fired every time the launcher window is closed to the tray (the custom
 *  titlebar's X, or Alt+F4) — see main.js's "close" handler. The renderer's
 *  cue to refresh "última conexión" for the chat header. */
export function onClosedToTray(callback: () => void): () => void {
  if (!isElectron) return () => {};
  return eAPI.onClosedToTray(callback);
}

/** Fired when the playtime watcher in the main process detects a tracked Minecraft
 *  process has exited — the renderer's cue to mark itself offline in presence. */
export function onPlaytimeSessionEnded(callback: (data: { modpackId: string; totalPlaytimeMs: number; sessionMs?: number; accountUuid?: string | null }) => void): () => void {
  if (!isElectron) return () => {};
  return eAPI.onPlaytimeSessionEnded(callback);
}

// ─── Diagnóstico de crasheos (electron/crash-diagnosis.js) ─────────────────

/** alaunchi-meta.json#crashStats, sent with "instance:crashed" at the end of a session that crashed. */
export interface InstanceCrashEvent {
  modpackId: string;
  name: string;
  /** Crashes in a row (a clean exit resets it). */
  consecutive: number;
  /** When this run of crashes began — identifies the streak. */
  streakStartedAt: number;
  lastCrashAt: number;
  lastReason: string;
  lastDescription: string | null;
  total: number;
}

export type CrashFix =
  | { kind: "repair-files"; label: string }
  | { kind: "disable-mods"; label: string; paths: string[] }
  | { kind: "delete-cache-files"; label: string; paths: string[] }
  | { kind: "reset-loader"; label: string; loaderType: string; paths?: string[] }
  | { kind: "clear-fabric-cache"; label: string }
  | { kind: "reset-config"; label: string; path: string }
  | { kind: "set-ram"; label: string; mb: number }
  | { kind: "reinstall-java"; label: string; major: number }
  | { kind: "disable-shaders"; label: string }
  | { kind: "update-loader"; label: string; loaderType: string; mcVersion: string; minVersion: string | null }
  | { kind: "set-toml-option"; label: string; path: string; key: string; value: boolean }
  | { kind: "restore-level-dat"; label: string; world: string }
  /** Diagnosis sends modId/slug; the renderer resolves the Modrinth file (url/filename/sha1) before applying. */
  | {
      kind: "install-mod";
      label: string;
      modId: string;
      name: string;
      slug: string;
      mcVersion: string;
      loader: string;
      url?: string;
      filename?: string;
      sha1?: string;
    };

export interface CrashFinding {
  key: string;
  /** critical = seguro que rompe el juego · likely / possible = sospecha · info */
  severity: "critical" | "likely" | "possible" | "info";
  category: "files" | "mods" | "memory" | "java" | "loader" | "config" | "graphics" | "world" | "system" | "other";
  title: string;
  detail: string;
  fix: CrashFix | null;
  /** A second way out (e.g. fix = install the missing library, altFix = turn off the mod that needs it). */
  altFix?: CrashFix | null;
  /** A missing dependency: what to look for on Modrinth. */
  searchQuery?: string;
}

export interface CrashDiagnosis {
  findings: CrashFinding[];
  /** Crash reports in a row (newest first) with the same description. */
  repeats?: number;
  lastCrashAt: number | null;
  crashReport: string | null;
  /** The crash report's "Description:" line. */
  description: string | null;
  /** A piece of the error, without tokens or the user's folder name. */
  excerpt: string;
  modsScanned: number;
}

export async function diagnoseCrash(opts: {
  modpackId: string;
  /** The instance comes from a creator's repo we can reinstall files from. */
  canRepairFromSource: boolean;
  mcVersion?: string;
  loaderType?: string;
}): Promise<CrashDiagnosis> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  return eAPI.diagnoseCrash(opts);
}

/** Every fix except "repair-files", which reinstalls through the snapshot flow in the renderer. */
export interface DeclaredModDeps {
  /** Mod ids the jar can't start without. */
  required: string[];
  /** Mod ids it only recommends/suggests (Fabric) or marks optional (Forge/NeoForge). */
  optional: string[];
}

/** What each mod jar declares about its dependencies; null for a jar without metadata. */
export async function getDeclaredModDeps(modpackId: string, paths: string[]): Promise<Record<string, DeclaredModDeps | null>> {
  if (!isElectron || paths.length === 0) return {};
  return eAPI.getDeclaredModDeps({ modpackId, paths }).catch(() => ({}));
}

export async function applyCrashFix(modpackId: string, fix: CrashFix): Promise<{ success: boolean; done?: number }> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  return eAPI.applyCrashFix({ modpackId, fix });
}

export function onCrashDiagnoseProgress(callback: (p: { modpackId: string; label: string; progress: number }) => void): () => void {
  if (!isElectron || !eAPI.onCrashDiagnoseProgress) return () => {};
  return eAPI.onCrashDiagnoseProgress(callback);
}

export function onInstanceCrashed(callback: (e: InstanceCrashEvent) => void): () => void {
  if (!isElectron || !eAPI.onInstanceCrashed) return () => {};
  return eAPI.onInstanceCrashed(callback);
}

// ─── Importar desde CurseForge ─────────────────────────────────────────────

export interface CurseForgeInstance {
  /** Folder name inside CurseForge's Instances/ — the import key. */
  folder: string;
  name: string;
  minecraftVersion: string;
  loaderType: "forge" | "fabric" | "neoforge" | "vanilla" | "quilt" | "unknown";
  loaderVersion: string | null;
  addonCount: number;
  fromModpack: boolean;
  lastPlayed: number | null;
  iconDataUrl: string | null;
  /** Why it can't be imported (Quilt, unknown loader…), null if it can. */
  unsupported: string | null;
  alreadyImported: boolean;
}

export interface CurseForgeScan {
  instancesDir: string;
  found: boolean;
  instances: CurseForgeInstance[];
}

export interface CurseForgeImportProgress {
  folder: string;
  done: number;
  total: number;
  files?: number;
  current?: string;
}

export async function scanCurseForge(): Promise<CurseForgeScan> {
  if (!isElectron) return { instancesDir: "", found: false, instances: [] };
  return eAPI.scanCurseForge();
}

export async function chooseCurseForgeFolder(): Promise<{ canceled: boolean; instancesDir?: string }> {
  if (!isElectron) return { canceled: true };
  return eAPI.chooseCurseForgeFolder();
}

export async function importCurseForgeInstance(folder: string): Promise<{ id: string; name: string }> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  const meta = await eAPI.importCurseForgeInstance({ folder });
  prepareInstanceInBackground(meta);
  return meta;
}

export function onCurseForgeImportProgress(callback: (p: CurseForgeImportProgress) => void): () => void {
  if (!isElectron || !eAPI.onCurseForgeImportProgress) return () => {};
  return eAPI.onCurseForgeImportProgress(callback);
}

// ─── Modpacks públicos de Modrinth ─────────────────────────────────────────

export interface ModrinthInstallProgress {
  versionId: string;
  stage: "pack" | "files" | "overrides";
  done: number;
  total: number;
  current?: string;
}

export async function installModrinthModpack(args: {
  url: string;
  sha1: string;
  name: string;
  iconDataUrl?: string;
  /** null = the project has no images; left out = couldn't find out (retried later). */
  bannerDataUrl?: string | null;
  projectId: string;
  versionId: string;
  versionNumber: string;
}): Promise<{ id: string; name: string }> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  const meta = await eAPI.installModrinthModpack(args);
  prepareInstanceInBackground(meta);
  return meta;
}

/** Moves an instance installed from Modrinth to another version of its modpack.
 *  oldUrl/oldSha1 are the installed version's .mrpack, which says what to replace. */
export async function changeModrinthModpackVersion(args: {
  id: string;
  url: string;
  sha1: string;
  oldUrl: string;
  oldSha1: string;
  versionId: string;
  versionNumber: string;
}): Promise<Record<string, any>> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  return eAPI.changeModrinthModpackVersion(args);
}

/** A CurseForge modpack zip, downloaded and read (step 1 of its install; see
 *  services/curseforge-modpack.ts). `token` names it for the next steps. */
export interface CurseForgeModpackManifest {
  token: string;
  name: string | null;
  version: string | null;
  minecraftVersion: string;
  loaderType: "forge" | "neoforge" | "fabric" | "vanilla";
  loaderVersion?: string;
  files: Array<{ projectID: number; fileID: number; required: boolean }>;
}

export async function readCurseForgeModpack(args: { url: string; sha1: string | null; fileId: number }): Promise<CurseForgeModpackManifest> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  return eAPI.readCurseForgeModpack(args);
}

/** fileIds of a prepared modpack found on disk (Descargas, or picked when `pick`), sha1-checked. */
export async function locateCurseForgeFiles(args: {
  token: string;
  files: Array<{ fileId: number; fileName: string; sha1: string }>;
  pick?: boolean;
}): Promise<number[]> {
  if (!isElectron) return [];
  return eAPI.locateCurseForgeFiles(args);
}

export async function discardCurseForgeModpack(token: string): Promise<void> {
  if (isElectron) await eAPI.discardCurseForgeModpack({ token });
}

export async function installCurseForgeModpack(args: {
  token: string;
  name: string;
  iconDataUrl?: string;
  bannerDataUrl?: string | null;
  modId: number;
  fileId: number;
  versionName: string;
  files: Array<{ path: string; url: string; sha1: string | null }>;
  localFiles: Array<{ fileId: number; path: string; sha1: string }>;
}): Promise<{ id: string; name: string }> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  const meta = await eAPI.installCurseForgeModpack(args);
  prepareInstanceInBackground(meta);
  return meta;
}

export function onModrinthInstallProgress(callback: (p: ModrinthInstallProgress) => void): () => void {
  if (!isElectron || !eAPI.onModrinthInstallProgress) return () => {};
  return eAPI.onModrinthInstallProgress(callback);
}

/** Gestor de instancia → Configuración. Images are data URLs (null = remove);
 *  maxMemoryMb null = use the global RAM; resetOverrides (online instances)
 *  goes back to the creator's name and images. */
export async function updateInstanceSettings(args: {
  id: string;
  name?: string;
  iconDataUrl?: string | null;
  bannerDataUrl?: string | null;
  maxMemoryMb?: number | null;
  /** Private instances only: the loader build to launch with from now on. */
  loaderVersion?: string;
  resetOverrides?: boolean;
}): Promise<Record<string, any>> {
  if (!isElectron) throw new Error(t("Solo disponible en la app de escritorio."));
  return eAPI.updateInstanceSettings(args);
}
