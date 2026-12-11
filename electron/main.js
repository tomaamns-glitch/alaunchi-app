const { app, BrowserWindow, ipcMain, shell, dialog, Tray, Menu, nativeImage, safeStorage, globalShortcut, screen } = require("electron");
const { autoUpdater } = require("electron-updater");
const path = require("path");
const fs = require("fs/promises");
const fsSync = require("fs");
const https = require("https");
const http = require("http");
const { spawn, exec } = require("child_process");
const { promisify } = require("util");
const crypto = require("crypto");
const os = require("os");
const dns = require("dns");
const net = require("net");
const { Readable, Writable } = require("stream");
const AdmZip = require("adm-zip");
const ftp = require("basic-ftp");
const SftpClient = require("ssh2-sftp-client");
const { readNbt, writeNbt, NBT } = require("./nbt");
const { createDiscordPresence } = require("./discord-rpc");
const { cfFingerprint } = require("./cf-fingerprint");
const { detectCrash, diagnoseInstance, disableShaders, jarProvides, jarOwnIds, readDeclaredDeps } = require("./crash-diagnosis");
const { createContentDedupe } = require("./content-dedupe");
const { tm, setMainLanguage, getMainLanguage, systemLanguage, LANGUAGES } = require("./i18n");

const execAsync = promisify(exec);
const execFileAsync = promisify(require("child_process").execFile);

// Prefer IPv4 for all outbound requests. On networks where IPv6 is advertised but
// not actually routed (common with some ISP routers), Node's default resolution
// order can hand https.request an IPv6 address that hangs until it times out
// before ever trying IPv4 — every download/API call in this file inherits this.
dns.setDefaultResultOrder("ipv4first");

const isDev = process.env.NODE_ENV === "development";

// Single instance: launching the app (shortcut, taskbar icon) while it's
// already running — even just in the tray — must never spawn a second copy.
// The second launch quits itself immediately and hands its args over to the
// first, whose "second-instance" handler below brings its existing window
// forward instead.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// Without this, Windows toast notifications (and taskbar grouping) show up as
// "Electron" — no app name, no icon — because Windows identifies notification
// senders by AppUserModelID, not by window title. Must match electron-builder.yml's
// appId so the installed NSIS shortcut and this in-process id refer to the same app.
if (process.platform === "win32") {
  app.setAppUserModelId("com.alaunchi.launcher");
}

// Main-process log on disk (%APPDATA%\ALaunchi\logs\main.log). Startup and
// auto-update failures happen before the renderer exists, so the crash
// reporter never sees them — without this file there's no way to know why the
// launcher "doesn't open" on someone else's PC. Kept outside APP_DATA_DIR on
// purpose: a broken data-dir override is one of the things it has to catch.
const MAIN_LOG_FILE = path.join(app.getPath("userData"), "logs", "main.log");
(function setupMainLog() {
  try {
    fsSync.mkdirSync(path.dirname(MAIN_LOG_FILE), { recursive: true });
    // Start over once it gets big; one previous run is plenty of history.
    if (fsSync.existsSync(MAIN_LOG_FILE) && fsSync.statSync(MAIN_LOG_FILE).size > 2 * 1024 * 1024) {
      fsSync.renameSync(MAIN_LOG_FILE, `${MAIN_LOG_FILE}.old`);
    }
  } catch {}
  const write = (level, args) => {
    const text = args
      .map((a) => (a instanceof Error ? a.stack || a.message : typeof a === "string" ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })()))
      .join(" ");
    try { fsSync.appendFileSync(MAIN_LOG_FILE, `${new Date().toISOString()} [${level}] ${text}\n`); } catch {}
  };
  for (const level of ["log", "info", "warn", "error"]) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      original(...args);
      write(level, args);
    };
  }
  console.info(`[startup] ALaunchi ${app.getVersion()} (pid ${process.pid})`);
})();

// Set once whenReady has run: (re)creates the main window. Used by
// "second-instance" when the running copy has no window to bring forward.
let launchMainWindow = null;
let splashWindow = null;
// Set when the window must come to the front as soon as it exists: the user
// opened the launcher again while this copy was still starting, or it's the
// first launch right after an update.
let revealWhenReady = false;
// Set while the startup splash stays up waiting for the renderer's "app:ready"
// (session restored + signed in to Firebase), so the player never sees the
// renderer's own loading screen right after the splash.
let awaitingRendererReady = false;
// Shows the main window (once) — set by createWindow, called on "app:ready" or
// by the startup fallback timer.
let revealMainWindow = null;
// If the renderer never says it's ready (stuck, crashed), show the window anyway.
const RENDERER_READY_TIMEOUT_MS = 20_000;

/**
 * Shows a window AND puts it in front. A plain show() from a process the user
 * didn't just start (e.g. relaunched by the updater, or woken up by a second
 * launch) is shown behind whatever has focus — Windows' foreground lock — which
 * looks exactly like "the launcher didn't open". Briefly making it always-on-top
 * is the standard way around that.
 */
function bringToFront(win) {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.setAlwaysOnTop(true);
  win.focus();
  win.moveTop();
  setTimeout(() => {
    if (!win.isDestroyed()) win.setAlwaysOnTop(false);
  }, 400);
}

// The renderer finished its own startup (see App.tsx): show the main window
// and let the splash go. Harmless after that — reveal only runs once per window.
ipcMain.on("app:ready", () => {
  if (revealMainWindow) revealMainWindow();
});

app.on("second-instance", () => {
  // Still behind the splash: bring the splash forward, the window follows.
  if (awaitingRendererReady && splashWindow && !splashWindow.isDestroyed()) {
    revealWhenReady = true;
    bringToFront(splashWindow);
    return;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    bringToFront(mainWindow);
    return;
  }
  revealWhenReady = true;
  if (splashWindow && !splashWindow.isDestroyed()) {
    bringToFront(splashWindow);
    return;
  }
  // Still starting (the window gets revealed when ready), or something failed
  // before a window could be created: opening the launcher again must still
  // show something, otherwise this process holds the single-instance lock
  // forever and every later launch silently quits.
  console.warn("[second-instance] Sin ventana principal todavía.");
  if (launchMainWindow) launchMainWindow();
});

// Safety net: an uncaught error in the main process would otherwise show Electron's
// default "A JavaScript error occurred in the main process" dialog and can leave
// the app in a broken state. Log it instead — individual operations (downloads,
// IPC handlers) already reject their own promises, so the caller in the renderer
// gets a proper error toast rather than the whole app appearing to crash.
//
// Also forward it to the renderer so it can be reported (renderer holds the GitHub
// token; main process never sees it — same reasoning as the texture/skin proxy).
function forwardErrorToRenderer(context, err) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("app:error", {
    context,
    message: err?.message || String(err),
    stack: err?.stack || null,
  });
}

process.on("uncaughtException", (err) => {
  console.error("[uncaughtException]", err);
  forwardErrorToRenderer("main:uncaughtException", err);
});

process.on("unhandledRejection", (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  console.error("[unhandledRejection]", err);
  forwardErrorToRenderer("main:unhandledRejection", err);
});

// ─── CONFIGURACIÓN DEL LAUNCHER ────────────────────────────────────────────
// Cambia azureClientId por el tuyo antes de distribuir la app.
// Los usuarios finales no necesitan configurar nada.
const LAUNCHER_CONFIG = {
  azureClientId: "544a65b8-0d01-4dad-bb15-67202be45edc",
  // Discord Rich Presence (discord.com/developers → Applications). El nombre de
  // la aplicación es lo que Discord pone tras "Jugando a": la del launcher se
  // llama "ALaunchi" y la de partida "Minecraft". Si discordPlayingClientId está
  // vacío se usa la del launcher también en partida. Vacíos = presencia apagada.
  // Son públicos por diseño (igual que el client id de Azure).
  discordClientId: "1559944545351897138",
  discordPlayingClientId: "1559948323408838736",
};
// ────────────────────────────────────────────────────────────────────────────

// Root data folder is normally ~/.alaunchi, but can be overridden by the user
// (Ajustes → Ubicación de datos). The override pointer lives in Electron's stable
// per-app userData dir so it can be read before APP_DATA_DIR itself is known.
const LOCATION_FILE = path.join(app.getPath("userData"), "location.json");

function getOverriddenDataDir() {
  try {
    const raw = fsSync.readFileSync(LOCATION_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    if (parsed?.dataDir && typeof parsed.dataDir === "string") return parsed.dataDir;
  } catch {}
  return null;
}

const APP_DATA_DIR = getOverriddenDataDir() || path.join(os.homedir(), ".alaunchi");
const INSTANCES_DIR = path.join(APP_DATA_DIR, "instances");
// Locally-created instances (Hub → "Nueva instancia") never touch GitHub — kept
// in their own top-level folder rather than mixed into INSTANCES_DIR so a user
// browsing ~/.alaunchi can tell "installed from a published modpack" apart from
// "I made this myself" at a glance. See instanceDirFor() for how handlers that
// take a bare modpackId figure out which of the two a given id lives in.
const CUSTOM_INSTANCES_DIR = path.join(APP_DATA_DIR, "custom-instances");
const CACHE_DIR = path.join(APP_DATA_DIR, "cache");
const JAVA_DIR = path.join(APP_DATA_DIR, "java");
const OBJECTS_DIR = path.join(APP_DATA_DIR, "objects");
const SKIN_LIBRARY_DIR = path.join(APP_DATA_DIR, "skin-library");
const SKIN_LIBRARY_INDEX = path.join(SKIN_LIBRARY_DIR, "index.json");
// Dropped right before the silent auto-update's quitAndInstall relaunches the
// app, and picked up (then deleted) on the very next launch — the only way for
// that fresh process to know it's the "just updated and reopening" one, since
// nothing in memory survives the relaunch.
const UPDATE_READY_FLAG = path.join(APP_DATA_DIR, "update-ready.flag");
// Deepslate resources (blockstates/models/textures) extracted from each MC version's
// vanilla client jar, built once and reused by the schematic viewer — see
// ensureSchematicAssetsCached(). Never redistribute these ourselves; they're pulled
// from a jar the user already legitimately downloaded, same as the game itself does.
const SCHEMATIC_CACHE_DIR = path.join(CACHE_DIR, "schematic-assets");
// Saved Minecraft SERVER (not local instance) FTP/SFTP connections — see the
// "Servers" IPC section near the end of this file.
const SERVERS_FILE = path.join(APP_DATA_DIR, "servers.json");

async function ensureDirs() {
  await fs.mkdir(APP_DATA_DIR, { recursive: true });
  await fs.mkdir(INSTANCES_DIR, { recursive: true });
  await fs.mkdir(CUSTOM_INSTANCES_DIR, { recursive: true });
  await fs.mkdir(CACHE_DIR, { recursive: true });
  await fs.mkdir(JAVA_DIR, { recursive: true });
  await fs.mkdir(OBJECTS_DIR, { recursive: true });
  await fs.mkdir(SKIN_LIBRARY_DIR, { recursive: true });
  await fs.mkdir(SCHEMATIC_CACHE_DIR, { recursive: true });
}

const HASH_RE = /^[a-f0-9]{64}$/;
function assertValidHash(hash) {
  if (typeof hash !== "string" || !HASH_RE.test(hash)) {
    throw new Error(tm("Hash inválido (se esperaba 64 hex en minúsculas): {slice}", { slice: String(hash).slice(0, 80) }));
  }
}

function validateUUID(str) {
  if (typeof str !== "string" || !str) return null;
  const clean = str.replace(/-/g, "");
  if (clean.length === 32 && /^[0-9a-fA-F]+$/.test(clean)) {
    return `${clean.slice(0,8)}-${clean.slice(8,12)}-${clean.slice(12,16)}-${clean.slice(16,20)}-${clean.slice(20)}`;
  }
  return null;
}

function objectCachePath(hash) {
  assertValidHash(hash);
  return path.join(OBJECTS_DIR, hash.substring(0, 2), hash);
}

function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash("sha256");
    const s = fsSync.createReadStream(filePath);
    s.on("data", (c) => h.update(c));
    s.on("end", () => resolve(h.digest("hex")));
    s.on("error", reject);
  });
}

function hashFileSha1(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash("sha1");
    const s = fsSync.createReadStream(filePath);
    s.on("data", (c) => h.update(c));
    s.on("end", () => resolve(h.digest("hex")));
    s.on("error", reject);
  });
}

// ── Caches for the content listings (rendimiento) ──────────────────────────
// mc:list-instance-files / schematics / emotes / screenshots and gallery:list
// used to re-hash EVERY file (and re-decode every screenshot) on every call —
// opening a 200-mod instance re-read hundreds of MB each time, and several
// views call these listings. A file whose size and mtime haven't changed has
// the same bytes, so its sha1 / thumbnail are reused; any change (or a file
// replaced at the same path) recomputes. Bounded, oldest entries dropped first.
const SHA1_CACHE_MAX = 20000;
const sha1Cache = new Map(); // absPath -> { size, mtimeMs, sha1 }
async function cachedSha1(filePath, stat) {
  const st = stat || (await fs.stat(filePath));
  const hit = sha1Cache.get(filePath);
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.sha1;
  const sha1 = await hashFileSha1(filePath);
  sha1Cache.delete(filePath);
  sha1Cache.set(filePath, { size: st.size, mtimeMs: st.mtimeMs, sha1 });
  if (sha1Cache.size > SHA1_CACHE_MAX) sha1Cache.delete(sha1Cache.keys().next().value);
  return sha1;
}

const THUMB_CACHE_MAX = 600;
const thumbCache = new Map(); // `${absPath}|${width}` -> { size, mtimeMs, dataUrl }
/** Resized PNG data URL of an image file. nativeImage decoding is synchronous
 *  (it blocks this process while it runs), so a cached thumbnail matters. */
async function cachedThumbnail(filePath, width, stat) {
  const st = stat || (await fs.stat(filePath));
  const key = `${filePath}|${width}`;
  const hit = thumbCache.get(key);
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.dataUrl;
  const dataUrl = nativeImage.createFromPath(filePath).resize({ width }).toDataURL();
  thumbCache.delete(key);
  thumbCache.set(key, { size: st.size, mtimeMs: st.mtimeMs, dataUrl });
  if (thumbCache.size > THUMB_CACHE_MAX) thumbCache.delete(thumbCache.keys().next().value);
  return dataUrl;
}

/** Like Promise.all(items.map(fn)) — same order of results — but at most
 *  `limit` running at once (hashing a cold 200-mod folder in parallel without
 *  flooding the disk). */
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// Per-hash in-flight dedup so concurrent workers wanting the same hash share one download.
const inFlightObjects = new Map();

// Per-modpackId lock shared by mc:install-snapshot and mc:launch. Nothing stopped the
// same instance from being installed/updated and launched — or launched twice — at the
// same time: the same modpack has a Play/Update button on the home carousel, the
// instance-manager page and each hub tile, all with their own independent React state,
// so nothing in the renderer actually prevents firing two of these concurrently. Two
// installs would race writes to the same alaunchi-meta.json and instance files; two
// launches would both truncate-open the same launch.log and spawn two JVMs against the
// same save data/world.
const activeModpackOps = new Map(); // modpackId -> "installing" | "launching"

function acquireModpackOp(modpackId, kind) {
  // Never install/update or relaunch on top of a running game: the files are in use
  // and it would be a second JVM against the same world.
  if (runningInstances.has(modpackId)) {
    throw new Error(tm("Esta instancia ya está abierta. Ciérrala antes de volver a iniciarla o actualizarla."));
  }
  const existing = activeModpackOps.get(modpackId);
  if (existing) {
    const verb = existing === "installing" ? tm("instalando o actualizando") : tm("iniciando");
    throw new Error(tm("Este modpack ya se está {verb}. Espera a que termine antes de intentarlo de nuevo.", { verb }));
  }
  activeModpackOps.set(modpackId, kind);
  broadcastRunState();
}

function releaseModpackOp(modpackId) {
  const kind = activeModpackOps.get(modpackId);
  activeModpackOps.delete(modpackId);
  broadcastRunState();
  // An install/update just finished: check a locked instance against its new file list.
  if (kind === "installing" && contentLocks.has(modpackId)) scheduleContentLock(modpackId);
}

// ─── ESTADO DE EJECUCIÓN POR INSTANCIA ──────────────────────────────────────
// Single source of truth for every Play button in the renderer: each instance is
// "installing"/"launching" (holding the op lock above), "starting" (JVM spawned,
// waiting for the Minecraft window), "running" (window open → the button becomes
// "Cerrar") or "stopping". Pushed to the renderer on every change so all buttons
// of the same instance (carousel, hub tile, instance manager...) stay in sync.
const runningInstances = new Map(); // modpackId -> { pid, state: "starting" | "running" | "stopping" }

function runStateSnapshot() {
  const out = {};
  for (const [id, kind] of activeModpackOps) out[id] = kind;
  for (const [id, r] of runningInstances) out[id] = r.state;
  return out;
}

function broadcastRunState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("instances:run-state", runStateSnapshot());
  }
  updateDiscordPresence();
  updateIngameOverlay();
}

// ─── DISCORD RICH PRESENCE ──────────────────────────────────────────────────
// "Jugando a Minecraft · <instancia>" while a game is up (newest of
// runningInstances), "ALaunchi · En el launcher" while the window is shown,
// nothing otherwise (closed to the tray counts as closed). Off with
// settings.json discordPresence: false (Ajustes). See discord-rpc.js.
const discordPresence = createDiscordPresence();
const launcherStartedAt = Date.now();

const LOADER_LABELS = { fabric: "Fabric", forge: "Forge", neoforge: "NeoForge", quilt: "Quilt", vanilla: "Vanilla" };

function applyDiscordSetting(settings) {
  discordPresence.setEnabled(settings?.discordPresence !== false);
}

function updateDiscordPresence() {
  let playing = null;
  for (const r of runningInstances.values()) {
    if (r.state === "stopping" || !r.info) continue;
    if (!playing || (r.info.startedAt || 0) > (playing.startedAt || 0)) playing = r.info;
  }
  if (playing) {
    const clientId = LAUNCHER_CONFIG.discordPlayingClientId || LAUNCHER_CONFIG.discordClientId;
    const sameApp = !LAUNCHER_CONFIG.discordPlayingClientId;
    const loader = LOADER_LABELS[String(playing.loaderType || "").toLowerCase()] || "";
    const version = [playing.mcVersion ? `Minecraft ${playing.mcVersion}` : "Minecraft", loader].filter(Boolean).join(" · ");
    const name = String(playing.name || "Minecraft").slice(0, 120);
    discordPresence.setActivity({
      clientId,
      activity: {
        type: 0,
        // One app only (named "ALaunchi"): status_display_type 2 makes the member
        // list show the details line ("Jugando a Minecraft") instead of the app name.
        ...(sameApp
          ? { details: tm("Jugando a Minecraft"), state: name, status_display_type: 2 }
          : { details: name, state: version }),
        timestamps: { start: playing.startedAt || Date.now() },
        assets: {
          large_image: sameApp ? "logo" : "minecraft",
          large_text: version,
          ...(sameApp ? {} : { small_image: "logo", small_text: "ALaunchi" }),
        },
        instance: false,
      },
    });
    return;
  }
  const windowShown = !!(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());
  if (windowShown && LAUNCHER_CONFIG.discordClientId) {
    discordPresence.setActivity({
      clientId: LAUNCHER_CONFIG.discordClientId,
      activity: {
        type: 0,
        details: tm("En el launcher"),
        timestamps: { start: launcherStartedAt },
        assets: { large_image: "logo", large_text: "ALaunchi" },
        instance: false,
      },
    });
  } else {
    discordPresence.setActivity(null);
  }
}

// ─── OVERLAY EN EL JUEGO ────────────────────────────────────────────────────
// Off by default (settings.json ingameOverlay). While a game window is open
// (state "running"), a small always-on-top window shows a notice in the bottom
// corner once per session, and the global shortcut (ingameOverlayShortcut)
// toggles the panel over Minecraft. The shortcut is only registered while a
// game is running, so it never steals those keys from other apps the rest of
// the time. The overlay is its own Vite page (overlay.html), not the full app.
const DEFAULT_OVERLAY_SHORTCUT = "F10"; // F12 can't be a global hotkey on Windows (reserved for debuggers)
const OVERLAY_TOAST_SIZE = { width: 392, height: 112 };
const OVERLAY_PANEL_SIZE = { width: 480, height: 680 };
const OVERLAY_TOAST_MS = 6000;
const OVERLAY_SCREENSHOT_TOAST_MS = 10000;
const OVERLAY_MARGIN = 16;
let overlayEnabled = false;
let overlayShortcut = DEFAULT_OVERLAY_SHORTCUT;
let registeredOverlayShortcut = null;
let overlayWindow = null;
let overlayReady = false;
let overlayMode = "hidden"; // "hidden" | "toast" | "panel"
let overlayToastTimer = null;
let overlayInstanceKey = null; // `${modpackId}:${pid}` the notice was already shown for
// What the corner notice shows: null = "ALaunchi está activo", a chat message
// the overlay page asked to announce ({ kind: "message", uuid, title, body }),
// or a screenshot just taken with F2 ({ kind: "screenshot", fileName, ... }).
let overlayToast = null;
// Fullscreen games minimize themselves as soon as another window takes the
// focus (GLFW's auto-iconify — nothing outside the game can turn it off). So
// with the game in fullscreen the panel opens WITHOUT the focus ("passive":
// clicks and the wheel still work, the game stays up), and only takes it when
// the player clicks somewhere to type — then the game minimizes, and closing
// the panel brings it back (restoreGameWindow).
let overlayPassive = false;
let overlayFocusTaken = false;
// The newest F2 screenshot of this game session — the panel offers to share it.
let overlayScreenshot = null;
// iconDataUrl from the running instance's alaunchi-meta.json (a small data URL).
let overlayInstanceIcon = null;
let screenshotWatch = null; // { modpackId, watcher, seen: Set<fileName> }

function applyOverlaySetting(settings) {
  overlayEnabled = settings?.ingameOverlay === true;
  const shortcut = typeof settings?.ingameOverlayShortcut === "string" ? settings.ingameOverlayShortcut.trim() : "";
  overlayShortcut = shortcut || DEFAULT_OVERLAY_SHORTCUT;
  updateIngameOverlay();
}

/** Newest instance whose game window is actually open. */
function overlayGameInstance() {
  let best = null;
  for (const [modpackId, r] of runningInstances) {
    if (r.state !== "running") continue;
    if (!best || (r.info?.startedAt || 0) > (best.info?.startedAt || 0)) best = { modpackId, ...r };
  }
  return best;
}

function overlayState() {
  const game = overlayGameInstance();
  return {
    mode: overlayMode,
    shortcut: registeredOverlayShortcut || overlayShortcut,
    shortcutActive: !!registeredOverlayShortcut,
    // Panel open without the focus (fullscreen game) — and whether it took it to type.
    passive: overlayMode === "panel" && overlayPassive,
    focusTaken: overlayFocusTaken,
    toast: overlayToast,
    // So the notice can draw how long it stays up.
    toastMs: overlayToast?.kind === "screenshot" ? OVERLAY_SCREENSHOT_TOAST_MS : OVERLAY_TOAST_MS,
    screenshot: overlayScreenshot,
    // Bloqueo de contenido: the panel mustn't offer installs main would delete.
    contentLocked: game ? contentLocks.has(game.modpackId) : false,
    instance: game
      ? {
          modpackId: game.modpackId,
          name: game.info?.name || game.modpackId,
          mcVersion: game.info?.mcVersion || null,
          loaderType: game.info?.loaderType || null,
          // Catalog picture, else the instance's own icon (custom instances).
          imageUrl: game.info?.imageUrl || overlayInstanceIcon || null,
          // Online instances only: their group chat room (grantKey) — and
          // presence/{modpackId} holds who plays them.
          groupKey: game.info?.groupKey || null,
        }
      : null,
  };
}

function sendOverlayState() {
  if (overlayWindow && !overlayWindow.isDestroyed() && overlayReady) {
    overlayWindow.webContents.send("overlay:state", overlayState());
  }
}

function ensureOverlayWindow() {
  if (overlayWindow && !overlayWindow.isDestroyed()) return overlayWindow;
  overlayReady = false;
  const win = new BrowserWindow({
    ...OVERLAY_TOAST_SIZE,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    show: false,
    hasShadow: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  // "screen-saver" is the highest level: stays above a borderless/fullscreen game.
  win.setAlwaysOnTop(true, "screen-saver");
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: "deny" };
  });
  // Clicking back into the game closes the panel, like any game overlay.
  win.on("blur", () => {
    if (overlayMode === "panel" && (!overlayPassive || overlayFocusTaken)) hideOverlay();
  });
  win.on("closed", () => {
    if (overlayWindow === win) {
      overlayWindow = null;
      overlayReady = false;
      overlayMode = "hidden";
    }
  });
  win.webContents.on("did-finish-load", () => {
    overlayReady = true;
    sendOverlayState();
    if (overlayMode !== "hidden") revealOverlayWindow();
  });
  if (isDev) win.loadURL("http://localhost:5173/overlay.html");
  else win.loadFile(path.join(__dirname, "..", "dist", "overlay.html"));
  overlayWindow = win;
  return win;
}

/** Bottom-right corner of the screen the game is on (the cursor is locked to
 *  the game window while playing, so its position picks the right monitor). */
function placeOverlay(win, wanted) {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const size = { width: wanted.width, height: Math.min(wanted.height, area.height - OVERLAY_MARGIN * 2) };
  win.setBounds({
    x: Math.round(area.x + area.width - size.width - OVERLAY_MARGIN),
    y: Math.round(area.y + area.height - size.height - OVERLAY_MARGIN),
    ...size,
  });
}

function revealOverlayWindow() {
  const win = overlayWindow;
  if (!win || win.isDestroyed() || !overlayReady) return;
  if (overlayMode === "toast") {
    placeOverlay(win, OVERLAY_TOAST_SIZE);
    // The notice never takes focus (the game would pause) and lets clicks
    // through — except the screenshot one, whose "Compartir" button is clicked
    // (a non-focusable window still gets the click without activating).
    win.setIgnoreMouseEvents(overlayToast?.kind !== "screenshot");
    win.setFocusable(false);
    win.showInactive();
  } else if (overlayMode === "panel") {
    placeOverlay(win, OVERLAY_PANEL_SIZE);
    win.setIgnoreMouseEvents(false);
    if (overlayPassive && !overlayFocusTaken) {
      win.setFocusable(false);
      win.showInactive();
    } else {
      win.setFocusable(true);
      win.show();
      win.focus();
    }
  }
  win.setAlwaysOnTop(true, "screen-saver");
}

function showOverlay(mode) {
  clearTimeout(overlayToastTimer);
  overlayToastTimer = null;
  if (mode === "panel" && overlayMode !== "panel") {
    const game = overlayGameInstance();
    overlayPassive = !!game && isGameFullscreen(game.modpackId);
    overlayFocusTaken = false;
  }
  overlayMode = mode;
  ensureOverlayWindow();
  sendOverlayState();
  revealOverlayWindow();
  if (mode === "toast") {
    overlayToastTimer = setTimeout(() => {
      if (overlayMode === "toast") hideOverlay();
    }, overlayToast?.kind === "screenshot" ? OVERLAY_SCREENSHOT_TOAST_MS : OVERLAY_TOAST_MS);
  }
}

function hideOverlay() {
  clearTimeout(overlayToastTimer);
  overlayToastTimer = null;
  // The panel took the focus over a fullscreen game, which minimized it.
  const restore = overlayMode === "panel" && overlayPassive && overlayFocusTaken;
  overlayMode = "hidden";
  overlayPassive = false;
  overlayFocusTaken = false;
  sendOverlayState();
  if (restore) restoreGameWindow();
  if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.hide();
}

/** Minecraft writes "fullscreen:true" to the instance's options.txt (also when
 *  toggled with F11 in game). */
function isGameFullscreen(modpackId) {
  try {
    const options = fsSync.readFileSync(path.join(instanceDirFor(modpackId), "options.txt"), "utf8");
    return /^fullscreen:true\s*$/m.test(options);
  } catch {
    return false;
  }
}

/** Brings the (minimized) game window back to the front. Electron can't touch
 *  another process' window, so a hidden PowerShell does it through user32.
 *  Started while ALaunchi still has the focus, which lets it activate the game. */
function restoreGameWindow() {
  const game = overlayGameInstance();
  if (!game?.pid) return;
  const script =
    `$p = Get-Process -Id ${Number(game.pid)} -ErrorAction SilentlyContinue; ` +
    "if ($p -and $p.MainWindowHandle -ne 0) { " +
    "Add-Type -Namespace ALaunchi -Name Win -MemberDefinition '" +
    '[DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int c); ' +
    '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);' +
    "'; [ALaunchi.Win]::ShowWindowAsync($p.MainWindowHandle, 9) | Out-Null; " +
    "[ALaunchi.Win]::SetForegroundWindow($p.MainWindowHandle) | Out-Null }";
  try {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], {
      windowsHide: true,
      stdio: "ignore",
    });
    child.on("error", (e) => console.warn("[Overlay] No se pudo restaurar el juego:", e?.message || e));
    child.unref();
  } catch (e) {
    console.warn("[Overlay] No se pudo restaurar el juego:", e?.message || e);
  }
}

function toggleOverlayPanel() {
  if (!overlayGameInstance()) return;
  if (overlayMode === "panel") hideOverlay();
  else showOverlay("panel");
}

function unregisterOverlayShortcut() {
  if (!registeredOverlayShortcut) return;
  try { globalShortcut.unregister(registeredOverlayShortcut); } catch {}
  registeredOverlayShortcut = null;
}

function syncOverlayShortcut(active) {
  if (!active) return unregisterOverlayShortcut();
  if (registeredOverlayShortcut === overlayShortcut) return;
  unregisterOverlayShortcut();
  try {
    if (globalShortcut.register(overlayShortcut, toggleOverlayPanel)) registeredOverlayShortcut = overlayShortcut;
    else console.warn(`[Overlay] El atajo ${overlayShortcut} ya lo usa otra aplicación.`);
  } catch (e) {
    console.warn(`[Overlay] Atajo no válido (${overlayShortcut}):`, e?.message || e);
  }
}

function updateIngameOverlay() {
  const game = overlayEnabled ? overlayGameInstance() : null;
  syncOverlayShortcut(!!game);
  syncScreenshotWatch(game?.modpackId || null);
  if (!game) {
    overlayInstanceKey = null;
    overlayScreenshot = null;
    clearTimeout(overlayToastTimer);
    overlayToastTimer = null;
    overlayMode = "hidden";
    if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.destroy();
    overlayWindow = null;
    return;
  }
  const key = `${game.modpackId}:${game.pid}`;
  if (key !== overlayInstanceKey) {
    overlayInstanceKey = key;
    overlayToast = null;
    overlayScreenshot = null;
    overlayInstanceIcon = null;
    loadOverlayInstanceIcon(game.modpackId, key);
    showOverlay("toast");
  } else {
    sendOverlayState();
  }
}

async function loadOverlayInstanceIcon(modpackId, key) {
  try {
    const meta = JSON.parse(await fs.readFile(path.join(instanceDirFor(modpackId), "alaunchi-meta.json"), "utf8"));
    const icon = typeof meta.iconDataUrl === "string" && meta.iconDataUrl.startsWith("data:image/") ? meta.iconDataUrl : null;
    if (icon && overlayInstanceKey === key) {
      overlayInstanceIcon = icon;
      sendOverlayState();
    }
  } catch {}
}

// F2 screenshots: the game writes them to <instancia>/screenshots, so watching
// that folder is how the overlay notices one — no need to hook F2 itself (a
// global shortcut on F2 would take the key away from the game).
function syncScreenshotWatch(modpackId) {
  if (screenshotWatch?.modpackId === modpackId) return;
  if (screenshotWatch) {
    try { screenshotWatch.watcher.close(); } catch {}
    screenshotWatch = null;
  }
  if (!modpackId) return;
  const dir = path.join(instanceDirFor(modpackId), "screenshots");
  try {
    fsSync.mkdirSync(dir, { recursive: true });
    // Only what appears from now on counts, not the screenshots already there.
    const seen = new Set(fsSync.readdirSync(dir));
    const watcher = fsSync.watch(dir, (_, fileName) => {
      if (!fileName || !/\.png$/i.test(fileName) || seen.has(fileName)) return;
      seen.add(fileName);
      announceScreenshot(modpackId, path.join(dir, fileName)).catch((e) =>
        console.warn("[Overlay] Captura no disponible:", e?.message || e)
      );
    });
    watcher.on("error", () => {});
    screenshotWatch = { modpackId, watcher, seen };
  } catch (e) {
    console.warn("[Overlay] No se pudo vigilar la carpeta de capturas:", e?.message || e);
  }
}

/** Waits until the game has finished writing the PNG (its size stops
 *  changing), then shows it in the corner. */
async function announceScreenshot(modpackId, filePath) {
  let stat = null;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 250));
    let next;
    try {
      next = await fs.stat(filePath);
    } catch {
      continue;
    }
    if (stat && next.size > 0 && next.size === stat.size && next.mtimeMs === stat.mtimeMs) break;
    stat = next;
  }
  if (!stat?.size) return;
  stat = await fs.stat(filePath);
  if (screenshotWatch?.modpackId !== modpackId) return;
  const [thumbnailDataUrl, sha1] = await Promise.all([
    cachedThumbnail(filePath, 320, stat).catch(() => null),
    cachedSha1(filePath, stat),
  ]);
  overlayScreenshot = { modpackId, fileName: path.basename(filePath), size: stat.size, sha1, thumbnailDataUrl, takenAt: Date.now() };
  if (overlayMode === "panel") return sendOverlayState();
  overlayToast = { kind: "screenshot", fileName: overlayScreenshot.fileName, thumbnailDataUrl };
  showOverlay("toast");
}

ipcMain.handle("overlay:get-state", () => overlayState());
ipcMain.on("overlay:close", () => hideOverlay());
// Passive panel (fullscreen game): the player clicked a text field — take the
// focus so the keyboard reaches it (the game minimizes until the panel closes).
ipcMain.on("overlay:request-focus", () => {
  const win = overlayWindow;
  if (overlayMode !== "panel" || !overlayPassive || overlayFocusTaken || !win || win.isDestroyed()) return;
  overlayFocusTaken = true;
  win.setFocusable(true);
  win.show();
  win.focus();
  sendOverlayState();
});
// "Compartir" on the screenshot notice: open the panel (the page goes
// straight to sharing that screenshot).
ipcMain.on("overlay:open-panel", () => {
  if (overlayGameInstance()) showOverlay("panel");
});
// The overlay page watches the chat itself; a new message while playing shows
// in the corner (never over the open panel, which already shows the chat).
ipcMain.on("overlay:notify", (_, payload) => {
  if (!overlayGameInstance() || overlayMode === "panel") return;
  overlayToast = {
    kind: "message",
    uuid: String(payload?.uuid || ""),
    // Which conversation the shortcut opens: a player uuid, or the group chat.
    chat: String(payload?.chat || payload?.uuid || "").slice(0, 80),
    title: String(payload?.title || "").slice(0, 80),
    body: String(payload?.body || "").slice(0, 200),
  };
  showOverlay("toast");
});
// Ajustes: is this accelerator valid and free? (register + release right away;
// the one we already hold ourselves counts as free.)
ipcMain.handle("overlay:check-shortcut", (_, accelerator) => {
  const accel = String(accelerator || "").trim();
  if (!accel) return { ok: false, reason: "invalid" };
  if (accel === registeredOverlayShortcut) return { ok: true };
  try {
    if (!globalShortcut.register(accel, () => {})) return { ok: false, reason: "taken" };
    globalShortcut.unregister(accel);
    return { ok: true };
  } catch {
    return { ok: false, reason: "invalid" };
  }
});

function setRunningState(modpackId, pid, state) {
  const r = runningInstances.get(modpackId);
  if (!r || r.pid !== pid || r.state === state) return;
  r.state = state;
  broadcastRunState();
}

// Windows: the JVM owns the LWJGL/GLFW window, so a non-zero MainWindowHandle on
// the java process means the game window (or Forge's early loading window) is up.
function processHasWindow(pid) {
  return new Promise((resolve) => {
    exec(
      `powershell -NoProfile -NonInteractive -Command "(Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue).MainWindowHandle"`,
      { windowsHide: true, timeout: 5000 },
      (err, stdout) => resolve(!err && /^[1-9]\d*$/.test(String(stdout).trim()))
    );
  });
}

// Log lines printed when the game window gets created, across vanilla 1.13+
// ("Backend library"), legacy LWJGL2 ("LWJGL Version") and Forge/NeoForge's early
// loading window. Fallback for non-Windows (and a second signal on Windows).
const WINDOW_LOG_MARKERS = /Backend library:|LWJGL Version:|ImmediateWindowProvider|fmlearlywindow|EARLYDISPLAY/i;

// Flips a freshly spawned instance from "starting" to "running" once its window
// exists. Gives up waiting after 3 min and marks it running anyway — the process
// is alive, so the button must still offer "Cerrar".
function waitForGameWindow(modpackId, pid, logFile) {
  const deadline = Date.now() + 180_000;
  let logOffset = 0;
  let busy = false;
  const logShowsWindow = async () => {
    try {
      const fh = await fs.open(logFile, "r");
      try {
        const { size } = await fh.stat();
        if (size <= logOffset) return false;
        const len = Math.min(size - logOffset, 4 * 1024 * 1024);
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, logOffset);
        // Keep a small overlap so a marker split across two reads isn't missed.
        logOffset = Math.max(0, logOffset + len - 64);
        return WINDOW_LOG_MARKERS.test(buf.toString("utf8"));
      } finally {
        await fh.close();
      }
    } catch {
      return false;
    }
  };
  // The log check is a cheap file read; the window check spawns PowerShell, which
  // competes for CPU with the game while it's loading — so that one only runs on
  // every other tick (every 3 s instead of 1.5 s).
  let ticks = 0;
  const tick = async () => {
    const r = runningInstances.get(modpackId);
    if (!r || r.pid !== pid || r.state !== "starting") return clearInterval(timer);
    if (busy) return;
    busy = true;
    try {
      let ready = Date.now() > deadline || (await logShowsWindow());
      if (!ready && process.platform === "win32" && ticks++ % 2 === 0) ready = await processHasWindow(pid);
      if (ready) {
        clearInterval(timer);
        setRunningState(modpackId, pid, "running");
      }
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, 1500);
  tick();
}

// Kills the whole process tree (Forge/NeoForge can leave helper processes). First a
// graceful close — on Windows `taskkill` without /F posts WM_CLOSE to the window,
// which Minecraft handles like clicking the X (saves the world and quits); SIGTERM
// elsewhere runs the JVM shutdown hooks — and a forced kill if it's still alive later.
function killProcessTree(pid, force) {
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      exec(`taskkill /PID ${Number(pid)} /T${force ? " /F" : ""}`, { windowsHide: true }, () => resolve());
    } else {
      try { process.kill(-pid, force ? "SIGKILL" : "SIGTERM"); } catch {
        try { process.kill(pid, force ? "SIGKILL" : "SIGTERM"); } catch {}
      }
      resolve();
    }
  });
}

ipcMain.handle("instances:get-run-state", () => runStateSnapshot());

ipcMain.handle("instances:stop", async (_event, { modpackId }) => {
  assertSafeInstanceId(modpackId);
  const r = runningInstances.get(modpackId);
  if (!r) return { success: true, alreadyStopped: true };
  if (r.state === "stopping") return { success: true };
  const { pid } = r;
  setRunningState(modpackId, pid, "stopping");
  await killProcessTree(pid, false);
  // Give Minecraft time to save the world before forcing it.
  const forceAt = Date.now() + 20_000;
  while (isPidAlive(pid) && Date.now() < forceAt) {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (isPidAlive(pid)) await killProcessTree(pid, true);
  // The playtime watcher notices the dead pid, clears the entry and credits the
  // session — nothing else to do here.
  return { success: true };
});

// ─── SERVIDORES DE LA LISTA MULTIJUGADOR ────────────────────────────────────
// Adds an entry to an instance's servers.dat (its game dir = the instance
// folder, see mc:launch) — the list Minecraft shows under Multijugador. Refused
// while that instance is open: Minecraft keeps the list in memory and writes it
// back on its own, which would silently drop what we add here.
ipcMain.handle("instances:add-server", async (_event, { modpackId, name, ip }) => {
  assertSafeInstanceId(modpackId);
  const cleanName = String(name || "").trim().slice(0, 64);
  const cleanIp = String(ip || "").trim().slice(0, 255);
  if (!cleanName || !cleanIp) throw new Error(tm("Falta el nombre o la dirección del servidor."));
  if (runningInstances.has(modpackId) || activeModpackOps.has(modpackId)) {
    throw new Error(tm("Cierra Minecraft (y espera a que termine de actualizar) antes de añadir el servidor."));
  }

  const instanceDir = instanceDirFor(modpackId);
  if (!fsSync.existsSync(instanceDir)) throw new Error(tm("Esa instancia no está instalada."));
  const file = path.join(instanceDir, "servers.dat");

  let doc = { name: "", tag: { type: NBT.COMPOUND, value: [] } };
  if (fsSync.existsSync(file)) {
    try {
      doc = readNbt(await fs.readFile(file));
    } catch (e) {
      throw new Error(tm("No se pudo leer servers.dat de esa instancia ({message}).", { message: e.message }));
    }
  }

  let serversEntry = doc.tag.value.find(([n]) => n === "servers");
  if (!serversEntry || serversEntry[1].type !== NBT.LIST) {
    serversEntry = ["servers", { type: NBT.LIST, value: { elemType: NBT.COMPOUND, items: [] } }];
    doc.tag.value = doc.tag.value.filter(([n]) => n !== "servers").concat([serversEntry]);
  }
  const list = serversEntry[1].value;
  if (!list.items.length) list.elemType = NBT.COMPOUND;

  const sameIp = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const existing = list.items.find((item) => {
    const ipTag = item.value.find(([n]) => n === "ip");
    return ipTag && sameIp(String(ipTag[1].value), cleanIp);
  });
  if (existing) return { added: false };

  list.items.push({
    type: NBT.COMPOUND,
    value: [
      ["name", { type: NBT.STRING, value: cleanName }],
      ["ip", { type: NBT.STRING, value: cleanIp }],
    ],
  });
  // Keep a copy of the previous list, then write atomically (tmp + rename).
  if (fsSync.existsSync(file)) await fs.copyFile(file, `${file}_old`).catch(() => {});
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, writeNbt(doc));
  await fs.rename(tmp, file);
  return { added: true };
});

// Server List Ping — the same status request Minecraft's Multijugador screen
// does, to get a server's icon (favicon, a PNG data URL), MOTD and player count.
// https://minecraft.wiki/w/Java_Edition_protocol/Server_List_Ping
function writeVarInt(value) {
  const bytes = [];
  let v = value >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    bytes.push(b);
  } while (v !== 0);
  return Buffer.from(bytes);
}

function readVarInt(buf, offset) {
  let value = 0;
  let size = 0;
  for (;;) {
    if (offset + size >= buf.length) return null; // need more bytes
    const b = buf[offset + size];
    value |= (b & 0x7f) << (7 * size);
    size++;
    if ((b & 0x80) === 0) return { value, size };
    if (size > 5) throw new Error(tm("VarInt demasiado largo"));
  }
}

async function resolveServerAddress(address) {
  const m = String(address).trim().match(/^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/);
  if (!m) throw new Error(tm("Dirección no válida"));
  const host = m[1].replace(/^\[|\]$/g, "");
  if (m[2]) return { host, port: Number(m[2]) };
  // No explicit port: servers often publish a _minecraft._tcp SRV record
  // (that's how play.example.com can point at another host/port).
  try {
    const [srv] = await dns.promises.resolveSrv(`_minecraft._tcp.${host}`);
    if (srv) return { host: srv.name, port: srv.port };
  } catch {}
  return { host, port: 25565 };
}

function pingMinecraftServer(address, timeoutMs = 6000) {
  return resolveServerAddress(address).then(
    ({ host, port }) =>
      new Promise((resolve, reject) => {
        const socket = net.connect({ host, port });
        let buffer = Buffer.alloc(0);
        let done = false;
        const finish = (err, result) => {
          if (done) return;
          done = true;
          socket.destroy();
          if (err) reject(err);
          else resolve(result);
        };
        socket.setTimeout(timeoutMs, () => finish(new Error(tm("Sin respuesta del servidor"))));
        socket.on("error", (e) => finish(e));
        socket.on("connect", () => {
          const hostBytes = Buffer.from(host, "utf8");
          const portBuf = Buffer.alloc(2);
          portBuf.writeUInt16BE(port);
          const handshake = Buffer.concat([
            writeVarInt(0x00),
            writeVarInt(767), // protocol version; any value works for a status ping
            writeVarInt(hostBytes.length),
            hostBytes,
            portBuf,
            writeVarInt(1), // next state: status
          ]);
          socket.write(Buffer.concat([writeVarInt(handshake.length), handshake]));
          socket.write(Buffer.from([0x01, 0x00])); // status request
        });
        socket.on("data", (chunk) => {
          buffer = Buffer.concat([buffer, chunk]);
          if (buffer.length > 4 * 1024 * 1024) return finish(new Error(tm("Respuesta demasiado grande")));
          try {
            const len = readVarInt(buffer, 0);
            if (!len || buffer.length < len.size + len.value) return;
            let o = len.size;
            const id = readVarInt(buffer, o);
            o += id.size;
            const strLen = readVarInt(buffer, o);
            o += strLen.size;
            const json = JSON.parse(buffer.toString("utf8", o, o + strLen.value));
            finish(null, json);
          } catch (e) {
            finish(e);
          }
        });
      })
  );
}

ipcMain.handle("mc:ping-server", async (_event, { address }) => {
  try {
    const status = await pingMinecraftServer(address);
    const favicon = typeof status?.favicon === "string" && status.favicon.startsWith("data:image/png;base64,") ? status.favicon : null;
    return {
      online: true,
      favicon,
      players: status?.players ? { online: Number(status.players.online) || 0, max: Number(status.players.max) || 0 } : null,
      version: typeof status?.version?.name === "string" ? status.version.name : null,
    };
  } catch (e) {
    return { online: false, favicon: null, players: null, version: null, error: e?.message || String(e) };
  }
});

async function ensureObject(hash, downloadUrl, headers) {
  const cachePath = objectCachePath(hash);
  if (fsSync.existsSync(cachePath)) {
    const actual = await hashFile(cachePath);
    if (actual === hash) return cachePath;
    await fs.unlink(cachePath).catch(() => {});
  }
  const inFlight = inFlightObjects.get(hash);
  if (inFlight) return inFlight;

  const p = (async () => {
    await fs.mkdir(path.dirname(cachePath), { recursive: true });
    // Write to a temp path outside the objects tree so Windows Defender doesn't lock
    // the parent directory while scanning a large partial download.
    const tmpName = `${hash.slice(0, 16)}.tmp.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}`;
    const tmpPath = path.join(os.tmpdir(), tmpName);
    try {
      await downloadFile(downloadUrl, tmpPath, null, headers);
      const actual = await hashFile(tmpPath);
      if (actual !== hash) {
        throw new Error(tm("Hash mismatch para {slice} (got {slice2})", { slice: hash.slice(0, 12), slice2: actual.slice(0, 12) }));
      }
      // Windows may hold the file briefly after close; retry rename with a short delay.
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await fs.rename(tmpPath, cachePath);
          break;
        } catch (e) {
          const raceOk = fsSync.existsSync(cachePath) && (await hashFile(cachePath)) === hash;
          if (raceOk) {
            await fs.unlink(tmpPath).catch(() => {});
            break;
          }
          if (attempt < 2) await new Promise((r) => setTimeout(r, 300));
          else throw e;
        }
      }
      return cachePath;
    } catch (e) {
      await fs.unlink(tmpPath).catch(() => {});
      throw e;
    }
  })();

  inFlightObjects.set(hash, p);
  try {
    return await p;
  } finally {
    inFlightObjects.delete(hash);
  }
}

// Every player of a private repo shares its creator's read-only GitHub token (see
// src/lib/sources.ts) — several friends checking
// for updates or downloading a fresh publish's objects within the same minute can trip
// GitHub's secondary (burst) rate limit even though nobody's anywhere near the
// 5000/hour primary budget. downloadFile's HTTP-error path attaches statusCode/body/
// headers to the error precisely so this can be told apart from a real 403/404 (object
// genuinely never uploaded) instead of counting it as permanently missing — which used
// to tell people to re-publish the modpack over what was actually a few seconds of
// shared congestion.
function isGithubSecondaryRateLimit(err) {
  return err?.statusCode === 403 && typeof err.body === "string" && /secondary rate limit/i.test(err.body);
}

async function ensureObjectWithGithubRetry(hash, downloadUrl, headers) {
  const MAX_ATTEMPTS = 5;
  for (let attempt = 1; ; attempt++) {
    try {
      return await ensureObject(hash, downloadUrl, headers);
    } catch (e) {
      if (!isGithubSecondaryRateLimit(e) || attempt >= MAX_ATTEMPTS) throw e;
      const retryAfter = parseInt(e.headers?.["retry-after"] || "", 10);
      const waitSeconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : Math.min(15 * attempt, 90);
      await new Promise((r) => setTimeout(r, waitSeconds * 1000));
    }
  }
}

async function placeObject(hash, destPath) {
  const cachePath = objectCachePath(hash);
  await fs.mkdir(path.dirname(destPath), { recursive: true });
  try { await fs.unlink(destPath); } catch {}
  try {
    await fs.link(cachePath, destPath);
  } catch {
    await fs.copyFile(cachePath, destPath);
  }
}

function safeJoin(base, rel) {
  const target = path.resolve(base, rel);
  const baseRes = path.resolve(base);
  if (target !== baseRes && !target.startsWith(baseRes + path.sep)) {
    throw new Error(tm("Ruta insegura: {rel}", { rel }));
  }
  return target;
}

// Instance ids become folder names, and published/granted ones come from other
// creators' manifests — never trust them as paths. A single plain folder name
// only: no separators, no "..", nothing Windows forbids in a file name.
function assertSafeInstanceId(id) {
  if (
    typeof id !== "string" ||
    !id ||
    id === "." ||
    id === ".." ||
    /[<>:"/\\|?*\x00-\x1f]/.test(id) ||
    /[. ]$/.test(id)
  ) {
    throw new Error(tm("Id de instancia no válido: {id}", { id }));
  }
  return id;
}

// shell.openExternal hands the URL to Windows, which will happily run other
// protocol handlers (file:, ms-msdt:, search-ms:…) — links come from mod
// descriptions and chat, so only plain web/mail links get through.
const EXTERNAL_URL_PROTOCOLS = new Set(["https:", "http:", "mailto:"]);
function openExternalSafe(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (!EXTERNAL_URL_PROTOCOLS.has(parsed.protocol)) {
    console.warn(`[openExternal] Esquema bloqueado: ${parsed.protocol}`);
    return;
  }
  shell.openExternal(parsed.href);
}

// JSON files holding credentials (auth.json, secrets.json) are encrypted at
// rest with safeStorage (DPAPI on Windows) as { enc: base64 }. Files written
// before this was added are plain JSON — still read, and rewritten encrypted
// by readSecureJson so they get migrated the first time they're loaded.
async function writeSecureJson(file, data) {
  const json = JSON.stringify(data);
  const body = safeStorage.isEncryptionAvailable()
    ? { enc: safeStorage.encryptString(json).toString("base64") }
    : data;
  await fs.writeFile(file, JSON.stringify(body));
}

async function readSecureJson(file) {
  let parsed;
  try {
    parsed = JSON.parse(await fs.readFile(file, "utf8"));
  } catch {
    return null;
  }
  if (parsed && typeof parsed.enc === "string") {
    return JSON.parse(safeStorage.decryptString(Buffer.from(parsed.enc, "base64")));
  }
  if (parsed && safeStorage.isEncryptionAvailable()) {
    await writeSecureJson(file, parsed).catch((e) => console.warn(`[secure-json] No se pudo cifrar ${file}:`, e.message));
  }
  return parsed;
}

let mainWindow = null;

// Small frameless window shown at cold-start while we check for (and, if found,
// silently install) an update — replaces the old opt-in "new version available"
// banner + NSIS progress UI entirely. Only used for a real launch: restoring
// from the tray/dock just re-shows the existing (already-loaded) main window,
// so this never reappears once the app is actually up.
// Seasonal decoration of the splash, for everyone and by date only (no
// setting can turn it on outside these dates): Christmas (snow, the star on
// the logo, the ornament ball) from 1 December to 1 January, with Santa's sleigh
// from the 24th to the 31st; Reyes (the kings' caravan) from 2 to 6 January.
// The only choice is the snow, which the player can switch off in Personalizar
// while it's the season — the renderer mirrors it into settings.json
// (christmasSnow), since the splash can't read the launcher's localStorage.
function splashSeasonQuery() {
  return { lang: getMainLanguage(), ...splashSeason() };
}

function splashSeason() {
  let snow = true;
  try {
    const settings = JSON.parse(fsSync.readFileSync(path.join(APP_DATA_DIR, "settings.json"), "utf8"));
    if (settings.christmasSnow === false) snow = false;
  } catch {}
  const now = new Date();
  const month = now.getMonth(), day = now.getDate();
  const xmas = (extra) => ({ xmas: "1", ...extra, ...(snow ? {} : { nosnow: "1" }) });
  // 24–31 December: Santa's sleigh and "¡Feliz Navidad!" on top of the rest.
  if (month === 11 && day >= 24) return xmas({ santa: "1" });
  if (month === 11 || (month === 0 && day === 1)) return xmas({});
  // Reyes: the three kings' caravan, 2–6 January.
  if (month === 0 && day >= 2 && day <= 6) return { reyes: "1" };
  return {};
}

function createSplashWindow() {
  const win = new BrowserWindow({
    width: 420,
    height: 460,
    icon: appIcoPath(),
    frame: false,
    resizable: false,
    movable: true,
    backgroundColor: "#0d0d0d",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "splash-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  // In front too after an update (revealWhenReady) — it isn't consumed here,
  // the main window still needs it.
  win.once("ready-to-show", () => (revealWhenReady ? bringToFront(win) : win.show()));
  win.loadFile(path.join(__dirname, "splash.html"), { query: splashSeasonQuery() });
  return win;
}

// public/ isn't part of the packaged build (only dist/ and electron/ are —
// see electron-builder.yml), but Vite copies public/* into dist/ at build
// time, so the packaged icon has to come from there instead.
function appIconPath() {
  return path.join(__dirname, isDev ? "../public/logo.png" : "../dist/logo.png");
}

// Window/taskbar and tray icon: the multi-size .ico (16…256 px, each resized
// on its own) so Windows picks a crisp frame instead of shrinking the big PNG.
function appIcoPath() {
  return path.join(__dirname, isDev ? "../public/icon.ico" : "../dist/icon.ico");
}

/**
 * Makes the desktop / Start menu / pinned-taskbar shortcuts show the CURRENT
 * logo. Windows caches shortcut icons by the path they come from, so after the
 * logo changes, a shortcut still taking its icon from ALaunchi.exe can keep
 * showing the old one indefinitely. Instead the shortcuts point at a copy of
 * the icon whose file name carries its content hash: a new logo means a new
 * path Windows has never cached, so it really reloads it. Runs on every start
 * and only touches anything when the icon changed. Packaged Windows builds only
 * (the .ico ships as a plain file via electron-builder's extraResources).
 */
async function refreshShortcutIcons() {
  if (process.platform !== "win32" || !app.isPackaged) return;
  const source = path.join(process.resourcesPath, "app-icon.ico");
  if (!fsSync.existsSync(source)) return;
  const bytes = await fs.readFile(source);
  const hash = crypto.createHash("sha1").update(bytes).digest("hex").slice(0, 10);
  const iconDir = path.join(app.getPath("userData"), "icons");
  const iconPath = path.join(iconDir, `alaunchi-${hash}.ico`);
  await fs.mkdir(iconDir, { recursive: true });
  if (!fsSync.existsSync(iconPath)) await fs.writeFile(iconPath, bytes);

  const appData = app.getPath("appData");
  const shortcuts = [
    path.join(app.getPath("desktop"), "ALaunchi.lnk"),
    path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "ALaunchi.lnk"),
    path.join(appData, "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar", "ALaunchi.lnk"),
  ];
  for (const lnk of shortcuts) {
    if (!fsSync.existsSync(lnk)) continue;
    try {
      const current = shell.readShortcutLink(lnk);
      // Only ALaunchi's own shortcuts, and only when they don't already use this icon.
      if (!/alaunchi\.exe$/i.test(current.target || "")) continue;
      if (path.resolve(current.icon || "").toLowerCase() === iconPath.toLowerCase()) continue;
      if (shell.writeShortcutLink(lnk, "update", { icon: iconPath, iconIndex: 0 })) {
        console.info(`[shortcut-icon] Icono actualizado: ${lnk}`);
      }
    } catch (e) {
      console.warn(`[shortcut-icon] No se pudo actualizar ${lnk}:`, e?.message || e);
    }
  }

  // Older copies (previous logos) aren't referenced by anything anymore.
  for (const name of await fs.readdir(iconDir).catch(() => [])) {
    if (/^alaunchi-[0-9a-f]+\.ico$/i.test(name) && name !== path.basename(iconPath)) {
      await fs.rm(path.join(iconDir, name), { force: true }).catch(() => {});
    }
  }
}

let cachedAppIconDataUrl = null;

// Renderer notification icons need a real image source (the renderer's own UI
// just points <img> at /logo.png, which doesn't resolve the same way from a
// file:// document) — read once and hand back a data: URL.
ipcMain.handle("app:get-icon-data-url", async () => {
  if (cachedAppIconDataUrl) return cachedAppIconDataUrl;
  try {
    const buf = await fs.readFile(appIconPath());
    cachedAppIconDataUrl = `data:image/png;base64,${buf.toString("base64")}`;
  } catch {
    cachedAppIconDataUrl = null;
  }
  return cachedAppIconDataUrl;
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1100,
    height: 680,
    minWidth: 900,
    minHeight: 580,
    frame: false,
    titleBarStyle: "hidden",
    backgroundColor: "#0d0d0d",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: !isDev,
      sandbox: false,
    },
    icon: appIcoPath(),
    show: false,
  });

  // Discord: "En el launcher" only while the window is actually shown.
  win.on("show", updateDiscordPresence);
  win.on("hide", updateDiscordPresence);
  win.on("closed", updateDiscordPresence);

  let revealed = false;
  const reveal = () => {
    if (revealed || win.isDestroyed()) return;
    revealed = true;
    if (revealWhenReady) {
      revealWhenReady = false;
      bringToFront(win);
    } else {
      win.show();
    }
    win.emit("alaunchi-revealed");
  };
  revealMainWindow = reveal;
  win.once("ready-to-show", () => {
    // Startup with the splash up: wait for the renderer's "app:ready" instead
    // (with a fallback, so a stuck renderer can't hide the launcher forever).
    if (awaitingRendererReady) {
      setTimeout(() => {
        if (!revealed) console.warn("[startup] El renderer no avisó de que estaba listo — mostrando la ventana.");
        reveal();
      }, RENDERER_READY_TIMEOUT_MS);
      return;
    }
    reveal();
  });

  // Links inside rendered mod descriptions (Discord/GitHub/etc.) must open in the
  // user's real browser, not navigate the launcher's own window away from the app.
  const isAppUrl = (url) => (isDev ? url.startsWith("http://localhost:5173") : url.startsWith("file://"));
  win.webContents.on("will-navigate", (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    openExternalSafe(url);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!isAppUrl(url)) openExternalSafe(url);
    return { action: "deny" };
  });

  if (isDev) {
    win.loadURL("http://localhost:5173");
    win.webContents.openDevTools({ mode: "detach" });
  } else {
    win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }

  ipcMain.on("window-minimize", () => win.minimize());
  ipcMain.on("window-maximize", () => {
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on("window-close", () => win.close());
  ipcMain.handle("window:is-maximized", () => win.isMaximized());
  ipcMain.handle("app:get-version", () => app.getVersion());
  // bringToFront, not a bare focus(): Windows only flashes the taskbar button
  // when a background window asks for focus (e.g. after the Microsoft login
  // finishes in the browser).
  ipcMain.on("app:focus-window", () => bringToFront(win));

  const sendMaximizedState = () => {
    if (!win.isDestroyed()) win.webContents.send("window-maximized-change", win.isMaximized());
  };
  win.on("maximize", sendMaximizedState);
  win.on("unmaximize", sendMaximizedState);

  // Closing the window (the custom titlebar's X, or Alt+F4) hides it instead of
  // quitting — the game keeps running detached either way, but quitting also
  // kills the playtime watcher and the presence websocket, so a session played
  // with the launcher closed would go untracked. Only an explicit quit (tray
  // menu, or the auto-updater's quitAndInstall) actually exits — unless the
  // player turned off "Seguir en segundo plano" (settings.json closeToTray:
  // false), in which case closing the window quits the whole launcher.
  win.on("close", (event) => {
    if (isQuitting) return;
    if (!closeToTray) {
      isQuitting = true;
      app.quit();
      return;
    }
    event.preventDefault();
    win.hide();
    // Renderer's cue to refresh "when did they last use the launcher" (chat
    // header) — the process survives close-to-tray, so it can just make the
    // Firebase write itself rather than needing anything recorded here.
    if (!win.webContents.isDestroyed()) win.webContents.send("app:closed-to-tray");
  });

  return win;
}

let isQuitting = false;
let tray = null;
// Cached copy of settings.json's closeToTray (default on): the window's
// "close" handler has to decide synchronously, so it can't read the file.
let closeToTray = true;
function applyCloseToTraySetting(settings) {
  closeToTray = settings?.closeToTray !== false;
}

app.on("before-quit", () => {
  isQuitting = true;
});

function buildTrayMenu(win) {
  return Menu.buildFromTemplate([
    { label: tm("Abrir ALaunchi"), click: () => bringToFront(win) },
    { type: "separator" },
    { label: tm("Cerrar"), click: () => app.quit() },
  ]);
}

function createTray(win) {
  const icon = nativeImage.createFromPath(appIcoPath());
  tray = new Tray(icon);
  tray.setToolTip("ALaunchi");
  tray.setContextMenu(buildTrayMenu(win));
  // Only hide when the window is really in front — a window that's "visible"
  // but behind other apps used to be hidden by this click, which is the
  // opposite of what anyone clicking the tray icon wants.
  tray.on("click", () => {
    if (win.isVisible() && win.isFocused() && !win.isMinimized()) win.hide();
    else bringToFront(win);
  });
}

app.whenReady().then(async () => {
  // Nothing in here may stop the window from opening: an exception before
  // launchMain() used to leave a windowless process holding the single-instance
  // lock, so the launcher "didn't open" again until it was killed by hand.
  try {
    await ensureDirs();
  } catch (e) {
    console.error("[startup] No se pudieron crear las carpetas de datos:", e);
  }
  try {
    const settings = JSON.parse(await fs.readFile(path.join(APP_DATA_DIR, "settings.json"), "utf8"));
    applyCloseToTraySetting(settings);
    applyDiscordSetting(settings);
    applyOverlaySetting(settings);
  } catch {}
  // Before any window: the splash, the tray and the renderer's preload all need it.
  try {
    await initAppLanguage();
  } catch (e) {
    console.error("[startup] No se pudo elegir el idioma:", e);
  }
  try {
    reconcileDanglingPlaytimeSessions();
  } catch (e) {
    console.error("[startup] reconcileDanglingPlaytimeSessions falló:", e);
  }
  // Not awaited — nothing about opening the launcher depends on it.
  refreshShortcutIcons().catch((e) => console.warn("[shortcut-icon]", e?.message || e));

  // Consume the flag immediately (not just check it) so a crash-loop or a
  // second manual relaunch right after doesn't replay the sound.
  let justUpdated = false;
  try {
    if (fsSync.existsSync(UPDATE_READY_FLAG)) {
      justUpdated = true;
      fsSync.unlinkSync(UPDATE_READY_FLAG);
    }
  } catch {}
  if (justUpdated) {
    console.info("[startup] Primera apertura tras actualizar.");
    // Relaunched by the installer, not by the user: without this the window
    // opens behind whatever is focused.
    revealWhenReady = true;
  }

  const launchMain = () => {
    if (mainWindow && !mainWindow.isDestroyed()) return;
    mainWindow = createWindow();
    if (!tray) createTray(mainWindow);
  };
  launchMainWindow = launchMain;
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) launchMain();
  });

  // Dev mode has no packaged installer to update, and constantly popping the
  // splash on every `npm run electron:dev` restart would just be noise.
  if (isDev) {
    launchMain();
    return;
  }

  let splash;
  try {
    splash = createSplashWindow();
    splashWindow = splash;
  } catch (e) {
    console.error("[startup] No se pudo crear el splash:", e);
    launchMain();
    return;
  }
  const sendSplashState = (data) => {
    if (!splash.isDestroyed()) splash.webContents.send("splash:state", data);
  };

  let launched = false;
  let updateDownloaded = false;
  let downloadedVersion = null;
  let updateWatchdog = null;
  const proceedToMain = () => {
    if (launched) return;
    launched = true;
    if (updateWatchdog) clearTimeout(updateWatchdog);
    // Keep the splash up through the renderer's own startup (Microsoft session
    // + Firebase sign-in) — the window is revealed on "app:ready".
    awaitingRendererReady = true;
    launchMain();
    mainWindow.once("alaunchi-revealed", () => {
      awaitingRendererReady = false;
      if (!splash.isDestroyed()) splash.close();
      splashWindow = null;
      if (justUpdated) mainWindow.webContents.send("app:update-installed");
    });
  };

  // Forced, silent update: no banner, no confirmation — if a newer version
  // exists, download it (splash switches to "Actualizando..."), then install
  // and relaunch automatically (isSilent, isForceRunAfter) before the player
  // ever reaches the main window. Any failure along the way just falls back
  // to launching the current version rather than blocking forever.
  //
  // The watchdog is a *stall* detector, not a total time limit: it's re-armed on
  // every sign of life (update found, download progress). It used to be a flat
  // 45 s from startup, so anyone whose connection needed longer than that for the
  // ~120 MB installer got the old version opened instead, with the update left for
  // "the next quit" — which, with close-to-tray, practically never comes. That's
  // how players ended up several versions behind.
  const UPDATE_STALL_MS = 45_000;
  const armWatchdog = () => {
    if (launched) return;
    if (updateWatchdog) clearTimeout(updateWatchdog);
    updateWatchdog = setTimeout(() => {
      console.warn(`[AutoUpdate] Sin respuesta tras ${UPDATE_STALL_MS / 1000}s — continuando sin esperar.`);
      proceedToMain();
    }, UPDATE_STALL_MS);
  };
  armWatchdog();

  // A background-downloaded update is installed silently (and the launcher
  // reopens on its own) only when nobody is looking: window hidden in the tray
  // and no game or install running.
  const installUpdateIfIdle = () => {
    if (!updateDownloaded) return;
    const windowHidden = !mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible();
    const busy = runningInstances.size > 0 || activeModpackOps.size > 0;
    if (!windowHidden || busy) return;
    console.info("[AutoUpdate] Launcher inactivo en la bandeja — instalando la actualización.");
    installNow();
  };

  // Hands over to the installer as fast as possible. The NSIS installer looks
  // for running ALaunchi.exe processes before touching any file, and every one
  // still alive (main, GPU, renderers) costs it 1–3 s of "wait, then taskkill"
  // — time in which nothing is on screen. So: start the installer, then drop
  // the tray and every window right away instead of waiting for the normal
  // quit sequence, and force the exit if anything still lingers.
  let installStarted = false;
  const installNow = () => {
    if (installStarted) return;
    installStarted = true;
    isQuitting = true;
    autoUpdater.quitAndInstall(true, true);
    try {
      tray?.destroy();
      tray = null;
    } catch {}
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.destroy();
    }
    setTimeout(() => app.exit(0), 1500).unref?.();
  };

  autoUpdater.logger = console;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false;
  // Without this, checkForUpdates() on an unpacked `electron .` run silently
  // resolves with no update-available/update-not-available/error event at
  // all (just logs "Skip checkForUpdates...") — proceedToMain() would then
  // never fire and the splash spins forever. Reads dev-app-update.yml (see
  // that file's own comment) instead of the packaged app's generated
  // app-update.yml. Only ever true for an unpacked run — the real installed
  // app is always app.isPackaged === true, so this is a no-op there.
  if (!app.isPackaged) autoUpdater.forceDevUpdateConfig = true;
  autoUpdater.on("update-available", (info) => {
    console.info(`[AutoUpdate] Nueva versión disponible: ${info?.version}`);
    armWatchdog();
    sendSplashState({ state: "updating" });
  });
  autoUpdater.on("download-progress", (progress) => {
    armWatchdog();
    sendSplashState({ state: "updating", percent: progress.percent });
  });
  autoUpdater.on("update-downloaded", (info) => {
    console.info(`[AutoUpdate] Descargada ${info?.version}.`);
    updateDownloaded = true;
    downloadedVersion = info?.version ?? null;
    try { fsSync.writeFileSync(UPDATE_READY_FLAG, String(Date.now())); } catch {}
    if (!launched) {
      // A moment for the splash to say it's installing (and that the
      // launcher reopens by itself) before the window goes away.
      sendSplashState({ state: "installing" });
      setTimeout(installNow, 900);
    } else {
      // Downloaded in the background while the launcher is already open — the
      // player may be mid-session, so don't yank it out from under them. Install
      // on the next real quit, sooner if the launcher is idle in the tray, or
      // right away from the titlebar's "Instalar" button (app:install-update).
      autoUpdater.autoInstallOnAppQuit = true;
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("app-update-ready", { version: downloadedVersion });
      }
      installUpdateIfIdle();
    }
  });

  // Titlebar "Nueva actualización" banner: asks on mount (it may have loaded
  // after the update finished downloading) and installs on demand.
  ipcMain.handle("app:get-update-state", () => ({
    ready: updateDownloaded && launched,
    version: downloadedVersion,
  }));
  ipcMain.handle("app:install-update", () => {
    if (!updateDownloaded) return { ok: false, reason: tm("No hay ninguna actualización descargada.") };
    if (runningInstances.size > 0) return { ok: false, reason: tm("Cierra Minecraft antes de actualizar ALaunchi.") };
    if (activeModpackOps.size > 0) {
      return { ok: false, reason: tm("Espera a que termine la instalación o actualización en curso.") };
    }
    // A beat so the renderer's response arrives before the windows go away.
    setTimeout(installNow, 150);
    return { ok: true };
  });
  autoUpdater.on("update-not-available", proceedToMain);
  autoUpdater.on("error", (err) => {
    console.error("Auto-update failed:", err);
    proceedToMain();
  });

  autoUpdater.checkForUpdates().catch((err) => {
    console.error("Auto-update check failed:", err);
    proceedToMain();
  });

  // The update check above only runs on a cold start, but closing the window
  // just sends the launcher to the tray — many players never fully quit it, so
  // they'd never see a new version. Check again every half hour while it runs —
  // a finished download shows the titlebar's "Nueva actualización" banner.
  const BACKGROUND_CHECK_MS = 30 * 60 * 1000;
  setInterval(() => {
    if (!launched || updateDownloaded) return;
    autoUpdater.checkForUpdates().catch((err) => console.warn("[AutoUpdate] Comprobación en segundo plano falló:", err?.message));
  }, BACKGROUND_CHECK_MS);

  setInterval(installUpdateIfIdle, 10 * 60 * 1000);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// Inactivity timeout (not total-duration): a stalled connection — WiFi dropped without
// a FIN/RST, a NAT silently discarding an idle socket — otherwise never emits "error" or
// "finish" at all, so the download's promise (and everything awaiting it: install,
// update, launch) would hang forever with no way to recover short of restarting the app.
// Reset on every chunk of activity so a slow-but-steady multi-hundred-MB download is
// never penalized for its total size, only for going fully silent.
const DOWNLOAD_INACTIVITY_MS = 30_000;

function downloadFile(url, destPath, onProgress, headers, inactivityMs = DOWNLOAD_INACTIVITY_MS) {
  return new Promise((resolve, reject) => {
    const file = fsSync.createWriteStream(destPath);
    const protocol = url.startsWith("https") ? https : http;

    let settled = false;
    let timer = null;
    const clearTimer = () => {
      if (timer) { clearTimeout(timer); timer = null; }
    };
    const resetTimer = () => {
      clearTimer();
      timer = setTimeout(() => {
        request.destroy(new Error(tm("Descarga sin actividad durante {round}s: {value}", { round: Math.round(inactivityMs / 1000), value: url.split("?")[0] })));
      }, inactivityMs);
    };

    // Attach this immediately: the stream can emit "error" (e.g. EPERM from an
    // antivirus briefly locking the temp file) before the HTTP response arrives
    // and handleResponse() attaches its own listener below. An EventEmitter that
    // errors with no listener throws, which crashes the whole main process.
    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimer();
      file.close(() => {
        fsSync.unlink(destPath, () => {});
        reject(err);
      });
    };
    file.on("error", fail);

    const handleResponse = (res) => {
      resetTimer();
      if (res.statusCode === 301 || res.statusCode === 302) {
        settled = true; // ownership of destPath/rejection now belongs to the redirected call
        clearTimer();
        file.close(() => {
          fsSync.unlink(destPath, () => {});
          // Don't forward custom headers (esp. Authorization) to the redirect target —
          // presigned storage URLs reject requests carrying an unexpected Authorization header.
          downloadFile(res.headers.location, destPath, onProgress, undefined, inactivityMs).then(resolve).catch(reject);
        });
        return;
      }
      if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
        // Capture a small body + the response headers (bounded — error bodies are tiny
        // JSON) instead of just discarding them, so a caller talking to an API that
        // needs to tell a rate limit apart from a real 404/403 (see ensureObject's
        // GitHub asset downloads below) actually can.
        let errBody = "";
        res.on("data", (chunk) => {
          if (errBody.length < 4000) errBody += chunk;
        });
        res.on("end", () => {
          const err = new Error(tm("HTTP {statusCode} descargando {value}", { statusCode: res.statusCode, value: url.split("?")[0] }));
          err.statusCode = res.statusCode;
          err.body = errBody;
          err.headers = res.headers;
          fail(err);
        });
        return;
      }
      const total = parseInt(res.headers["content-length"] || "0", 10);
      let downloaded = 0;
      res.on("data", (chunk) => {
        resetTimer();
        downloaded += chunk.length;
        if (onProgress && total > 0) onProgress(Math.round((downloaded / total) * 100));
      });
      res.pipe(file);
      file.on("finish", () => {
        settled = true;
        clearTimer();
        file.close(() => resolve());
      });
      // Errors from here on are also caught by the early "error" listener above.
    };

    const request = headers
      ? protocol.get(url, { headers }, handleResponse)
      : protocol.get(url, handleResponse);
    resetTimer();
    request.on("error", fail);
  });
}

function fetchJson(url, headers) {
  return new Promise((resolve, reject) => {
    const protocol = url.startsWith("https") ? https : http;
    protocol.get(url, { headers: { "User-Agent": "ALaunchi/1.0", ...headers } }, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
          return reject(new Error(tm("HTTP {statusCode} en {url}: {slice}", { statusCode: res.statusCode, url, slice: data.slice(0, 300) })));
        }
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error(tm("Invalid JSON from ") + url)); }
      });
    }).on("error", reject);
  });
}

// Same as fetchJson but returns the raw body — used for maven-metadata.xml,
// which has no JSON equivalent published anywhere for the full Forge version list.
function fetchText(url, headers) {
  return new Promise((resolve, reject) => {
    const protocol = url.startsWith("https") ? https : http;
    protocol.get(url, { headers: { "User-Agent": "ALaunchi/1.0", ...headers } }, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
          return reject(new Error(tm("HTTP {statusCode} en {url}: {slice}", { statusCode: res.statusCode, url, slice: data.slice(0, 300) })));
        }
        resolve(data);
      });
    }).on("error", reject);
  });
}

// Aggregates several third-party schematic-sharing sites (minemev, RedenMC,
// Choculaterie, MCodex) behind one search/details/files API — reverse-engineered
// from the open-source (MIT) LitematicDownloader Minecraft mod's client code,
// since it's not an officially documented public API (only that mod's own docs
// cover it). It can change or go down without notice, hence the fallback mirror.
const MINEMEV_BASE = "https://www.minemev.com/api";
const MINEMEV_FALLBACK_BASE = "https://api.choculaterie.com/api/FallbackModAPI";

async function fetchMinemevJson(pathAndQuery) {
  try {
    return await fetchJson(`${MINEMEV_BASE}${pathAndQuery}`);
  } catch (primaryErr) {
    try {
      return await fetchJson(`${MINEMEV_FALLBACK_BASE}${pathAndQuery}`);
    } catch {
      throw primaryErr; // the primary host's error is the canonical one to surface
    }
  }
}

// Progress of a multi-phase operation (installing an instance, opening it) for
// the Play buttons: every event says which phase is running, a label for it
// ("Descargando Minecraft 1.20.1"), that phase's own 0..1 (null when there's no
// real measure) and the whole operation's 0..1. Each phase owns a slice of the
// bar proportional to its weight; a phase that turns out to be cached just
// gets skipped over. With no measure the bar creeps inside the phase's slice
// so it never looks stuck, and it never goes backwards. A phase made of several
// steps (Java: download, then unpack) gives each its `span` of the phase's
// slice — the label's % stays the step's own. `stop()` (always, in a finally)
// clears the creep timer.
function createPhaseProgress(send, weights) {
  const ids = Object.keys(weights);
  const total = ids.reduce((s, id) => s + weights[id], 0) || 1;
  const sliceOf = (phase) => {
    let start = 0;
    for (const id of ids) {
      if (id === phase) return [start / total, (start + weights[id]) / total];
      start += weights[id];
    }
    return [overall, overall];
  };
  let overall = 0;
  let creep = null;
  let last = "";
  const stopCreep = () => {
    if (creep) clearInterval(creep);
    creep = null;
  };
  const emit = (phase, label, phaseProgress, extra) => {
    const key = `${phase}|${label}|${phaseProgress === null ? "-" : Math.round(phaseProgress * 100)}|${Math.round(overall * 1000)}`;
    if (key === last) return;
    last = key;
    send({ stage: phase, label, phaseProgress, overallProgress: overall, ...extra });
  };
  const set = (phase, label, phaseProgress = null, { span = [0, 1], extra = {} } = {}) => {
    stopCreep();
    const [sliceFrom, sliceTo] = sliceOf(phase);
    const from = sliceFrom + (sliceTo - sliceFrom) * span[0];
    const to = sliceFrom + (sliceTo - sliceFrom) * span[1];
    const p = typeof phaseProgress === "number" && isFinite(phaseProgress) ? Math.min(1, Math.max(0, phaseProgress)) : null;
    overall = Math.max(overall, p === null ? from : from + (to - from) * p);
    emit(phase, label, p, extra);
    if (p === null && to - overall > 0.002) {
      creep = setInterval(() => {
        // Closes 4% of the remaining gap every 400 ms — slows down near the end of the slice.
        overall = Math.min(to - 0.002, overall + (to - overall) * 0.04);
        emit(phase, label, null, extra);
      }, 400);
    }
  };
  return { set, stop: stopCreep, overall: () => overall };
}

// Downloads (if missing) and returns the path to a Minecraft version's vanilla
// client jar, plus its parsed version JSON. Shared by mc:launch (which needs the
// full launch pipeline around it) and the schematic viewer's asset extraction
// (which only needs the jar itself) — one place fetching Mojang's version
// manifest instead of two copies drifting apart.
//
// The version JSON is kept next to the jar (versions/<mc>/<mc>.json), like the
// official launcher and CurseForge do: opening an instance that's already
// installed no longer waits on Mojang's servers (and works if they're down).
// Mojang does very occasionally re-publish an old version's JSON (the Log4Shell
// fix patched 1.7–1.18), so a cached one is refreshed in the background once
// per session — the next launch picks up any change.
const refreshedVersionJsons = new Set();

async function fetchVersionJson(mcVersion, versionJsonPath) {
  const versionManifest = await fetchJson("https://launchermeta.mojang.com/mc/game/version_manifest_v2.json");
  const versionEntry = versionManifest.versions.find((v) => v.id === mcVersion);
  if (!versionEntry) throw new Error(tm("Minecraft version {mcVersion} not found", { mcVersion }));
  const versionJson = await fetchJson(versionEntry.url);
  if (!versionJson?.downloads?.client?.url || !versionJson.assetIndex) {
    throw new Error(tm("JSON de versión incompleto para Minecraft {mcVersion}", { mcVersion }));
  }
  // Temp + rename: a half-written file must never be read as the cache.
  const tmpPath = `${versionJsonPath}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(versionJson));
  await fs.rename(tmpPath, versionJsonPath).catch(async (e) => {
    await fs.unlink(tmpPath).catch(() => {});
    throw e;
  });
  refreshedVersionJsons.add(mcVersion);
  return versionJson;
}

async function ensureClientJar(mcVersion, onProgress) {
  const versionDir = path.join(CACHE_DIR, "versions", mcVersion);
  await fs.mkdir(versionDir, { recursive: true });
  const clientJarPath = path.join(versionDir, `${mcVersion}.jar`);
  const versionJsonPath = path.join(versionDir, `${mcVersion}.json`);

  let versionJson = null;
  try {
    const cached = JSON.parse(await fs.readFile(versionJsonPath, "utf8"));
    if (cached?.downloads?.client?.url && cached.assetIndex) versionJson = cached;
  } catch {}
  if (versionJson) {
    if (!refreshedVersionJsons.has(mcVersion)) {
      refreshedVersionJsons.add(mcVersion);
      fetchVersionJson(mcVersion, versionJsonPath).catch((e) =>
        console.warn(`[versions] No se pudo refrescar el JSON de ${mcVersion} (se usa el guardado):`, e.message)
      );
    }
  } else {
    versionJson = await fetchVersionJson(mcVersion, versionJsonPath);
  }

  if (!fsSync.existsSync(clientJarPath)) {
    await downloadFile(versionJson.downloads.client.url, clientJarPath, onProgress || (() => {}));
  }
  return { clientJarPath, versionJson };
}

// General authenticated request (PUT/POST/DELETE) with an optional JSON body.
// Used for the Mojang profile-mutation endpoints (skin/cape), which fetchJson's
// GET-only shape can't cover. Resolves with the parsed JSON body regardless of
// status code — callers check statusCode themselves since Mojang's error
// payloads (e.g. "cape not owned") are useful to show the user, not just log.
function httpRequestJson(url, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const bodyStr = body !== undefined ? JSON.stringify(body) : undefined;
    const protocol = url.startsWith("https") ? https : http;
    const req = protocol.request(
      url,
      {
        method,
        headers: {
          "User-Agent": "ALaunchi/1.0",
          ...(bodyStr ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(bodyStr) } : {}),
          ...headers,
        },
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          let parsed = null;
          try { parsed = data ? JSON.parse(data) : null; } catch {}
          resolve({ statusCode: res.statusCode ?? 0, body: parsed, raw: data });
        });
      }
    );
    req.on("error", reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

// Uploads a PNG (as a multipart/form-data field named "file") plus a couple of
// plain text fields, hand-rolled since Node's http module has no multipart
// helper of its own. Used for the Mojang skin-upload endpoint.
function uploadMultipart(url, { headers = {}, fields = {}, fileFieldName, fileBuffer, fileName }) {
  return new Promise((resolve, reject) => {
    const boundary = `----ALaunchiBoundary${crypto.randomBytes(16).toString("hex")}`;
    const parts = [];
    for (const [name, value] of Object.entries(fields)) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
    }
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${fileFieldName}"; filename="${fileName}"\r\nContent-Type: image/png\r\n\r\n`
    ));
    parts.push(fileBuffer);
    parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
    const bodyBuf = Buffer.concat(parts);

    const protocol = url.startsWith("https") ? https : http;
    const req = protocol.request(
      url,
      {
        method: "POST",
        headers: {
          "User-Agent": "ALaunchi/1.0",
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": bodyBuf.length,
          ...headers,
        },
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          let parsed = null;
          try { parsed = data ? JSON.parse(data) : null; } catch {}
          resolve({ statusCode: res.statusCode ?? 0, body: parsed, raw: data });
        });
      }
    );
    req.on("error", reject);
    req.write(bodyBuf);
    req.end();
  });
}

// ─── PLAYTIME TRACKING ──────────────────────────────────────────────────────
// Minecraft is spawned detached and unref'd (see mc:launch) so closing the
// launcher never kills the game — which means we can't rely on a child.on("exit")
// event, since that only fires while this process is still alive to hear it.
// Instead we poll the pid and persist an in-progress session to disk, so a
// session survives the launcher being closed and reopened while the game is
// still running (reconciled at startup below).
const activePlaytimeWatchers = new Map(); // modpackId -> intervalId

function isPidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Every handler that only receives a bare modpackId (not whether it's a
// GitHub-published pack or a locally-created one) resolves its real folder
// through here rather than assuming INSTANCES_DIR — checks CUSTOM_INSTANCES_DIR
// first since that's the smaller, cheaper-to-rule-out set, and falls back to
// INSTANCES_DIR (also the right default for an id that doesn't exist in either
// yet, e.g. a brand-new GitHub modpack about to be installed for the first time).
function instanceDirFor(modpackId) {
  assertSafeInstanceId(modpackId);
  const customPath = path.join(CUSTOM_INSTANCES_DIR, modpackId);
  if (fsSync.existsSync(customPath)) return customPath;
  return path.join(INSTANCES_DIR, modpackId);
}

async function creditPlaytimeAndClearSession(modpackId, startedAt) {
  const metaPath = path.join(instanceDirFor(modpackId), "alaunchi-meta.json");
  let totalPlaytimeMs = 0;
  let accountUuid = null;
  const sessionMs = Math.max(0, Date.now() - startedAt);
  try {
    const meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
    accountUuid = meta.activeSession?.accountUuid || null;
    const previousTotal = meta.totalPlaytimeMs || 0;
    meta.totalPlaytimeMs = previousTotal + sessionMs;
    totalPlaytimeMs = meta.totalPlaytimeMs;
    // Time per account: this file is shared by every account used on this PC, so
    // the instance total alone would credit one account with another's hours.
    // Whatever was counted before this existed goes to the first account that
    // plays afterwards (almost always the owner).
    if (accountUuid) {
      const byAccount = meta.playtimeByAccount && typeof meta.playtimeByAccount === "object" ? meta.playtimeByAccount : {};
      if (!meta.playtimeByAccount) byAccount[accountUuid] = previousTotal;
      byAccount[accountUuid] = (byAccount[accountUuid] || 0) + sessionMs;
      meta.playtimeByAccount = byAccount;
    }
    delete meta.activeSession;
    await fs.writeFile(metaPath, JSON.stringify(meta, null, 2));
  } catch (e) {
    console.warn(`[Playtime] No se pudo actualizar el tiempo jugado de ${modpackId}:`, e.message);
  }
  // Main process has no Firebase/GitHub credentials (renderer-only, by design) —
  // just tell the renderer which modpack's session ended (the session's length
  // and which account played it) so it can mark itself offline and ADD the
  // session to the playtime published to presence/profile. Adding (not
  // overwriting with this PC's total) is what keeps the real time when the
  // account is also used on another PC or this one has been reinstalled.
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("playtime:session-ended", { modpackId, totalPlaytimeMs, sessionMs, accountUuid });
  }
}

// Also registers the instance in runningInstances (drives the Play/Cerrar buttons),
// which is why it polls every 2 s: the button has to go back to "Jugar" right after
// the game closes. process.kill(pid, 0) is just a syscall, so this is cheap.
// `info` ({ name, mcVersion, loaderType }) only feeds the Discord presence.
function watchProcessForPlaytime(modpackId, pid, startedAt, initialState = "running", info = null) {
  const existing = activePlaytimeWatchers.get(modpackId);
  if (existing) clearInterval(existing);
  runningInstances.set(modpackId, { pid, state: initialState, info: { name: modpackId, ...info, startedAt } });
  broadcastRunState();
  const interval = setInterval(() => {
    if (isPidAlive(pid)) return;
    clearInterval(interval);
    activePlaytimeWatchers.delete(modpackId);
    if (runningInstances.get(modpackId)?.pid === pid) {
      runningInstances.delete(modpackId);
      broadcastRunState();
    }
    // Both write alaunchi-meta.json: one after the other.
    creditPlaytimeAndClearSession(modpackId, startedAt).then(() => recordSessionOutcome(modpackId, startedAt, info));
  }, 2000);
  activePlaytimeWatchers.set(modpackId, interval);
}

// On startup, pick back up any session left running by a previous launcher
// process (closed or crashed mid-game) — resume watching it if the game is
// still alive, or drop the stale marker if it isn't (its real end time is
// unknowable at this point, so we don't guess — that session's tail just
// goes uncounted rather than risking an inflated total).
async function reconcileDanglingPlaytimeSessions() {
  for (const baseDir of [INSTANCES_DIR, CUSTOM_INSTANCES_DIR]) {
    try {
      const entries = await fs.readdir(baseDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const metaPath = path.join(baseDir, entry.name, "alaunchi-meta.json");
        if (!fsSync.existsSync(metaPath)) continue;
        try {
          const meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
          if (!meta.activeSession) continue;
          const { pid, startedAt, displayName, mcVersion, loaderType, imageUrl, groupKey } = meta.activeSession;
          if (isPidAlive(pid)) {
            watchProcessForPlaytime(entry.name, pid, startedAt, "running", {
              name: displayName || meta.name || entry.name,
              mcVersion,
              loaderType,
              imageUrl: imageUrl || null,
              groupKey: groupKey || null,
            });
          } else {
            delete meta.activeSession;
            await fs.writeFile(metaPath, JSON.stringify(meta, null, 2));
          }
        } catch {}
      }
    } catch {}
  }
}

// ─── DIAGNÓSTICO DE CRASHEOS ────────────────────────────────────────────────
// Every session end is checked for a crash (electron/crash-diagnosis.js) and
// counted in alaunchi-meta.json#crashStats: `consecutive` crashes in a row
// (a clean exit resets it) — from the 3rd the renderer offers a diagnosis
// (components/crash-watcher.tsx). The diagnosis itself only reads; fixes go
// through crash:apply-fix, which re-validates every path it touches.

async function recordSessionOutcome(modpackId, startedAt, info) {
  let instanceDir;
  try {
    instanceDir = instanceDirFor(modpackId);
  } catch {
    return;
  }
  const outcome = await detectCrash({ instanceDir, startedAt }).catch(() => ({ crashed: false }));
  const metaPath = path.join(instanceDir, "alaunchi-meta.json");
  let meta;
  try {
    meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
  } catch {
    return;
  }
  const prev = meta.crashStats || {};
  // F3 + C: closed on purpose — neither a crash nor proof the instance works.
  if (outcome.manual) return;
  if (!outcome.crashed) {
    // lastCleanAt: the diagnosis lists what changed since the game last closed fine.
    meta.crashStats = { ...prev, consecutive: 0, streakStartedAt: null, lastCleanAt: Date.now() };
    await fs.writeFile(metaPath, JSON.stringify(meta, null, 2)).catch(() => {});
    return;
  }
  const now = Date.now();
  const stats = {
    lastCleanAt: prev.lastCleanAt || null,
    consecutive: (prev.consecutive || 0) + 1,
    streakStartedAt: prev.consecutive ? prev.streakStartedAt || now : now,
    lastCrashAt: now,
    lastReason: outcome.reason,
    lastDescription: outcome.description || null,
    total: (prev.total || 0) + 1,
  };
  meta.crashStats = stats;
  await fs.writeFile(metaPath, JSON.stringify(meta, null, 2)).catch(() => {});
  console.warn(`[Crash] ${modpackId}: ${outcome.reason}${outcome.description ? ` — ${outcome.description}` : ""} (${stats.consecutive} seguidos)`);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("instance:crashed", { modpackId, name: info?.name || meta.name || modpackId, ...stats });
  }
}

async function currentRamMbFor(meta) {
  if (Number(meta?.maxMemoryMb) >= 512) return Math.round(meta.maxMemoryMb);
  try {
    const settings = JSON.parse(await fs.readFile(path.join(APP_DATA_DIR, "settings.json"), "utf8"));
    if (settings.maxMemoryMb && settings.maxMemoryMb >= 512) return Math.round(settings.maxMemoryMb);
  } catch {}
  return 2048; // mc:launch's default
}

ipcMain.handle("crash:diagnose", async (event, { modpackId, canRepairFromSource, mcVersion, loaderType }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const instanceDir = instanceDirFor(modpackId);
  let meta = {};
  try {
    meta = JSON.parse(await fs.readFile(path.join(instanceDir, "alaunchi-meta.json"), "utf8")) || {};
  } catch {}
  const mc = meta.minecraftVersion || mcVersion || "";
  const versionJson = mc
    ? await fs.readFile(path.join(CACHE_DIR, "versions", mc, `${mc}.json`), "utf8").then(JSON.parse, () => null)
    : null;
  const javaMajor = versionJson?.javaVersion?.majorVersion ?? null;
  return diagnoseInstance(
    {
      instanceDir,
      meta,
      mcVersion: mc,
      loaderType: meta.loaderType || loaderType || "vanilla",
      cacheDir: CACHE_DIR,
      librariesDir: path.join(CACHE_DIR, "libraries"),
      assetsDir: path.join(CACHE_DIR, "assets"),
      javaMajor,
      javaPath: javaMajor ? await getJavaPathForMajor(javaMajor) : null,
      currentRamMb: await currentRamMbFor(meta),
      totalRamMb: Math.round(os.totalmem() / 1048576),
      hashFile,
      hashFileSha1: (p) => cachedSha1(p),
      isUsableLaunchFile,
      isPlayerEditableFile,
      disabledSuffix: DISABLED_SUFFIX,
      execFile: execFileAsync,
      canRepairFromSource: !!canRepairFromSource,
      // Locked online instances can't get new mods (enforceContentLock would delete them).
      canInstallContent: !contentLocks.has(modpackId),
    },
    (label, progress) => win?.webContents.send("crash:diagnose-progress", { modpackId, label, progress })
  );
});

/** An absolute path the renderer sent back: only ever inside `base`. */
function assertInside(base, p) {
  const rel = path.relative(base, path.resolve(String(p || "")));
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(tm("Ruta fuera de la carpeta permitida."));
  return path.resolve(String(p));
}

// What each mod jar declares as required/optional dependencies (the manager's "missing
// dependency" warning trusts the jar over Modrinth's page). { "mods/x.jar": {required, optional} | null }
// Google Translate's free "gtx" endpoint for the renderer (descriptions of Modrinth/CurseForge
// content, services/translate.ts). Asked from here, not from the page: Google answers Electron's
// Chromium with 429 "Sorry…" after a handful of requests while the same request from Node keeps
// working — that's why the installed app never translated anything. At most 3 at a time: one long
// description is one request per text run between its HTML tags.
const TRANSLATE_LANGS = new Set(["es", "en", "ja"]);
let translateActive = 0;
const translateWaiting = [];
// After a real 429 (it came back twice), nothing goes to Google for a while: every request that
// was queued behind it would only get another 429 — a CurseForge description used to log dozens.
const TRANSLATE_PAUSE_MS = 5 * 60_000;
let translatePausedUntil = 0;
async function withTranslateSlot(fn) {
  if (translateActive >= 3) await new Promise((r) => translateWaiting.push(r));
  translateActive++;
  try {
    return await fn();
  } finally {
    translateActive--;
    translateWaiting.shift()?.();
  }
}
ipcMain.handle("translate:google", async (_event, { text, target }) => {
  if (typeof text !== "string" || !text.trim() || text.length > 20000) return { ok: false, status: 0 };
  if (!TRANSLATE_LANGS.has(target)) return { ok: false, status: 0 };
  if (Date.now() < translatePausedUntil) return { ok: false, status: 429, paused: true };
  return withTranslateSlot(async () => {
    // Paused while this one waited for its turn.
    if (Date.now() < translatePausedUntil) return { ok: false, status: 429, paused: true };
    try {
      const ask = () =>
        fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${target}&dt=t`, {
          method: "POST",
          body: new URLSearchParams({ q: text }),
          signal: AbortSignal.timeout(15000),
        });
      let res = await ask();
      // A lone 429 now and then clears up in a moment; a second one is a real limit.
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, 1500));
        res = await ask();
      }
      if (res.status === 429) {
        // Another request may have started the pause already: say it once.
        if (Date.now() >= translatePausedUntil) {
          console.warn(`[translate] Google respondió 429: sin traducciones durante ${TRANSLATE_PAUSE_MS / 60_000} min`);
        }
        translatePausedUntil = Date.now() + TRANSLATE_PAUSE_MS;
        return { ok: false, status: 429, paused: true };
      }
      if (!res.ok) {
        console.warn(`[translate] Google respondió ${res.status}`);
        return { ok: false, status: res.status };
      }
      const data = await res.json();
      // Only the translated runs: [[["traducción", "original", …], …], …]
      const segments = Array.isArray(data?.[0]) ? data[0].map((s) => (Array.isArray(s) && typeof s[0] === "string" ? s[0] : "")) : null;
      return segments ? { ok: true, status: res.status, segments } : { ok: false, status: res.status };
    } catch (e) {
      console.warn("[translate] Fallo de red:", e.message);
      return { ok: false, status: 0 };
    }
  });
});

ipcMain.handle("mods:declared-deps", async (_event, { modpackId, paths }) => {
  const instanceDir = instanceDirFor(assertSafeInstanceId(modpackId));
  const out = {};
  for (const rel of (Array.isArray(paths) ? paths : []).slice(0, 500)) {
    if (typeof rel !== "string" || !/^mods\/[^/\\]+\.jar(\.disabled)?$/i.test(rel)) continue;
    out[rel] = await readDeclaredDeps(safeJoin(instanceDir, rel));
  }
  return out;
});

ipcMain.handle("crash:apply-fix", async (_event, { modpackId, fix }) => {
  if (runningInstances.has(modpackId)) throw new Error(tm("Cierra Minecraft antes de aplicar el arreglo."));
  if (activeModpackOps.has(modpackId)) throw new Error(tm("Espera a que termine la instalación o el lanzamiento."));
  const instanceDir = instanceDirFor(modpackId);
  switch (fix?.kind) {
    case "disable-mods": {
      let done = 0;
      for (const rel of Array.isArray(fix.paths) ? fix.paths : []) {
        if (!/^mods\/[^/]+\.jar$/i.test(rel)) continue;
        const from = safeJoin(instanceDir, rel);
        if (!fsSync.existsSync(from)) continue;
        let to = `${from}${DISABLED_SUFFIX}`;
        // Already a disabled copy with that name: keep both (still listed as a disabled mod).
        if (fsSync.existsSync(to)) to = `${from.replace(/\.jar$/i, "")}-${Date.now()}.jar${DISABLED_SUFFIX}`;
        await fs.rename(from, to);
        done++;
      }
      return { success: true, done };
    }
    case "delete-cache-files":
    case "reset-loader": {
      const files = (Array.isArray(fix.paths) ? fix.paths : []).map((p) => assertInside(CACHE_DIR, p));
      if (fix.kind === "reset-loader" && /^(forge|neoforge)$/.test(fix.loaderType || "") && files.length === 0) {
        // From the log alone we don't know which build: drop this loader's install caches, all rebuilt on demand.
        for (const n of await fs.readdir(CACHE_DIR).catch(() => [])) {
          if (n.startsWith(`${fix.loaderType}-`) && /-v\d+-(profile|outputs)\.json$/.test(n)) files.push(path.join(CACHE_DIR, n));
        }
      }
      for (const f of files) await fs.unlink(f).catch(() => {});
      return { success: true, done: files.length };
    }
    case "clear-fabric-cache":
      await fs.rm(path.join(instanceDir, ".fabric"), { recursive: true, force: true });
      return { success: true };
    case "reset-config": {
      const rel = String(fix.path || "");
      if (!/^(config|defaultconfigs)\//.test(rel) && !/^(options|optionsof|optionsshaders)\.txt$/.test(rel)) throw new Error(tm("Solo archivos de configuración."));
      const p = safeJoin(instanceDir, rel);
      const bak = `${p}.alaunchi-bak`;
      await fs.rm(bak, { force: true }).catch(() => {});
      await fs.rename(p, bak);
      return { success: true };
    }
    case "set-ram": {
      const mb = Math.round(Number(fix.mb));
      if (!(mb >= 512 && mb <= 65536)) throw new Error(tm("Cantidad de memoria no válida."));
      const metaPath = path.join(instanceDir, "alaunchi-meta.json");
      const meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
      meta.maxMemoryMb = mb;
      await fs.writeFile(metaPath, JSON.stringify(meta, null, 2));
      return { success: true };
    }
    case "update-loader": {
      // Only instances that pin their Fabric build (custom/imported); online ones already use the latest.
      if (fix.loaderType !== "fabric") throw new Error(tm("Solo se puede actualizar Fabric Loader desde aquí."));
      const metaPath = path.join(instanceDir, "alaunchi-meta.json");
      const meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
      if (String(meta.loaderType || "").toLowerCase() !== "fabric" || !meta.minecraftVersion) throw new Error(tm("Esta instancia no usa Fabric."));
      const versions = await fabricVersionsForMc(meta.minecraftVersion);
      const num = (v) => String(v).split(/[-+]/)[0].split(".").map(Number);
      const cmp = (a, b) => { const x = num(a), y = num(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
      const min = typeof fix.minVersion === "string" && /^\d+(\.\d+)*$/.test(fix.minVersion) ? fix.minVersion : null;
      const fits = versions.filter((v) => !min || cmp(v.version, min) >= 0);
      const pick = fits.find((v) => v.stable) || fits[0];
      if (!pick) throw new Error(tm("No hay ninguna versión de Fabric Loader {min} para Minecraft {mc}.", { min: min ? `>= ${min}` : "", mc: meta.minecraftVersion }));
      meta.loaderVersion = pick.version;
      await fs.writeFile(metaPath, JSON.stringify(meta, null, 2));
      return { success: true, version: pick.version };
    }
    case "disable-shaders":
      return { success: true, done: await disableShaders(instanceDir) };
    case "set-toml-option": {
      // Only Forge/NeoForge's "delete the erroring entity instead of crashing" switches, per world.
      const rel = String(fix.path || "");
      const key = String(fix.key || "");
      if (!/^saves\/[^/\\]+\/serverconfig\/(forge|neoforge)-server\.toml$/.test(rel)) throw new Error(tm("Archivo no permitido."));
      if (!["removeErroringEntities", "removeErroringBlockEntities", "removeErroringTileEntities"].includes(key)) throw new Error(tm("Opción no permitida."));
      const p = safeJoin(instanceDir, rel);
      const text = await fs.readFile(p, "utf8");
      const next = text.replace(new RegExp(`^(\\s*${key}\\s*=\\s*)false`, "m"), "$1true");
      if (next === text) return { success: true, done: 0 };
      await fs.copyFile(p, `${p}.alaunchi-bak`);
      await fs.writeFile(p, next);
      return { success: true, done: 1 };
    }
    case "restore-level-dat": {
      const world = String(fix.world || "");
      if (!world || /[\\/]|^\.\.?$/.test(world)) throw new Error(tm("Mundo no válido."));
      const worldDir = safeJoin(instanceDir, `saves/${world}`);
      const cur = path.join(worldDir, "level.dat");
      const old = path.join(worldDir, "level.dat_old");
      if (!fsSync.existsSync(old)) throw new Error(tm("No hay copia anterior de ese mundo."));
      if (fsSync.existsSync(cur)) {
        await fs.rm(`${cur}.alaunchi-bak`, { force: true });
        await fs.rename(cur, `${cur}.alaunchi-bak`);
      }
      await fs.copyFile(old, cur);
      return { success: true };
    }
    case "install-mod": {
      // The renderer resolved the version on Modrinth; only its CDN, and only a jar that really is `modId`.
      if (contentLocks.has(modpackId)) throw new Error(tm("El creador ha bloqueado el contenido de esta instancia."));
      const modId = String(fix.modId || "");
      const filename = path.basename(String(fix.filename || ""));
      let url;
      try {
        url = new URL(String(fix.url || ""));
      } catch {
        throw new Error(tm("Descarga no válida."));
      }
      if (url.protocol !== "https:" || url.hostname !== "cdn.modrinth.com") throw new Error(tm("Solo se instalan mods de Modrinth."));
      if (!/^[\w.+-]+\.jar$/i.test(filename) || !/^[a-z0-9_.-]{1,64}$/i.test(modId)) throw new Error(tm("Mod no válido."));
      const modsDir = path.join(instanceDir, "mods");
      await fs.mkdir(modsDir, { recursive: true });
      const target = safeJoin(instanceDir, `mods/${filename}`);
      const tmp = path.join(modsDir, `.alaunchi-${Date.now().toString(36)}.part`);
      try {
        await downloadFile(url.toString(), tmp, null);
        if (fix.sha1 && (await hashFileSha1(tmp)) !== fix.sha1) throw new Error(tm("El archivo descargado no coincide con el de Modrinth."));
        const check = await jarProvides(tmp, modId);
        if (!check.ok) throw new Error(tm("Lo que hay en Modrinth con ese nombre no es el mod \"{modId}\" que falta. Búscalo a mano en la pestaña Mods.", { modId }));
        await fs.rename(tmp, target);
      } catch (e) {
        await fs.unlink(tmp).catch(() => {});
        throw e;
      }
      return { success: true, path: `mods/${filename}` };
    }
    case "reinstall-java": {
      const major = Number(fix.major);
      if (!Number.isInteger(major) || major < 8 || major > 99) throw new Error(tm("Versión de Java no válida."));
      await fs.rm(path.join(JAVA_DIR, String(major)), { recursive: true, force: true });
      return { success: true };
    }
    default:
      throw new Error(tm("Arreglo desconocido."));
  }
});

ipcMain.handle("mc:get-installed-modpacks", async () => {
  const installed = {};
  for (const baseDir of [INSTANCES_DIR, CUSTOM_INSTANCES_DIR]) {
    try {
      const entries = await fs.readdir(baseDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const metaPath = path.join(baseDir, entry.name, "alaunchi-meta.json");
          if (fsSync.existsSync(metaPath)) {
            const meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
            installed[entry.name] = meta;
          }
        }
      }
    } catch {}
  }
  return installed;
});

// ─── INSTANCIAS PERSONALIZADAS (creadas localmente, sin catálogo de GitHub) ──

function slugifyInstanceName(name) {
  const base = (name || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(new RegExp("[\\u0300-\\u036f]", "g"), "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return base || "instancia";
}

async function generateInstanceId(name) {
  const base = slugifyInstanceName(name);
  let id = base;
  // Check both folders — a custom instance's id must be unique against
  // GitHub-published packs too, since mc:get-installed-modpacks merges both
  // into one flat {id: meta} map for the renderer.
  while (fsSync.existsSync(path.join(CUSTOM_INSTANCES_DIR, id)) || fsSync.existsSync(path.join(INSTANCES_DIR, id))) {
    id = `${base}-${crypto.randomBytes(3).toString("hex")}`;
  }
  return id;
}

ipcMain.handle("instances:create", async (_, { name, loaderType, minecraftVersion, loaderVersion, iconDataUrl, bannerDataUrl }) => {
  const id = await generateInstanceId(name);
  const instanceDir = path.join(CUSTOM_INSTANCES_DIR, id);
  await fs.mkdir(path.join(instanceDir, "mods"), { recursive: true });
  await fs.mkdir(path.join(instanceDir, "resourcepacks"), { recursive: true });
  await fs.mkdir(path.join(instanceDir, "shaderpacks"), { recursive: true });

  const meta = {
    id,
    name,
    version: "1",
    minecraftVersion,
    loaderType,
    loaderVersion: loaderVersion || undefined,
    iconDataUrl: iconDataUrl || undefined,
    bannerDataUrl: bannerDataUrl || undefined,
    installedAt: Date.now(),
    source: "custom",
  };
  await fs.writeFile(path.join(instanceDir, "alaunchi-meta.json"), JSON.stringify(meta, null, 2));
  return meta;
});

// Duplicates a private instance: the whole folder (mods, configs, saves,
// resource packs, options…) under a new id, with its own name. Per-instance
// history (playtime, the in-progress session marker, where it was imported
// from) belongs to the original and doesn't carry over. Refused while the
// instance is running — Windows keeps files like saves/*/session.lock open.
ipcMain.handle("instances:duplicate", async (_, { id, name, markAsCopy }) => {
  assertSafeInstanceId(id);
  const cleanName = String(name || "").trim().slice(0, 64);
  if (!cleanName) throw new Error(tm("El nombre no puede estar vacío."));
  const srcDir = path.join(CUSTOM_INSTANCES_DIR, id);
  if (!fsSync.existsSync(path.join(srcDir, "alaunchi-meta.json"))) throw new Error(tm("Solo se pueden duplicar instancias privadas."));
  if (runningInstances.has(id)) throw new Error(tm("Cierra el juego antes de duplicar esta instancia."));

  const newId = await generateInstanceId(cleanName);
  const destDir = path.join(CUSTOM_INSTANCES_DIR, newId);
  try {
    await fs.cp(srcDir, destDir, { recursive: true, errorOnExist: true, force: false });
    const meta = JSON.parse(await fs.readFile(path.join(destDir, "alaunchi-meta.json"), "utf8"));
    delete meta.totalPlaytimeMs;
    delete meta.activeSession;
    delete meta.importedFrom;
    // "Untouched copy" marker (the Hub shows a ↺ on it): only when the copy kept
    // the suggested "… - copia" name; dropped as soon as its name or images
    // change (instances:update-settings). Never inherited from a copied copy.
    delete meta.duplicatedFrom;
    if (markAsCopy) meta.duplicatedFrom = { id, at: Date.now() };
    const next = { ...meta, id: newId, name: cleanName, installedAt: Date.now(), source: "custom" };
    await fs.writeFile(path.join(destDir, "alaunchi-meta.json"), JSON.stringify(next, null, 2));
    return next;
  } catch (e) {
    await fs.rm(destDir, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
});

// ─── IMPORTAR DESDE CURSEFORGE ───────────────────────────────────────────────
// CurseForge keeps each instance in <root>/minecraft/Instances/<folder> with a
// minecraftinstance.json describing it (game version, exact modloader build,
// installed addons…) next to the regular game folders. Importing creates an
// ALaunchi custom instance with the same Minecraft + loader and copies the
// game folders over; the CurseForge instance itself is never touched.

// baseModLoader.type in minecraftinstance.json.
const CURSEFORGE_LOADERS = { 1: "forge", 4: "fabric", 5: "quilt", 6: "neoforge" };

// CurseForge's own files and per-session leftovers — not instance content.
const CURSEFORGE_SKIP = new Set([
  "minecraftinstance.json",
  "manifest.json",
  "modlist.html",
  ".curseclient",
  "logs",
  "crash-reports",
  "downloads",
  "usercache.json",
  "usernamecache.json",
]);

function defaultCurseForgeInstancesDir() {
  return path.join(os.homedir(), "curseforge", "minecraft", "Instances");
}

// Remembered when the user picks a different folder by hand.
const CURSEFORGE_DIR_FILE = path.join(app.getPath("userData"), "curseforge-dir.json");

async function curseForgeInstancesDir() {
  try {
    const saved = JSON.parse(await fs.readFile(CURSEFORGE_DIR_FILE, "utf8"))?.dir;
    if (saved && fsSync.existsSync(saved)) return saved;
  } catch {}
  return defaultCurseForgeInstancesDir();
}

/** Accepts the CurseForge root, its minecraft/ folder or Instances/ itself. */
function normalizeCurseForgeDir(dir) {
  for (const candidate of [dir, path.join(dir, "Instances"), path.join(dir, "minecraft", "Instances")]) {
    if (fsSync.existsSync(candidate) && path.basename(candidate).toLowerCase() === "instances") return candidate;
  }
  return null;
}

// The picture an imported instance gets when it had none (public/instances/
// default-icon.png; packaged: dist/instances/…), resized per use.
const defaultIconCache = new Map();
function defaultInstanceIcon(size) {
  if (defaultIconCache.has(size)) return defaultIconCache.get(size);
  let out = null;
  try {
    const file = path.join(__dirname, isDev ? "../public/instances/default-icon.png" : "../dist/instances/default-icon.png");
    const img = nativeImage.createFromPath(file);
    if (!img.isEmpty()) out = img.resize({ width: size, height: size, quality: "good" }).toDataURL();
  } catch {}
  defaultIconCache.set(size, out);
  return out;
}

async function readCurseForgeInstance(instancesDir, folder, iconSize = 96) {
  const dir = path.join(instancesDir, folder);
  let info;
  try {
    info = JSON.parse((await fs.readFile(path.join(dir, "minecraftinstance.json"), "utf8")).replace(/^﻿/, ""));
  } catch {
    return null; // not a CurseForge instance folder
  }
  const base = info.baseModLoader || null;
  const loaderType = base ? CURSEFORGE_LOADERS[base.type] || "unknown" : "vanilla";
  let unsupported = null;
  if (loaderType === "quilt") unsupported = tm("ALaunchi no es compatible con Quilt");
  else if (loaderType === "unknown") unsupported = tm("Modloader desconocido");
  else if (!info.gameVersion) unsupported = tm("No indica la versión de Minecraft");

  // Instance picture: a custom one if set, else the pack's icon.png.
  let iconDataUrl = null;
  for (const candidate of [info.profileImagePath, path.join(dir, "icon.png")]) {
    if (!candidate || !fsSync.existsSync(candidate)) continue;
    try {
      const img = nativeImage.createFromPath(candidate);
      if (!img.isEmpty()) {
        iconDataUrl = img.resize({ width: iconSize, height: iconSize, quality: "good" }).toDataURL();
        break;
      }
    } catch {}
  }

  // No picture at all: ALaunchi's own default icon (the allay at its forge).
  if (!iconDataUrl) iconDataUrl = defaultInstanceIcon(iconSize);

  const lastPlayed = Date.parse(info.lastPlayed || "");
  return {
    folder,
    name: (info.name || folder).trim(),
    minecraftVersion: info.gameVersion || "",
    loaderType,
    loaderVersion: base?.forgeVersion || null,
    addonCount: Array.isArray(info.installedAddons) ? info.installedAddons.length : 0,
    fromModpack: !!info.installedModpack,
    lastPlayed: Number.isFinite(lastPlayed) && lastPlayed > 0 ? lastPlayed : null,
    iconDataUrl,
    unsupported,
  };
}

/** Folders of CurseForge instances already imported (custom instances' meta). */
async function importedCurseForgeFolders() {
  const out = new Set();
  try {
    for (const entry of await fs.readdir(CUSTOM_INSTANCES_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      try {
        const meta = JSON.parse(await fs.readFile(path.join(CUSTOM_INSTANCES_DIR, entry.name, "alaunchi-meta.json"), "utf8"));
        if (meta.importedFrom?.type === "curseforge" && meta.importedFrom.path) out.add(path.resolve(meta.importedFrom.path).toLowerCase());
      } catch {}
    }
  } catch {}
  return out;
}

ipcMain.handle("curseforge:scan", async () => {
  const instancesDir = await curseForgeInstancesDir();
  if (!fsSync.existsSync(instancesDir)) return { instancesDir, found: false, instances: [] };
  const imported = await importedCurseForgeFolders();
  const folders = (await fs.readdir(instancesDir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  const instances = (await Promise.all(folders.map((f) => readCurseForgeInstance(instancesDir, f))))
    .filter(Boolean)
    .map((inst) => ({ ...inst, alreadyImported: imported.has(path.resolve(instancesDir, inst.folder).toLowerCase()) }))
    .sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || a.name.localeCompare(b.name));
  return { instancesDir, found: true, instances };
});

ipcMain.handle("curseforge:choose-folder", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: tm("Carpeta de CurseForge"),
    message: tm("Elige la carpeta de CurseForge (o su carpeta Instances)"),
    properties: ["openDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) return { canceled: true };
  const instancesDir = normalizeCurseForgeDir(result.filePaths[0]);
  if (!instancesDir) throw new Error(tm("En esa carpeta no hay ninguna carpeta Instances de CurseForge."));
  await fs.writeFile(CURSEFORGE_DIR_FILE, JSON.stringify({ dir: instancesDir }));
  return { canceled: false, instancesDir };
});

/** Every file under `dir` (relative paths), skipping CURSEFORGE_SKIP at the top level. */
async function listFilesToCopy(dir, rel = "") {
  const out = [];
  for (const entry of await fs.readdir(path.join(dir, rel), { withFileTypes: true })) {
    if (!rel && CURSEFORGE_SKIP.has(entry.name.toLowerCase())) continue;
    const child = rel ? path.join(rel, entry.name) : entry.name;
    if (entry.isDirectory()) out.push(...(await listFilesToCopy(dir, child)));
    else if (entry.isFile()) out.push(child);
  }
  return out;
}

ipcMain.handle("curseforge:import", async (event, { folder }) => {
  const instancesDir = await curseForgeInstancesDir();
  const sourceDir = safeJoin(instancesDir, String(folder || ""));
  if (path.dirname(sourceDir) !== path.resolve(instancesDir)) throw new Error(tm("Carpeta de instancia no válida."));
  // Bigger than the list's icon: without a banner this is also the Hub card's cover.
  const info = await readCurseForgeInstance(instancesDir, folder, 256);
  if (!info) throw new Error(tm("No es una instancia de CurseForge (falta minecraftinstance.json)."));
  if (info.unsupported) throw new Error(info.unsupported);

  const id = await generateInstanceId(info.name);
  const instanceDir = path.join(CUSTOM_INSTANCES_DIR, id);
  const send = (data) => {
    if (!event.sender.isDestroyed()) event.sender.send("curseforge:import-progress", { folder, ...data });
  };

  try {
    const files = await listFilesToCopy(sourceDir);
    let totalBytes = 0;
    const sizes = await Promise.all(files.map((f) => fs.stat(path.join(sourceDir, f)).then((s) => s.size).catch(() => 0)));
    for (const s of sizes) totalBytes += s;
    let doneBytes = 0;
    send({ done: 0, total: totalBytes, files: files.length });

    await fs.mkdir(instanceDir, { recursive: true });
    for (let i = 0; i < files.length; i++) {
      const dest = path.join(instanceDir, files[i]);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.copyFile(path.join(sourceDir, files[i]), dest);
      doneBytes += sizes[i];
      if (i % 20 === 0 || i === files.length - 1) send({ done: doneBytes, total: totalBytes, current: files[i] });
    }
    for (const sub of ["mods", "resourcepacks", "shaderpacks"]) await fs.mkdir(path.join(instanceDir, sub), { recursive: true });

    const meta = {
      id,
      name: info.name,
      version: "1",
      minecraftVersion: info.minecraftVersion,
      loaderType: info.loaderType,
      loaderVersion: info.loaderType === "vanilla" ? undefined : info.loaderVersion || undefined,
      iconDataUrl: info.iconDataUrl || undefined,
      installedAt: Date.now(),
      source: "custom",
      importedFrom: { type: "curseforge", path: sourceDir },
    };
    // Written last: an instance only exists for the app once its files are all there.
    await fs.writeFile(path.join(instanceDir, "alaunchi-meta.json"), JSON.stringify(meta, null, 2));
    console.info(`[curseforge] Importada "${info.name}" → ${id} (${files.length} archivos)`);
    return meta;
  } catch (e) {
    await fs.rm(instanceDir, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
});

// ─── MODPACKS PÚBLICOS DE MODRINTH ───────────────────────────────────────────
// A Modrinth modpack version is an .mrpack: a zip with modrinth.index.json
// (game + loader versions, and every file to download with its hashes and
// mirrors) plus overrides/ and client-overrides/ folders copied as-is.
// Installing one creates an ALaunchi custom instance.
// https://support.modrinth.com/en/articles/8802351-modrinth-modpack-format-mrpack

// Hosts the .mrpack format allows file downloads from.
const MRPACK_HOSTS = new Set(["cdn.modrinth.com", "github.com", "raw.githubusercontent.com", "gitlab.com"]);
const MRPACK_LOADERS = { forge: "forge", neoforge: "neoforge", "fabric-loader": "fabric" };

function isAllowedMrpackUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && MRPACK_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

async function downloadMrpack(url, sha1, packPath, onProgress) {
  await downloadFile(url, packPath, onProgress);
  if (sha1 && (await hashFileSha1(packPath)) !== String(sha1).toLowerCase()) {
    throw new Error(tm("El modpack llegó dañado (el hash no coincide). Vuelve a intentarlo."));
  }
}

/** Reads an .mrpack. `overrides` maps each path to its zip entry, with
 *  client-overrides/ on top of overrides/. */
function readMrpack(packPath) {
  const zip = new AdmZip(packPath);
  const indexEntry = zip.getEntry("modrinth.index.json");
  if (!indexEntry) throw new Error(tm("El archivo no es un modpack de Modrinth (falta modrinth.index.json)."));
  const index = JSON.parse(indexEntry.getData().toString("utf8"));
  if (index.game !== "minecraft") throw new Error(tm("Este modpack no es de Minecraft."));
  const deps = index.dependencies || {};
  const minecraftVersion = deps.minecraft;
  if (!minecraftVersion) throw new Error(tm("El modpack no indica la versión de Minecraft."));
  if (deps["quilt-loader"]) throw new Error(tm("Este modpack usa Quilt, que ALaunchi no admite."));
  const loaderKey = Object.keys(MRPACK_LOADERS).find((k) => deps[k]);
  const overrides = new Map();
  for (const prefix of ["overrides/", "client-overrides/"]) {
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory || !entry.entryName.startsWith(prefix)) continue;
      const rel = entry.entryName.slice(prefix.length);
      if (rel) overrides.set(rel, entry);
    }
  }
  return {
    name: index.name,
    minecraftVersion,
    loaderType: loaderKey ? MRPACK_LOADERS[loaderKey] : "vanilla",
    loaderVersion: loaderKey ? deps[loaderKey] : undefined,
    // Client side only: files marked unsupported on the client are server-only.
    files: (index.files || []).filter((f) => f && f.path && (f.env?.client ?? "required") !== "unsupported"),
    overrides,
  };
}

/** Downloads files of an .mrpack (or a CurseForge modpack, with its own host
 *  check) under `root`, in parallel; every failure is collected before giving
 *  up so the error lists all of them at once. */
async function downloadMrpackFiles(files, root, send, isAllowed = isAllowedMrpackUrl) {
  let done = 0;
  const failures = [];
  send({ stage: "files", done, total: files.length });
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const f = files[next++];
      let dest;
      try {
        dest = safeJoin(root, f.path);
      } catch {
        failures.push(tm("{path} (ruta no válida)", { path: f.path }));
        continue;
      }
      await fs.mkdir(path.dirname(dest), { recursive: true });
      const mirrors = (f.downloads || []).filter(isAllowed);
      let ok = false;
      for (const mirror of mirrors) {
        try {
          await downloadFile(mirror, dest);
          if (f.hashes?.sha1 && (await hashFileSha1(dest)) !== String(f.hashes.sha1).toLowerCase()) {
            throw new Error("hash");
          }
          ok = true;
          break;
        } catch {
          await fs.rm(dest, { force: true }).catch(() => {});
        }
      }
      if (!ok) failures.push(path.basename(f.path));
      done++;
      send({ stage: "files", done, total: files.length, current: path.basename(f.path) });
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (failures.length) {
    throw new Error(
      `No se pudieron descargar ${failures.length} archivo(s) del modpack: ${failures.slice(0, 8).join(", ")}${failures.length > 8 ? "…" : ""}`
    );
  }
}

ipcMain.handle("modrinth:install-modpack", async (event, { url, sha1, name, iconDataUrl, bannerDataUrl, projectId, versionId, versionNumber }) => {
  if (!isAllowedMrpackUrl(url) || !url.endsWith(".mrpack")) throw new Error(tm("Enlace de modpack no válido."));
  const send = (data) => {
    if (!event.sender.isDestroyed()) event.sender.send("modrinth:install-progress", { versionId, ...data });
  };

  await fs.mkdir(CACHE_DIR, { recursive: true });
  const packPath = path.join(CACHE_DIR, `modpack-${crypto.randomBytes(4).toString("hex")}.mrpack`);
  let instanceDir = null;
  try {
    send({ stage: "pack", done: 0, total: 0 });
    await downloadMrpack(url, sha1, packPath, (done, total) => send({ stage: "pack", done, total }));
    const index = readMrpack(packPath);
    const { minecraftVersion, loaderType, loaderVersion, files } = index;

    const id = await generateInstanceId(name || index.name || "modpack");
    instanceDir = path.join(CUSTOM_INSTANCES_DIR, id);
    await fs.mkdir(instanceDir, { recursive: true });

    await downloadMrpackFiles(files, instanceDir, send);

    send({ stage: "overrides", done: 0, total: 0 });
    for (const [rel, entry] of index.overrides) {
      const dest = safeJoin(instanceDir, rel);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, entry.getData());
    }
    for (const sub of ["mods", "resourcepacks", "shaderpacks"]) await fs.mkdir(path.join(instanceDir, sub), { recursive: true });

    const meta = {
      id,
      name: name || index.name || id,
      version: "1",
      minecraftVersion,
      loaderType,
      loaderVersion,
      iconDataUrl: typeof iconDataUrl === "string" && iconDataUrl.startsWith("data:image/") ? iconDataUrl : undefined,
      bannerDataUrl:
        typeof bannerDataUrl === "string" && bannerDataUrl.startsWith("data:image/") && bannerDataUrl.length <= MAX_INSTANCE_IMAGE
          ? bannerDataUrl
          : undefined,
      // undefined = the gallery couldn't be read: lib/modrinth-banner.ts tries again.
      bannerChecked: bannerDataUrl !== undefined,
      installedAt: Date.now(),
      source: "custom",
      importedFrom: { type: "modrinth", projectId, versionId, versionNumber },
    };
    // Written last: an instance only exists for the app once it's complete.
    await fs.writeFile(path.join(instanceDir, "alaunchi-meta.json"), JSON.stringify(meta, null, 2));
    console.info(`[modrinth] Instalado "${meta.name}" ${versionNumber || ""} → ${id} (${files.length} archivos)`);
    return meta;
  } catch (e) {
    if (instanceDir) await fs.rm(instanceDir, { recursive: true, force: true }).catch(() => {});
    throw e;
  } finally {
    await fs.rm(packPath, { force: true }).catch(() => {});
  }
});

// ── CurseForge modpacks ─────────────────────────────────────────────────────
// A CurseForge modpack is a zip with manifest.json (Minecraft + loader, and the
// projectID/fileID of every file) plus an overrides folder. The file list only
// has ids, so the install goes in two steps with the renderer in between:
//   1. curseforge:read-modpack downloads the zip and returns its manifest.
//   2. The renderer resolves the ids through our Cloud Function (download URLs,
//      sha1, folder by project class). Files whose author forbids third-party
//      downloads come back without a URL: the player gets them from
//      CurseForge's site by hand, and curseforge:locate-files finds them in
//      Descargas (or a picked file), checking their sha1.
//   3. curseforge:install-modpack downloads the rest from CurseForge's CDN only
//      and creates a custom instance, like a Modrinth modpack.
const CF_PACK_TTL_MS = 2 * 60 * 60_000;
const cfPacks = new Map(); // token -> { packPath, overridesDir, at, local: Map<fileId, absPath>, minecraftVersion, loaderType, loaderVersion, name }
const CF_CONTENT_DIRS = new Set(["mods", "resourcepacks", "shaderpacks"]);
const CF_MODLOADERS = { forge: "forge", neoforge: "neoforge", fabric: "fabric" };

function dropCfPack(token) {
  const pack = cfPacks.get(token);
  if (!pack) return;
  cfPacks.delete(token);
  fs.rm(pack.packPath, { force: true }).catch(() => {});
}
function cfPackFor(token) {
  for (const [t, p] of cfPacks) if (Date.now() - p.at > CF_PACK_TTL_MS) dropCfPack(t);
  const pack = typeof token === "string" ? cfPacks.get(token) : null;
  if (!pack) throw new Error(tm("La preparación del modpack caducó. Vuelve a pulsar Instalar."));
  return pack;
}

/** "mods/x.jar" with a known content folder and a plain file name, or throws. */
function assertCfContentPath(rel) {
  const parts = typeof rel === "string" ? rel.split("/") : [];
  const name = parts[1] || "";
  if (parts.length !== 2 || !CF_CONTENT_DIRS.has(parts[0]) || !name || name === "." || name === ".." || /[\\:*?"<>|\0]/.test(name)) {
    throw new Error(tm("Ruta de archivo no válida en el modpack: {path}", { path: String(rel) }));
  }
  return rel;
}

/** CurseForge's download URLs can carry spaces in the file name; Node wants them encoded. */
const cfCdnHref = (url) => (isCurseForgeCdnUrl(url) ? new URL(url).href : null);
/** A modpack file's source: CurseForge's CDN, or Modrinth's when the exact same
 *  file (same sha1) is there and its author forbids other apps on CurseForge. */
const isCfModpackFileUrl = (url) => isCurseForgeCdnUrl(url) || isModrinthCdnUrl(url);
const cfModpackFileHref = (url) => (isCfModpackFileUrl(url) ? new URL(url).href : null);

ipcMain.handle("curseforge:read-modpack", async (event, { url, sha1, fileId }) => {
  const href = cfCdnHref(url);
  if (!href) throw new Error(tm("Enlace de modpack no válido."));
  const send = (data) => {
    if (!event.sender.isDestroyed()) event.sender.send("modrinth:install-progress", { versionId: `cf:${fileId}`, ...data });
  };
  await fs.mkdir(CACHE_DIR, { recursive: true });
  const token = crypto.randomBytes(12).toString("hex");
  const packPath = path.join(CACHE_DIR, `cf-modpack-${token}.zip`);
  try {
    send({ stage: "pack", done: 0, total: 0 });
    await downloadMrpack(href, sha1 || null, packPath, (done, total) => send({ stage: "pack", done, total }));
    const zip = new AdmZip(packPath);
    const entry = zip.getEntry("manifest.json");
    if (!entry) throw new Error(tm("El archivo no es un modpack de CurseForge (falta manifest.json)."));
    const manifest = JSON.parse(entry.getData().toString("utf8"));
    const minecraftVersion = manifest?.minecraft?.version;
    if (typeof minecraftVersion !== "string" || !minecraftVersion) throw new Error(tm("El modpack no indica la versión de Minecraft."));
    const loaders = Array.isArray(manifest.minecraft.modLoaders) ? manifest.minecraft.modLoaders : [];
    const loader = loaders.find((l) => l?.primary) ?? loaders[0];
    let loaderType = "vanilla";
    let loaderVersion;
    if (loader && typeof loader.id === "string") {
      // "neoforge-21.1.218", "forge-47.2.0", "fabric-0.15.11"
      const dash = loader.id.indexOf("-");
      const kind = (dash > 0 ? loader.id.slice(0, dash) : loader.id).toLowerCase();
      if (kind === "quilt") throw new Error(tm("Este modpack usa Quilt, que ALaunchi no admite."));
      if (!CF_MODLOADERS[kind]) throw new Error(tm("Este modpack usa un loader que ALaunchi no admite: {loader}", { loader: loader.id }));
      loaderType = CF_MODLOADERS[kind];
      loaderVersion = dash > 0 ? loader.id.slice(dash + 1) : undefined;
    }
    const files = (Array.isArray(manifest.files) ? manifest.files : [])
      .filter((f) => f && Number.isInteger(f.projectID) && Number.isInteger(f.fileID) && f.projectID > 0 && f.fileID > 0)
      .map((f) => ({ projectID: f.projectID, fileID: f.fileID, required: f.required !== false }));
    const overridesDir = typeof manifest.overrides === "string" && manifest.overrides && !manifest.overrides.includes("..") ? manifest.overrides : "overrides";
    cfPacks.set(token, { packPath, overridesDir, at: Date.now(), local: new Map(), minecraftVersion, loaderType, loaderVersion, name: manifest.name });
    return {
      token,
      name: typeof manifest.name === "string" ? manifest.name : null,
      version: typeof manifest.version === "string" ? manifest.version : null,
      minecraftVersion,
      loaderType,
      loaderVersion,
      files,
    };
  } catch (e) {
    await fs.rm(packPath, { force: true }).catch(() => {});
    throw e;
  }
});

/**
 * Finds files of a prepared modpack that the player downloaded by hand from
 * CurseForge: in Descargas by file name (also the browser's "name (1).jar"), or
 * in files they pick. Only a file with the expected sha1 counts. Returns the
 * fileIds found so far (this and earlier calls).
 */
ipcMain.handle("curseforge:locate-files", async (event, { token, files, pick }) => {
  const pack = cfPackFor(token);
  const wanted = (Array.isArray(files) ? files : [])
    .filter((f) => f && Number.isInteger(f.fileId) && typeof f.fileName === "string" && typeof f.sha1 === "string" && /^[a-f0-9]{40}$/i.test(f.sha1))
    .slice(0, 1000)
    .filter((f) => !pack.local.has(f.fileId));
  if (wanted.length > 0) {
    let candidates = [];
    if (pick) {
      const win = BrowserWindow.fromWebContents(event.sender);
      const res = await dialog.showOpenDialog(win, {
        title: tm("Elige los archivos descargados de CurseForge"),
        properties: ["openFile", "multiSelections"],
        filters: [{ name: tm("Mods y packs"), extensions: ["jar", "zip"] }],
      });
      if (!res.canceled) candidates = res.filePaths;
    } else {
      const dir = app.getPath("downloads");
      const byName = new Map(wanted.map((f) => [f.fileName.toLowerCase(), f]));
      let names = [];
      try {
        names = await fs.readdir(dir);
      } catch {}
      for (const n of names) {
        const lower = n.toLowerCase();
        // "x.jar", or the browser's "x (1).jar" when it was downloaded twice.
        const plain = lower.replace(/ \(\d+\)(\.[^.]+)$/, "$1");
        if (byName.has(lower) || byName.has(plain)) candidates.push(path.join(dir, n));
      }
    }
    const bySha1 = new Map(wanted.map((f) => [f.sha1.toLowerCase(), f]));
    await mapLimit(candidates, 2, async (abs) => {
      try {
        const st = await fs.stat(abs);
        if (!st.isFile() || st.size > 2 * 1024 * 1024 * 1024) return;
        const f = bySha1.get(await cachedSha1(abs, st));
        if (f) pack.local.set(f.fileId, abs);
      } catch {
        /* unreadable or gone: not found */
      }
    });
  }
  return [...pack.local.keys()];
});

ipcMain.handle("curseforge:discard-modpack", async (_, { token }) => {
  dropCfPack(token);
});

ipcMain.handle("curseforge:install-modpack", async (event, { token, name, iconDataUrl, bannerDataUrl, modId, fileId, versionName, files, localFiles }) => {
  const pack = cfPackFor(token);
  const send = (data) => {
    if (!event.sender.isDestroyed()) event.sender.send("modrinth:install-progress", { versionId: `cf:${fileId}`, ...data });
  };
  // Downloads: CurseForge's or Modrinth's CDN only, each checked against its sha1.
  const downloads = (Array.isArray(files) ? files : []).map((f) => {
    const href = cfModpackFileHref(f?.url);
    if (!href) throw new Error(tm("Enlace no válido en el modpack: {path}", { path: String(f?.path) }));
    const sha1 = typeof f.sha1 === "string" && /^[a-f0-9]{40}$/i.test(f.sha1) ? f.sha1.toLowerCase() : null;
    return { path: assertCfContentPath(f.path), downloads: [href], hashes: sha1 ? { sha1 } : {} };
  });
  // Files the player got by hand: only ones curseforge:locate-files verified.
  const locals = (Array.isArray(localFiles) ? localFiles : []).map((f) => {
    const abs = pack.local.get(f?.fileId);
    if (!abs) throw new Error(tm("Falta un archivo descargado a mano: {path}", { path: String(f?.path) }));
    return { abs, path: assertCfContentPath(f.path), sha1: typeof f.sha1 === "string" ? f.sha1.toLowerCase() : null };
  });

  let instanceDir = null;
  try {
    const zip = new AdmZip(pack.packPath);
    const id = await generateInstanceId(name || "modpack");
    instanceDir = path.join(CUSTOM_INSTANCES_DIR, id);
    await fs.mkdir(instanceDir, { recursive: true });

    await downloadMrpackFiles(downloads, instanceDir, send, isCfModpackFileUrl);

    for (const f of locals) {
      const dest = safeJoin(instanceDir, f.path);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.copyFile(f.abs, dest);
      // It could have changed since it was found.
      if (f.sha1 && (await hashFileSha1(dest)) !== f.sha1) {
        throw new Error(tm("{name} ha cambiado desde que se encontró. Vuelve a descargarlo.", { name: path.basename(f.abs) }));
      }
    }

    send({ stage: "overrides", done: 0, total: 0 });
    const prefix = `${pack.overridesDir.replace(/\/+$/, "")}/`;
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory || !entry.entryName.startsWith(prefix)) continue;
      const rel = entry.entryName.slice(prefix.length);
      if (!rel) continue;
      const dest = safeJoin(instanceDir, rel);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, entry.getData());
    }
    for (const sub of ["mods", "resourcepacks", "shaderpacks"]) await fs.mkdir(path.join(instanceDir, sub), { recursive: true });

    const meta = {
      id,
      name: name || (typeof pack.name === "string" && pack.name) || id,
      version: "1",
      minecraftVersion: pack.minecraftVersion,
      loaderType: pack.loaderType,
      loaderVersion: pack.loaderVersion,
      iconDataUrl: typeof iconDataUrl === "string" && iconDataUrl.startsWith("data:image/") ? iconDataUrl : undefined,
      bannerDataUrl:
        typeof bannerDataUrl === "string" && bannerDataUrl.startsWith("data:image/") && bannerDataUrl.length <= MAX_INSTANCE_IMAGE
          ? bannerDataUrl
          : undefined,
      bannerChecked: true,
      installedAt: Date.now(),
      source: "custom",
      importedFrom: {
        type: "curseforge",
        modId: Number.isInteger(modId) ? modId : undefined,
        fileId: Number.isInteger(fileId) ? fileId : undefined,
        versionName: typeof versionName === "string" ? versionName.slice(0, 200) : undefined,
      },
    };
    // Written last: an instance only exists for the app once it's complete.
    await fs.writeFile(path.join(instanceDir, "alaunchi-meta.json"), JSON.stringify(meta, null, 2));
    console.info(`[curseforge] Instalado "${meta.name}" ${versionName || ""} → ${id} (${downloads.length} + ${locals.length} a mano)`);
    dropCfPack(token);
    return meta;
  } catch (e) {
    if (instanceDir) await fs.rm(instanceDir, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
});

// Moves a Modrinth instance to another version of its modpack, keeping what's
// the player's. The installed version's .mrpack says what came from the pack:
// only those files are removed, and only if they're unchanged, so mods added by
// hand, worlds and edited settings stay. Everything is downloaded first: a network
// failure leaves the instance as it was.
const MRPACK_CONTENT_RE = /^(mods|resourcepacks|shaderpacks)\//i;

ipcMain.handle("modrinth:change-modpack-version", async (event, { id, url, sha1, oldUrl, oldSha1, versionId, versionNumber }) => {
  for (const u of [url, oldUrl]) {
    if (!isAllowedMrpackUrl(u) || !u.endsWith(".mrpack")) throw new Error(tm("Enlace de modpack no válido."));
  }
  const send = (data) => {
    if (!event.sender.isDestroyed()) event.sender.send("modrinth:install-progress", { versionId, ...data });
  };
  const instanceDir = instanceDirFor(id);
  const metaPath = path.join(instanceDir, "alaunchi-meta.json");
  const meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
  if (meta.source !== "custom" || meta.importedFrom?.type !== "modrinth") {
    throw new Error(tm("Esta instancia no se instaló desde Modrinth."));
  }

  acquireModpackOp(id, "installing");
  const tag = crypto.randomBytes(4).toString("hex");
  const packPath = path.join(CACHE_DIR, `modpack-${tag}.mrpack`);
  const oldPackPath = path.join(CACHE_DIR, `modpack-${tag}-old.mrpack`);
  const stagingDir = path.join(instanceDir, ".alaunchi-version-change");
  try {
    await fs.mkdir(CACHE_DIR, { recursive: true });
    await fs.rm(stagingDir, { recursive: true, force: true });
    send({ stage: "pack", done: 0, total: 0 });
    await downloadMrpack(url, sha1, packPath, (done, total) => send({ stage: "pack", done, total }));
    await downloadMrpack(oldUrl, oldSha1, oldPackPath, () => {});
    const next = readMrpack(packPath);
    const prev = readMrpack(oldPackPath);

    const sha1Of = (data) => crypto.createHash("sha1").update(data).digest("hex");
    // A mod the player disabled lives as foo.jar.disabled, and stays disabled.
    const liveFile = (dest) => (!fsSync.existsSync(dest) && fsSync.existsSync(dest + DISABLED_SUFFIX) ? dest + DISABLED_SUFFIX : dest);
    const hasHash = async (file, hash) => fsSync.existsSync(file) && !!hash && (await hashFileSha1(file)) === String(hash).toLowerCase();

    const toDownload = [];
    for (const f of next.files) {
      let unchanged = false;
      try {
        unchanged = await hasHash(liveFile(safeJoin(instanceDir, f.path)), f.hashes?.sha1);
      } catch {
        // Unsafe path: downloadMrpackFiles reports it.
      }
      if (!unchanged) toDownload.push(f);
    }
    await downloadMrpackFiles(toDownload, stagingDir, send);

    send({ stage: "overrides", done: 0, total: 0 });
    const kept = new Set([...next.files.map((f) => f.path), ...next.overrides.keys()]);
    const removeIfUntouched = async (rel, hash) => {
      if (kept.has(rel)) return;
      let file;
      try {
        file = liveFile(safeJoin(instanceDir, rel));
      } catch {
        return;
      }
      if (await hasHash(file, hash)) await fs.rm(file, { force: true });
    };
    for (const f of prev.files) await removeIfUntouched(f.path, f.hashes?.sha1);
    for (const [rel, entry] of prev.overrides) await removeIfUntouched(rel, sha1Of(entry.getData()));

    for (const f of toDownload) {
      const target = liveFile(safeJoin(instanceDir, f.path));
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.rm(target, { force: true });
      await fs.rename(safeJoin(stagingDir, f.path), target);
    }

    // Content always follows the pack. Anything else (config, options.txt...)
    // only if the player hasn't changed it since the pack put it there.
    for (const [rel, entry] of next.overrides) {
      const target = liveFile(safeJoin(instanceDir, rel));
      if (fsSync.existsSync(target) && !MRPACK_CONTENT_RE.test(rel)) {
        const before = prev.overrides.get(rel);
        if (!before || !(await hasHash(target, sha1Of(before.getData())))) continue;
      }
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, entry.getData());
    }

    // Written last: if anything above failed, the instance still says what it was.
    const updated = JSON.parse(await fs.readFile(metaPath, "utf8"));
    updated.minecraftVersion = next.minecraftVersion;
    updated.loaderType = next.loaderType;
    updated.loaderVersion = next.loaderVersion;
    updated.importedFrom = { ...updated.importedFrom, versionId, versionNumber };
    await fs.writeFile(metaPath, JSON.stringify(updated, null, 2));
    console.info(`[modrinth] "${updated.name}" → ${versionNumber} (${toDownload.length} archivos nuevos)`);
    return updated;
  } finally {
    await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    await fs.rm(packPath, { force: true }).catch(() => {});
    await fs.rm(oldPackPath, { force: true }).catch(() => {});
    releaseModpackOp(id);
  }
});

// Per-instance configuration (gestor de instancia → ⋮ → Configuración).
// Private instances are the player's own, so name/images change the instance
// itself. For an online instance those belong to its creator: they're stored
// as local `overrides` (only on this PC, cleared with null) that the renderer
// lays over the catalog data. maxMemoryMb: null = use the global setting.
const MAX_INSTANCE_IMAGE = 3_000_000; // data URL length

ipcMain.handle("instances:update-settings", async (_, { id, name, iconDataUrl, bannerDataUrl, maxMemoryMb, loaderVersion, resetOverrides }) => {
  const metaPath = path.join(instanceDirFor(assertSafeInstanceId(id)), "alaunchi-meta.json");
  let meta;
  try {
    meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
  } catch {
    throw new Error(tm("La instancia no está instalada."));
  }
  const image = (v) => {
    if (v === undefined) return undefined;
    if (v === null || v === "") return null;
    if (typeof v !== "string" || !v.startsWith("data:image/") || v.length > MAX_INSTANCE_IMAGE) throw new Error(tm("Imagen no válida o demasiado grande."));
    return v;
  };
  const icon = image(iconDataUrl);
  const banner = image(bannerDataUrl);
  const cleanName = typeof name === "string" ? name.trim().slice(0, 64) : undefined;

  if (meta.source === "custom") {
    // Renamed or re-imaged → no longer an untouched copy (see instances:duplicate).
    if ((cleanName && cleanName !== meta.name) || icon !== undefined || banner !== undefined) delete meta.duplicatedFrom;
    if (cleanName) meta.name = cleanName;
    if (icon !== undefined) meta.iconDataUrl = icon || undefined;
    if (banner !== undefined) {
      meta.bannerDataUrl = banner || undefined;
      // A banner chosen or removed by hand stays that way (lib/modrinth-banner.ts).
      meta.bannerChecked = true;
    }
    // The loader build mc:launch pins (private instances only: online ones follow their creator).
    // The new build is fetched/installed on the next launch, like when the instance was created.
    if (loaderVersion !== undefined && loaderVersion !== meta.loaderVersion) {
      const lt = String(meta.loaderType || "").toLowerCase();
      if (!/^(fabric|quilt|forge|neoforge)$/.test(lt)) throw new Error(tm("Esta instancia no tiene loader."));
      if (typeof loaderVersion !== "string" || !/^[\w.+-]{1,64}$/.test(loaderVersion)) throw new Error(tm("Versión del loader no válida."));
      if (runningInstances.has(id) || activeModpackOps.has(id)) throw new Error(tm("Cierra el juego antes de cambiar la versión del loader."));
      meta.loaderVersion = loaderVersion;
    }
  } else if (resetOverrides) {
    delete meta.overrides;
  } else {
    const o = { ...(meta.overrides || {}) };
    if (cleanName !== undefined) {
      if (cleanName && cleanName !== meta.name) o.name = cleanName;
      else delete o.name;
    }
    if (icon !== undefined) {
      if (icon) o.iconDataUrl = icon;
      else delete o.iconDataUrl;
    }
    if (banner !== undefined) {
      if (banner) o.bannerDataUrl = banner;
      else delete o.bannerDataUrl;
    }
    if (Object.keys(o).length) meta.overrides = o;
    else delete meta.overrides;
  }
  if (maxMemoryMb !== undefined) {
    if (maxMemoryMb === null) delete meta.maxMemoryMb;
    else if (Number(maxMemoryMb) >= 512 && Number(maxMemoryMb) <= 65536) meta.maxMemoryMb = Math.round(Number(maxMemoryMb));
    else throw new Error(tm("Memoria no válida."));
  }
  await fs.writeFile(metaPath, JSON.stringify(meta, null, 2));
  return meta;
});

// Leaving an online instance without keeping its files. Only ever touches
// INSTANCES_DIR (never a custom instance), and refuses while the game or an
// install is running — Windows would leave a half-deleted folder behind.
ipcMain.handle("instances:delete-online", async (_, { id }) => {
  const instanceDir = path.join(INSTANCES_DIR, assertSafeInstanceId(id));
  if (activeModpackOps.has(id) || activePlaytimeWatchers.has(id)) {
    throw new Error(tm("Cierra el juego (o espera a que termine la descarga) antes de borrar los archivos."));
  }
  await fs.rm(instanceDir, { recursive: true, force: true });
  return { success: true };
});

ipcMain.handle("instances:delete", async (_, { id, keepFiles }) => {
  // Deliberately CUSTOM_INSTANCES_DIR only, not instanceDirFor() — this handler
  // must be physically incapable of touching a GitHub-published modpack's folder.
  const instanceDir = path.join(CUSTOM_INSTANCES_DIR, assertSafeInstanceId(id));
  const metaPath = path.join(instanceDir, "alaunchi-meta.json");
  let meta;
  try {
    meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
  } catch {
    throw new Error(tm("Instancia no encontrada."));
  }
  if (meta.source !== "custom") {
    throw new Error(tm("Solo se pueden eliminar instancias creadas localmente."));
  }
  if (keepFiles) {
    // "Forget" the instance without touching mods/saves/config: every scan
    // that lists instances (mc:get-installed-modpacks, generateInstanceId's
    // collision check) keys off alaunchi-meta.json existing, so removing just
    // that one file is enough to make it disappear from the app while the
    // folder itself stays exactly where it was.
    await fs.unlink(metaPath);
  } else {
    await fs.rm(instanceDir, { recursive: true, force: true });
  }
  return { success: true };
});

async function extractBundleZip(zipPath, destDir) {
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries();
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    // "Zip Slip": an entryName like "../../../somewhere" would otherwise write outside
    // destDir — safeJoin rejects it instead of silently following it out.
    const entryPath = safeJoin(destDir, entry.entryName);
    await fs.mkdir(path.dirname(entryPath), { recursive: true });
    await fs.writeFile(entryPath, entry.getData());
  }
}

function resolveFileDestPath(file, instanceDir) {
  // Unlike mc:install-snapshot's manifest.files (validated by validateManifest + joined
  // with safeJoin), file.path/file.filename here come straight from the caller with no
  // "no .. segments" check — safeJoin below is what actually stops one from escaping
  // instanceDir instead of just trusting the caller.
  if (file.path) return safeJoin(instanceDir, file.path);
  const isZip = file.filename?.toLowerCase().endsWith(".zip");
  const isBundle = file.type === "bundle" || (isZip && file.type === "mod");
  if (isBundle) return null;
  if (file.type === "mod") return safeJoin(instanceDir, path.join("mods", file.filename));
  if (file.type === "resourcepack") return safeJoin(instanceDir, path.join("resourcepacks", file.filename));
  if (file.type === "shader") return safeJoin(instanceDir, path.join("shaderpacks", file.filename));
  return safeJoin(instanceDir, file.filename);
}

async function fileNeedsDownload(destPath, sizeMb) {
  if (!destPath) return true;
  try {
    const stat = await fs.stat(destPath);
    const existingSizeMb = parseFloat((stat.size / 1_048_576).toFixed(2));
    return existingSizeMb !== sizeMb;
  } catch {
    return true;
  }
}

ipcMain.handle("mc:install-modpack", async (event, { modpackId, modpack, files }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const instanceDir = instanceDirFor(modpackId);
  const modsDir = path.join(instanceDir, "mods");
  const resourcepacksDir = path.join(instanceDir, "resourcepacks");
  const shaderpacks = path.join(instanceDir, "shaderpacks");

  const hasBundle = (files || []).some((f) => {
    const isZip = f.filename?.toLowerCase().endsWith(".zip");
    return f.type === "bundle" || (isZip && f.type === "mod");
  });
  const instanceExists = fsSync.existsSync(instanceDir);

  if (hasBundle && instanceExists) {
    const metaPath = path.join(instanceDir, "alaunchi-meta.json");
    let metaContent = null;
    try { metaContent = await fs.readFile(metaPath, "utf8"); } catch {}
    await fs.rm(instanceDir, { recursive: true, force: true });
    await fs.mkdir(instanceDir, { recursive: true });
    if (metaContent) await fs.writeFile(metaPath, metaContent);
  } else {
    await fs.mkdir(instanceDir, { recursive: true });
  }

  await fs.mkdir(modsDir, { recursive: true });
  await fs.mkdir(resourcepacksDir, { recursive: true });
  await fs.mkdir(shaderpacks, { recursive: true });

  win?.webContents.send("install-progress", { modpackId, stage: "downloading", progress: 0 });

  for (let i = 0; i < (files || []).length; i++) {
    const file = files[i];
    if (!file.downloadUrl) continue;
    const destPath = resolveFileDestPath(file, instanceDir);
    const needsDownload = await fileNeedsDownload(destPath, file.sizeMb);
    if (!needsDownload) {
      const overall = Math.round(((i + 1) / files.length) * 100);
      win?.webContents.send("install-progress", { modpackId, stage: "downloading", progress: overall });
      continue;
    }
    if (destPath === null) {
      const tmpZip = path.join(CACHE_DIR, `bundle-${modpackId}-${Date.now()}.zip`);
      await downloadFile(file.downloadUrl, tmpZip, (p) => {
        const overall = Math.round(((i + p / 100) / files.length) * 100);
        win?.webContents.send("install-progress", { modpackId, stage: "downloading", progress: overall });
      });
      await extractBundleZip(tmpZip, instanceDir);
      await fs.unlink(tmpZip).catch(() => {});
    } else {
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await downloadFile(file.downloadUrl, destPath, (p) => {
        const overall = Math.round(((i + p / 100) / files.length) * 100);
        win?.webContents.send("install-progress", { modpackId, stage: "downloading", progress: overall });
      });
    }
  }

  const meta = {
    id: modpackId,
    name: modpack?.name ?? modpackId,
    version: modpack?.version ?? "1.0.0",
    minecraftVersion: modpack?.minecraftVersion ?? "1.20.4",
    loaderType: modpack?.loaderType ?? "vanilla",
    installedAt: new Date().toISOString(),
    installedManifest: files || [],
  };
  await fs.writeFile(path.join(instanceDir, "alaunchi-meta.json"), JSON.stringify(meta, null, 2));

  win?.webContents.send("install-progress", { modpackId, stage: "done", progress: 100 });
  return { success: true };
});

ipcMain.handle("mc:update-modpack", async (event, { modpackId, filesToDelete, filesToAdd }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const instanceDir = instanceDirFor(modpackId);

  win?.webContents.send("install-progress", { modpackId, stage: "updating", progress: 0 });

  const deletingBundle = (filesToDelete || []).some((f) => f.toLowerCase().endsWith(".zip"));
  const addingBundle = (filesToAdd || []).some((f) => {
    const isZip = f.filename?.toLowerCase().endsWith(".zip");
    return f.type === "bundle" || (isZip && f.type === "mod");
  });

  if (deletingBundle && addingBundle) {
    const metaPath = path.join(instanceDir, "alaunchi-meta.json");
    let metaContent = null;
    try { metaContent = await fs.readFile(metaPath, "utf8"); } catch {}
    await fs.rm(instanceDir, { recursive: true, force: true });
    await fs.mkdir(instanceDir, { recursive: true });
    if (metaContent) await fs.writeFile(metaPath, metaContent);
  } else {
    for (const filename of (filesToDelete || [])) {
      // filename comes straight from the caller — safeJoin stops a "../../whatever"
      // entry from deleting a file outside this instance's own folder.
      const possiblePaths = [
        safeJoin(instanceDir, path.join("mods", filename)),
        safeJoin(instanceDir, path.join("resourcepacks", filename)),
        safeJoin(instanceDir, path.join("shaderpacks", filename)),
        safeJoin(instanceDir, filename),
      ];
      for (const p of possiblePaths) {
        if (fsSync.existsSync(p)) { await fs.unlink(p); break; }
      }
    }
  }

  win?.webContents.send("install-progress", { modpackId, stage: "updating", progress: 50 });

  for (let i = 0; i < (filesToAdd || []).length; i++) {
    const file = filesToAdd[i];
    if (!file.downloadUrl) continue;
    const isZipFile = file.filename?.toLowerCase().endsWith(".zip");
    const isBundleFile = file.type === "bundle" || (isZipFile && file.type === "mod");
    if (isBundleFile) {
      const tmpZip = path.join(CACHE_DIR, `bundle-${modpackId}-${Date.now()}.zip`);
      await downloadFile(file.downloadUrl, tmpZip, () => {});
      await extractBundleZip(tmpZip, instanceDir);
      await fs.unlink(tmpZip).catch(() => {});
    } else {
      let destDir = instanceDir;
      if (file.type === "mod") destDir = path.join(instanceDir, "mods");
      else if (file.type === "resourcepack") destDir = path.join(instanceDir, "resourcepacks");
      else if (file.type === "shader") destDir = path.join(instanceDir, "shaderpacks");
      const destPath = path.join(destDir, file.filename);
      await downloadFile(file.downloadUrl, destPath, () => {});
    }
  }

  win?.webContents.send("install-progress", { modpackId, stage: "done", progress: 100 });
  return { success: true };
});

ipcMain.handle("mc:sync-modpack", async (event, { modpackId, modpack, newFiles }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const instanceDir = instanceDirFor(modpackId);

  win?.webContents.send("install-progress", { modpackId, stage: "downloading", progress: 0 });

  let oldFiles = [];
  try {
    const metaRaw = await fs.readFile(path.join(instanceDir, "alaunchi-meta.json"), "utf8");
    oldFiles = JSON.parse(metaRaw).installedManifest || [];
  } catch {}

  const fileKey = (f) => f.path ?? f.filename;
  const oldMap = new Map(oldFiles.map((f) => [fileKey(f), f]));
  const newMap = new Map((newFiles || []).map((f) => [fileKey(f), f]));

  for (const [key, oldFile] of oldMap) {
    if (!newMap.has(key)) {
      const destPath = resolveFileDestPath(oldFile, instanceDir);
      if (destPath) {
        await fs.unlink(destPath).catch(() => {});
      }
    }
  }

  const toDownload = (newFiles || []).filter((f) => {
    const old = oldMap.get(fileKey(f));
    if (!old) return true;
    return old.sizeMb !== f.sizeMb;
  });

  await fs.mkdir(path.join(instanceDir, "mods"), { recursive: true });
  await fs.mkdir(path.join(instanceDir, "resourcepacks"), { recursive: true });
  await fs.mkdir(path.join(instanceDir, "shaderpacks"), { recursive: true });

  for (let i = 0; i < toDownload.length; i++) {
    const file = toDownload[i];
    if (!file.downloadUrl) continue;
    const destPath = resolveFileDestPath(file, instanceDir);
    if (destPath === null) {
      const tmpZip = path.join(CACHE_DIR, `bundle-${modpackId}-${Date.now()}.zip`);
      await downloadFile(file.downloadUrl, tmpZip, (p) => {
        const overall = Math.round(((i + p / 100) / toDownload.length) * 100);
        win?.webContents.send("install-progress", { modpackId, stage: "downloading", progress: overall });
      });
      await extractBundleZip(tmpZip, instanceDir);
      await fs.unlink(tmpZip).catch(() => {});
    } else {
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await downloadFile(file.downloadUrl, destPath, (p) => {
        const overall = Math.round(((i + p / 100) / toDownload.length) * 100);
        win?.webContents.send("install-progress", { modpackId, stage: "downloading", progress: overall });
      });
    }
  }

  try {
    const metaRaw = await fs.readFile(path.join(instanceDir, "alaunchi-meta.json"), "utf8");
    const meta = JSON.parse(metaRaw);
    meta.version = modpack?.version ?? meta.version;
    meta.installedManifest = newFiles || [];
    meta.installedAt = new Date().toISOString();
    await fs.writeFile(path.join(instanceDir, "alaunchi-meta.json"), JSON.stringify(meta, null, 2));
  } catch {}

  win?.webContents.send("install-progress", { modpackId, stage: "done", progress: 100 });
  return { success: true, downloaded: toDownload.length };
});

function isModrinthCdnUrl(url) {
  if (typeof url !== "string") return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "cdn.modrinth.com";
  } catch {
    return false;
  }
}

// CurseForge's download CDN — only files whose author allows third-party
// distribution are ever referenced (the renderer's publish gate checks it).
const CURSEFORGE_CDN_HOSTS = new Set(["edge.forgecdn.net", "mediafilez.forgecdn.net"]);
function isCurseForgeCdnUrl(url) {
  if (typeof url !== "string") return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && CURSEFORGE_CDN_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

function validateManifest(manifest) {
  if (!manifest || typeof manifest !== "object") throw new Error(tm("Manifiesto inválido"));
  if (manifest.schemaVersion !== 2) throw new Error(tm("Versión de manifiesto no soportada"));
  if (typeof manifest.objectsTag !== "string" || !manifest.objectsTag) throw new Error(tm("Manifiesto sin objectsTag"));
  if (!Array.isArray(manifest.files)) throw new Error(tm("Manifiesto sin files[]"));
  const seen = new Set();
  for (const f of manifest.files) {
    if (!f || typeof f !== "object") throw new Error(tm("Entrada de manifiesto inválida"));
    if (typeof f.path !== "string" || !f.path) throw new Error(tm("Entrada sin path"));
    if (f.path.includes("\\")) throw new Error(`path con backslash no permitido: ${f.path}`);
    if (f.path.startsWith("/")) throw new Error(`path absoluto no permitido: ${f.path}`);
    if (f.path.split("/").some((seg) => seg === "" || seg === "." || seg === "..")) {
      throw new Error(`path inseguro: ${f.path}`);
    }
    if (f.path.includes("\0")) throw new Error(`path con null byte: ${f.path}`);
    if (typeof f.hash !== "string" || !HASH_RE.test(f.hash)) throw new Error(tm("hash inválido en {path}", { path: f.path }));
    if (typeof f.size !== "number" || !Number.isFinite(f.size) || f.size < 0) throw new Error(tm("size inválido en {path}", { path: f.path }));
    // Third-party files go by reference (never re-hosted in the release): only
    // Modrinth's or CurseForge's CDN, and the sha256 in `hash` is still verified on download.
    if (f.source !== undefined && f.source !== null) {
      const ok =
        typeof f.source === "object" &&
        ((f.source.type === "modrinth" && isModrinthCdnUrl(f.source.url)) ||
          (f.source.type === "curseforge" && isCurseForgeCdnUrl(f.source.url)));
      if (!ok) {
        throw new Error(tm("origen externo no válido en {path}", { path: f.path }));
      }
    }
    if (seen.has(f.path)) throw new Error(`path duplicado: ${f.path}`);
    seen.add(f.path);
  }
}

/** { all, selected: groupIds } from the renderer or a saved meta, or null if
 *  it isn't a valid choice. `all` = "experiencia completa": every group, also
 *  ones the admin creates later. */
function normalizeGroupChoice(choice) {
  if (!choice || typeof choice !== "object") return null;
  const selected = Array.isArray(choice.selected) ? choice.selected.filter((id) => typeof id === "string") : [];
  // Selectable groups: groupId → the option the player picked.
  const options = {};
  if (choice.options && typeof choice.options === "object") {
    for (const [groupId, optionId] of Object.entries(choice.options)) {
      if (typeof optionId === "string") options[groupId] = optionId;
    }
  }
  return { all: choice.all === true, selected, options };
}

// Files a player is expected to tweak (game options, mod configs…) as opposed
// to content archives (mods, resource packs, shaders), which always follow the
// published version. See the "player changed it locally" check in mc:install-snapshot.
function isPlayerEditableFile(relPath) {
  return !/\.(jar|zip|litemod)$/i.test(relPath);
}

ipcMain.handle("mc:install-snapshot", async (event, { modpackId, modpack, manifest, baseUrl, token, optionalGroupChoice }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  // Checking what's already on disk, downloading what's missing into the
  // object cache, copying it into the instance, and the final cleanup.
  const progress = createPhaseProgress(
    (p) => win?.webContents.send("install-progress", { modpackId, ...p }),
    { checking: 15, downloading: 65, placing: 15, finishing: 5 }
  );
  acquireModpackOp(modpackId, "installing");
  try {
  validateManifest(manifest);
  progress.set("checking", "Verificando archivos", 0);
  if (typeof baseUrl !== "string" || !baseUrl.startsWith("https://")) {
    throw new Error(tm("Falta URL base de objetos (https)"));
  }

  // For private repos, the plain releases/download URL (baseUrl + hash) 404s without an
  // authenticated browser session. If we have a token, resolve the release's asset IDs up
  // front so downloadWorker can fetch each object through the authenticated API endpoint
  // instead (GET /releases/assets/{id} with Accept: application/octet-stream).
  let assetByHash = null;
  const repoMatch = baseUrl.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/$/);
  if (token && repoMatch) {
    const [, owner, repo, tag] = repoMatch;
    try {
      const release = await fetchJson(
        `https://api.github.com/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`,
        { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" }
      );
      assetByHash = new Map();
      for (const a of release.assets || []) {
        assetByHash.set(a.name, `https://api.github.com/repos/${owner}/${repo}/releases/assets/${a.id}`);
      }
    } catch (e) {
      console.error("[install-snapshot] No se pudo listar assets con token:", e.message);
    }
  }

  const instanceDir = instanceDirFor(modpackId);
  await fs.mkdir(instanceDir, { recursive: true });

  const metaPath = path.join(instanceDir, "alaunchi-meta.json");
  let oldFiles = [];
  let removedOptionalPaths = new Set();
  let savedGroupChoice = null;
  try {
    const oldMeta = JSON.parse(await fs.readFile(metaPath, "utf8"));
    if (oldMeta.snapshot?.files) oldFiles = oldMeta.snapshot.files;
    if (Array.isArray(oldMeta.removedOptionalPaths)) removedOptionalPaths = new Set(oldMeta.removedOptionalPaths);
    savedGroupChoice = normalizeGroupChoice(oldMeta.optionalGroupChoice);
  } catch {}

  const oldByPath = new Map(oldFiles.filter((f) => f && typeof f.path === "string").map((f) => [f.path, f]));
  const newByPath = new Map(manifest.files.map((f) => [f.path, f]));

  // Optional groups (admin → Contenido adicional): their files only install if
  // the player picked the group on first install. The choice is kept in meta
  // and re-applied on every update, so files the admin later adds to a group
  // the player didn't pick stay out too. No choice at all (instances installed
  // before groups existed) = everything, as before.
  const explicitChoice = normalizeGroupChoice(optionalGroupChoice);
  const groupChoice = explicitChoice ?? savedGroupChoice ?? { all: true, selected: [], options: {} };
  const skippedGroupPaths = new Set();
  const wantedGroupPaths = new Set();
  // Files of the options NOT picked in selectable groups — removed from disk
  // if present (e.g. the admin turned an existing group into a selectable
  // one), since those options are meant to be alternatives, never together.
  const unpickedOptionPaths = new Set();
  if (Array.isArray(manifest.optionalGroups)) {
    const selected = new Set(groupChoice.selected);
    const wanted = wantedGroupPaths;
    for (const g of manifest.optionalGroups) {
      if (!g) continue;
      const options = Array.isArray(g.options) ? g.options.filter((o) => o && Array.isArray(o.paths)) : [];
      if (options.length > 0) {
        // Exactly one option, even with "experiencia completa". No choice
        // recorded (installed before this group existed) → the first one.
        const picked = options.find((o) => o.id === groupChoice.options[g.id]) ?? options[0];
        for (const o of options) {
          for (const p of o.paths) {
            if (o === picked) wanted.add(p);
            else {
              skippedGroupPaths.add(p);
              unpickedOptionPaths.add(p);
            }
          }
        }
      } else if (!groupChoice.all && Array.isArray(g.paths)) {
        for (const p of g.paths) (selected.has(g.id) ? wanted : skippedGroupPaths).add(p);
      }
    }
    // A file in several groups installs if any of them was picked.
    for (const p of wanted) {
      skippedGroupPaths.delete(p);
      unpickedOptionPaths.delete(p);
    }
  }
  if (explicitChoice) {
    // The player just (re)chose: a group they picked comes back in full even
    // if they had deleted one of its files by hand before…
    for (const p of wantedGroupPaths) removedOptionalPaths.delete(p);
    // …and groups they dropped are removed below (with the unpicked options).
    for (const p of skippedGroupPaths) unpickedOptionPaths.add(p);
  }

  const total = manifest.files.length;
  let done = 0;
  let checked = 0;
  const sendProgress = () => progress.set("checking", "Verificando archivos", total === 0 ? 1 : checked / total);

  // Pre-resolve dest paths; skip entries that are already on-disk with correct hash.
  // Empty files (size 0) are split out: they aren't published to GitHub, we just touch them.
  const EMPTY_HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  const pending = []; // [{ entry, destPath }]
  const emptyFiles = []; // [{ entry, destPath }]
  for (const f of manifest.files) {
    checked++;
    let destPath = safeJoin(instanceDir, f.path);
    // An optional mod the player disabled (foo.jar → foo.jar.disabled, see
    // mc:set-mod-enabled) counts as present: check/update it under the
    // disabled name instead of downloading an enabled copy next to it.
    if (f.required === false && /\.jar$/i.test(f.path)) {
      const disabledPath = `${destPath}${DISABLED_SUFFIX}`;
      if (await fs.stat(disabledPath).then(() => true, () => false)) destPath = disabledPath;
    }
    let existsOnDisk = false;
    try {
      const stat = await fs.stat(destPath);
      existsOnDisk = true;
      if (stat.size === f.size && (f.size === 0 || (await hashFile(destPath)) === f.hash)) {
        done++;
        sendProgress();
        continue;
      }
    } catch {}
    // A config-type file (options.txt, config/*.toml/json…, anything that
    // isn't a .jar/.zip) the player changed locally is theirs: an update only
    // overwrites it when the admin actually changed that file since the
    // version the player has. Before, every update reverted all of them.
    if (existsOnDisk && isPlayerEditableFile(f.path) && oldByPath.get(f.path)?.hash === f.hash) {
      done++;
      sendProgress();
      continue;
    }
    // The user deliberately deleted this optional file — don't restore it, unless
    // the admin has since made it mandatory again in this manifest.
    if (f.required === false && removedOptionalPaths.has(f.path)) {
      done++;
      sendProgress();
      continue;
    }
    // Part of an optional group the player didn't pick.
    if (f.required === false && skippedGroupPaths.has(f.path)) {
      done++;
      sendProgress();
      continue;
    }
    if (f.size === 0 || f.hash === EMPTY_HASH) {
      emptyFiles.push({ entry: f, destPath });
    } else {
      pending.push({ entry: f, destPath });
    }
    sendProgress();
  }

  // Phase 1: ensure all needed objects exist in the global cache (no instance writes yet).
  // Its percentage goes by bytes, so a big mod weighs more than a config file.
  const sizeByHash = new Map();
  const pathsByHash = new Map();
  // hash → Modrinth CDN url for third-party files (not in the objects release).
  const externalUrlByHash = new Map();
  for (const p of pending) {
    if (p.entry.source?.url && !externalUrlByHash.has(p.entry.hash)) externalUrlByHash.set(p.entry.hash, p.entry.source.url);
    if (!sizeByHash.has(p.entry.hash)) {
      sizeByHash.set(p.entry.hash, Math.max(1, Number(p.entry.size) || 1));
      pathsByHash.set(p.entry.hash, []);
    }
    pathsByHash.get(p.entry.hash).push(p.entry.path);
  }
  const uniqueHashes = Array.from(sizeByHash.keys());
  const bytesTotal = uniqueHashes.reduce((s, h) => s + sizeByHash.get(h), 0);
  let bytesDone = 0;
  const sendDownload = () =>
    progress.set(
      "downloading",
      `Descargando ${uniqueHashes.length === 1 ? "1 archivo" : `${uniqueHashes.length} archivos`}`,
      bytesTotal === 0 ? 1 : bytesDone / bytesTotal
    );
  if (uniqueHashes.length > 0) sendDownload();

  // Failures don't abort the batch — a single missing object (typically one that
  // never actually got uploaded during a prior publish) used to kill the whole
  // install after downloading just one or two hashes' worth, hiding how many
  // objects were actually missing. Instead, collect every failure and keep going,
  // so a single pass reports the complete picture instead of one hash at a time.
  let hashIdx = 0;
  const CONCURRENCY = 6;
  const failedHashes = []; // [{ hash, error }]
  async function downloadWorker() {
    while (true) {
      const i = hashIdx++;
      if (i >= uniqueHashes.length) return;
      const hash = uniqueHashes[i];
      try {
        const assetUrl = assetByHash?.get(hash);
        const externalUrl = externalUrlByHash.get(hash);
        if (externalUrl) {
          await ensureObject(hash, externalUrl, { "User-Agent": "ALaunchi" });
        } else if (assetUrl) {
          await ensureObjectWithGithubRetry(hash, assetUrl, {
            Authorization: `Bearer ${token}`,
            Accept: "application/octet-stream",
            "User-Agent": "ALaunchi/1.0",
          });
        } else {
          await ensureObject(hash, baseUrl + hash);
        }
      } catch (e) {
        failedHashes.push({ hash, error: e.message });
        continue;
      }
      bytesDone += sizeByHash.get(hash);
      sendDownload();
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => downloadWorker()));

  const failedHashSet = new Set(failedHashes.map((f) => f.hash));

  // Phase 2: place files from cache into instance dir (skip anything that failed above).
  let placed = 0;
  for (const { entry, destPath } of pending) {
    if (failedHashSet.has(entry.hash)) continue;
    await placeObject(entry.hash, destPath);
    done++;
    placed++;
    progress.set("placing", "Copiando archivos a la instancia", placed / pending.length);
  }

  if (failedHashes.length > 0) {
    const lines = failedHashes.slice(0, 15).map(({ hash, error }) => {
      const paths = pathsByHash.get(hash) || [];
      const pathList = paths.slice(0, 3).join(", ") + (paths.length > 3 ? tm(" (+{value} más)", { value: paths.length - 3 }) : "");
      return `  ${hash.slice(0, 12)}… → ${pathList}: ${error}`;
    });
    const allExternal = failedHashes.every(({ hash }) => externalUrlByHash.has(hash));
    throw new Error(
      (allExternal
        ? tm("{failedHashesCount} archivo(s) de Modrinth no se pudieron descargar. Revisa la conexión y vuelve a intentarlo.", { failedHashesCount: failedHashes.length })
        : `${failedHashes.length} objeto(s) del manifiesto no se pudieron descargar — probablemente nunca se subieron al publicar. ` +
          tm("Vuelve a lanzar la publicación de este modpack para rellenar los que faltan.")) +
        `\n${lines.join("\n")}` +
        (failedHashes.length > 15 ? `\n  ...y ${failedHashes.length - 15} más` : "")
    );
  }

  // Phase 2b: materialize empty files locally (never downloaded — GitHub rejects 0-byte assets).
  for (const { destPath } of emptyFiles) {
    await fs.mkdir(path.dirname(destPath), { recursive: true });
    const fh = await fs.open(destPath, "w");
    await fh.close();
    done++;
  }
  progress.set("finishing", "Terminando");

  // Phase 3: delete files that were in old manifest but not in new (only after a successful install).
  for (const [p] of oldByPath) {
    if (!newByPath.has(p)) {
      try {
        const fullPath = safeJoin(instanceDir, p);
        await fs.unlink(fullPath).catch(() => {});
        // …and its disabled copy, if the player had turned it off.
        await fs.unlink(`${fullPath}${DISABLED_SUFFIX}`).catch(() => {});
      } catch {}
    }
  }
  // Options of a selectable group the player didn't pick aren't kept around.
  for (const p of unpickedOptionPaths) {
    if (newByPath.get(p)?.required !== false) continue;
    try {
      const fullPath = safeJoin(instanceDir, p);
      await fs.unlink(fullPath).catch(() => {});
      await fs.unlink(`${fullPath}${DISABLED_SUFFIX}`).catch(() => {});
    } catch {}
  }

  // Merged over the previous meta, not rebuilt from scratch: it also holds
  // things an update must keep — playtime (totalPlaytimeMs, activeSession) and
  // the player's own settings for this instance (overrides, maxMemoryMb).
  let previousMeta = {};
  try {
    previousMeta = JSON.parse(await fs.readFile(metaPath, "utf8")) || {};
  } catch {}
  const meta = {
    ...previousMeta,
    id: modpackId,
    name: modpack?.name ?? modpackId,
    version: manifest.version,
    minecraftVersion: modpack?.minecraftVersion,
    loaderType: modpack?.loaderType,
    installedAt: new Date().toISOString(),
    snapshot: manifest,
    removedOptionalPaths: Array.from(removedOptionalPaths).filter((p) => newByPath.has(p)),
    // Only written when the player actually chose (a previous choice is kept
    // by the ...previousMeta spread above).
    ...(normalizeGroupChoice(optionalGroupChoice) ? { optionalGroupChoice: groupChoice } : {}),
  };
  await fs.writeFile(metaPath, JSON.stringify(meta, null, 2));

  progress.stop();
  win?.webContents.send("install-progress", { modpackId, stage: "done", label: tm("Listo"), phaseProgress: 1, overallProgress: 1, progress: 100 });
  return { success: true, totalFiles: total };
  } finally {
    progress.stop();
    releaseModpackOp(modpackId);
  }
});

// Content folders scanned for the instance-manager view (mods/shaders/resourcepacks
// tabs) — anything found here that isn't part of the published manifest is an
// "optional" file the player added themselves (manually or via Modrinth).
const CONTENT_DIRS = ["mods", "shaderpacks", "resourcepacks"];

ipcMain.handle("mc:list-instance-files", async (_, { modpackId }) => {
  const instanceDir = instanceDirFor(modpackId);
  const files = [];
  for (const dir of CONTENT_DIRS) {
    const full = path.join(instanceDir, dir);
    let entries;
    try {
      entries = await fs.readdir(full, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isFile()) files.push({ rel: `${dir}/${entry.name}`, abs: path.join(full, entry.name) });
    }
  }
  const listed = await mapLimit(files, 4, async (f) => {
    try {
      const stat = await fs.stat(f.abs);
      const sha1 = await cachedSha1(f.abs, stat).catch(() => null);
      return { path: f.rel, size: stat.size, sha1 };
    } catch {
      return null;
    }
  });
  return listed.filter(Boolean);
});

// ── CurseForge fingerprints ─────────────────────────────────────────────────
// CurseForge identifies files by MurmurHash2 (32-bit, seed 1) of the file with
// every whitespace byte (tab, LF, CR, space) removed — not by sha1. Only asked
// for the files Modrinth couldn't identify, so the whole-file read happens for
// a handful of jars; cached by path+size+mtime like cachedSha1.
const CF_FINGERPRINT_MAX_BYTES = 512 * 1024 * 1024;
const cfFingerprintCache = new Map(); // absPath -> { size, mtimeMs, fp }

const curseForgeFingerprint = cfFingerprint;

/** { [relPath]: fingerprint } for content files of an instance. A disabled mod
 *  is asked for by its enabled name ("mods/x.jar") and read from x.jar.disabled. */
ipcMain.handle("curseforge:fingerprints", async (_, { modpackId, paths }) => {
  const instanceDir = instanceDirFor(modpackId);
  if (!Array.isArray(paths)) return {};
  const wanted = paths.filter(
    (p) => typeof p === "string" && /^(mods|shaderpacks|resourcepacks)\/[^/\\]+$/.test(p) && !p.includes("..")
  ).slice(0, 1000);
  const out = {};
  await mapLimit(wanted, 2, async (rel) => {
    for (const candidate of [rel, rel + DISABLED_SUFFIX]) {
      const abs = path.join(instanceDir, candidate);
      let st;
      try {
        st = await fs.stat(abs);
      } catch {
        continue;
      }
      if (!st.isFile() || st.size > CF_FINGERPRINT_MAX_BYTES) return;
      const hit = cfFingerprintCache.get(abs);
      if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) {
        out[rel] = hit.fp;
        return;
      }
      try {
        const fp = curseForgeFingerprint(await fs.readFile(abs));
        cfFingerprintCache.delete(abs);
        cfFingerprintCache.set(abs, { size: st.size, mtimeMs: st.mtimeMs, fp });
        if (cfFingerprintCache.size > SHA1_CACHE_MAX) cfFingerprintCache.delete(cfFingerprintCache.keys().next().value);
        out[rel] = fp;
      } catch {
        /* unreadable: just not identified */
      }
      return;
    }
  });
  return out;
});

/**
 * Fingerprints of objects already published in a modpack's release (by sha256),
 * for the CurseForge publish gate: entries carried forward from a publish made
 * before the gate existed have no cfFingerprint, and without one a jar whose
 * author forbids third-party distribution would stay re-hosted forever. Reads
 * the local object cache, downloading (and sha256-checking) what isn't there.
 * Returns { fingerprints: {hash: fp}, missing: [hashes not in the release] } —
 * missing ones are left to the publish's own "missing objects" check. Throws if
 * a present object can't be fetched: "couldn't check" must block the publish.
 */
ipcMain.handle("curseforge:fingerprint-objects", async (_, { owner, repo, tag, token, hashes }) => {
  const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;
  if (!NAME_RE.test(owner || "") || !NAME_RE.test(repo || "") || typeof tag !== "string" || !tag || tag.length > 200) {
    throw new Error(tm("Repositorio no válido."));
  }
  if (typeof token !== "string" || !token) throw new Error(tm("Falta el token de GitHub."));
  const wanted = [...new Set(Array.isArray(hashes) ? hashes : [])].filter((h) => typeof h === "string" && HASH_RE.test(h)).slice(0, 5000);
  const fingerprints = {};
  const missing = [];
  if (wanted.length === 0) return { fingerprints, missing };

  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "ALaunchi/1.0" };
  // The tag lookup only embeds the first assets; page through the assets endpoint.
  const release = await fetchJson(`https://api.github.com/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`, headers);
  const assetByName = new Map();
  for (let page = 1; page <= 100; page++) {
    const assets = await fetchJson(`https://api.github.com/repos/${owner}/${repo}/releases/${release.id}/assets?per_page=100&page=${page}`, headers);
    if (!Array.isArray(assets)) break;
    for (const a of assets) assetByName.set(a.name, a.id);
    if (assets.length < 100) break;
  }

  const failed = [];
  await mapLimit(wanted, 3, async (hash) => {
    try {
      const cachePath = objectCachePath(hash);
      if (!fsSync.existsSync(cachePath)) {
        const id = assetByName.get(hash);
        if (!id) {
          missing.push(hash);
          return;
        }
        await ensureObjectWithGithubRetry(hash, `https://api.github.com/repos/${owner}/${repo}/releases/assets/${id}`, {
          Authorization: `Bearer ${token}`,
          Accept: "application/octet-stream",
          "User-Agent": "ALaunchi/1.0",
        });
      }
      const st = await fs.stat(cachePath);
      if (st.size > CF_FINGERPRINT_MAX_BYTES) return; // too big to be a mod; left unchecked like the local scan
      fingerprints[hash] = curseForgeFingerprint(await fs.readFile(cachePath));
    } catch (e) {
      failed.push(`${hash.slice(0, 12)}…: ${e?.message || e}`);
    }
  });
  if (failed.length > 0) {
    throw new Error(tm("No se pudieron leer {n} archivo(s) ya publicados para revisarlos en CurseForge:", { n: failed.length }) + "\n" + failed.slice(0, 10).join("\n"));
  }
  return { fingerprints, missing };
});

// Structure files (Litematica exports to schematics/, WorldEdit/FAWE to
// config/worldedit/schematics/) can be nested in player-created subfolders, unlike
// mods/shaders/resourcepacks, so this is the one recursive scan in the app.
const SCHEMATIC_ROOTS = [
  { rel: "schematics", source: "litematica" },
  { rel: "config/worldedit/schematics", source: "worldedit" },
];
const SCHEMATIC_EXTS = new Set([".litematic", ".schem", ".schematic", ".nbt"]);

// Classifies a raw file (dropped or picked from disk) by extension, and for
// .zip specifically by content — v1/best-effort: a resourcepack is anything
// with a top-level pack.mcmeta, a shaderpack is anything with .fsh/.vsh/.glsl
// under shaders/. Doesn't recognize every possible layout, just the common one.
function classifyContentBuffer(buf, fileName) {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === ".jar") return { category: "mods" };
  if (ext === ".emotecraft") return { category: "emotes" };
  if (ext === ".litematic") return { category: "schematics", schematicRoot: "litematica" };
  if (SCHEMATIC_EXTS.has(ext)) return { category: "schematics", schematicRoot: "worldedit" };
  if (ext === ".zip") {
    try {
      const zip = new AdmZip(buf);
      if (zip.getEntry("pack.mcmeta")) return { category: "resourcepacks" };
      if (zip.getEntries().some((e) => /^shaders\/.*\.(fsh|vsh|glsl)$/i.test(e.entryName))) {
        return { category: "shaderpacks" };
      }
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

async function walkSchematicDir(absDir, relPrefix, source, out) {
  let entries;
  try {
    entries = await fs.readdir(absDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const relPath = `${relPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      await walkSchematicDir(path.join(absDir, entry.name), relPath, source, out);
      continue;
    }
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!SCHEMATIC_EXTS.has(ext)) continue;
    try {
      const absPath = path.join(absDir, entry.name);
      const stat = await fs.stat(absPath);
      const sha1 = await cachedSha1(absPath, stat).catch(() => null);
      out.push({ path: relPath, size: stat.size, source, sha1 });
    } catch {}
  }
}

ipcMain.handle("mc:list-schematics", async (_, { modpackId }) => {
  const instanceDir = instanceDirFor(modpackId);
  const out = [];
  for (const { rel, source } of SCHEMATIC_ROOTS) {
    await walkSchematicDir(path.join(instanceDir, rel), rel, source, out);
  }
  return out;
});

ipcMain.handle("mc:search-schematics-online", async (_, { query, page, pageSize }) => {
  const params = new URLSearchParams({
    search: query || "",
    page: String(page ?? 1),
    pagesize: String(pageSize ?? 20),
    clean_uuid: "0",
  });
  return fetchMinemevJson(`/search?${params}`);
});

// Trailing slash is required — the API 301s without it, and fetchJson doesn't
// follow redirects (nor should it grow that just for these two call sites).
ipcMain.handle("mc:get-schematic-post", async (_, { vendor, uuid }) => {
  return fetchMinemevJson(`/details/${encodeURIComponent(vendor)}/${encodeURIComponent(uuid)}/`);
});

ipcMain.handle("mc:get-schematic-files", async (_, { vendor, uuid }) => {
  return fetchMinemevJson(`/files/${encodeURIComponent(vendor)}/${encodeURIComponent(uuid)}/`);
});

ipcMain.handle("mc:delete-instance-file", async (_, { modpackId, path: relPath }) => {
  const instanceDir = instanceDirFor(modpackId);
  const target = safeJoin(instanceDir, relPath);
  await fs.unlink(target);
  // Remember this so a future update doesn't silently re-download a file the
  // user deliberately removed, as long as it stays optional in the manifest.
  const metaPath = path.join(instanceDir, "alaunchi-meta.json");
  try {
    const meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
    const removed = new Set(Array.isArray(meta.removedOptionalPaths) ? meta.removedOptionalPaths : []);
    // A disabled mod is recorded under its real name — that's the path the
    // manifest (and the install-snapshot skip check) knows it by.
    removed.add(relPath.endsWith(DISABLED_SUFFIX) ? relPath.slice(0, -DISABLED_SUFFIX.length) : relPath);
    meta.removedOptionalPaths = Array.from(removed);
    await fs.writeFile(metaPath, JSON.stringify(meta, null, 2));
  } catch {}
  return { success: true };
});

// Renames an emote or a schematic (the name shown in the manager IS the file
// name). Only inside those folders, keeping the extension; never overwrites.
ipcMain.handle("mc:rename-instance-file", async (_, { modpackId, path: relPath, newName }) => {
  const allowedDirs = ["emotes", ...SCHEMATIC_ROOTS.map((r) => r.rel)];
  const normalized = String(relPath || "").replace(/\\/g, "/");
  if (!allowedDirs.some((d) => normalized.startsWith(`${d}/`))) {
    throw new Error(tm("Solo se pueden renombrar emotes y estructuras."));
  }
  const instanceDir = instanceDirFor(modpackId);
  const from = safeJoin(instanceDir, normalized);
  const ext = path.extname(from);
  const base = safeFileName(String(newName || "").trim().replace(new RegExp(`${ext.replace(".", "\\.")}$`, "i"), ""), "");
  if (!base) throw new Error(tm("El nombre no es válido."));
  const to = path.join(path.dirname(from), base + ext);
  if (to === from) return { path: normalized };
  if (await fs.stat(to).then(() => true, () => false)) throw new Error(tm("Ya hay un archivo con ese nombre."));
  await fs.rename(from, to);
  return { path: path.posix.join(path.posix.dirname(normalized), base + ext) };
});

// CurseForge-style mod toggle: a disabled mod is the same jar renamed to
// "foo.jar.disabled", which no mod loader picks up. Only mods — shaders and
// resource packs are switched on and off inside the game.
const DISABLED_SUFFIX = ".disabled";

ipcMain.handle("mc:set-mod-enabled", async (_, { modpackId, path: relPath, enabled }) => {
  if (!/^mods\/[^/]+\.jar$/i.test(relPath)) throw new Error(tm("Solo se pueden desactivar mods (.jar)."));
  const instanceDir = instanceDirFor(modpackId);
  const enabledPath = safeJoin(instanceDir, relPath);
  const disabledPath = `${enabledPath}${DISABLED_SUFFIX}`;
  const [from, to] = enabled ? [disabledPath, enabledPath] : [enabledPath, disabledPath];
  if (await fs.stat(to).then(() => true, () => false)) {
    throw new Error(enabled ? tm("Ya hay un mod activo con ese nombre.") : tm("Ya hay una copia desactivada de ese mod."));
  }
  await fs.rename(from, to);
  return { success: true };
});

// Where content may be downloaded into an instance from. Mods (code that runs
// with the game) and resource/shader packs only from the sites we share by
// reference and our own Storage (chat, Biblioteca de mods); anything else
// (schematics come from several third-party sites) at least over https.
const INSTANCE_CONTENT_HOSTS = new Set([
  "cdn.modrinth.com",
  "edge.forgecdn.net",
  "mediafilez.forgecdn.net",
  "firebasestorage.googleapis.com",
  "storage.googleapis.com",
]);
function assertInstanceDownloadAllowed(url, relPath) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error(tm("URL de descarga no válida."));
  }
  if (u.protocol !== "https:") throw new Error(tm("Solo se descarga contenido por https."));
  const top = String(relPath || "").replace(/\\/g, "/").split("/")[0].toLowerCase();
  if (["mods", "resourcepacks", "shaderpacks"].includes(top) && !INSTANCE_CONTENT_HOSTS.has(u.hostname)) {
    throw new Error(tm("Origen de descarga no permitido: {host}", { host: u.hostname }));
  }
}

ipcMain.handle("mc:update-instance-file", async (_, { modpackId, oldPath, newPath, url, sha1 }) => {
  const instanceDir = instanceDirFor(modpackId);
  const target = safeJoin(instanceDir, newPath);
  const oldTarget = safeJoin(instanceDir, oldPath);
  assertInstanceDownloadAllowed(url, newPath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const tmpPath = `${target}.tmp.${process.pid}.${Date.now().toString(36)}`;
  try {
    await downloadFile(url, tmpPath, null);
    if (sha1) {
      const actual = await hashFileSha1(tmpPath);
      if (actual !== sha1) throw new Error(tm("Hash mismatch al descargar la actualización."));
    }
    await fs.rename(tmpPath, target);
  } catch (e) {
    await fs.unlink(tmpPath).catch(() => {});
    throw e;
  }
  if (oldPath !== newPath) {
    await fs.unlink(oldTarget).catch(() => {});
  }
  return { success: true, newPath };
});

// Bytes of a content file (mod/shader/resource pack) from one of the allowed CDNs,
// for the admin file manager's "Añadir contenido": CurseForge's CDN sends no CORS
// headers, so the renderer can't fetch it itself. Same hosts as instance downloads.
const CONTENT_FETCH_MAX_BYTES = 512 * 1024 * 1024;
ipcMain.handle("content:fetch-bytes", async (_, { url, sha1 }) => {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error(tm("URL de descarga no válida."));
  }
  if (u.protocol !== "https:" || !INSTANCE_CONTENT_HOSTS.has(u.hostname)) {
    throw new Error(tm("Origen de descarga no permitido: {host}", { host: u.hostname }));
  }
  const tmpPath = path.join(os.tmpdir(), `alaunchi-content-${process.pid}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);
  try {
    await downloadFile(url, tmpPath, null);
    const stat = await fs.stat(tmpPath);
    if (stat.size > CONTENT_FETCH_MAX_BYTES) throw new Error(tm("El archivo es demasiado grande."));
    const buf = await fs.readFile(tmpPath);
    if (sha1 && crypto.createHash("sha1").update(buf).digest("hex") !== String(sha1).toLowerCase()) {
      throw new Error(tm("Hash mismatch al descargar el archivo."));
    }
    return buf;
  } finally {
    await fs.unlink(tmpPath).catch(() => {});
  }
});

// Reads a file already inside an instance as base64 — used to share content
// (mods/shaders/textures/emotes) in chat, uploading the sender's own local copy.
ipcMain.handle("mc:read-instance-file", async (_, { modpackId, path: relPath }) => {
  const instanceDir = instanceDirFor(modpackId);
  const target = safeJoin(instanceDir, relPath);
  const buf = await fs.readFile(target);
  return { base64: buf.toString("base64") };
});

// ── Duplicate guard for content downloads (electron/content-dedupe.js) ──────
// With `dedupe`, a download is dropped when the folder already has the same file or,
// for mods, a jar declaring the same mod id — whatever site each one came from.
const contentDedupe = createContentDedupe({ cachedSha1, hashFileSha1, jarOwnIds, maxCache: SHA1_CACHE_MAX });

ipcMain.handle("mods:jar-ids", async (_, { modpackId }) => contentDedupe.instanceJarIds(instanceDirFor(assertSafeInstanceId(modpackId))));

ipcMain.handle("mc:download-instance-file", async (_, { modpackId, path: relPath, url, sha1, dedupe }) => {
  const instanceDir = instanceDirFor(modpackId);
  const target = safeJoin(instanceDir, relPath);
  assertInstanceDownloadAllowed(url, relPath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  // Already there with these exact bytes under this name: nothing to download.
  if (dedupe && sha1) {
    const there = await fs.stat(target).then((s) => cachedSha1(target, s), () => null);
    if (there === sha1) return { success: true, skipped: "same-file", existingPath: relPath };
  }
  const tmpPath = `${target}.tmp.${process.pid}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  try {
    await downloadFile(url, tmpPath, null);
    if (sha1) {
      const actual = await hashFileSha1(tmpPath);
      if (actual !== sha1) throw new Error(tm("Hash mismatch al descargar el archivo."));
    }
    if (!dedupe) {
      await fs.rename(tmpPath, target);
      return { success: true };
    }
    const dup = await contentDedupe.placeUnlessDuplicate(modpackId, instanceDir, relPath, tmpPath, target, sha1);
    return dup ? { success: true, ...dup } : { success: true };
  } catch (e) {
    await fs.unlink(tmpPath).catch(() => {});
    throw e;
  }
});

// Content-type detection for a file the renderer is about to add to an instance
// (dragged or picked) — classification only, doesn't write anything. The renderer
// still owns the actual conflict decision (mandatory/duplicate/version-mismatch),
// since that depends on manifest/Modrinth state that only exists client-side.
ipcMain.handle("mc:classify-dropped-file", async (_, { fileBase64, fileName }) => {
  const buf = Buffer.from(fileBase64, "base64");
  const classification = classifyContentBuffer(buf, fileName);
  const sha1 = crypto.createHash("sha1").update(buf).digest("hex");
  return { classification, sha1 };
});

// Writes a dropped file's raw bytes into an instance. No post-write hash
// re-check like the download handlers do: there's no network transport step
// here to have corrupted anything in transit.
ipcMain.handle("mc:write-instance-file", async (_, { modpackId, targetPath, fileBase64 }) => {
  const instanceDir = instanceDirFor(modpackId);
  const target = safeJoin(instanceDir, targetPath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const tmpPath = `${target}.tmp.${process.pid}.${Date.now().toString(36)}`;
  try {
    await fs.writeFile(tmpPath, Buffer.from(fileBase64, "base64"));
    await fs.rename(tmpPath, target);
  } catch (e) {
    await fs.unlink(tmpPath).catch(() => {});
    throw e;
  }
  return { success: true };
});

// Extracts the deepslate-renderable resources (blockstates, block models, block
// textures) a given MC version needs, straight out of that version's vanilla
// client jar — never bundled ourselves, only pulled from a jar the user already
// legitimately downloaded via ensureClientJar. Cached on disk per version so this
// only runs once; a "_complete.json" sentinel (written last) marks a full cache hit.
const SCHEMATIC_ASSET_PREFIXES = [
  "assets/minecraft/blockstates/",
  "assets/minecraft/models/block/",
  "assets/minecraft/textures/block/",
  // Block entities deepslate draws itself (SpecialRenderers): chests, signs,
  // beds, shulker boxes, banners, bells, conduits, pots, copper golem statues
  // and mob heads. Without them they came out in the magenta/black "missing" texture.
  ...[
    "chest/",
    "signs/",
    "bed/",
    "shulker/",
    "banner/",
    "banner_base.png",
    "bell/",
    "conduit/",
    "decorated_pot/",
    "copper_golem/",
    "skeleton/",
    "zombie/zombie.png",
    "creeper/creeper.png",
    "piglin/piglin.png",
    "enderdragon/dragon.png",
    "player/wide/steve.png",
  ].map((p) => `assets/minecraft/textures/entity/${p}`),
];
/** Bump when SCHEMATIC_ASSET_PREFIXES grows: older caches get re-extracted. */
const SCHEMATIC_ASSETS_VERSION = 2;

async function ensureSchematicAssetsCached(mcVersion, onProgress) {
  const dir = path.join(SCHEMATIC_CACHE_DIR, mcVersion);
  const marker = path.join(dir, "_complete.json");
  if (fsSync.existsSync(marker)) {
    try {
      if ((JSON.parse(fsSync.readFileSync(marker, "utf8")).assetsVersion ?? 1) >= SCHEMATIC_ASSETS_VERSION) return dir;
    } catch {
      /* unreadable marker: extract again */
    }
  }

  onProgress?.({ stage: "downloading_client", progress: 0 });
  const { clientJarPath } = await ensureClientJar(mcVersion, (progress) =>
    onProgress?.({ stage: "downloading_client", progress })
  );

  onProgress?.({ stage: "extracting", progress: 0 });
  const zip = new AdmZip(clientJarPath);
  const entries = zip.getEntries().filter(
    (entry) => !entry.isDirectory && SCHEMATIC_ASSET_PREFIXES.some((prefix) => entry.entryName.startsWith(prefix))
  );
  let done = 0;
  for (const entry of entries) {
    const relPath = entry.entryName.replace(/^assets\/minecraft\//, "");
    const dest = path.join(dir, relPath);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, entry.getData());
    done++;
    if (done % 200 === 0) onProgress?.({ stage: "extracting", progress: Math.round((done / entries.length) * 100) });
  }

  await fs.writeFile(
    marker,
    JSON.stringify({ mcVersion, extractedAt: Date.now(), fileCount: entries.length, assetsVersion: SCHEMATIC_ASSETS_VERSION })
  );
  return dir;
}

async function readSchematicAssetBundle(dir) {
  const blockstates = {};
  const models = {};
  const textures = {};

  const blockstatesDir = path.join(dir, "blockstates");
  for (const name of await fs.readdir(blockstatesDir).catch(() => [])) {
    if (!name.endsWith(".json")) continue;
    blockstates[`minecraft:${path.basename(name, ".json")}`] = JSON.parse(await fs.readFile(path.join(blockstatesDir, name), "utf8"));
  }

  const modelsDir = path.join(dir, "models", "block");
  for (const name of await fs.readdir(modelsDir).catch(() => [])) {
    if (!name.endsWith(".json")) continue;
    models[`minecraft:block/${path.basename(name, ".json")}`] = JSON.parse(await fs.readFile(path.join(modelsDir, name), "utf8"));
  }

  // textures/block/*.png and textures/entity/**.png, keyed like deepslate asks
  // for them ("minecraft:block/stone", "minecraft:entity/chest/normal").
  for (const kind of ["block", "entity"]) {
    const root = path.join(dir, "textures", kind);
    const entries = await fs.readdir(root, { recursive: true }).catch(() => []);
    for (const rel of entries) {
      if (!rel.endsWith(".png")) continue;
      const buf = await fs.readFile(path.join(root, rel));
      textures[`minecraft:${kind}/${rel.replace(/\\/g, "/").replace(/\.png$/, "")}`] = buf.toString("base64");
    }
  }

  return { blockstates, models, textures };
}

ipcMain.handle("mc:get-schematic-assets", async (event, { mcVersion }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const dir = await ensureSchematicAssetsCached(mcVersion, (p) =>
    win?.webContents.send("schematic-assets-progress", { mcVersion, ...p })
  );
  win?.webContents.send("schematic-assets-progress", { mcVersion, stage: "ready", progress: 100 });
  return readSchematicAssetBundle(dir);
});

// Modded blocks in a schematic: their blockstates, models and textures come
// from the jars in the instance's own mods/ folder (never downloaded or kept
// anywhere else — same rule as the vanilla assets). Only what the given blocks
// need is read: blockstate → its models → their parents → their textures.
// Jars are opened with the small zip reader from crash-diagnosis.js (central
// directory + the entries asked for), never loaded whole.
const { openZipFile: openModZip } = require("./crash-diagnosis")._internal;
const SCHEMATIC_MOD_MAX_BLOCKS = 2000;
const SCHEMATIC_MOD_MAX_TEXTURE_BYTES = 48 * 1024 * 1024;
/** instanceDir → { key, index: Map<namespace, jarPath[]> }, rebuilt when mods/ changes. */
const schematicModIndexCache = new Map();

async function schematicModIndex(instanceDir) {
  const modsDir = path.join(instanceDir, "mods");
  const names = (await fs.readdir(modsDir).catch(() => [])).filter((n) => n.toLowerCase().endsWith(".jar")).sort();
  const stats = await Promise.all(names.map((n) => fs.stat(path.join(modsDir, n)).catch(() => null)));
  const key = names.map((n, i) => `${n}:${stats[i]?.size}:${stats[i]?.mtimeMs}`).join("|");
  const cached = schematicModIndexCache.get(instanceDir);
  if (cached?.key === key) return cached.index;

  const index = new Map();
  let next = 0;
  const worker = async () => {
    while (next < names.length) {
      const file = path.join(modsDir, names[next++]);
      let zip = null;
      try {
        zip = await openModZip(file);
        const namespaces = new Set();
        for (const entry of zip.entries.keys()) {
          const m = /^assets\/([^/]+)\/(?:blockstates|models|textures)\//.exec(entry);
          if (m && m[1] !== "minecraft") namespaces.add(m[1]);
        }
        for (const ns of namespaces) {
          if (!index.has(ns)) index.set(ns, []);
          index.get(ns).push(file);
        }
      } catch {
        /* damaged or zip64 jar: its blocks just aren't drawn */
      } finally {
        await zip?.close().catch(() => {});
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  schematicModIndexCache.set(instanceDir, { key, index });
  return index;
}

/** "ns:path" (or a bare "path", which means minecraft) → [ns, path]. */
function splitResourceId(id) {
  const i = id.indexOf(":");
  return i < 0 ? ["minecraft", id] : [id.slice(0, i), id.slice(i + 1)];
}

ipcMain.handle("mc:get-schematic-mod-assets", async (_, { modpackId, blocks }) => {
  const out = { blockstates: {}, models: {}, textures: {} };
  if (!Array.isArray(blocks) || blocks.length === 0) return out;
  const index = await schematicModIndex(instanceDirFor(modpackId));
  if (index.size === 0) return out;

  const opened = new Map(); // jar path → zip
  const readAsset = async (ns, rel) => {
    for (const jar of index.get(ns) || []) {
      let zip = opened.get(jar);
      if (zip === undefined) {
        zip = await openModZip(jar).catch(() => null);
        opened.set(jar, zip);
      }
      if (!zip) continue;
      const buf = await zip.read(`assets/${ns}/${rel}`).catch(() => null);
      if (buf) return buf;
    }
    return null;
  };
  const readJson = async (ns, rel) => {
    const buf = await readAsset(ns, rel);
    if (!buf) return null;
    try {
      return JSON.parse(buf.toString("utf8").replace(/^﻿/, ""));
    } catch {
      return null;
    }
  };

  try {
    const modelQueue = [];
    for (const block of blocks.slice(0, SCHEMATIC_MOD_MAX_BLOCKS)) {
      if (typeof block !== "string") continue;
      const [ns, name] = splitResourceId(block);
      if (ns === "minecraft" || !index.has(ns) || !/^[a-z0-9_.\-/]+$/.test(name)) continue;
      const json = await readJson(ns, `blockstates/${name}.json`);
      if (!json || typeof json !== "object") continue;
      out.blockstates[`${ns}:${name}`] = json;
      const take = (v) => {
        for (const m of Array.isArray(v) ? v : [v]) if (m && typeof m.model === "string") modelQueue.push(m.model);
      };
      if (json.variants && typeof json.variants === "object") Object.values(json.variants).forEach(take);
      if (Array.isArray(json.multipart)) json.multipart.forEach((part) => take(part?.apply));
    }

    const seenModels = new Set();
    const textureIds = new Set();
    while (modelQueue.length > 0) {
      const [ns, p] = splitResourceId(modelQueue.pop());
      const id = `${ns}:${p}`;
      // Vanilla models are already in the vanilla bundle.
      if (seenModels.has(id) || ns === "minecraft" || !index.has(ns) || !/^[a-z0-9_.\-/]+$/.test(p)) continue;
      seenModels.add(id);
      const json = await readJson(ns, `models/${p}.json`);
      if (!json || typeof json !== "object") continue;
      out.models[id] = json;
      if (typeof json.parent === "string") modelQueue.push(json.parent);
      for (const tex of Object.values(json.textures || {})) {
        if (typeof tex === "string" && !tex.startsWith("#")) textureIds.add(tex);
      }
    }

    let textureBytes = 0;
    for (const tex of textureIds) {
      const [ns, p] = splitResourceId(tex);
      if (ns === "minecraft" || !index.has(ns) || !/^[a-z0-9_.\-/]+$/.test(p)) continue;
      const buf = await readAsset(ns, `textures/${p}.png`);
      if (!buf) continue;
      textureBytes += buf.length;
      if (textureBytes > SCHEMATIC_MOD_MAX_TEXTURE_BYTES) break;
      out.textures[`${ns}:${p}`] = buf.toString("base64");
    }
  } finally {
    await Promise.all([...opened.values()].map((z) => z?.close().catch(() => {})));
  }
  return out;
});

// The 12 frames of Minecraft's falling cherry-blossom particle, pulled from a
// vanilla client jar the user already downloaded (never redistributed by us,
// same rule as the schematic assets above). Returns null if no >=1.20 jar has
// been cached yet — the skin viewer then falls back to its own drawn petal.
// Result is memoised for the session (undefined = not tried, null = none found).
let cherryPetalFramesCache;
ipcMain.handle("mc:get-cherry-petal-frames", async () => {
  if (cherryPetalFramesCache !== undefined) return cherryPetalFramesCache;
  cherryPetalFramesCache = null;
  try {
    // Newest jar first (26.x included — the old "1.x only" check left anyone
    // on the new version numbers with the drawn fallback petal); cherry
    // blossoms landed in 1.20, older jars just don't have the frames.
    for (const { jar } of await listClientJarsNewestFirst()) {
      const zip = new AdmZip(jar);
      const frames = [];
      for (let i = 0; i < 12; i++) {
        const entry = zip.getEntry(`assets/minecraft/textures/particle/cherry_${i}.png`);
        if (!entry) break;
        frames.push("data:image/png;base64," + entry.getData().toString("base64"));
      }
      if (frames.length === 12) {
        cherryPetalFramesCache = frames;
        break;
      }
    }
  } catch (e) {
    console.log("[cherry-petals] could not read frames:", e.message);
  }
  return cherryPetalFramesCache;
});

// Any vanilla particle's frames, in the order its particles/<id>.json lists
// them (which is also the order the game plays them over the particle's life),
// as PNG data URLs — for the avatar decorations. Same rule as the cherry
// frames above: read from a client jar the user already has, never shipped by
// us. Tries the newest release jar first (26.x sorts above 1.x) and falls back
// to older ones until one has that particle. Memoised per particle id
// (null = no cached jar has it; the viewer then draws a plain fallback).
const particleFramesCache = new Map();
async function listClientJarsNewestFirst() {
  const versionsDir = path.join(CACHE_DIR, "versions");
  const ids = await fs.readdir(versionsDir).catch(() => []);
  return ids
    .map((id) => {
      const m = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(id);
      if (!m) return null;
      const jar = path.join(versionsDir, id, `${id}.jar`);
      return fsSync.existsSync(jar) ? { jar, v: [Number(m[1]), Number(m[2]), Number(m[3] || 0)] } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.v[0] - a.v[0] || b.v[1] - a.v[1] || b.v[2] - a.v[2]);
}
// The elytra's own texture (what a player without a cape's elytra looks like),
// from the newest cached client jar: its path moved in 1.21.2, so both are tried.
let elytraTextureCache;
ipcMain.handle("mc:get-elytra-texture", async () => {
  if (elytraTextureCache !== undefined) return elytraTextureCache;
  elytraTextureCache = null;
  try {
    for (const { jar } of await listClientJarsNewestFirst()) {
      const zip = new AdmZip(jar);
      const entry =
        zip.getEntry("assets/minecraft/textures/entity/equipment/wings/elytra.png") ||
        zip.getEntry("assets/minecraft/textures/entity/elytra.png");
      if (entry) {
        elytraTextureCache = "data:image/png;base64," + entry.getData().toString("base64");
        break;
      }
    }
  } catch (e) {
    console.log("[elytra] could not read the texture:", e.message);
  }
  return elytraTextureCache;
});

ipcMain.handle("mc:get-particle-frames", async (_e, { particleId }) => {
  if (!/^[a-z0-9_]+$/.test(particleId || "")) return null;
  if (particleFramesCache.has(particleId)) return particleFramesCache.get(particleId);
  let result = null;
  try {
    for (const { jar } of await listClientJarsNewestFirst()) {
      const zip = new AdmZip(jar);
      const def = zip.getEntry(`assets/minecraft/particles/${particleId}.json`);
      if (!def) continue;
      const textures = JSON.parse(def.getData().toString("utf8")).textures || [];
      const frames = [];
      for (const t of textures) {
        const name = String(t).replace(/^minecraft:/, "");
        const entry = zip.getEntry(`assets/minecraft/textures/particle/${name}.png`);
        if (!entry) break;
        frames.push("data:image/png;base64," + entry.getData().toString("base64"));
      }
      if (frames.length && frames.length === textures.length) {
        result = frames;
        break;
      }
    }
  } catch (e) {
    console.log(`[particles] could not read ${particleId}:`, e.message);
  }
  particleFramesCache.set(particleId, result);
  return result;
});

// ─── DEV ONLY: packs de decoraciones/nameplates para pruebas ─────────────────
// Lets the Personalizar dialog preview third-party packs (e.g. the Discord shop
// archives) straight out of their zips, to judge how a style looks before
// designing our own. Never registered in a packaged build, never copies
// anything into the app or the repo — those files are not ours to ship.
//   avatar decorations: ALAUNCHI_DECO_ZIP, else ~/Downloads/avatar_decoration.zip (.png)
//   nameplates:         ALAUNCHI_NAMEPLATE_ZIP, else ~/Downloads/nameplates.zip (.webm)
// Uses yauzl (random access) so a ~600 MB zip is never read into memory whole.
if (isDev) {
  const devPacks = {
    deco: {
      zipPath: process.env.ALAUNCHI_DECO_ZIP || path.join(os.homedir(), "Downloads", "avatar_decoration.zip"),
      ext: /\.png$/i,
    },
    nameplate: {
      zipPath: process.env.ALAUNCHI_NAMEPLATE_ZIP || path.join(os.homedir(), "Downloads", "nameplates.zip"),
      ext: /\.webm$/i,
    },
  };
  const openPacks = new Map();
  const openPack = (kind) => {
    if (!openPacks.has(kind)) {
      const { zipPath, ext } = devPacks[kind];
      const promise = new Promise((resolve, reject) => {
        const yauzl = require("yauzl");
        yauzl.open(zipPath, { lazyEntries: true, autoClose: false }, (err, zip) => {
          if (err) return reject(err);
          const entries = new Map();
          zip.on("entry", (entry) => {
            if (ext.test(entry.fileName)) entries.set(entry.fileName, entry);
            zip.readEntry();
          });
          zip.on("end", () => resolve({ zip, entries }));
          zip.on("error", reject);
          zip.readEntry();
        });
      });
      promise.catch(() => openPacks.delete(kind));
      openPacks.set(kind, promise);
    }
    return openPacks.get(kind);
  };

  ipcMain.handle("dev:pack-list", async (_e, { kind }) => {
    if (!devPacks[kind] || !fsSync.existsSync(devPacks[kind].zipPath)) return null;
    const { entries } = await openPack(kind);
    return [...entries.keys()].sort();
  });

  ipcMain.handle("dev:pack-get", async (_e, { kind, name }) => {
    if (!devPacks[kind]) return null;
    const { zip, entries } = await openPack(kind);
    const entry = entries.get(name);
    if (!entry) return null;
    const buf = await new Promise((resolve, reject) => {
      zip.openReadStream(entry, (err, stream) => {
        if (err) return reject(err);
        const chunks = [];
        stream.on("data", (c) => chunks.push(c));
        stream.on("end", () => resolve(Buffer.concat(chunks)));
        stream.on("error", reject);
      });
    });
    return buf.toString("base64");
  });
}

// Loader / Minecraft marks for the instance tiles, read out of the jars the
// launcher already downloaded to run those loaders (fabric-loader, neoforge
// universal, forge, and a vanilla client for the Minecraft icon). Nothing is
// ever bundled or redistributed by us — same rule as the schematic assets and
// cherry-petal frames above. Any loader whose jar hasn't been fetched yet comes
// back null and the renderer keeps its drawn glyph. Memoised for the session.
let loaderIconsCache;
ipcMain.handle("mc:get-loader-icons", async () => {
  if (loaderIconsCache !== undefined) return loaderIconsCache;
  const out = { minecraft: null, fabric: null, forge: null, neoforge: null };
  const libDir = path.join(CACHE_DIR, "libraries");

  const pull = (jarPath, entryNames) => {
    try {
      const zip = new AdmZip(jarPath);
      for (const name of entryNames) {
        const entry = zip.getEntry(name);
        if (entry) return "data:image/png;base64," + entry.getData().toString("base64");
      }
    } catch {}
    return null;
  };

  const findJar = async (re) => {
    const stack = [libDir];
    while (stack.length) {
      const dir = stack.pop();
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) stack.push(full);
        else if (re.test(full.replace(/\\/g, "/"))) return full;
      }
    }
    return null;
  };

  try {
    const versionsDir = path.join(CACHE_DIR, "versions");
    for (const id of await fs.readdir(versionsDir).catch(() => [])) {
      const jar = path.join(versionsDir, id, `${id}.jar`);
      if (fsSync.existsSync(jar)) {
        out.minecraft = pull(jar, ["pack.png"]);
        if (out.minecraft) break;
      }
    }

    const fabricJar = await findJar(/net\/fabricmc\/fabric-loader\/.+\/fabric-loader-[^/]+\.jar$/i);
    if (fabricJar) out.fabric = pull(fabricJar, ["ui/icon/fabric_x128.png", "assets/fabricloader/icon.png"]);

    const neoJar = await findJar(/net\/neoforged\/neoforge\/.+\/neoforge-[^/]+-universal\.jar$/i);
    if (neoJar) out.neoforge = pull(neoJar, ["neoforged_logo.png"]);

    const forgeJar = await findJar(/net\/minecraftforge\/forge\/.+\/forge-[^/]+\.jar$/i);
    if (forgeJar) out.forge = pull(forgeJar, ["forge_logo.png", "big_logo.png", "logo.png"]);
  } catch (e) {
    console.log("[loader-icons] could not read:", e.message);
  }

  loaderIconsCache = out;
  return out;
});

// `prepareOnly`: does everything a first launch has to download — Minecraft's
// client, libraries and assets, the modloader, natives and the right Java — and
// stops before building the arguments and spawning the game. A new instance is
// prepared like this right after it's created, so its first "Jugar" is instant.
ipcMain.handle("mc:launch", async (event, { modpackId, mcVersion, loaderType, authToken, username, uuid, xuid, clientId, displayName, imageUrl, groupKey, prepareOnly }) => {
  // Refuse to spawn a second JVM against the same instance/world if one's already
  // running. Nothing else guarantees this: the renderer's "disabled while launching"
  // guards are per-component React state, and the same modpack has independent Play
  // buttons on the home carousel, the instance manager page and each hub tile.
  let existingSession = null;
  // The loader build the instance was created/imported with (instances:create,
  // CurseForge/.mrpack import). Online modpacks don't store one — their
  // manifest has no loader version — so they keep resolving it below.
  let pinnedLoaderVersion = null;
  try {
    const meta = JSON.parse(await fs.readFile(path.join(instanceDirFor(modpackId), "alaunchi-meta.json"), "utf8"));
    existingSession = meta.activeSession || null;
    if (typeof meta.loaderVersion === "string" && meta.loaderVersion.trim()) {
      // Forge builds are stored bare ("47.2.0"); drop an "<mc>-" prefix in case
      // one slipped in, since forgeMavenVersion adds it back itself.
      pinnedLoaderVersion = meta.loaderVersion.trim().replace(`${mcVersion}-`, "");
    }
  } catch {}
  if (existingSession && isPidAlive(existingSession.pid)) {
    throw new Error(tm("Minecraft ya está en marcha para este modpack."));
  }

  const win = BrowserWindow.fromWebContents(event.sender);
  // Everything a first launch of a never-seen MC/loader/Java may have to fetch;
  // with all of it cached most phases are skipped in a blink.
  const progress = createPhaseProgress(
    (p) => win?.webContents.send("launch-status", { modpackId, ...p }),
    { preparing: 2, downloading_client: 10, downloading_assets: 30, downloading_libraries: 8, installing_loader: 25, extracting_natives: 3, installing_java: 15, launching: 7 }
  );
  acquireModpackOp(modpackId, "launching");
  try {
  // Bloqueo de contenido: last sweep right before the game reads its mods.
  if (!prepareOnly && contentLocks.has(modpackId)) await enforceContentLock(modpackId).catch(() => {});
  const effectiveClientId = clientId || LAUNCHER_CONFIG.azureClientId || "";
  if (!xuid && !prepareOnly) {
    console.warn(`[mc:launch] WARNING: launching with empty --xuid. Online server joins will fail with "Sesión no válida". User should re-login with Microsoft.`);
  }
  if (!effectiveClientId && !prepareOnly) {
    console.warn(`[mc:launch] WARNING: launching with empty --clientId. Online server joins may fail.`);
  }
  progress.set("preparing", "Preparando");

  const librariesDir = path.join(CACHE_DIR, "libraries");
  const assetsDir = path.join(CACHE_DIR, "assets");
  const nativesDir = path.join(CACHE_DIR, "natives", mcVersion);

  await fs.mkdir(librariesDir, { recursive: true });
  await fs.mkdir(assetsDir, { recursive: true });
  await fs.mkdir(nativesDir, { recursive: true });

  // "Descargando…" only once something really downloads: with everything
  // cached these phases are just a quick check, and saying "Descargando" on
  // an instance that's already there was confusing.
  progress.set("downloading_client", `Verificando Minecraft ${mcVersion}`);
  const { clientJarPath, versionJson } = await ensureClientJar(mcVersion, (pct) =>
    progress.set("downloading_client", `Descargando Minecraft ${mcVersion}`, pct / 100)
  );

  progress.set("downloading_assets", "Verificando recursos de Minecraft");
  const assetIndexId = versionJson.assetIndex.id;
  const assetIndexDir = path.join(assetsDir, "indexes");
  await fs.mkdir(assetIndexDir, { recursive: true });
  const assetIndexPath = path.join(assetIndexDir, `${assetIndexId}.json`);
  if (!fsSync.existsSync(assetIndexPath)) {
    await downloadFile(versionJson.assetIndex.url, assetIndexPath, () => {});
  }

  const assetIndex = JSON.parse(await fs.readFile(assetIndexPath, "utf8"));
  const objectsDir = path.join(assetsDir, "objects");
  // Only the missing ones, so the % is the real download's.
  const missingAssets = Object.values(assetIndex.objects || {}).filter(
    (obj) => !fsSync.existsSync(path.join(objectsDir, obj.hash.substring(0, 2), obj.hash))
  );
  let downloadedAssets = 0;
  const ASSET_BATCH = 20;

  for (let i = 0; i < missingAssets.length; i += ASSET_BATCH) {
    const batch = missingAssets.slice(i, i + ASSET_BATCH);
    await Promise.all(
      batch.map(async (obj) => {
        const hash = obj.hash;
        const prefix = hash.substring(0, 2);
        const assetDir = path.join(objectsDir, prefix);
        await fs.mkdir(assetDir, { recursive: true });
        await downloadFile(`https://resources.download.minecraft.net/${prefix}/${hash}`, path.join(assetDir, hash), () => {});
      })
    );
    downloadedAssets += batch.length;
    progress.set("downloading_assets", "Descargando recursos de Minecraft", downloadedAssets / missingAssets.length);
  }

  let libsLabel = tm("Verificando librerías");
  progress.set("downloading_libraries", libsLabel, 0);
  const classpath = [clientJarPath];
  const currentPlatform = process.platform.replace("win32", "windows").replace("darwin", "osx");

  // Like the official launcher, a loader library replaces the vanilla one with the same
  // group:artifact(:classifier) instead of sitting next to it — otherwise e.g. vanilla's
  // asm-9.6 and Fabric's asm-9.10.1 both end up on the classpath and Fabric Loader
  // aborts with "duplicate ASM classes found on classpath".
  const libKey = (name) => {
    const [group, artifact, , classifier] = String(name || "").split("@")[0].split(":");
    return group && artifact ? `${group}:${artifact}${classifier ? `:${classifier}` : ""}` : null;
  };
  const vanillaLibPaths = new Map();
  const replaceVanillaLib = (name) => {
    const key = libKey(name);
    const vanillaPath = key && vanillaLibPaths.get(key);
    if (!vanillaPath) return;
    const idx = classpath.indexOf(vanillaPath);
    if (idx !== -1) classpath.splice(idx, 1);
    vanillaLibPaths.delete(key);
  };

  const vanillaLibs = versionJson.libraries || [];
  let libsChecked = 0;
  for (const lib of vanillaLibs) {
    progress.set("downloading_libraries", libsLabel, libsChecked++ / vanillaLibs.length);
    if (lib.rules) {
      const allowed = lib.rules.every((rule) => {
        if (rule.action === "allow") return !rule.os || rule.os.name === currentPlatform;
        if (rule.action === "disallow") return rule.os && rule.os.name !== currentPlatform;
        return true;
      });
      if (!allowed) continue;
    }
    if (lib.downloads?.artifact) {
      const artifact = lib.downloads.artifact;
      const libPath = path.join(librariesDir, artifact.path);
      await fs.mkdir(path.dirname(libPath), { recursive: true });
      if (!fsSync.existsSync(libPath)) {
        libsLabel = tm("Descargando librerías");
        progress.set("downloading_libraries", libsLabel, (libsChecked - 1) / vanillaLibs.length);
        await downloadFile(artifact.url, libPath, () => {});
      }
      classpath.push(libPath);
      const key = libKey(lib.name);
      if (key) vanillaLibPaths.set(key, libPath);
    }
  }

  const instanceDir = instanceDirFor(modpackId);
  const modsDir = path.join(instanceDir, "mods");
  await fs.mkdir(modsDir, { recursive: true });

  let mainClass = versionJson.mainClass;
  let loaderProfile = null;
  let loaderLibsDir = librariesDir;

  if (loaderType === "fabric" || loaderType === "quilt") {
    try {
      const loaderName = loaderType === "quilt" ? "Quilt" : "Fabric";
      // "Instalando" once one of its libraries actually has to be downloaded.
      let fabricLabel = tm("Preparando {loaderName}", { loaderName });
      progress.set("installing_loader", fabricLabel, null, { span: [0, 0.1] });
      const fabricProfile = await resolveFabricProfile(mcVersion, pinnedLoaderVersion);
      loaderProfile = fabricProfile;
      mainClass = fabricProfile.mainClass;
      const fabricLibs = fabricProfile.libraries || [];
      let fabricDone = 0;
      for (const lib of fabricLibs) {
        progress.set("installing_loader", fabricLabel, fabricDone++ / fabricLibs.length, { span: [0.1, 1] });
        const parts = lib.name.split(":");
        const [group, artifact, ver] = parts;
        const groupPath = group.replace(/\./g, "/");
        const jarName = `${artifact}-${ver}.jar`;
        const relPath = `${groupPath}/${artifact}/${ver}/${jarName}`;
        const libPath = path.join(librariesDir, relPath);
        await fs.mkdir(path.dirname(libPath), { recursive: true });
        if (!fsSync.existsSync(libPath)) {
          fabricLabel = tm("Instalando {loaderName}", { loaderName });
          progress.set("installing_loader", fabricLabel, (fabricDone - 1) / fabricLibs.length, { span: [0.1, 1] });
          const baseUrl = lib.url || "https://repo1.maven.org/maven2/";
          await downloadFile(baseUrl + relPath, libPath, () => {});
        }
        replaceVanillaLib(lib.name);
        classpath.push(libPath);
      }
    } catch (e) {
      // Unlike Forge/NeoForge below, this used to swallow the error and let the launch
      // continue with vanilla's mainClass/classpath — the game would then open with no
      // Fabric Loader and no mods at all, silently, reporting "launched" as if nothing
      // was wrong.
      console.error("[Fabric] Error:", e.message);
      throw new Error(tm("No se pudo instalar Fabric para MC {mcVersion}: {message}", { mcVersion, message: e.message }));
    }
  }

  if (loaderType === "neoforge") {
    try {
      progress.set("installing_loader", "Preparando NeoForge", null, { span: [0, 0.03] });
      const neoforgeVersion = pinnedLoaderVersion || await resolveNeoforgeVersion(mcVersion);
      if (!neoforgeVersion) throw new Error(tm("No se encontró NeoForge para MC {mcVersion}", { mcVersion }));
      console.log(`[NeoForge] Usando versión ${neoforgeVersion}`);
      const { profile, installLibsDir } = await runForgeInstallerDirect(
        "neoforge", neoforgeVersion, mcVersion, clientJarPath, librariesDir,
        (label, phaseProgress, span) => progress.set("installing_loader", label, phaseProgress, { span })
      );
      loaderProfile = profile;
      loaderLibsDir = installLibsDir;
      if (profile.mainClass) mainClass = profile.mainClass;
      for (const lib of profile.libraries || []) {
        const libPath = await resolveModloaderLibrary(lib, librariesDir, [
          "https://maven.neoforged.net/releases/",
          "https://libraries.minecraft.net/",
          "https://repo1.maven.org/maven2/",
        ], installLibsDir);
        if (libPath) {
          replaceVanillaLib(lib.name);
          classpath.push(libPath);
        }
      }
    } catch (e) {
      console.error("[NeoForge] Error:", e.message);
      throw new Error(`No se pudo instalar NeoForge para MC ${mcVersion}: ${e.message}`);
    }
  }

  if (loaderType === "forge") {
    try {
      progress.set("installing_loader", "Preparando Forge", null, { span: [0, 0.03] });
      const forgeVersion = pinnedLoaderVersion || await resolveForgeVersion(mcVersion);
      if (!forgeVersion) throw new Error(tm("No se encontró Forge para MC {mcVersion}", { mcVersion }));
      console.log(`[Forge] Usando versión ${forgeVersion}`);
      const { profile, installLibsDir } = await runForgeInstallerDirect(
        "forge", forgeVersion, mcVersion, clientJarPath, librariesDir,
        (label, phaseProgress, span) => progress.set("installing_loader", label, phaseProgress, { span })
      );
      loaderProfile = profile;
      loaderLibsDir = installLibsDir;
      if (profile.mainClass) mainClass = profile.mainClass;
      for (const lib of profile.libraries || []) {
        const libPath = await resolveModloaderLibrary(lib, librariesDir, [
          "https://maven.minecraftforge.net/",
          "https://libraries.minecraft.net/",
          "https://repo1.maven.org/maven2/",
        ], installLibsDir);
        if (libPath) {
          replaceVanillaLib(lib.name);
          classpath.push(libPath);
        }
      }
    } catch (e) {
      console.error("[Forge] Error:", e.message);
      throw new Error(tm("No se pudo instalar Forge para MC {mcVersion}: {message}", { mcVersion, message: e.message }));
    }
  }

  progress.set("extracting_natives", "Descomprimiendo librerías nativas");
  await extractNatives(versionJson.libraries || [], nativesDir);

  const requiredJavaMajor = versionJson.javaVersion?.majorVersion ?? 8;
  let javaPath = await getJavaPathForMajor(requiredJavaMajor);
  if (!javaPath) {
    // Only reuse the system Java if it's an exact major match — old Forge (Java 8)
    // launched under a newer system JRE (17/21) crashes or misbehaves, so a
    // ">=" check here would silently pick a wrong-but-newer runtime.
    try {
      const { stdout, stderr } = await execAsync("java -version 2>&1");
      const m = (stdout || stderr).match(/version "(\d+)/);
      const systemMajor = parseInt(m?.[1] || "0");
      if (systemMajor === requiredJavaMajor) javaPath = "java";
    } catch {}
  }
  if (!javaPath) {
    progress.set("installing_java", `Buscando Java ${requiredJavaMajor}`);
    try {
      javaPath = await installJavaMajor(requiredJavaMajor, (p) => {
        const step = javaInstallStep(requiredJavaMajor, p);
        if (step) progress.set("installing_java", step.label, step.phaseProgress, { span: step.span, extra: { javaMajor: requiredJavaMajor } });
      });
    } catch (e) {
      throw new Error(tm("Java {requiredJavaMajor} requerido y no se pudo instalar automáticamente: {message}", { requiredJavaMajor, message: e.message }));
    }
  }

  if (prepareOnly) {
    // Everything is on disk: tell the renderer (the instance's chip turns into a
    // "ready" check) and leave without spawning anything.
    win?.webContents.send("launch-status", { modpackId, stage: "prepared", label: tm("Instancia lista"), phaseProgress: 1, overallProgress: 1 });
    return { success: true, prepared: true };
  }

  // RAM: the instance's own setting (its configuration dialog) wins over the
  // global one in Ajustes → Archivos y RAM.
  let maxMemory = "2G";
  try {
    const settings = JSON.parse(await fs.readFile(path.join(APP_DATA_DIR, "settings.json"), "utf8"));
    if (settings.maxMemoryMb && settings.maxMemoryMb >= 512) maxMemory = `${settings.maxMemoryMb}M`;
  } catch {}
  try {
    const instanceMeta = JSON.parse(await fs.readFile(path.join(instanceDir, "alaunchi-meta.json"), "utf8"));
    if (Number(instanceMeta.maxMemoryMb) >= 512) maxMemory = `${Math.round(instanceMeta.maxMemoryMb)}M`;
  } catch {}

  const dedupedClasspath = [...new Set(classpath)];

  // Defensive: if a malformed UUID somehow reaches the launch handler (e.g. from an
  // auth.json saved before validation fixes), normalize it to a valid UUID so the
  // game doesn't crash with NumberFormatException in UndashedUuid.fromStringLenient.
  const safeUUID = validateUUID(uuid) || "00000000-0000-0000-0000-000000000000";
  if (safeUUID !== uuid) console.warn(`[mc:launch] UUID normalizado: "${uuid}" → "${safeUUID}"`);

  const mcArgs = buildLaunchArgs({ ...versionJson, mainClass }, {
    username: username || "Player",
    uuid: safeUUID,
    xuid: xuid || "",
    clientId: effectiveClientId,
    accessToken: authToken || "offline",
    gameDir: instanceDir,
    assetsDir,
    assetIndex: assetIndexId,
    version: mcVersion,
    classpath: dedupedClasspath.join(path.delimiter),
    nativesDir,
    librariesDir: loaderLibsDir,
    mcVersion,
    width: "1280",
    height: "720",
    maxMemory,
    minMemory: "512M",
  }, loaderProfile);

  console.log("[Launch] Java:", javaPath);
  console.log("[Launch] MainClass:", mainClass);
  console.log("[Launch] Args count:", mcArgs.length);

  // Diagnostic: dump the resolved game args with token redacted so we can see
  // exactly what's reaching the JVM. The launch.log only contains stdout/stderr
  // from the game, so we write args to a separate file for inspection.
  const redactedArgs = mcArgs.map((a) => {
    if (typeof a !== "string") return String(a);
    if (authToken && a.includes(authToken)) return a.replace(authToken, "<REDACTED_TOKEN>");
    return a;
  });
  const xuidIdx = redactedArgs.indexOf("--xuid");
  const clientIdIdx = redactedArgs.indexOf("--clientId");
  const userTypeIdx = redactedArgs.indexOf("--userType");
  const uuidIdx = redactedArgs.indexOf("--uuid");
  const diagnostic = [
    `=== ALaunchi launch diagnostic (${new Date().toISOString()}) ===`,
    `mcVersion: ${mcVersion}`,
    `loaderType: ${loaderType}`,
    `username: ${username}`,
    `uuid passed: ${uuid}`,
    `uuid normalized: ${safeUUID}`,
    `xuid: ${xuid ? `"${xuid}" (len=${xuid.length})` : "(EMPTY)"}`,
    `clientId: ${effectiveClientId ? `"${effectiveClientId}" (len=${effectiveClientId.length})` : "(EMPTY)"}`,
    `authToken: ${authToken ? `len=${authToken.length}, starts=${authToken.slice(0, 12)}...` : "(EMPTY)"}`,
    `--xuid arg position: ${xuidIdx >= 0 ? `${xuidIdx} → value="${redactedArgs[xuidIdx + 1]}"` : "(NOT IN ARGS)"}`,
    `--clientId arg position: ${clientIdIdx >= 0 ? `${clientIdIdx} → value="${redactedArgs[clientIdIdx + 1]}"` : "(NOT IN ARGS)"}`,
    `--userType arg position: ${userTypeIdx >= 0 ? `${userTypeIdx} → value="${redactedArgs[userTypeIdx + 1]}"` : "(NOT IN ARGS)"}`,
    `--uuid arg position: ${uuidIdx >= 0 ? `${uuidIdx} → value="${redactedArgs[uuidIdx + 1]}"` : "(NOT IN ARGS)"}`,
    ``,
    `=== Full resolved args ===`,
    ...redactedArgs.map((a, i) => `[${i}] ${a}`),
    ``,
  ].join("\n");
  try {
    await fs.mkdir(instanceDir, { recursive: true });
    await fs.writeFile(path.join(instanceDir, "launch-args.log"), diagnostic);
    console.log("[Launch] Diagnostic written to:", path.join(instanceDir, "launch-args.log"));
  } catch (e) {
    console.warn("[Launch] Could not write diagnostic:", e.message);
  }

  const logFile = path.join(instanceDir, "launch.log");
  let logFd;
  try {
    await fs.mkdir(instanceDir, { recursive: true });
    logFd = fsSync.openSync(logFile, "w");
  } catch { logFd = null; }

  const stdio = logFd !== null
    ? ["ignore", logFd, logFd]
    : ["ignore", "ignore", "ignore"];

  // cwd = the instance folder, like the official launcher. Without it the game
  // inherited the launcher's working directory (the install folder, which every
  // update replaces — or the project folder in dev), and any mod writing to a
  // relative path (Crash Assistant's local/, etc.) put its data there: shared
  // between instances and wiped on each update.
  // A preparation must NEVER open the game (it returned above; this is the net).
  if (prepareOnly) throw new Error("prepareOnly: no se debe iniciar el juego.");
  progress.set("launching", "Lanzando");
  const spawnedAt = Date.now();
  const child = spawn(javaPath, mcArgs, { detached: true, stdio, cwd: instanceDir });
  if (logFd !== null) fsSync.closeSync(logFd);

  // spawn() failing outright (java binary missing/no permissions: ENOENT/EACCES) emits
  // "error" instead of "exit" — child.exitCode stays null forever in that case, so the
  // exitCode check below would never trip and this handler would fall through to
  // returning { success: true } even though Java never started. Track it explicitly.
  let spawnError = null;
  child.on("error", (err) => {
    console.error("[Launch] Spawn error:", err.message);
    spawnError = err;
    win?.webContents.send("launch-status", { modpackId, stage: "error", message: err.message });
  });

  await new Promise((resolve) => setTimeout(resolve, 5000));

  if (spawnError) {
    throw new Error(tm("No se pudo iniciar Java: {message}", { message: spawnError.message }));
  }

  const exitCode = child.exitCode;
  if (exitCode !== null && exitCode !== 0) {
    let logContent = "";
    try { logContent = (await fs.readFile(logFile, "utf8")).slice(-5000); } catch {}
    console.error("[Launch] Java crashed (code", exitCode, "):\n", logContent);
    // Never got to the playtime watcher: count this crash here.
    await recordSessionOutcome(modpackId, spawnedAt, { name: displayName || modpackId }).catch(() => {});
    win?.webContents.send("launch-status", { modpackId, stage: "error", message: tm("Java salió con código {exitCode}", { exitCode }) });
    throw new Error(tm("Java salió con código {exitCode}. Log guardado en: {logFile}", { exitCode, logFile }));
  }

  if (child.exitCode === 0) {
    console.warn("[Launch] Java exited cleanly (code 0) — could be a quick crash, check log:", logFile);
  }

  const playtimeStartedAt = Date.now();
  const sessionInfo = {
    name: typeof displayName === "string" && displayName.trim() ? displayName.trim().slice(0, 120) : modpackId,
    mcVersion,
    loaderType,
    // Picture + accent color of the in-game overlay. Only web links: a data URL
    // could be megabytes, and this is also written to alaunchi-meta.json.
    imageUrl:
      typeof imageUrl === "string" &&
      ((/^https:\/\//i.test(imageUrl) && imageUrl.length < 2048) || (/^data:image\//i.test(imageUrl) && imageUrl.length < 400_000))
        ? imageUrl
        : null,
    // Online instances: group chat + Participantes in the overlay.
    groupKey: typeof groupKey === "string" && /^[^.#$[\]/]{1,300}$/.test(groupKey) ? groupKey : null,
  };
  try {
    const metaPath = path.join(instanceDir, "alaunchi-meta.json");
    const meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
    meta.activeSession = { pid: child.pid, startedAt: playtimeStartedAt, accountUuid: String(uuid || "").replace(/-/g, "").toLowerCase() || null, displayName: sessionInfo.name, mcVersion, loaderType, imageUrl: sessionInfo.imageUrl?.startsWith("https:") ? sessionInfo.imageUrl : null, groupKey: sessionInfo.groupKey };
    await fs.writeFile(metaPath, JSON.stringify(meta, null, 2));
  } catch (e) {
    console.warn("[Playtime] No se pudo iniciar el seguimiento de tiempo jugado:", e.message);
  }
  // Registered even if the meta write failed — the Play/Cerrar buttons depend on it.
  watchProcessForPlaytime(modpackId, child.pid, playtimeStartedAt, "starting", sessionInfo);
  waitForGameWindow(modpackId, child.pid, logFile);

  child.unref();
  progress.stop();
  // The game window takes a while more to show up: the renderer holds this
  // until the instance's run state turns "running".
  win?.webContents.send("launch-status", {
    modpackId,
    stage: "launched",
    label: tm("Abriendo Minecraft"),
    phaseProgress: null,
    overallProgress: Math.max(progress.overall(), 0.97),
  });
  return { success: true, pid: child.pid };
  } finally {
    progress.stop();
    releaseModpackOp(modpackId);
  }
});

// Full list of NeoForge builds for a given MC version, newest first. Shared by
// resolveNeoforgeVersion (launch-time "give me the best one") and the
// versions:list-neoforge picker (needs the whole list, betas included).
async function neoforgeVersionsForMc(mcVersion) {
  const data = await fetchJson(
    "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge"
  );
  const versions = data.versions || [];
  const parts = mcVersion.split(".");
  // NeoForge numbers its builds after the MC version:
  //   old scheme  1.21.1 → 21.1.x      (drops the leading "1.")
  //   year scheme 26.1   → 26.1.0.x, 26.1.2 → 26.1.2.x (keeps it, patch defaults to 0)
  // 1.20.1 NeoForge lives in a different artifact (net/neoforged/forge) that the
  // installer below doesn't handle, so it correctly yields no builds.
  const prefix =
    parts[0] === "1"
      ? `${parts[1]}.${parts[2] || "0"}.`
      : `${parts[0]}.${parts[1] || "0"}.${parts[2] || "0"}.`;
  // The API returns them oldest-first; reverse so index 0 is newest, matching
  // every other version list in this file (Mojang manifest, Fabric loader list).
  // Builds with a "+…" suffix (e.g. "26.1.0.0-alpha.1+snapshot-1") target MC
  // snapshots/pre-releases, not the release picked here.
  return versions.filter((v) => v.startsWith(prefix) && !v.includes("+")).reverse();
}

async function resolveNeoforgeVersion(mcVersion) {
  try {
    const matching = await neoforgeVersionsForMc(mcVersion);
    return matching.find((v) => !/beta|alpha/i.test(v)) || matching[0] || null;
  } catch {
    return null;
  }
}

async function resolveForgeVersion(mcVersion) {
  try {
    const data = await fetchJson(
      "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json"
    );
    const promos = data.promos || {};
    return promos[`${mcVersion}-recommended`] || promos[`${mcVersion}-latest`] || null;
  } catch {
    return null;
  }
}

// Full list of Forge builds for a given MC version, newest first, each flagged
// with whether it's the recommended/latest promotion. Forge's maven-metadata.xml
// has no JSON equivalent, so this is a small hand-rolled <version> tag scrape —
// consistent with how this file already reads install_profile.json out of raw
// zip entries rather than pulling in a dependency for it.
async function forgeVersionsForMc(mcVersion) {
  const xml = await fetchText("https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml");
  const all = [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]);
  const prefix = `${mcVersion}-`;
  // maven-metadata.xml lists every MC version's builds together, oldest-first —
  // filter down to this MC version and drop the redundant prefix so the result
  // matches exactly what runForgeInstallerDirect expects as `loaderVersion`
  // (it reconstructs `${mcVersion}-${loaderVersion}` itself).
  const versions = all
    .filter((v) => v.startsWith(prefix))
    .map((v) => v.slice(prefix.length))
    .reverse();

  let recommended = null;
  let latest = null;
  try {
    const promos = (await fetchJson("https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json")).promos || {};
    recommended = promos[`${mcVersion}-recommended`] || null;
    latest = promos[`${mcVersion}-latest`] || null;
  } catch {}

  return versions.map((version) => ({
    version,
    recommended: version === recommended,
    latest: version === latest,
  }));
}

// The maven version isn't always "<mc>-<forge>": old branches carry a suffix
// (1.7.10 → "1.7.10-10.13.4.1614-1.7.10", 1.7.2 → "…-mc172"), while promotions_slim.json
// gives the bare build number. Look the real one up in maven-metadata.xml.
async function forgeMavenVersion(mcVersion, loaderVersion) {
  const plain = `${mcVersion}-${loaderVersion}`;
  try {
    const xml = await fetchText("https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml");
    const all = [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1]);
    if (all.includes(plain)) return plain;
    return all.find((v) => v.startsWith(`${plain}-`)) || plain;
  } catch {
    return plain;
  }
}

// The launch profile for a Fabric Loader — the instance's pinned one (alaunchi-meta.json
// loaderVersion), else the latest — cached per MC version (+ pinned loader). meta/maven.fabricmc.net
// sit behind Cloudflare, which some networks can't reach at times (Spanish ISPs block Cloudflare
// IPs during LaLiga matches) — Mojang still answers and every library is already on disk, so
// falling back to the last profile that worked keeps Fabric instances launchable.
async function resolveFabricProfile(mcVersion, pinnedLoaderVersion = null) {
  const cacheName = pinnedLoaderVersion ? `${mcVersion}-${pinnedLoaderVersion}` : mcVersion;
  const cachePath = path.join(CACHE_DIR, "fabric-profiles", `${cacheName.replace(/[^\w.+-]/g, "_")}.json`);
  const withTimeout = (p) => Promise.race([
    p,
    new Promise((_, reject) => setTimeout(() => reject(new Error(tm("tiempo de espera agotado"))), 10000)),
  ]);
  try {
    let latestLoader = pinnedLoaderVersion;
    if (!latestLoader) {
      const loaderMeta = await withTimeout(fetchJson("https://meta.fabricmc.net/v2/versions/loader"));
      latestLoader = loaderMeta[0].version;
    }
    console.log(`[Fabric] Usando versión ${latestLoader}`);
    const profile = await withTimeout(fetchJson(
      `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(latestLoader)}/profile/json`
    ));
    await fs.mkdir(path.dirname(cachePath), { recursive: true });
    await fs.writeFile(cachePath, JSON.stringify(profile));
    return profile;
  } catch (e) {
    const cached = await fs.readFile(cachePath, "utf8").then(JSON.parse, () => null);
    if (!cached) throw new Error(tm("no se pudo contactar con meta.fabricmc.net ({message})", { message: e.message }));
    console.warn(`[Fabric] meta.fabricmc.net no responde (${e.message}) — usando el perfil cacheado de ${mcVersion}`);
    return cached;
  }
}

// Fabric's loader-versions-per-MC-version endpoint already carries a real
// `stable` flag, unlike Forge/NeoForge — no need to infer betas from promotions.
async function fabricVersionsForMc(mcVersion) {
  const data = await fetchJson(`https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}`);
  return (data || []).map((entry) => ({ version: entry.loader.version, stable: !!entry.loader.stable }));
}

ipcMain.handle("versions:list-minecraft", async () => {
  const manifest = await fetchJson("https://launchermeta.mojang.com/mc/game/version_manifest_v2.json");
  return (manifest.versions || [])
    .filter((v) => v.type === "release")
    .map((v) => ({ id: v.id, releaseTime: v.releaseTime }));
});

ipcMain.handle("versions:list-forge", async (_, { minecraftVersion }) => forgeVersionsForMc(minecraftVersion));

ipcMain.handle("versions:list-neoforge", async (_, { minecraftVersion }) => {
  const versions = await neoforgeVersionsForMc(minecraftVersion);
  return versions.map((version) => ({ version }));
});

ipcMain.handle("versions:list-fabric", async (_, { minecraftVersion }) => fabricVersionsForMc(minecraftVersion));

// ─── FORGE/NEOFORGE — INSTALACIÓN DIRECTA (inspirada en Prism Launcher) ─────
// En lugar de ejecutar el instalador JAR (que escribe en ~/.minecraft),
// extraemos install_profile.json y version.json directamente del JAR,
// descargamos las librerías y ejecutamos los procesadores nosotros mismos.
// ─────────────────────────────────────────────────────────────────────────────

function readZipEntry(zipPath, entryName) {
  const zip = new AdmZip(zipPath);
  const entry = zip.getEntry(entryName);
  if (!entry) throw new Error(tm("Entrada no encontrada en JAR: {entryName}", { entryName }));
  return entry.getData();
}

function mavenCoordToPath(coord) {
  let ext = "jar";
  if (coord.includes("@")) [coord, ext] = coord.split("@");
  const parts = coord.split(":");
  const [group, artifact, version, classifier] = parts;
  const groupPath = group.replace(/\./g, "/");
  const filename = classifier
    ? `${artifact}-${version}-${classifier}.${ext}`
    : `${artifact}-${version}.${ext}`;
  return `${groupPath}/${artifact}/${version}/${filename}`;
}

// A processor that "succeeds" with bad input can leave a .jar that is just an empty zip
// (22 bytes) — it exists, but the game crashes. Treat tiny jars as missing.
function isUsableLaunchFile(p) {
  try {
    const st = fsSync.statSync(p);
    return !p.endsWith(".jar") || st.size > 1024;
  } catch {
    return false;
  }
}

// sendStatus(label, phaseProgress, span): what it's doing for the Play button's
// progress — `span` is that step's share of the "installing the loader" phase.
async function runForgeInstallerDirect(loaderType, loaderVersion, mcVersion, clientJarPath, libsDir, sendStatus) {
  const loaderName = loaderType === "neoforge" ? "NeoForge" : "Forge";
  // v4 cache key: also stores a manifest of processor output paths so we can detect
  // incomplete processor runs (processors that failed silently leave the profile cached
  // but the output JARs missing — game then crashes with NoClassDefFoundError).
  // v5: invalidates installs patched with a stale shared fdata-BINPATCH (see below).
  const cacheKey = `${loaderType}-${loaderVersion}-v5`;
  const profileCachePath = path.join(CACHE_DIR, `${cacheKey}-profile.json`);
  const outputsCachePath = path.join(CACHE_DIR, `${cacheKey}-outputs.json`);

  if (fsSync.existsSync(profileCachePath) && fsSync.existsSync(outputsCachePath)) {
    try {
      const expectedOutputs = JSON.parse(await fs.readFile(outputsCachePath, "utf8"));
      const allExist = expectedOutputs.every(isUsableLaunchFile);
      if (allExist) {
        console.log(`[${loaderType}] Usando perfil cacheado (${expectedOutputs.length} outputs verificados)`);
        const profile = JSON.parse(await fs.readFile(profileCachePath, "utf8"));
        return { profile, installLibsDir: libsDir };
      }
      // At least one processor output is missing — nuke the cache and re-run.
      const missing = expectedOutputs.filter((p) => !isUsableLaunchFile(p));
      console.warn(`[${loaderType}] Cache inválido — ${missing.length} output(s) faltan, re-ejecutando procesadores:`);
      missing.forEach((p) => console.warn("  MISSING:", p));
      await Promise.all([
        fs.unlink(profileCachePath).catch(() => {}),
        fs.unlink(outputsCachePath).catch(() => {}),
      ]);
    } catch (e) {
      console.warn(`[${loaderType}] Error leyendo cache:`, e.message);
      await Promise.all([
        fs.unlink(profileCachePath).catch(() => {}),
        fs.unlink(outputsCachePath).catch(() => {}),
      ]);
    }
  } else if (fsSync.existsSync(profileCachePath)) {
    // Old cache without outputs manifest — invalidate so we rebuild with output tracking.
    console.warn(`[${loaderType}] Cache sin manifest de outputs — invalidando para re-ejecutar procesadores`);
    await fs.unlink(profileCachePath).catch(() => {});
  }

  let installerFilename, installerUrl;
  if (loaderType === "neoforge") {
    installerFilename = `neoforge-${loaderVersion}-installer.jar`;
    installerUrl = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${loaderVersion}/${installerFilename}`;
  } else {
    const fullVersion = await forgeMavenVersion(mcVersion, loaderVersion);
    installerFilename = `forge-${fullVersion}-installer.jar`;
    installerUrl = `https://maven.minecraftforge.net/net/minecraftforge/forge/${fullVersion}/${installerFilename}`;
  }

  const installerPath = path.join(CACHE_DIR, installerFilename);
  sendStatus?.(tm("Descargando instalador de {loaderName}", { loaderName }), 0, [0.03, 0.15]);
  await downloadFile(installerUrl, installerPath, (pct) =>
    sendStatus?.(tm("Descargando instalador de {loaderName}", { loaderName }), pct / 100, [0.03, 0.15])
  );

  sendStatus?.(tm("Instalando {loaderName}", { loaderName }), null, [0.15, 0.2]);
  let installProfile, versionJson;
  try {
    installProfile = JSON.parse(readZipEntry(installerPath, "install_profile.json").toString("utf8"));
    // Very old installers (Forge 1.7.10–1.11) have no version.json: the launch profile is
    // install_profile.json#versionInfo and Forge itself ships as a loose universal jar
    // (install.filePath) that isn't downloadable from maven under its library coordinate.
    if (installProfile.versionInfo) {
      versionJson = installProfile.versionInfo;
      const { path: forgeCoord, filePath } = installProfile.install || {};
      if (forgeCoord && filePath) {
        const dest = path.join(libsDir, mavenCoordToPath(forgeCoord));
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.writeFile(dest, readZipEntry(installerPath, filePath));
      }
    } else {
      versionJson = JSON.parse(readZipEntry(installerPath, "version.json").toString("utf8"));
    }
  } catch (e) {
    await fs.unlink(installerPath).catch(() => {});
    throw new Error(tm("No se pudo leer el instalador de {loaderType}: {message}", { loaderType, message: e.message }));
  }

  try {
    const zip = new AdmZip(installerPath);
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory || !entry.entryName.startsWith("maven/")) continue;
      const relPath = entry.entryName.slice("maven/".length);
      const destPath = path.join(libsDir, relPath);
      if (fsSync.existsSync(destPath)) continue;
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await fs.writeFile(destPath, entry.getData());
    }
  } catch (e) {
    console.warn(`[${loaderType}] No se pudo extraer maven/ interno:`, e.message);
  }

  sendStatus?.(tm("Descargando librerías de {loaderName}", { loaderName }), 0, [0.2, 0.45]);
  const mavenBases = loaderType === "neoforge"
    ? ["https://maven.neoforged.net/releases/", "https://libraries.minecraft.net/", "https://repo1.maven.org/maven2/"]
    : ["https://maven.minecraftforge.net/", "https://libraries.minecraft.net/", "https://repo1.maven.org/maven2/"];

  // Union of installProfile.libraries (install-time/processor deps, modern installers) and
  // versionJson.libraries (the final launch classpath, checked further down). Old-format
  // installers (pre-1.13 Forge) don't have a top-level install_profile.json#libraries at
  // all — everything the game needs at launch lives only in versionJson.libraries — so
  // downloading just the first list silently fetched nothing for them.
  const libsToFetch = [...(installProfile.libraries || []), ...(versionJson.libraries || [])];
  const seenLibKeys = new Set();
  let libsChecked = 0;
  for (const lib of libsToFetch) {
    sendStatus?.(tm("Descargando librerías de {loaderName}", { loaderName }), libsChecked++ / libsToFetch.length, [0.2, 0.45]);
    const key = lib.name || lib.downloads?.artifact?.path;
    if (!key || seenLibKeys.has(key)) continue;
    seenLibKeys.add(key);
    await resolveModloaderLibrary(lib, libsDir, mavenBases, null).catch((e) =>
      console.warn(`[${loaderType}] Librería no descargable:`, lib.name || "", e.message)
    );
  }

  // Forge/NeoForge processors (BinaryPatcher, Jar Splitter, etc.) expect the vanilla client jar
  // and Mojang's client mappings to live inside libsDir at their maven coordinates. If they are
  // missing, processors fail silently and the patched minecraft jar is never generated, which
  // makes the game crash at launch with "Mod ID 'minecraft' [MISSING]" / NoClassDefFoundError on
  // net.minecraft.* classes.
  sendStatus?.(tm("Preparando Minecraft para {loaderName}", { loaderName }), null, [0.45, 0.5]);
  try {
    const mcLibDir = path.join(libsDir, "net", "minecraft", "client", mcVersion);
    await fs.mkdir(mcLibDir, { recursive: true });

    const mcLibJar = path.join(mcLibDir, `client-${mcVersion}.jar`);
    if (!fsSync.existsSync(mcLibJar)) await fs.copyFile(clientJarPath, mcLibJar);

    // versionJson here is the loader's version.json from the installer — it does NOT have
    // downloads.client_mappings. Fetch the vanilla manifest entry to get the mappings URL.
    const mappingsPath = path.join(mcLibDir, `client-${mcVersion}-mappings.txt`);
    if (!fsSync.existsSync(mappingsPath)) {
      try {
        const vanillaManifest = await fetchJson("https://launchermeta.mojang.com/mc/game/version_manifest_v2.json");
        const vEntry = vanillaManifest.versions.find((v) => v.id === mcVersion);
        if (vEntry) {
          const vJson = await fetchJson(vEntry.url);
          const mappingsUrl = vJson.downloads?.client_mappings?.url;
          if (mappingsUrl) await downloadFile(mappingsUrl, mappingsPath, () => {});
        }
      } catch (e) {
        console.warn(`[${loaderType}] No se pudieron descargar los mappings de MC ${mcVersion}:`, e.message);
      }
    }
  } catch (e) {
    console.warn(`[${loaderType}] Error preparando cliente vanilla en libsDir:`, e.message);
  }

  const processors = (installProfile.processors || []).filter(
    (p) => !p.sides || p.sides.includes("client")
  );

  // Processors run under the loader's own required Java major, which can differ
  // from whatever else is already cached — resolve/download it the same way the
  // final launch does instead of assuming a globally-installed JRE.
  // Old installers have no processors at all — don't download a Java just for nothing.
  const loaderJavaMajor = versionJson.javaVersion?.majorVersion ?? 21;
  let javaExe = processors.length ? await getJavaPathForMajor(loaderJavaMajor) : "java";
  if (!javaExe) {
    try {
      const { stdout, stderr } = await execAsync("java -version 2>&1");
      const m = (stdout || stderr).match(/version "(\d+)/);
      if (parseInt(m?.[1] || "0") === loaderJavaMajor) javaExe = "java";
    } catch {}
  }
  if (!javaExe) {
    sendStatus?.(tm("Buscando Java {loaderJavaMajor}", { loaderJavaMajor }), null, [0.5, 0.52]);
    javaExe = await installJavaMajor(loaderJavaMajor, (p) => {
      const step = javaInstallStep(loaderJavaMajor, p, [0.5, 0.7]);
      if (step) sendStatus?.(step.label, step.phaseProgress, step.span);
    });
  }

  const data = installProfile.data || {};
  // NeoForge processors (DownloadMojmaps, ChainMappings, JarSplitter, BinaryPatcher, Fart)
  // reference these placeholders inline in their arg lists. They are NOT in installProfile.data
  // — they are runtime context. If we don't pre-seed them, args like "--side {SIDE}" are passed
  // literally and DownloadMojmaps fails with "Missing download info for {SIDE} mappings", which
  // cascades into every downstream processor and leaves the patched client-*-srg.jar /
  // client-*-extra.jar missing — game then crashes with NoClassDefFoundError on net.minecraft.*
  const resolvedData = {
    MINECRAFT_JAR: clientJarPath,
    INSTALLER: installerPath,
    SIDE: "client",
    MINECRAFT_VERSION: mcVersion,
    ROOT: libsDir,
    LIBRARY_DIR: libsDir,
  };

  // Track which resolvedData entries are file paths inside libsDir so we can verify
  // processor outputs after they run (and detect silent processor failures on cache load).
  const expectedOutputPaths = new Set();

  for (const [key, val] of Object.entries(data)) {
    const raw = (val.client || "").trim();
    if (raw.startsWith("[") && raw.endsWith("]")) {
      const p = path.join(libsDir, mavenCoordToPath(raw.slice(1, -1)));
      resolvedData[key] = p;
      expectedOutputPaths.add(p);
    } else if (raw.startsWith("/")) {
      // Per-installer name and always re-extracted: a shared "fdata-BINPATCH" used to be reused
      // across loaders/versions, so Forge 1.20.1 got NeoForge 1.21.1's patches and BinaryPatcher
      // wrote an empty forge-*-client.jar (StackOverflowError in ItemStack at launch).
      const extractPath = path.join(CACHE_DIR, `fdata-${loaderType}-${loaderVersion}-${key}`);
      try { await fs.writeFile(extractPath, readZipEntry(installerPath, raw.slice(1))); } catch {}
      resolvedData[key] = extractPath;
    } else {
      resolvedData[key] = raw;
    }
  }

  for (let i = 0; i < processors.length; i++) {
    const proc = processors[i];
    sendStatus?.(tm("Instalando {loaderName}", { loaderName }), i / processors.length, [0.7, 1]);

    const jarPath = path.join(libsDir, mavenCoordToPath(proc.jar));
    if (!fsSync.existsSync(jarPath)) { console.warn(`[Processor] JAR no encontrado: ${jarPath}`); continue; }

    let mainClass = null;
    try {
      const manifest = readZipEntry(jarPath, "META-INF/MANIFEST.MF").toString("utf8");
      const m = manifest.match(/Main-Class:\s*(.+)/);
      mainClass = m ? m[1].trim() : null;
    } catch {}
    if (!mainClass) { console.warn(`[Processor] Sin Main-Class: ${jarPath}`); continue; }

    const classpath = [jarPath, ...(proc.classpath || [])
      .map((dep) => path.join(libsDir, mavenCoordToPath(dep)))
      .filter((p) => fsSync.existsSync(p))];

    const args = (proc.args || []).map((arg) => {
      if (arg.startsWith("[") && arg.endsWith("]")) return path.join(libsDir, mavenCoordToPath(arg.slice(1, -1)));
      if (arg.startsWith("{") && arg.endsWith("}")) return resolvedData[arg.slice(1, -1)] ?? arg;
      return arg;
    });

    try {
      const cpStr = classpath.join(path.delimiter);
      const argsStr = args.map((a) => `"${String(a).replace(/"/g, '\\"')}"`).join(" ");
      // Processors (BinaryPatcher, JarSplitter, etc.) need extra heap — default 256m is too
      // little for patching the 1.21 client. 1 GB is enough for all known NeoForge/Forge steps.
      const result = await execAsync(`"${javaExe}" -Xmx1g -cp "${cpStr}" ${mainClass} ${argsStr}`, {
        timeout: 300000, maxBuffer: 40 * 1024 * 1024,
      });
      if (result.stdout) console.log(`[Processor ${i + 1}] stdout:`, result.stdout.slice(-200));
    } catch (e) {
      // Log the full stderr so OOM / class-not-found errors are visible in the console.
      const fullErr = [e.stderr, e.stdout, e.message].filter(Boolean).join("\n");
      console.error(`[Processor ${i + 1}] Falló (stderr completo):\n${fullErr}`);
    }
  }

  // Verify that all files referenced by the launcher's classpath (versionJson.libraries) exist.
  // These are the files Java will actually need at launch time — intermediate files in
  // installProfile.data (like *-unpacked.jar) may not all survive to disk and that's fine.
  const requiredLaunchFiles = [];
  for (const lib of versionJson.libraries || []) {
    if (lib.downloads?.artifact?.path) {
      requiredLaunchFiles.push(path.join(libsDir, lib.downloads.artifact.path));
    } else if (lib.name) {
      const parts = lib.name.split(":");
      if (parts.length >= 3) {
        requiredLaunchFiles.push(path.join(libsDir, mavenCoordToPath(lib.name)));
      }
    }
  }

  const missingLaunchFiles = requiredLaunchFiles.filter((p) => !isUsableLaunchFile(p));
  if (missingLaunchFiles.length > 0) {
    console.error(`[${loaderType}] ${missingLaunchFiles.length} archivo(s) de classpath FALTAN tras la instalación:`);
    missingLaunchFiles.slice(0, 10).forEach((p) => console.error("  MISSING:", p));
    throw new Error(
      `La instalación de ${loaderType} no completó: faltan ${missingLaunchFiles.length} archivo(s) del classpath.\n` +
      `Primer archivo faltante: ${missingLaunchFiles[0]}\n` +
      tm("Inténtalo de nuevo o reduce la RAM asignada en Ajustes si Java se queda sin memoria.")
    );
  }

  // Soft check: log warnings for missing installProfile.data entries but don't fail.
  // Some data keys (like UNPACKED in NeoForge) are intermediate-only and not all survive to disk.
  const dataOutputsList = [...expectedOutputPaths];
  const missingDataOutputs = dataOutputsList.filter((p) => !fsSync.existsSync(p));
  if (missingDataOutputs.length > 0) {
    console.warn(`[${loaderType}] ${missingDataOutputs.length} archivo(s) intermedios faltan (no crítico):`);
    missingDataOutputs.slice(0, 5).forEach((p) => console.warn("  ", p));
  }

  await fs.unlink(installerPath).catch(() => {});
  // Cache profile + classpath manifest. Next launch verifies these critical files still exist.
  await fs.writeFile(profileCachePath, JSON.stringify(versionJson, null, 2));
  await fs.writeFile(outputsCachePath, JSON.stringify(requiredLaunchFiles, null, 2));
  console.log(`[${loaderType}] Instalación completada y cacheada (${requiredLaunchFiles.length} archivos de classpath verificados)`);
  return { profile: versionJson, installLibsDir: libsDir };
}

async function extractNatives(libraries, nativesDir) {
  const platform = process.platform === "win32" ? "windows"
    : process.platform === "darwin" ? "osx" : "linux";

  for (const lib of libraries) {
    if (!lib.natives) continue;
    // Old versions (≤1.8) use "natives-windows-${arch}" keys (e.g. twitch-platform).
    const nativeKey = lib.natives[platform]?.replace("${arch}", process.arch === "ia32" ? "32" : "64");
    if (!nativeKey) continue;
    const classifierInfo = lib.downloads?.classifiers?.[nativeKey];
    if (!classifierInfo?.path) continue;

    const libPath = path.join(CACHE_DIR, "libraries", classifierInfo.path);
    if (!fsSync.existsSync(libPath) && classifierInfo.url) {
      await fs.mkdir(path.dirname(libPath), { recursive: true });
      await downloadFile(classifierInfo.url, libPath, () => {}).catch(() => {});
    }
    if (!fsSync.existsSync(libPath)) continue;

    try {
      const excludes = lib.extract?.exclude || [];
      const zip = new AdmZip(libPath);
      for (const entry of zip.getEntries()) {
        if (entry.isDirectory) continue;
        if (excludes.some((ex) => entry.entryName.startsWith(ex))) continue;
        const dest = path.join(nativesDir, path.basename(entry.entryName));
        if (!fsSync.existsSync(dest)) await fs.writeFile(dest, entry.getData());
      }
    } catch (e) {
      console.warn("[Natives] Error extrayendo:", libPath, e.message);
    }
  }
}

async function resolveModloaderLibrary(lib, librariesDir, mavenBases, installLibsDir = null) {
  function installerPath(relPath) {
    if (!installLibsDir) return null;
    const p = path.join(installLibsDir, relPath);
    return fsSync.existsSync(p) ? p : null;
  }

  if (lib.downloads?.artifact) {
    const artifact = lib.downloads.artifact;
    const relPath = artifact.path;
    const fromInstaller = installerPath(relPath);
    if (fromInstaller) return fromInstaller;
    const libPath = path.join(librariesDir, relPath);
    await fs.mkdir(path.dirname(libPath), { recursive: true });
    if (!fsSync.existsSync(libPath)) {
      await downloadFile(artifact.url, libPath, () => {});
    }
    return libPath;
  }
  if (lib.name) {
    const parts = lib.name.split(":");
    if (parts.length < 3) return null;
    const [group, artifact, ver, classifier] = parts;
    const groupPath = group.replace(/\./g, "/");
    const jarName = classifier
      ? `${artifact}-${ver}-${classifier}.jar`
      : `${artifact}-${ver}.jar`;
    const relPath = `${groupPath}/${artifact}/${ver}/${jarName}`;
    const fromInstaller = installerPath(relPath);
    if (fromInstaller) return fromInstaller;
    const libPath = path.join(librariesDir, relPath);
    await fs.mkdir(path.dirname(libPath), { recursive: true });
    if (!fsSync.existsSync(libPath)) {
      let lastErr = null;
      for (const base of mavenBases) {
        // A couple of quick retries before giving up on this base — CDN edges
        // (e.g. Mojang's Azure Front Door libraries.minecraft.net) occasionally
        // hit a transient connect timeout that clears up a second later, and
        // that shouldn't be indistinguishable from the library genuinely 404ing.
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            await downloadFile(base + relPath, libPath, () => {});
            if (fsSync.existsSync(libPath)) { lastErr = null; break; }
          } catch (e) {
            lastErr = e;
            // force: downloadFile already unlinks asynchronously on failure, so the file can
            // vanish between an existsSync and an unlinkSync — that ENOENT used to escape and
            // abort the remaining mirrors (lzma for Forge 1.7.10 404s on Forge's maven first).
            fsSync.rmSync(libPath, { force: true });
            if (attempt < 3) await new Promise((r) => setTimeout(r, 800 * attempt));
          }
        }
        if (fsSync.existsSync(libPath)) break;
      }
      // Every base failing used to be silent — the only symptom was a generic
      // "N files missing" error much later with no clue why. Log the real reason
      // from the last attempt so a 404 (library genuinely gone) is distinguishable
      // from a timeout (network) at a glance.
      if (lastErr) console.warn(`[resolveModloaderLibrary] No se pudo descargar ${relPath}: ${lastErr.message}`);
    }
    return fsSync.existsSync(libPath) ? libPath : null;
  }
  return null;
}

function buildLaunchArgs(versionJson, opts, loaderProfile = null) {
  const currentPlatformName = process.platform === "win32" ? "windows"
    : process.platform === "darwin" ? "osx" : "linux";

  const argMap = {
    "${auth_player_name}": opts.username,
    "${version_name}": opts.version,
    "${game_directory}": opts.gameDir,
    "${assets_root}": opts.assetsDir,
    "${assets_index_name}": opts.assetIndex,
    "${auth_uuid}": opts.uuid,
    "${auth_access_token}": opts.accessToken,
    "${user_type}": "msa",
    "${version_type}": "release",
    "${resolution_width}": opts.width,
    "${resolution_height}": opts.height,
    "${library_directory}": opts.librariesDir,
    "${classpath_separator}": path.delimiter,
    "${primary_jar}": opts.classpath.split(path.delimiter)[0],
    "${natives_directory}": opts.nativesDir,
    "${launcher_name}": "ALaunchi",
    "${launcher_version}": "1.0",
    "${classpath}": opts.classpath,
    "${clientid}": opts.clientId || "",
    "${auth_xuid}": opts.xuid || "",
    // Pre-1.8 minecraftArguments: --userProperties must be valid JSON or the game
    // crashes parsing it; ${game_assets} is the pre-1.7.3 name for the assets dir.
    "${user_properties}": "{}",
    "${game_assets}": opts.assetsDir,
  };

  function resolveArg(arg) {
    let resolved = arg;
    for (const [k, v] of Object.entries(argMap)) {
      resolved = resolved.replaceAll(k, v);
    }
    return resolved;
  }

  // Only "has_custom_resolution" is meaningful here — this launcher always launches
  // with an explicit width/height, never in demo mode or via quick-play. That single
  // feature is what gates vanilla's --width/--height args in arguments.game.
  const SUPPORTED_FEATURES = { has_custom_resolution: true };

  function evaluateRules(rules) {
    for (const rule of rules || []) {
      if (rule.os) {
        const osMatch = !rule.os.name || rule.os.name === currentPlatformName;
        if (rule.action === "allow" && !osMatch) return false;
        if (rule.action === "disallow" && osMatch) return false;
      }
      if (rule.features) {
        // Previously: any feature-gated rule was rejected outright, which silently
        // dropped --width/--height every launch (they're gated on has_custom_resolution)
        // — the game always opened at Mojang's default window size instead of the
        // 1280x720 this launcher always passes in opts.width/opts.height.
        const featuresMatch = Object.entries(rule.features).every(
          ([key, val]) => !!SUPPORTED_FEATURES[key] === !!val
        );
        if (rule.action === "allow" && !featuresMatch) return false;
        if (rule.action === "disallow" && featuresMatch) return false;
      }
    }
    return true;
  }

  function expandArgs(rawList) {
    const out = [];
    for (const entry of rawList) {
      if (typeof entry === "string") {
        out.push(resolveArg(entry));
      } else if (entry && typeof entry === "object" && entry.value) {
        if (entry.rules && !evaluateRules(entry.rules)) continue;
        const vals = Array.isArray(entry.value) ? entry.value : [entry.value];
        for (const v of vals) out.push(resolveArg(v));
      }
    }
    return out;
  }

  const baseJvmArgs = [
    `-Xmx${opts.maxMemory || "2G"}`, `-Xms${opts.minMemory || "512M"}`,
    `-Djava.library.path=${opts.nativesDir}`,
    "-Dminecraft.launcher.brand=ALaunchi",
    "-Dminecraft.launcher.version=1.0",
  ];

  const loaderJvmArgs = loaderProfile?.arguments?.jvm
    ? expandArgs(loaderProfile.arguments.jvm)
    : [];

  const classpathArgs = ["-cp", opts.classpath];

  // Old-format (pre-1.13) Forge profiles carry a full minecraftArguments string that
  // REPLACES vanilla's (it adds --tweakClass for launchwrapper), like the official launcher's
  // inheritsFrom does — appending would duplicate every flag.
  const rawGameArgs = versionJson.arguments?.game
    || (loaderProfile?.minecraftArguments || versionJson.minecraftArguments)?.split(" ")
    || [];
  const gameArgs = expandArgs(rawGameArgs);
  const loaderGameArgs = loaderProfile?.arguments?.game
    ? expandArgs(loaderProfile.arguments.game)
    : [];

  const allGameArgs = [...gameArgs, ...loaderGameArgs];

  return [
    ...baseJvmArgs,
    ...loaderJvmArgs,
    ...classpathArgs,
    versionJson.mainClass,
    ...allGameArgs,
  ];
}

function javaBinFor(jreDir) {
  return path.join(jreDir, "bin", process.platform === "win32" ? "java.exe" : "java");
}

// Each Minecraft/loader combo can demand a different Java major version (old Forge
// wants 8, modern NeoForge wants 21, etc.), so we keep one JRE per major version
// side by side under JAVA_DIR/<major> instead of a single global install.
async function getJavaPathForMajor(major) {
  const jreDir = path.join(JAVA_DIR, String(major));
  const bin = javaBinFor(jreDir);
  if (fsSync.existsSync(bin)) return bin;

  // One-time migration: older ALaunchi versions installed a single JRE (always
  // major 21) behind JAVA_DIR/.java-home. Adopt it into the new per-major layout
  // instead of silently re-downloading a JRE the user already has on disk.
  if (major === 21) {
    const legacyHomeFile = path.join(JAVA_DIR, ".java-home");
    if (fsSync.existsSync(legacyHomeFile)) {
      try {
        const legacyDir = (await fs.readFile(legacyHomeFile, "utf8")).trim();
        if (legacyDir && fsSync.existsSync(javaBinFor(legacyDir))) {
          await fs.rename(legacyDir, jreDir);
          await fs.unlink(legacyHomeFile).catch(() => {});
          return javaBinFor(jreDir);
        }
      } catch {}
    }
  }
  return null;
}

// Per-major in-flight dedup, same pattern as inFlightObjects/ensureObject above. Without
// it, two modpacks needing the same not-yet-installed Java major launched around the same
// time both download to the identical fixed downloadPath and both fs.rm+fs.rename the
// identical finalDir at once — interleaved writes to one file, or one instance's rename
// landing mid-way through the other's rm, corrupting the JRE either way.
const inFlightJavaInstalls = new Map(); // major -> Promise<binPath>

// installJavaMajor's progress ({ stage, progress }) as createPhaseProgress
// arguments — label, 0..1 and the step's span of the phase (scaled into
// `outer` when Java is only part of a bigger phase); null for "done".
function javaInstallStep(major, p, outer = [0, 1]) {
  const within = (a, b) => [outer[0] + (outer[1] - outer[0]) * a, outer[0] + (outer[1] - outer[0]) * b];
  if (p?.stage === "fetching") return { label: tm("Buscando Java {major}", { major }), phaseProgress: null, span: within(0, 0.05) };
  if (p?.stage === "downloading") return { label: tm("Descargando Java {major}", { major }), phaseProgress: (p.progress ?? 0) / 100, span: within(0.05, 0.8) };
  if (p?.stage === "extracting") return { label: tm("Descomprimiendo Java {major}", { major }), phaseProgress: null, span: within(0.8, 1) };
  return null;
}

function installJavaMajor(major, onProgress) {
  const inFlight = inFlightJavaInstalls.get(major);
  if (inFlight) return inFlight;

  const p = (async () => {
    const platform = process.platform;
    const arch = process.arch;
    const adoptiumOS = platform === "win32" ? "windows" : platform === "darwin" ? "mac" : "linux";
    const adoptiumArch = arch === "arm64" ? "aarch64" : "x64";

    onProgress?.({ stage: "fetching", progress: 0 });

    const releases = await fetchJson(
      `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=${adoptiumArch}&image_type=jre&os=${adoptiumOS}&vendor=eclipse`
    );
    if (!releases || releases.length === 0) throw new Error(tm("No se encontró JRE {major} en Adoptium", { major }));

    const pkg = releases[0].binary.package;
    const downloadUrl = pkg.link;
    const filename = pkg.name;
    const isZip = filename.endsWith(".zip");
    // Unique per attempt (not just per major) so a second, later install of the same
    // major — after this one already finished and got deduped away — never collides
    // with a leftover/in-progress file from a previous attempt.
    const downloadPath = path.join(JAVA_DIR, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${filename}`);

    onProgress?.({ stage: "downloading", progress: 0 });
    await downloadFile(downloadUrl, downloadPath, (p2) => onProgress?.({ stage: "downloading", progress: p2 }));

    onProgress?.({ stage: "extracting", progress: 0 });
    const extractDir = path.join(JAVA_DIR, `.extract-${major}-${Date.now()}`);
    await fs.mkdir(extractDir, { recursive: true });
    try {
      if (isZip) {
        await execAsync(
          `powershell -NoProfile -Command "Expand-Archive -Force -Path '${downloadPath}' -DestinationPath '${extractDir}'"`
        );
      } else {
        await execAsync(`tar -xzf "${downloadPath}" -C "${extractDir}"`);
      }

      const entries = await fs.readdir(extractDir, { withFileTypes: true });
      const jreFolder = entries.find(
        (e) => e.isDirectory() && (e.name.startsWith("jdk") || e.name.startsWith("jre"))
      );
      if (!jreFolder) throw new Error(tm("No se encontró la carpeta del JRE extraído"));

      const finalDir = path.join(JAVA_DIR, String(major));
      await fs.rm(finalDir, { recursive: true, force: true }).catch(() => {});
      await fs.rename(path.join(extractDir, jreFolder.name), finalDir);

      onProgress?.({ stage: "done", progress: 100 });
      return javaBinFor(finalDir);
    } finally {
      await fs.rm(extractDir, { recursive: true, force: true }).catch(() => {});
      await fs.unlink(downloadPath).catch(() => {});
    }
  })();

  inFlightJavaInstalls.set(major, p);
  return p.finally(() => inFlightJavaInstalls.delete(major));
}

ipcMain.handle("mc:check-java", async (event, args) => {
  const major = args?.majorVersion ?? 21;
  const customPath = await getJavaPathForMajor(major);
  if (customPath) return { available: true, version: "bundled", path: customPath };
  try {
    const { stdout, stderr } = await execAsync("java -version 2>&1");
    const m = (stdout || stderr).match(/version "(\d+)/);
    const systemMajor = parseInt(m?.[1] || "0");
    if (systemMajor === major) return { available: true, version: (stdout || stderr).split("\n")[0].trim() };
    return { available: false };
  } catch {
    return { available: false };
  }
});

ipcMain.handle("mc:install-java", async (event, args) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const major = args?.majorVersion ?? 21;
  const jrePath = await installJavaMajor(major, (p) =>
    win?.webContents.send("java-install-progress", p)
  );
  return { success: true, jrePath };
});

ipcMain.handle("ms:device-code-auth", async (_, args) => {
  const clientId = args?.clientId || LAUNCHER_CONFIG.azureClientId;
  if (!clientId) return Promise.reject(new Error(tm("Azure Client ID no configurado. Ve a Ajustes e introduce tu Client ID de Azure.")));
  return new Promise((resolve, reject) => {
    const postData = `client_id=${clientId}&scope=XboxLive.signin%20offline_access%20openid%20email`;
    const req = https.request({
      hostname: "login.microsoftonline.com",
      path: "/consumers/oauth2/v2.0/devicecode",
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(postData) },
    }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try {
          const p = JSON.parse(data);
          if (p.error) {
            console.error("[MS Auth] Device code error:", p.error, p.error_description);
            return reject(new Error(p.error_description || p.error));
          }
          // The browser is opened from the login screen's button instead, once
          // the code is already in the clipboard — opening it here sent people
          // to Microsoft's page before they'd even seen the code.
          resolve({ userCode: p.user_code, verificationUri: p.verification_uri, expiresIn: p.expires_in, interval: p.interval, deviceCode: p.device_code });
        } catch (e) { reject(e); }
      });
    });
    req.on("error", (e) => { console.error("[MS Auth] Network error:", e.message); reject(e); });
    req.write(postData);
    req.end();
  });
});

ipcMain.handle("ms:poll-token", async (_, { deviceCode, clientId }) => {
  const cid = clientId || LAUNCHER_CONFIG.azureClientId;
  return new Promise((resolve, reject) => {
    const postData = `grant_type=urn:ietf:params:oauth:grant-type:device_code&client_id=${cid}&device_code=${deviceCode}`;
    const req = https.request({
      hostname: "login.microsoftonline.com",
      path: "/consumers/oauth2/v2.0/token",
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(postData) },
    }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    });
    req.on("error", reject);
    req.write(postData);
    req.end();
  });
});

ipcMain.handle("ms:refresh-token", async (_, { refreshToken, clientId }) => {
  const cid = clientId || LAUNCHER_CONFIG.azureClientId;
  return new Promise((resolve, reject) => {
    const postData = `grant_type=refresh_token&client_id=${cid}&refresh_token=${encodeURIComponent(refreshToken)}&scope=XboxLive.signin%20offline_access%20openid%20email`;
    const req = https.request({
      hostname: "login.microsoftonline.com",
      path: "/consumers/oauth2/v2.0/token",
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(postData) },
    }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try {
          const p = JSON.parse(data);
          resolve(p.access_token ? { access_token: p.access_token, refresh_token: p.refresh_token } : null);
        } catch (e) { reject(e); }
      });
    });
    req.on("error", reject);
    req.write(postData);
    req.end();
  });
});

ipcMain.handle("ms:xbox-auth", async (_, { msToken }) => {
  return new Promise((resolve, reject) => {
    if (!msToken) return reject(new Error(tm("Falta el token de Microsoft (msToken). Vuelve a iniciar sesión.")));
    const body = JSON.stringify({
      Properties: { AuthMethod: "RPS", SiteName: "user.auth.xboxlive.com", RpsTicket: `d=${msToken}` },
      RelyingParty: "http://auth.xboxlive.com",
      TokenType: "JWT",
    });
    const req = https.request({
      hostname: "user.auth.xboxlive.com",
      path: "/user/authenticate",
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), Accept: "application/json" },
    }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try {
          const p = JSON.parse(data);
          if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
            console.error(`[ms:xbox-auth] Xbox Live rechazó el token (HTTP ${res.statusCode}):`, p);
            return reject(new Error(`Xbox Live rechazó la autenticación (HTTP ${res.statusCode}). ${p?.Message || ""}`.trim()));
          }
          if (!p?.Token || !p?.DisplayClaims?.xui?.[0]?.uhs) {
            console.error(`[ms:xbox-auth] Respuesta inválida:`, p);
            return reject(new Error(tm("Xbox Live devolvió una respuesta sin Token o userHash.")));
          }
          resolve({ xblToken: p.Token, userHash: p.DisplayClaims.xui[0].uhs });
        }
        catch (e) { reject(e); }
      });
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
});

ipcMain.handle("ms:xsts-auth", async (_, { xblToken, relyingParty }) => {
  return new Promise((resolve, reject) => {
    if (!xblToken) return reject(new Error(tm("Falta el token de Xbox Live (xblToken).")));
    const body = JSON.stringify({
      Properties: { SandboxId: "RETAIL", UserTokens: [xblToken] },
      RelyingParty: relyingParty || "rp://api.minecraftservices.com/",
      TokenType: "JWT",
    });
    const req = https.request({
      hostname: "xsts.auth.xboxlive.com",
      path: "/xsts/authorize",
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), Accept: "application/json" },
    }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try {
          const p = JSON.parse(data);
          if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
            // XSTS uses specific XErr codes for common account issues.
            const xerr = p?.XErr;
            const xerrMessages = {
              2148916233: tm("Esta cuenta de Microsoft no tiene un perfil de Xbox. Inicia sesión en https://www.xbox.com primero."),
              2148916235: tm("Xbox Live no está disponible en tu país/región."),
              2148916236: tm("Esta cuenta requiere verificación de adulto (Corea del Sur)."),
              2148916237: tm("Esta cuenta requiere verificación de adulto (Corea del Sur)."),
              2148916238: tm("Esta cuenta es de un menor y debe añadirse a un grupo familiar."),
            };
            const msg = xerrMessages[xerr] || p?.Message || tm("HTTP {statusCode}", { statusCode: res.statusCode });
            console.error(`[ms:xsts-auth] XSTS rechazó (XErr=${xerr}):`, p);
            return reject(new Error(tm("XSTS rechazó la autenticación: {msg}", { msg })));
          }
          if (!p?.Token || !p?.DisplayClaims?.xui?.[0]?.uhs) {
            console.error(`[ms:xsts-auth] Respuesta inválida:`, p);
            return reject(new Error(tm("XSTS devolvió una respuesta sin Token o userHash.")));
          }
          resolve({
            xstsToken: p.Token,
            userHash: p.DisplayClaims.xui[0].uhs,
            xuid: p.DisplayClaims.xui[0].xid || "",
            // Gamertag — only in the xboxlive.com relying party's response.
            gamertag: p.DisplayClaims.xui[0].gtg || "",
          });
        }
        catch (e) { reject(e); }
      });
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
});

ipcMain.handle("ms:mc-auth", async (_, { xstsToken, userHash }) => {
  return new Promise((resolve, reject) => {
    if (!xstsToken || !userHash) return reject(new Error(tm("Falta xstsToken o userHash para login con Minecraft.")));
    const body = JSON.stringify({ identityToken: `XBL3.0 x=${userHash};${xstsToken}` });
    const req = https.request({
      hostname: "api.minecraftservices.com",
      path: "/authentication/login_with_xbox",
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
    }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try {
          const p = JSON.parse(data);
          if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
            console.error(`[ms:mc-auth] Mojang rechazó login_with_xbox (HTTP ${res.statusCode}):`, p);
            return reject(new Error(`Mojang rechazó el login con Xbox (HTTP ${res.statusCode}): ${p?.errorMessage || p?.error || ""}`.trim()));
          }
          if (!p?.access_token) {
            console.error(`[ms:mc-auth] Respuesta sin access_token:`, p);
            return reject(new Error(tm("Mojang devolvió una respuesta sin access_token.")));
          }
          resolve({ mcToken: p.access_token });
        }
        catch (e) { reject(e); }
      });
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
});

ipcMain.handle("ms:mc-profile", async (_, { mcToken }) => {
  return new Promise((resolve, reject) => {
    https.get({
      hostname: "api.minecraftservices.com",
      path: "/minecraft/profile",
      headers: { Authorization: `Bearer ${mcToken}` },
    }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try {
          const p = JSON.parse(data);
          // Reject any non-2xx response or response missing name/id. Previously
          // we silently fell back to username "Player" + zero UUID, which got
          // saved to auth.json and caused launches in offline mode (→ "Sesión
          // no válida" on online servers). It's far better to fail loudly so
          // the user sees a real error and re-logs in.
          if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
            const errMsg = p?.errorMessage || p?.error || tm("HTTP {statusCode}", { statusCode: res.statusCode });
            console.error(`[ms:mc-profile] Mojang rechazó el perfil: ${errMsg}`, p);
            return reject(new Error(tm("Mojang rechazó el perfil de Minecraft: {errMsg}. ¿Tienes Minecraft Java Edition en esta cuenta de Microsoft?", { errMsg })));
          }
          if (!p?.name || !p?.id) {
            console.error(`[ms:mc-profile] Respuesta inválida de Mojang (falta name o id):`, p);
            return reject(new Error(tm("Mojang devolvió un perfil incompleto. Verifica que tu cuenta de Microsoft tiene Minecraft Java Edition.")));
          }
          // Mojang profile endpoint returns UUID without dashes (32 hex chars).
          // Minecraft requires UUID with dashes for session join to work on online servers.
          const cleanId = String(p.id).replace(/-/g, "");
          if (cleanId.length !== 32 || !/^[0-9a-fA-F]+$/.test(cleanId)) {
            console.error(`[ms:mc-profile] UUID inválido de Mojang: "${p.id}"`);
            return reject(new Error(tm("Mojang devolvió un UUID inválido: \"{id}\".", { id: p.id })));
          }
          const uuid = `${cleanId.slice(0,8)}-${cleanId.slice(8,12)}-${cleanId.slice(12,16)}-${cleanId.slice(16,20)}-${cleanId.slice(20)}`;
          resolve({ username: p.name, uuid });
        }
        catch (e) { reject(e); }
      });
    }).on("error", reject);
  });
});

// --- Firebase sign-in proof: the same "join" the game does when connecting to
// a server. Mojang records that this account joined a random serverId; the
// mintFirebaseToken Cloud Function then asks Mojang (hasJoined) and, if it
// checks out, hands back a Firebase token for this uuid. The Minecraft token
// only ever goes to Mojang, never to our backend. ---
ipcMain.handle("mc:session-join", async (_, { mcToken, uuid }) => {
  if (typeof mcToken !== "string" || !mcToken || typeof uuid !== "string") throw new Error(tm("Falta la sesión de Minecraft."));
  const selectedProfile = uuid.replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(selectedProfile)) throw new Error(tm("UUID no válido."));
  const serverId = crypto.randomBytes(20).toString("hex");
  const res = await httpRequestJson("https://sessionserver.mojang.com/session/minecraft/join", {
    method: "POST",
    body: { accessToken: mcToken, selectedProfile, serverId },
  });
  // 204 No Content = joined.
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(res.body?.errorMessage || res.body?.error || tm("Mojang devolvió HTTP {statusCode}", { statusCode: res.statusCode }));
  }
  return { serverId };
});

// --- Skin manager: change skin/cape on the real Mojang account, plus a local
// library of saved skins (independent of what's currently equipped). ---

ipcMain.handle("mc:get-skin-profile", async (_, { mcToken }) => {
  const res = await httpRequestJson("https://api.minecraftservices.com/minecraft/profile", {
    headers: { Authorization: `Bearer ${mcToken}` },
  });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(res.body?.errorMessage || res.body?.error || tm("Mojang devolvió HTTP {statusCode}", { statusCode: res.statusCode }));
  }
  return { skins: res.body?.skins ?? [], capes: res.body?.capes ?? [] };
});

ipcMain.handle("mc:change-skin", async (_, { mcToken, variant, fileBase64 }) => {
  const fileBuffer = Buffer.from(fileBase64, "base64");
  const res = await uploadMultipart("https://api.minecraftservices.com/minecraft/profile/skins", {
    headers: { Authorization: `Bearer ${mcToken}` },
    fields: { variant: variant === "slim" ? "slim" : "classic" },
    fileFieldName: "file",
    fileBuffer,
    fileName: "skin.png",
  });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    console.error("[mc:change-skin] Mojang rechazó la skin:", res.statusCode, res.raw?.slice(0, 300));
    throw new Error(res.body?.errorMessage || res.body?.error || tm("Mojang rechazó la skin (HTTP {statusCode}). ¿Es un PNG de 64x64?", { statusCode: res.statusCode }));
  }
  return { skins: res.body?.skins ?? [], capes: res.body?.capes ?? [] };
});

ipcMain.handle("mc:set-cape", async (_, { mcToken, capeId }) => {
  const url = "https://api.minecraftservices.com/minecraft/profile/capes/active";
  const res = capeId
    ? await httpRequestJson(url, { method: "PUT", headers: { Authorization: `Bearer ${mcToken}` }, body: { capeId } })
    : await httpRequestJson(url, { method: "DELETE", headers: { Authorization: `Bearer ${mcToken}` } });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(res.body?.errorMessage || res.body?.error || tm("Mojang rechazó el cambio de capa (HTTP {statusCode}).", { statusCode: res.statusCode }));
  }
  return { skins: res.body?.skins ?? [], capes: res.body?.capes ?? [] };
});

async function readSkinLibraryIndex() {
  try { return JSON.parse(await fs.readFile(SKIN_LIBRARY_INDEX, "utf8")); }
  catch { return []; }
}

ipcMain.handle("mc:skin-library-list", async () => {
  const index = await readSkinLibraryIndex();
  const entries = [];
  for (const entry of index) {
    try {
      const fileBuffer = await fs.readFile(path.join(SKIN_LIBRARY_DIR, `${entry.id}.png`));
      entries.push({ ...entry, fileBase64: fileBuffer.toString("base64") });
    } catch {
      // Skin file went missing on disk — skip it rather than crash the list.
    }
  }
  return entries;
});

ipcMain.handle("mc:skin-library-save", async (_, { name, variant, fileBase64 }) => {
  const id = crypto.randomUUID();
  const fileBuffer = Buffer.from(fileBase64, "base64");
  await fs.writeFile(path.join(SKIN_LIBRARY_DIR, `${id}.png`), fileBuffer);
  const sha1 = crypto.createHash("sha1").update(fileBuffer).digest("hex");
  const index = await readSkinLibraryIndex();
  const entry = { id, name: name || tm("Skin sin nombre"), variant: variant === "slim" ? "slim" : "classic", addedAt: new Date().toISOString(), sha1 };
  index.push(entry);
  await fs.writeFile(SKIN_LIBRARY_INDEX, JSON.stringify(index, null, 2));
  return { ...entry, fileBase64 };
});

ipcMain.handle("mc:skin-library-delete", async (_, { id }) => {
  const index = await readSkinLibraryIndex();
  const next = index.filter((e) => e.id !== id);
  await fs.writeFile(SKIN_LIBRARY_INDEX, JSON.stringify(next, null, 2));
  await fs.unlink(path.join(SKIN_LIBRARY_DIR, `${id}.png`)).catch(() => {});
  return { success: true };
});

// ─── Player skins (heads, the 3D viewer) ─────────────────────────────────────
// Mojang's session server + texture host, with what the old handlers lacked —
// and why heads/avatars sometimes took minutes to show up:
//  · a time limit: without one, a stalled connection (this network's flaky
//    IPv6, a half-open socket) left the request — and the head — hanging until
//    Windows gave up, minutes later;
//  · retries with a pause, also when Mojang answers 429 (rate limited);
//  · a disk cache (~/.alaunchi/cache/skins/<uuid>.json: texture URL, variant,
//    the PNG as base64, when it was fetched), so heads show instantly on launch
//    and the renderer refreshes them in the background (src/hooks/use-player-head.ts).

const SKIN_CACHE_DIR = path.join(APP_DATA_DIR, "cache", "skins");

class HttpStatusError extends Error {
  constructor(status, url) {
    super(tm("HTTP {status} en {url}", { status, url }));
    this.status = status;
  }
}

/** GET with a hard time limit (connect + whole response). Resolves the body as a Buffer. */
function httpGetBuffer(url, { timeoutMs = 8000, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": "ALaunchi/1.0", ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        clearTimeout(timer);
        if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) return reject(new HttpStatusError(res.statusCode, url));
        resolve(Buffer.concat(chunks));
      });
      res.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    const timer = setTimeout(() => req.destroy(new Error(`Tiempo agotado (${timeoutMs} ms) en ${url}`)), timeoutMs);
    req.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

/** httpGetBuffer, retried on network errors, timeouts, 429 and 5xx (not on other 4xx). */
async function httpGetWithRetry(url, { tries = 3, timeoutMs = 8000 } = {}) {
  let lastError;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      return await httpGetBuffer(url, { timeoutMs });
    } catch (e) {
      lastError = e;
      const status = e instanceof HttpStatusError ? e.status : 0;
      if (status && status !== 429 && status < 500) throw e;
      if (attempt < tries - 1) await new Promise((r) => setTimeout(r, status === 429 ? 4000 * (attempt + 1) : 1200 * (attempt + 1)));
    }
  }
  throw lastError;
}

/** Current skin texture URL + model of a player, from Mojang's session server. */
async function fetchSkinProfile(cleanUuid) {
  const body = await httpGetWithRetry(`https://sessionserver.mojang.com/session/minecraft/profile/${cleanUuid}`);
  const profile = JSON.parse(body.toString("utf8"));
  const texturesProp = profile?.properties?.find((p) => p.name === "textures");
  if (!texturesProp) return { skinUrl: null, variant: null };
  const decoded = JSON.parse(Buffer.from(texturesProp.value, "base64").toString("utf8"));
  const skin = decoded?.textures?.SKIN;
  if (!skin?.url) return { skinUrl: null, variant: null };
  return { skinUrl: skin.url, variant: skin.metadata?.model === "slim" ? "SLIM" : "CLASSIC" };
}

const ALLOWED_TEXTURE_HOSTS = new Set(["textures.minecraft.net"]);

/** Downloads a skin/cape texture (Mojang's host only) as base64. */
async function fetchTextureBase64(url) {
  const parsed = new URL(url);
  if (!ALLOWED_TEXTURE_HOSTS.has(parsed.hostname)) throw new Error(tm("Host de textura no permitido: {hostname}", { hostname: parsed.hostname }));
  // Mojang hands back http: texture URLs; the host only serves https.
  parsed.protocol = "https:";
  const buf = await httpGetWithRetry(parsed.toString(), { timeoutMs: 10000 });
  return buf.toString("base64");
}

// A player's skin with the disk cache. Without `refresh`, a cached copy is
// returned straight away (whatever its age); with it, Mojang is asked again and
// the cache updated — the texture is only re-downloaded if its URL changed. If
// Mojang can't be reached, a stale copy is still better than nothing.
// Returns { skinUrl, variant, base64, fetchedAt } or null.
ipcMain.handle("mc:get-player-skin", async (_, { uuid, refresh = false }) => {
  const clean = String(uuid || "").replace(/-/g, "").toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(clean)) return null;
  const file = path.join(SKIN_CACHE_DIR, `${clean}.json`);
  let cached = null;
  try {
    cached = JSON.parse(await fs.readFile(file, "utf8"));
  } catch {}
  if (cached && !refresh) return cached;
  try {
    const { skinUrl, variant } = await fetchSkinProfile(clean);
    // No custom skin (default Steve/Alex): remembered too, so it isn't asked again and again.
    const base64 = !skinUrl ? null : cached?.skinUrl === skinUrl && cached?.base64 ? cached.base64 : await fetchTextureBase64(skinUrl);
    const entry = { skinUrl, variant, base64, fetchedAt: Date.now() };
    await fs.mkdir(SKIN_CACHE_DIR, { recursive: true });
    await fs.writeFile(file, JSON.stringify(entry));
    return entry;
  } catch (e) {
    console.warn(`[skins] ${clean}: ${e?.message || e}`);
    return cached;
  }
});

// Resolves any player's currently-equipped skin URL via Mojang's public session
// server — no auth needed, works for any UUID (not just the signed-in account).
// Used to render head icons (own avatar, presence list) instead of third-party
// mirrors like mc-heads.net, which cache stale renders (skin changes don't show
// up right away) and have been seen silently falling back to the default Steve
// skin on lookup failure — see the Crafatar incident noted in the project notes.
ipcMain.handle("mc:get-skin-url", async (_, { uuid }) => {
  try {
    return await fetchSkinProfile(String(uuid).replace(/-/g, ""));
  } catch {
    return { skinUrl: null, variant: null };
  }
});

// Resolves a Minecraft username to its UUID via Mojang's public API — used by
// the skin showcase (apply/save a curated player's current skin without them
// needing to be signed in, or us needing their token).
ipcMain.handle("mc:get-uuid-for-username", async (_, { username }) => {
  try {
    const profile = await fetchJson(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(username)}`);
    return { uuid: profile?.id ?? null };
  } catch {
    return { uuid: null };
  }
});

// Fetches an arbitrary texture URL (skin/cape) server-side and hands it back as
// base64 so the renderer can build a data: URL. Textures.minecraft.net doesn't
// send CORS headers, so loading it directly into a WebGL texture from the
// renderer would fail — CORS is a browser-only restriction, so a plain Node
// request here sidesteps it entirely. Restricted to Mojang's own texture host.
ipcMain.handle("mc:fetch-texture-b64", async (_, { url }) => ({ base64: await fetchTextureBase64(url) }));

// ── IDIOMA ──────────────────────────────────────────────────────────────────
// settings.json `language` ("es" | "en" | "ja"). Without one (first start) it
// follows the system: Spanish if the preferred language is es*, Japanese if
// ja*, English otherwise — and
// is saved right away so it doesn't change if the system's does. The renderer
// asks for it synchronously from the preload (no flash of the wrong language)
// and changes it with i18n:set-language, which reloads its own window.
let appLanguage = "es";

async function initAppLanguage() {
  const file = path.join(APP_DATA_DIR, "settings.json");
  let settings = {};
  let readable = true;
  try {
    settings = JSON.parse(await fs.readFile(file, "utf8"));
  } catch (e) {
    // Only a missing file is "no settings yet": never overwrite one we couldn't parse.
    readable = e?.code === "ENOENT";
    settings = {};
  }
  if (LANGUAGES.includes(settings.language)) {
    appLanguage = settings.language;
  } else {
    appLanguage = systemLanguage(app);
    if (readable) {
      try {
        await fs.writeFile(file, JSON.stringify({ ...settings, language: appLanguage }, null, 2));
      } catch {}
    }
  }
  setMainLanguage(appLanguage);
}

ipcMain.on("i18n:get-language-sync", (event) => {
  event.returnValue = appLanguage;
});

ipcMain.handle("i18n:set-language", async (_, lang) => {
  if (!LANGUAGES.includes(lang)) throw new Error(tm("Idioma no válido."));
  const file = path.join(APP_DATA_DIR, "settings.json");
  let settings = {};
  try { settings = JSON.parse(await fs.readFile(file, "utf8")); } catch {}
  await fs.writeFile(file, JSON.stringify({ ...settings, language: lang }, null, 2));
  appLanguage = lang;
  setMainLanguage(lang);
  if (tray && mainWindow && !mainWindow.isDestroyed()) tray.setContextMenu(buildTrayMenu(mainWindow));
  // The overlay page reads the language once, like the launcher: reload it.
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayReady = false;
    overlayWindow.webContents.reload();
  }
  return { success: true };
});

ipcMain.handle("fs:read-settings", async () => {
  try { return JSON.parse(await fs.readFile(path.join(APP_DATA_DIR, "settings.json"), "utf8")); }
  catch { return {}; }
});

ipcMain.handle("fs:write-settings", async (_, settings) => {
  // The language is changed only through i18n:set-language; a renderer writing
  // an older copy of the settings must not drop it.
  settings = { ...settings, language: appLanguage };
  await fs.writeFile(path.join(APP_DATA_DIR, "settings.json"), JSON.stringify(settings, null, 2));
  applyCloseToTraySetting(settings);
  applyDiscordSetting(settings);
  applyOverlaySetting(settings);
  return { success: true };
});

// auth.json holds the Microsoft refresh token (= the Minecraft account), so
// it's encrypted at rest — see readSecureJson/writeSecureJson.
ipcMain.handle("fs:read-auth", async () => {
  try { return await readSecureJson(path.join(APP_DATA_DIR, "auth.json")); }
  catch { return null; }
});

ipcMain.handle("fs:write-auth", async (_, auth) => {
  await writeSecureJson(path.join(APP_DATA_DIR, "auth.json"), auth);
  return { success: true };
});

// Renderer-side secrets (creator's GitHub tokens, granted read tokens) —
// one encrypted key/value map, cached in memory by src/lib/secure-store.ts.
ipcMain.handle("secrets:read", async () => {
  try { return (await readSecureJson(path.join(APP_DATA_DIR, "secrets.json"))) || {}; }
  catch { return {}; }
});

ipcMain.handle("secrets:write", async (_, secrets) => {
  await writeSecureJson(path.join(APP_DATA_DIR, "secrets.json"), secrets || {});
  return { success: true };
});

ipcMain.handle("fs:clear-auth", async () => {
  try { await fs.unlink(path.join(APP_DATA_DIR, "auth.json")); } catch {}
  return { success: true };
});

ipcMain.handle("fs:get-data-dir", async () => {
  return { dataDir: APP_DATA_DIR, isCustom: !!getOverriddenDataDir() };
});

ipcMain.handle("fs:choose-data-dir", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ["openDirectory", "createDirectory"],
    title: tm("Elige la carpeta donde ALaunchi guardará sus datos"),
  });
  if (result.canceled || result.filePaths.length === 0) return { canceled: true };
  const chosen = result.filePaths[0];
  await fs.writeFile(LOCATION_FILE, JSON.stringify({ dataDir: chosen }, null, 2));
  return { canceled: false, path: chosen, restartRequired: true };
});

ipcMain.handle("fs:open-data-dir", async () => {
  await shell.openPath(APP_DATA_DIR);
  return { success: true };
});

ipcMain.handle("mc:open-instance-folder", async (_, { modpackId }) => {
  await shell.openPath(instanceDirFor(modpackId));
  return { success: true };
});

// Content folders scanned for "xray"-named files when a modpack has antiXray
// enabled. Flat scan only — these are single-level folders in every instance.
const ANTIXRAY_CONTENT_DIRS = ["mods", "shaderpacks", "resourcepacks"];

ipcMain.handle("mc:purge-xray-files", async (_, { modpackId }) => {
  const instanceDir = instanceDirFor(modpackId);
  const deletedFiles = [];
  for (const dir of ANTIXRAY_CONTENT_DIRS) {
    const full = path.join(instanceDir, dir);
    let entries;
    try {
      entries = await fs.readdir(full, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().includes("xray")) continue;
      try {
        await fs.unlink(path.join(full, entry.name));
        deletedFiles.push(`${dir}/${entry.name}`);
      } catch (e) {
        console.warn(`[AntiXray] No se pudo borrar ${dir}/${entry.name}:`, e.message);
      }
    }
  }
  return { deletedFiles };
});

// ── Bloqueo de contenido ─────────────────────────────────────────────────────
// An online instance whose creator turned on "Bloqueo de contenido" may only
// contain the modpack's own mods/shaders/resource packs: anything else a player
// drops into those folders is deleted — on catalog load, every time one of
// those folders changes while the launcher runs (fs.watch), and right before
// launching. "The modpack's own" = the file list of the installed snapshot
// (meta.snapshot.files, or installedManifest for old installs); without that
// list nothing is touched. The renderer tells us which instances are locked
// (mc:set-content-locks) since that flag comes from the catalog.
const LOCKED_CONTENT_DIRS = ["mods", "shaderpacks", "resourcepacks"];
// Only content-like entries are ever removed — mods/ can also hold files and
// folders that mods themselves create.
const LOCKABLE_FILE = {
  mods: /\.(jar|zip|litemod)(\.disabled)?$/i,
  shaderpacks: /\.zip$/i,
  resourcepacks: /\.zip$/i,
};
const contentLocks = new Set(); // modpackIds currently locked
const contentLockWatchers = new Map(); // modpackId -> fs.FSWatcher[]
const contentLockTimers = new Map(); // modpackId -> debounce timeout

async function enforceContentLock(modpackId) {
  // Mid install/update the new files land before the new file list is saved —
  // never judge them against the old list (releaseModpackOp re-runs this after).
  if (activeModpackOps.get(modpackId) === "installing") return [];
  const instanceDir = instanceDirFor(modpackId);
  let meta;
  try {
    meta = JSON.parse(await fs.readFile(path.join(instanceDir, "alaunchi-meta.json"), "utf8"));
  } catch {
    return [];
  }
  const list = Array.isArray(meta.snapshot?.files) ? meta.snapshot.files : Array.isArray(meta.installedManifest) ? meta.installedManifest : null;
  if (!list) return [];
  const allowed = list.map((f) => (f && typeof f.path === "string" ? f.path.replace(/\\/g, "/") : null)).filter(Boolean);
  const allowedSet = new Set(allowed);

  const deleted = [];
  for (const dir of LOCKED_CONTENT_DIRS) {
    let entries;
    try {
      entries = await fs.readdir(path.join(instanceDir, dir), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const rel = `${dir}/${entry.name}`;
      const abs = path.join(instanceDir, dir, entry.name);
      try {
        if (entry.isFile()) {
          if (!LOCKABLE_FILE[dir].test(entry.name) || allowedSet.has(rel)) continue;
          await fs.unlink(abs);
          deleted.push(rel);
        } else if (entry.isDirectory() && dir !== "mods") {
          // An unzipped shader/resource pack — kept only if the modpack ships files inside it.
          if (allowed.some((p) => p.startsWith(`${rel}/`))) continue;
          await fs.rm(abs, { recursive: true, force: true });
          deleted.push(rel);
        }
      } catch (e) {
        // In use by a running game (Windows locks loaded jars) — retried on the next pass.
        console.warn(`[ContentLock] No se pudo quitar ${rel}:`, e.message);
      }
    }
  }
  if (deleted.length > 0) {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send("content-lock:purged", { modpackId, deleted });
  }
  return deleted;
}

function scheduleContentLock(modpackId) {
  clearTimeout(contentLockTimers.get(modpackId));
  contentLockTimers.set(
    modpackId,
    setTimeout(() => {
      contentLockTimers.delete(modpackId);
      if (contentLocks.has(modpackId)) enforceContentLock(modpackId).catch(() => {});
    }, 800)
  );
}

function unwatchContentLock(modpackId) {
  for (const w of contentLockWatchers.get(modpackId) || []) {
    try {
      w.close();
    } catch {}
  }
  contentLockWatchers.delete(modpackId);
  clearTimeout(contentLockTimers.get(modpackId));
  contentLockTimers.delete(modpackId);
}

function watchContentLock(modpackId) {
  unwatchContentLock(modpackId);
  const instanceDir = instanceDirFor(modpackId);
  const watchers = [];
  for (const dir of LOCKED_CONTENT_DIRS) {
    const full = path.join(instanceDir, dir);
    try {
      fsSync.mkdirSync(full, { recursive: true });
      const w = fsSync.watch(full, () => scheduleContentLock(modpackId));
      w.on("error", () => {});
      watchers.push(w);
    } catch {}
  }
  contentLockWatchers.set(modpackId, watchers);
}

// The full set of locked, installed instances (replaces the previous one).
ipcMain.handle("mc:set-content-locks", async (_, { modpackIds }) => {
  const next = new Set((Array.isArray(modpackIds) ? modpackIds : []).filter((id) => {
    try {
      assertSafeInstanceId(id);
      return true;
    } catch {
      return false;
    }
  }));
  for (const id of [...contentLocks]) {
    if (!next.has(id)) {
      contentLocks.delete(id);
      unwatchContentLock(id);
    }
  }
  const deletedById = {};
  for (const id of next) {
    if (!contentLocks.has(id)) {
      contentLocks.add(id);
      watchContentLock(id);
    }
    const deleted = await enforceContentLock(id).catch(() => []);
    if (deleted.length) deletedById[id] = deleted;
  }
  sendOverlayState();
  return deletedById;
});

// .emotecraft files are a custom binary container (name/author/keyframe data,
// then a PNG thumbnail tacked on at the end) — the keyframe layout isn't
// documented, but the PNG is trivially found by its magic bytes regardless,
// so we can pull a preview thumbnail without decoding the animation itself.
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

ipcMain.handle("mc:list-emotes", async (_, { modpackId }) => {
  const emotesDir = path.join(instanceDirFor(modpackId), "emotes");
  let entries;
  try {
    entries = await fs.readdir(emotesDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const results = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".emotecraft")) continue;
    let thumbnailBase64 = null;
    const filePath = path.join(emotesDir, entry.name);
    try {
      const buf = await fs.readFile(filePath);
      const idx = buf.indexOf(PNG_MAGIC);
      if (idx !== -1) thumbnailBase64 = buf.subarray(idx).toString("base64");
    } catch (e) {
      console.warn(`[Emotes] No se pudo leer ${entry.name}:`, e.message);
    }
    const sha1 = await cachedSha1(filePath).catch(() => null);
    results.push({
      fileName: entry.name,
      displayName: entry.name.replace(/\.emotecraft$/i, "").trim(),
      thumbnailBase64,
      sha1,
    });
  }
  return results;
});

// Vanilla F2 screenshots — always a flat folder (unlike schematics, never
// nested by the game itself), so this mirrors mc:list-emotes's scan rather
// than the recursive schematics walker. Only a small resized thumbnail comes
// back here; the lightbox fetches full-res bytes on demand via the existing
// generic mc:read-instance-file, same as any other instance file.
ipcMain.handle("mc:list-screenshots", async (_, { modpackId }) => {
  const screenshotsDir = path.join(instanceDirFor(modpackId), "screenshots");
  let entries;
  try {
    entries = await fs.readdir(screenshotsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const results = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".png")) continue;
    const filePath = path.join(screenshotsDir, entry.name);
    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      continue;
    }
    let thumbnailDataUrl = null;
    try {
      thumbnailDataUrl = await cachedThumbnail(filePath, 220, stat);
    } catch (e) {
      console.warn(`[Screenshots] No se pudo generar miniatura de ${entry.name}:`, e.message);
    }
    const sha1 = await cachedSha1(filePath, stat).catch(() => null);
    results.push({ fileName: entry.name, size: stat.size, sha1, thumbnailDataUrl });
  }
  return results;
});

// ============================================================
// Biblioteca personal (Cuenta → Biblioteca): content the player saved as a
// favorite (a COPY of the file — mods, shaders, resource packs, emotes,
// schematics) plus their image gallery (own screenshots, or ones friends sent
// over chat). Local to this PC, under APP_DATA_DIR/library:
//   content.json + content/<id>/<file>     gallery.json + gallery/<id>.png
// Ids are generated here and file names are reduced to a bare, safe name, so
// nothing the renderer (or a chat message) sends can steer a write elsewhere.
// ============================================================
const LIBRARY_DIR = path.join(APP_DATA_DIR, "library");
const LIBRARY_CONTENT_DIR = path.join(LIBRARY_DIR, "content");
const LIBRARY_CONTENT_INDEX = path.join(LIBRARY_DIR, "content.json");
const GALLERY_DIR = path.join(LIBRARY_DIR, "gallery");
const GALLERY_INDEX = path.join(LIBRARY_DIR, "gallery.json");
const LIBRARY_CATEGORIES = ["mods", "shaderpacks", "resourcepacks", "emotes", "schematics"];
const LIBRARY_ID_RE = /^[a-f0-9-]{36}$/;

async function readJsonArray(file) {
  try {
    const data = JSON.parse(await fs.readFile(file, "utf8"));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}
async function writeJsonArray(file, list) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(list, null, 2));
}

function safeFileName(name, fallback) {
  const base = path.basename(String(name || "")).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "").slice(0, 150);
  return base || fallback;
}
function assertLibraryId(id) {
  if (typeof id !== "string" || !LIBRARY_ID_RE.test(id)) throw new Error(tm("Id de biblioteca no válido."));
}

/** Copies a file out of an instance, or downloads it (https only, sha1-checked when
 *  given) into `dest`. Returns the sha1 of what ended up there. */
async function fetchLibrarySource(source, dest) {
  await fs.mkdir(path.dirname(dest), { recursive: true });
  if (source?.kind === "instance") {
    await fs.copyFile(safeJoin(instanceDirFor(source.modpackId), source.path), dest);
  } else if (source?.kind === "url") {
    if (typeof source.url !== "string" || !source.url.startsWith("https://")) throw new Error(tm("URL no válida."));
    const tmp = `${dest}.tmp.${process.pid}`;
    try {
      await downloadFile(source.url, tmp, null);
      await fs.rename(tmp, dest);
    } catch (e) {
      await fs.unlink(tmp).catch(() => {});
      throw e;
    }
  } else {
    throw new Error(tm("Origen no válido."));
  }
  const sha1 = await hashFileSha1(dest);
  if (source.kind === "url" && source.sha1 && source.sha1 !== sha1) {
    await fs.unlink(dest).catch(() => {});
    throw new Error(tm("El archivo descargado no coincide (hash distinto)."));
  }
  return sha1;
}

ipcMain.handle("library:list-content", async () => readJsonArray(LIBRARY_CONTENT_INDEX));

// meta: { category, displayName, iconUrl?, modrinthProjectId?, schematicSource?, sourceName?, reference? }
ipcMain.handle("library:add-content", async (_, { meta, fileName, source }) => {
  if (!LIBRARY_CATEGORIES.includes(meta?.category)) throw new Error(tm("Tipo de contenido no válido."));
  const list = await readJsonArray(LIBRARY_CONTENT_INDEX);
  const id = crypto.randomUUID();
  const name = safeFileName(fileName, "archivo");
  // A mod / shader / resource pack that lives on Modrinth (or in the group's
  // mod library, "lib:" ids) is saved as a reference only: no file on disk. The
  // renderer resolves the right version for the target instance when installing.
  if (meta.reference === true) {
    if (!["mods", "shaderpacks", "resourcepacks"].includes(meta.category) || !meta.modrinthProjectId) {
      throw new Error(tm("Solo se puede guardar como referencia contenido de Modrinth o de la biblioteca del grupo."));
    }
    const projectId = String(meta.modrinthProjectId).slice(0, 100);
    const dup = list.find((e) => e.reference && e.modrinthProjectId === projectId && e.category === meta.category);
    if (dup) return { entry: dup, alreadySaved: true };
    const entry = {
      id,
      category: meta.category,
      fileName: name,
      displayName: String(meta.displayName || name).slice(0, 200),
      iconUrl: typeof meta.iconUrl === "string" ? meta.iconUrl : null,
      sha1: "",
      size: 0,
      addedAt: Date.now(),
      reference: true,
      modrinthProjectId: projectId,
      ...(meta.sourceName ? { sourceName: String(meta.sourceName).slice(0, 200) } : {}),
    };
    list.push(entry);
    await writeJsonArray(LIBRARY_CONTENT_INDEX, list);
    return { entry, alreadySaved: false };
  }
  const dir = path.join(LIBRARY_CONTENT_DIR, id);
  let sha1;
  try {
    sha1 = await fetchLibrarySource(source, path.join(dir, name));
  } catch (e) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
  const dup = list.find((e) => e.sha1 === sha1 && e.category === meta.category);
  if (dup) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    return { entry: dup, alreadySaved: true };
  }
  const entry = {
    id,
    category: meta.category,
    fileName: name,
    displayName: String(meta.displayName || name).slice(0, 200),
    iconUrl: typeof meta.iconUrl === "string" ? meta.iconUrl : null,
    sha1,
    size: (await fs.stat(path.join(dir, name))).size,
    addedAt: Date.now(),
    ...(meta.modrinthProjectId ? { modrinthProjectId: String(meta.modrinthProjectId) } : {}),
    ...(meta.schematicSource === "worldedit" || meta.schematicSource === "litematica" ? { schematicSource: meta.schematicSource } : {}),
    ...(meta.sourceName ? { sourceName: String(meta.sourceName).slice(0, 200) } : {}),
  };
  list.push(entry);
  await writeJsonArray(LIBRARY_CONTENT_INDEX, list);
  return { entry, alreadySaved: false };
});

ipcMain.handle("library:remove-content", async (_, { id }) => {
  assertLibraryId(id);
  const list = await readJsonArray(LIBRARY_CONTENT_INDEX);
  await writeJsonArray(LIBRARY_CONTENT_INDEX, list.filter((e) => e.id !== id));
  await fs.rm(path.join(LIBRARY_CONTENT_DIR, id), { recursive: true, force: true }).catch(() => {});
  return { success: true };
});

/** Copies a saved item into an instance; the destination folder comes from its
 *  category (and, for schematics, which mod they're for). */
ipcMain.handle("library:install-content", async (_, { id, modpackId }) => {
  assertLibraryId(id);
  const entry = (await readJsonArray(LIBRARY_CONTENT_INDEX)).find((e) => e.id === id);
  if (!entry) throw new Error(tm("Ese contenido ya no está en tu biblioteca."));
  if (entry.reference) throw new Error(tm("Este contenido se instala desde Modrinth, no tiene archivo guardado."));
  const folder =
    entry.category === "schematics"
      ? entry.schematicSource === "worldedit"
        ? "config/worldedit/schematics"
        : "schematics"
      : entry.category;
  const target = safeJoin(instanceDirFor(modpackId), `${folder}/${entry.fileName}`);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.copyFile(path.join(LIBRARY_CONTENT_DIR, id, entry.fileName), target);
  return { path: `${folder}/${entry.fileName}`, size: entry.size, sha1: entry.sha1 };
});

ipcMain.handle("gallery:list", async () => {
  const list = await readJsonArray(GALLERY_INDEX);
  return Promise.all(
    list.map(async (e) => {
      let thumbnailDataUrl = null;
      try {
        thumbnailDataUrl = await cachedThumbnail(path.join(GALLERY_DIR, `${e.id}.png`), 220);
      } catch {}
      return { ...e, thumbnailDataUrl };
    })
  );
});

// from: { kind: "instance", name } | { kind: "chat", username }
ipcMain.handle("gallery:add", async (_, { source, fileName, from }) => {
  const list = await readJsonArray(GALLERY_INDEX);
  const id = crypto.randomUUID();
  const dest = path.join(GALLERY_DIR, `${id}.png`);
  const sha1 = await fetchLibrarySource(source, dest);
  const dup = list.find((e) => e.sha1 === sha1);
  if (dup) {
    await fs.unlink(dest).catch(() => {});
    return { entry: dup, alreadySaved: true };
  }
  const entry = {
    id,
    fileName: safeFileName(fileName, `${id}.png`),
    sha1,
    size: (await fs.stat(dest)).size,
    addedAt: Date.now(),
    from:
      from?.kind === "chat"
        ? { kind: "chat", username: String(from.username || "").slice(0, 40) }
        : { kind: "instance", name: String(from?.name || "").slice(0, 200) },
  };
  list.push(entry);
  await writeJsonArray(GALLERY_INDEX, list);
  return { entry, alreadySaved: false };
});

ipcMain.handle("gallery:read", async (_, { id }) => {
  assertLibraryId(id);
  return (await fs.readFile(path.join(GALLERY_DIR, `${id}.png`))).toString("base64");
});

ipcMain.handle("gallery:remove", async (_, { id }) => {
  assertLibraryId(id);
  const list = await readJsonArray(GALLERY_INDEX);
  await writeJsonArray(GALLERY_INDEX, list.filter((e) => e.id !== id));
  await fs.unlink(path.join(GALLERY_DIR, `${id}.png`)).catch(() => {});
  return { success: true };
});

ipcMain.handle("gallery:show-file", async (_, { id }) => {
  if (id) {
    assertLibraryId(id);
    shell.showItemInFolder(path.join(GALLERY_DIR, `${id}.png`));
  } else {
    await fs.mkdir(GALLERY_DIR, { recursive: true });
    await shell.openPath(GALLERY_DIR);
  }
  return { success: true };
});

// Instance screenshots → "Abrir carpeta": the file selected in Explorer.
ipcMain.handle("mc:show-instance-file", async (_, { modpackId, path: relPath }) => {
  shell.showItemInFolder(safeJoin(instanceDirFor(modpackId), relPath));
  return { success: true };
});

ipcMain.handle("github:fetch-modpacks", async (_, { repoUrl }) => {
  try {
    const match = repoUrl.match(/github\.com\/([^/]+)\/([^/]+)/);
    if (!match) throw new Error(tm("Invalid GitHub URL"));
    const [, owner, repo] = match;
    return await fetchJson(`https://raw.githubusercontent.com/${owner}/${repo}/main/modpacks.json`);
  } catch (e) {
    throw new Error(tm("Could not load modpacks from GitHub: ") + e.message);
  }
});

ipcMain.handle("github:create-release", async () => {
  return { success: true };
});

// ============================================================
// Servers (FTP/SFTP) — manage a real Minecraft SERVER's remote files, kept
// entirely separate from the local instances above. Saved connections live
// in SERVERS_FILE; each password is encrypted at rest via Electron's
// safeStorage (OS-level — DPAPI on Windows) and never leaves this process:
// the renderer only ever sees the redacted entry (redactServer), and a
// "connect" call decrypts internally to open the real session. A live
// session is a real basic-ftp / ssh2-sftp-client client kept in memory here,
// keyed by server id — nothing about it is persisted.
// ============================================================

const liveServerConnections = new Map(); // serverId -> { protocol: "ftp" | "sftp", client }

async function readServers() {
  try {
    return JSON.parse(await fs.readFile(SERVERS_FILE, "utf-8"));
  } catch {
    return [];
  }
}

async function writeServers(list) {
  await fs.writeFile(SERVERS_FILE, JSON.stringify(list, null, 2));
}

/** Never send the encrypted password blob (or anything derived from it) to
 *  the renderer — only whether one is saved, so the UI can tell "needs a
 *  password" apart from "already has one" without ever seeing it. */
function redactServer(s) {
  const { encryptedPassword, ...rest } = s;
  return { ...rest, hasPassword: !!encryptedPassword };
}

function encryptPassword(password) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(tm("El cifrado de Windows no está disponible en este equipo — no se puede guardar la contraseña de forma segura."));
  }
  return safeStorage.encryptString(password).toString("base64");
}

function decryptPassword(encryptedBase64) {
  return safeStorage.decryptString(Buffer.from(encryptedBase64, "base64"));
}

async function findServerOrThrow(id) {
  const server = (await readServers()).find((s) => s.id === id);
  if (!server) throw new Error(tm("Servidor no encontrado."));
  return server;
}

async function disconnectServerConnection(id) {
  const conn = liveServerConnections.get(id);
  if (!conn) return;
  liveServerConnections.delete(id);
  try {
    if (conn.protocol === "sftp") await conn.client.end();
    else conn.client.close();
  } catch {
    // Best-effort — the socket may already be dead.
  }
}

function getLiveConnection(id) {
  const conn = liveServerConnections.get(id);
  if (!conn) throw new Error(tm("No hay conexión activa con este servidor. Conéctate primero."));
  return conn;
}

// Every live FTP/SFTP session is an in-memory-only socket — never leave one
// dangling when the app actually exits.
app.on("will-quit", () => {
  discordPresence.destroy();
  globalShortcut.unregisterAll();
  for (const id of Array.from(liveServerConnections.keys())) {
    disconnectServerConnection(id).catch(() => {});
  }
});

// ── DatHost: turn a hosted server on/off and see its status ─────────────────
// Only power and status — files still go through the FTP/SFTP side above.
// DatHost's API has no keys: HTTP basic with the account's email + password, so
// the password is encrypted here (safeStorage, never plaintext) and never leaves
// main. A server entry links to one DatHost server by its id (`dathostServerId`).
// An account made with Google sign-in has no password: then a second DatHost
// account (email + password) is invited to it ("Shared Account Access", which can
// start/stop servers but not see billing) and every call carries
// `Account-Email: <the main account>` (`ownerEmail`).
const DATHOST_FILE = path.join(APP_DATA_DIR, "dathost.json");
const DATHOST_API = "https://dathost.com/api/0.1";

async function readDathostAccount() {
  try {
    const parsed = JSON.parse(await fs.readFile(DATHOST_FILE, "utf-8"));
    return parsed?.email && parsed?.encryptedPassword ? parsed : null;
  } catch {
    return null;
  }
}

function assertDathostServerId(id) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error(tm("Servidor de DatHost no válido."));
  return id;
}

async function dathostRequest(method, apiPath, { email, password, ownerEmail, body } = {}) {
  let creds = email && password ? { email, password, ownerEmail: ownerEmail || null } : null;
  if (!creds) {
    const account = await readDathostAccount();
    if (!account) throw new Error(tm("No hay ninguna cuenta de DatHost conectada."));
    creds = { email: account.email, password: decryptPassword(account.encryptedPassword), ownerEmail: account.ownerEmail || null };
  }
  const headers = { Authorization: `Basic ${Buffer.from(`${creds.email}:${creds.password}`).toString("base64")}` };
  if (creds.ownerEmail) headers["Account-Email"] = creds.ownerEmail;
  let res;
  try {
    res = await fetch(`${DATHOST_API}${apiPath}`, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    throw new Error(tm("No se pudo conectar con DatHost: {message}", { message: e.message }));
  }
  if (res.status === 401) throw new Error(tm("DatHost no acepta el email o la contraseña."));
  if (res.status === 403) {
    throw new Error(
      creds.ownerEmail
        ? tm("DatHost no deja a {email} usar la cuenta {owner}: invítala en Acceso compartido de esa cuenta.", { email: creds.email, owner: creds.ownerEmail })
        : tm("DatHost no acepta el email o la contraseña.")
    );
  }
  if (res.status === 404) throw new Error(tm("Ese servidor ya no existe en DatHost."));
  if (res.status === 409) throw new Error(tm("DatHost aún está aplicando un cambio en el servidor. Prueba en un momento."));
  if (res.status === 400) throw new Error(tm("DatHost no deja encenderlo: revisa la suscripción del servidor."));
  if (res.status === 503) throw new Error(tm("DatHost está en mantenimiento o sin máquinas libres ahora mismo."));
  if (res.status === 507) throw new Error(tm("El servidor ha llegado a su límite de almacenamiento en DatHost."));
  if (!res.ok) throw new Error(tm("DatHost respondió con un error ({status}).", { status: res.status }));
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    // Not JSON (the console backlog isn't documented as either): the text itself.
    return text;
  }
}

/** What the renderer gets of a DatHost server: status only, nothing account-related. */
function dathostServerView(s) {
  return {
    id: String(s.id),
    name: String(s.name ?? ""),
    game: String(s.game ?? ""),
    on: !!s.on,
    booting: !!s.booting,
    playersOnline: Number(s.players_online ?? 0),
    address: s.custom_domain || s.ip || s.raw_ip || "",
    port: Number(s.ports?.game ?? 0) || null,
    error: s.server_error ? String(s.server_error) : null,
    maintenance: !!s.ongoing_maintenance,
    diskUsageBytes: Number(s.disk_usage_bytes ?? 0) || null,
    maxDiskGb: Number(s.max_disk_usage_gb ?? 0) || null,
  };
}

/** DatHost's graph points ({timestamp, value}); the timestamp's unit isn't
 *  documented, so seconds are told apart from milliseconds by size. */
function dathostGraph(points) {
  if (!Array.isArray(points)) return [];
  return points
    .map((p) => {
      const ts = Number(p?.timestamp);
      return { t: ts < 1e12 ? ts * 1000 : ts, v: Number(p?.value ?? 0) };
    })
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v))
    .sort((a, b) => a.t - b.t);
}

/** The console backlog as lines, whatever shape DatHost sends it in. */
function dathostConsoleLines(raw) {
  let lines;
  if (typeof raw === "string") lines = raw.split(/\r?\n/);
  else if (Array.isArray(raw)) lines = raw;
  else if (raw && Array.isArray(raw.lines)) lines = raw.lines;
  else if (raw && typeof raw.lines === "string") lines = raw.lines.split(/\r?\n/);
  else lines = [];
  return lines.map((l) => (typeof l === "string" ? l : typeof l?.line === "string" ? l.line : JSON.stringify(l))).filter((l, i, a) => l !== "" || i < a.length - 1);
}

ipcMain.handle("dathost:get-account", async () => {
  const account = await readDathostAccount();
  return account ? { email: account.email, ownerEmail: account.ownerEmail || null } : null;
});

ipcMain.handle("dathost:set-account", async (_, { email, password, ownerEmail }) => {
  email = String(email || "").trim();
  password = String(password || "");
  ownerEmail = String(ownerEmail || "").trim() || null;
  if (ownerEmail && ownerEmail.toLowerCase() === email.toLowerCase()) ownerEmail = null;
  if (!email || !password) throw new Error(tm("Escribe el email y la contraseña de DatHost."));
  // Only saved once DatHost has accepted them — and, with shared access, once the
  // invited account can really see the main one's servers.
  await dathostRequest("GET", ownerEmail ? "/game-servers" : "/account", { email, password, ownerEmail });
  await fs.writeFile(DATHOST_FILE, JSON.stringify({ email, ownerEmail, encryptedPassword: encryptPassword(password) }));
  return { email, ownerEmail };
});

ipcMain.handle("dathost:clear-account", async () => {
  await fs.unlink(DATHOST_FILE).catch(() => {});
  const servers = await readServers();
  if (servers.some((s) => s.dathostServerId)) {
    await writeServers(servers.map(({ dathostServerId, ...rest }) => rest));
  }
  return { success: true };
});

ipcMain.handle("dathost:list-servers", async () => {
  const list = await dathostRequest("GET", "/game-servers");
  return Array.isArray(list) ? list.map(dathostServerView) : [];
});

ipcMain.handle("dathost:server-status", async (_, { serverId }) => {
  const id = assertDathostServerId(serverId);
  // The single-item GET is the one that refreshes `booting`.
  const server = dathostServerView(await dathostRequest("GET", `/game-servers/${encodeURIComponent(id)}`));
  let players = [];
  if (server.on && server.playersOnline > 0) {
    const metrics = await dathostRequest("GET", `/game-servers/${encodeURIComponent(id)}/metrics`).catch(() => null);
    players = Array.isArray(metrics?.players_online) ? metrics.players_online.map((p) => String(p?.name ?? "")).filter(Boolean) : [];
  }
  return { ...server, players };
});

ipcMain.handle("dathost:power", async (_, { serverId, action }) => {
  const id = assertDathostServerId(serverId);
  // DatHost's "start" reboots a server that is already on.
  if (action !== "start" && action !== "stop" && action !== "restart") throw new Error(tm("Acción no válida."));
  await dathostRequest("POST", `/game-servers/${encodeURIComponent(id)}/${action === "stop" ? "stop" : "start"}`);
  return { success: true };
});

ipcMain.handle("dathost:console-read", async (_, { serverId, maxLines }) => {
  const id = assertDathostServerId(serverId);
  const n = Math.min(Math.max(Number(maxLines) || 500, 1), 5000);
  return { lines: dathostConsoleLines(await dathostRequest("GET", `/game-servers/${encodeURIComponent(id)}/console?max_lines=${n}`)) };
});

ipcMain.handle("dathost:console-send", async (_, { serverId, line }) => {
  const id = assertDathostServerId(serverId);
  line = String(line ?? "").replace(/^\//, "").trim();
  if (!line) throw new Error(tm("Escribe un comando."));
  if (line.length > 1000 || /[\r\n]/.test(line)) throw new Error(tm("Ese comando no es válido."));
  const body = new FormData();
  body.append("line", line);
  await dathostRequest("POST", `/game-servers/${encodeURIComponent(id)}/console`, { body });
  return { success: true };
});

ipcMain.handle("dathost:metrics", async (_, { serverId }) => {
  const id = assertDathostServerId(serverId);
  const m = await dathostRequest("GET", `/game-servers/${encodeURIComponent(id)}/metrics`);
  return {
    memory: dathostGraph(m?.memory_usage_bytes_graph),
    players: dathostGraph(m?.players_online_graph),
  };
});

ipcMain.handle("servers:set-dathost", async (_, { id, dathostServerId }) => {
  const servers = await readServers();
  const idx = servers.findIndex((s) => s.id === id);
  if (idx === -1) throw new Error(tm("Servidor no encontrado."));
  if (dathostServerId) servers[idx] = { ...servers[idx], dathostServerId: assertDathostServerId(dathostServerId) };
  else {
    const { dathostServerId: _old, ...rest } = servers[idx];
    servers[idx] = rest;
  }
  await writeServers(servers);
  return redactServer(servers[idx]);
});

ipcMain.handle("servers:list", async () => (await readServers()).map(redactServer));

ipcMain.handle("servers:add", async (_, { name, protocol, host, port, username, password, rootPath }) => {
  const servers = await readServers();
  const entry = {
    id: crypto.randomBytes(6).toString("hex"),
    name,
    protocol,
    host,
    port: Number(port),
    username,
    rootPath: rootPath || "/",
    encryptedPassword: password ? encryptPassword(password) : null,
  };
  servers.push(entry);
  await writeServers(servers);
  return redactServer(entry);
});

ipcMain.handle("servers:update", async (_, { id, name, protocol, host, port, username, password, rootPath }) => {
  const servers = await readServers();
  const idx = servers.findIndex((s) => s.id === id);
  if (idx === -1) throw new Error(tm("Servidor no encontrado."));
  const existing = servers[idx];
  servers[idx] = {
    ...existing,
    name,
    protocol,
    host,
    port: Number(port),
    username,
    rootPath: rootPath || "/",
    // Only re-encrypt if a new password was actually typed — an empty field
    // when editing means "keep the one already saved".
    encryptedPassword: password ? encryptPassword(password) : existing.encryptedPassword,
  };
  await writeServers(servers);
  // A stale connection under the old credentials/host must not linger.
  await disconnectServerConnection(id);
  return redactServer(servers[idx]);
});

ipcMain.handle("servers:delete", async (_, { id }) => {
  await disconnectServerConnection(id);
  const servers = await readServers();
  await writeServers(servers.filter((s) => s.id !== id));
  return { success: true };
});

ipcMain.handle("servers:connect", async (_, { id }) => {
  const server = await findServerOrThrow(id);
  if (!server.encryptedPassword) throw new Error(tm("Este servidor no tiene contraseña guardada."));
  const password = decryptPassword(server.encryptedPassword);
  await disconnectServerConnection(id); // clean reconnect, never two live sockets for one id

  try {
    if (server.protocol === "sftp") {
      const client = new SftpClient();
      await client.connect({ host: server.host, port: server.port, username: server.username, password, readyTimeout: 15000 });
      liveServerConnections.set(id, { protocol: "sftp", client });
    } else {
      const client = new ftp.Client(15000);
      await client.access({ host: server.host, port: server.port, user: server.username, password, secure: false });
      liveServerConnections.set(id, { protocol: "ftp", client });
    }
    return { success: true };
  } catch (e) {
    throw new Error(tm("No se pudo conectar: {message}", { message: e.message }));
  }
});

ipcMain.handle("servers:disconnect", async (_, { id }) => {
  await disconnectServerConnection(id);
  return { success: true };
});

function sortServerEntries(a, b) {
  if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
  return a.name.localeCompare(b.name);
}

ipcMain.handle("servers:list-directory", async (_, { id, remotePath }) => {
  const conn = getLiveConnection(id);
  const list = await conn.client.list(remotePath);
  const mapped =
    conn.protocol === "sftp"
      ? list.map((e) => ({ name: e.name, type: e.type === "-" ? "file" : "dir", size: e.size, modifiedAt: e.modifyTime ?? null }))
      : list.map((e) => ({ name: e.name, type: e.isDirectory ? "dir" : "file", size: e.size, modifiedAt: e.modifiedAt ? e.modifiedAt.getTime() : null }));
  return mapped.sort(sortServerEntries);
});

ipcMain.handle("servers:download-file", async (_, { id, remotePath }) => {
  const conn = getLiveConnection(id);
  const result = await dialog.showSaveDialog(mainWindow, { defaultPath: path.basename(remotePath) });
  if (result.canceled || !result.filePath) return { canceled: true };
  if (conn.protocol === "sftp") await conn.client.fastGet(remotePath, result.filePath);
  else await conn.client.downloadTo(result.filePath, remotePath);
  return { canceled: false, path: result.filePath };
});

ipcMain.handle("servers:upload-file", async (_, { id, remoteDir }) => {
  const conn = getLiveConnection(id);
  const result = await dialog.showOpenDialog(mainWindow, { properties: ["openFile"] });
  if (result.canceled || result.filePaths.length === 0) return { canceled: true };
  const localPath = result.filePaths[0];
  const remotePath = `${remoteDir.replace(/\/+$/, "")}/${path.basename(localPath)}`;
  if (conn.protocol === "sftp") await conn.client.fastPut(localPath, remotePath);
  else await conn.client.uploadFrom(localPath, remotePath);
  return { canceled: false, name: path.basename(localPath) };
});

// Small text files (server.properties, plugin/mod configs) — read/write as a
// plain string in memory, no local temp file or save dialog, for the in-app
// editor. Not meant for large files; the toolbar's Descargar/Subir handle those.
ipcMain.handle("servers:read-text-file", async (_, { id, remotePath }) => {
  const conn = getLiveConnection(id);
  if (conn.protocol === "sftp") {
    const buf = await conn.client.get(remotePath);
    return buf.toString("utf-8");
  }
  const chunks = [];
  const sink = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(chunk);
      cb();
    },
  });
  await conn.client.downloadTo(sink, remotePath);
  return Buffer.concat(chunks).toString("utf-8");
});

ipcMain.handle("servers:write-text-file", async (_, { id, remotePath, content }) => {
  const conn = getLiveConnection(id);
  const buf = Buffer.from(content, "utf-8");
  if (conn.protocol === "sftp") await conn.client.put(buf, remotePath);
  else await conn.client.uploadFrom(Readable.from(buf), remotePath);
  return { success: true };
});

ipcMain.handle("servers:delete-file", async (_, { id, remotePath }) => {
  const conn = getLiveConnection(id);
  if (conn.protocol === "sftp") await conn.client.delete(remotePath);
  else await conn.client.remove(remotePath);
  return { success: true };
});

ipcMain.handle("servers:delete-directory", async (_, { id, remotePath }) => {
  const conn = getLiveConnection(id);
  if (conn.protocol === "sftp") await conn.client.rmdir(remotePath, true);
  else await conn.client.removeDir(remotePath);
  return { success: true };
});

ipcMain.handle("servers:create-directory", async (_, { id, remotePath }) => {
  const conn = getLiveConnection(id);
  if (conn.protocol === "sftp") await conn.client.mkdir(remotePath, true);
  else await conn.client.ensureDir(remotePath);
  return { success: true };
});

// Puts a mod jar (Modrinth / the group's library) straight on the server: downloaded
// here, checked against its sha1, then uploaded — the renderer never touches the bytes.
// `replacePath` (the older build of the same mod, in the same folder) is removed after.
ipcMain.handle("servers:install-from-url", async (_, { id, remoteDir, fileName, url, sha1, replacePath }) => {
  const conn = getLiveConnection(id);
  if (typeof url !== "string" || !/^https:\/\//i.test(url)) throw new Error(tm("Dirección de descarga no válida."));
  const name = String(fileName || "");
  if (!/^[^/\\:*?"<>|]{1,200}\.jar$/i.test(name) || name.includes("..")) throw new Error(tm("Nombre de archivo no válido."));
  const dir = String(remoteDir || "").replace(/\/+$/, "") || "/";
  const remotePath = `${dir === "/" ? "" : dir}/${name}`;
  const tmpPath = path.join(app.getPath("temp"), `alaunchi-server-${process.pid}-${Date.now().toString(36)}.jar`);
  try {
    await downloadFile(url, tmpPath, null);
    if (sha1) {
      const actual = await hashFileSha1(tmpPath);
      if (actual !== String(sha1).toLowerCase()) throw new Error(tm("El archivo descargado no coincide con su hash."));
    }
    if (conn.protocol === "sftp") {
      await conn.client.mkdir(dir, true);
      await conn.client.fastPut(tmpPath, remotePath);
    } else {
      await conn.client.ensureDir(dir);
      await conn.client.cd("/");
      await conn.client.uploadFrom(tmpPath, remotePath);
    }
    if (replacePath && replacePath !== remotePath && path.posix.dirname(String(replacePath)) === (dir === "/" ? "/" : dir)) {
      if (conn.protocol === "sftp") await conn.client.delete(replacePath).catch(() => {});
      else await conn.client.remove(replacePath).catch(() => {});
    }
  } finally {
    await fs.unlink(tmpPath).catch(() => {});
  }
  return { success: true };
});

ipcMain.handle("servers:rename", async (_, { id, fromPath, toPath }) => {
  const conn = getLiveConnection(id);
  await conn.client.rename(fromPath, toPath);
  return { success: true };
});
