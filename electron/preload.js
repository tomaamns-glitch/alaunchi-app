const { contextBridge, ipcRenderer } = require("electron");

// The app's language, read synchronously so the renderer knows it before its
// first paint (src/i18n). "es" if main can't answer.
let appLanguage = "es";
try {
  const lang = ipcRenderer.sendSync("i18n:get-language-sync");
  if (lang === "es" || lang === "en" || lang === "ja") appLanguage = lang;
} catch {}

contextBridge.exposeInMainWorld("electronAPI", {
  // Window controls
  minimize: () => ipcRenderer.send("window-minimize"),
  maximize: () => ipcRenderer.send("window-maximize"),
  close: () => ipcRenderer.send("window-close"),
  isMaximized: () => ipcRenderer.invoke("window:is-maximized"),
  focusWindow: () => ipcRenderer.send("app:focus-window"),
  getAppUpdateState: () => ipcRenderer.invoke("app:get-update-state"),
  installAppUpdate: () => ipcRenderer.invoke("app:install-update"),
  onAppUpdateReady: (callback) => {
    const handler = (_, info) => callback(info);
    ipcRenderer.on("app-update-ready", handler);
    return () => ipcRenderer.removeListener("app-update-ready", handler);
  },
  onMaximizedChange: (callback) => {
    const handler = (_, maximized) => callback(maximized);
    ipcRenderer.on("window-maximized-change", handler);
    return () => ipcRenderer.removeListener("window-maximized-change", handler);
  },

  // Minecraft operations
  getInstalledModpacks: () => ipcRenderer.invoke("mc:get-installed-modpacks"),
  installModpack: (args) => ipcRenderer.invoke("mc:install-modpack", args),
  syncModpack: (args) => ipcRenderer.invoke("mc:sync-modpack", args),
  updateModpack: (args) => ipcRenderer.invoke("mc:update-modpack", args),
  installSnapshot: (args) => ipcRenderer.invoke("mc:install-snapshot", args),
  listInstanceFiles: (args) => ipcRenderer.invoke("mc:list-instance-files", args),
  curseForgeFingerprints: (args) => ipcRenderer.invoke("curseforge:fingerprints", args),
  curseForgeFingerprintObjects: (args) => ipcRenderer.invoke("curseforge:fingerprint-objects", args),
  deleteInstanceFile: (args) => ipcRenderer.invoke("mc:delete-instance-file", args),
  renameInstanceFile: (args) => ipcRenderer.invoke("mc:rename-instance-file", args),
  setModEnabled: (args) => ipcRenderer.invoke("mc:set-mod-enabled", args),
  // Diagnóstico de crasheos (electron/crash-diagnosis.js)
  diagnoseCrash: (args) => ipcRenderer.invoke("crash:diagnose", args),
  applyCrashFix: (args) => ipcRenderer.invoke("crash:apply-fix", args),
  getDeclaredModDeps: (args) => ipcRenderer.invoke("mods:declared-deps", args),
  getModJarIds: (args) => ipcRenderer.invoke("mods:jar-ids", args),
  translateGoogle: (args) => ipcRenderer.invoke("translate:google", args),
  onCrashDiagnoseProgress: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on("crash:diagnose-progress", handler);
    return () => ipcRenderer.removeListener("crash:diagnose-progress", handler);
  },
  onInstanceCrashed: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on("instance:crashed", handler);
    return () => ipcRenderer.removeListener("instance:crashed", handler);
  },
  updateInstanceFile: (args) => ipcRenderer.invoke("mc:update-instance-file", args),
  downloadInstanceFile: (args) => ipcRenderer.invoke("mc:download-instance-file", args),
  readInstanceFile: (args) => ipcRenderer.invoke("mc:read-instance-file", args),
  fetchContentBytes: (args) => ipcRenderer.invoke("content:fetch-bytes", args),
  classifyDroppedFile: (args) => ipcRenderer.invoke("mc:classify-dropped-file", args),
  writeInstanceFile: (args) => ipcRenderer.invoke("mc:write-instance-file", args),
  listSchematics: (args) => ipcRenderer.invoke("mc:list-schematics", args),
  getSchematicAssets: (args) => ipcRenderer.invoke("mc:get-schematic-assets", args),
  getSchematicModAssets: (args) => ipcRenderer.invoke("mc:get-schematic-mod-assets", args),
  searchSchematicsOnline: (args) => ipcRenderer.invoke("mc:search-schematics-online", args),
  getSchematicPost: (args) => ipcRenderer.invoke("mc:get-schematic-post", args),
  getSchematicFiles: (args) => ipcRenderer.invoke("mc:get-schematic-files", args),
  getCherryPetalFrames: () => ipcRenderer.invoke("mc:get-cherry-petal-frames"),
  getElytraTexture: () => ipcRenderer.invoke("mc:get-elytra-texture"),
  getParticleFrames: (particleId) => ipcRenderer.invoke("mc:get-particle-frames", { particleId }),
  // DEV ONLY — handlers only exist under `electron:dev` (see main.js).
  devPackList: (kind) => ipcRenderer.invoke("dev:pack-list", { kind }),
  devPackGet: (kind, name) => ipcRenderer.invoke("dev:pack-get", { kind, name }),
  getLoaderIcons: () => ipcRenderer.invoke("mc:get-loader-icons"),
  launchMinecraft: (args) => ipcRenderer.invoke("mc:launch", args),
  getInstanceRunState: () => ipcRenderer.invoke("instances:get-run-state"),
  stopInstance: (args) => ipcRenderer.invoke("instances:stop", args),
  addServerToInstance: (args) => ipcRenderer.invoke("instances:add-server", args),
  pingServer: (args) => ipcRenderer.invoke("mc:ping-server", args),
  onInstanceRunState: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on("instances:run-state", handler);
    return () => ipcRenderer.removeListener("instances:run-state", handler);
  },
  checkJava: () => ipcRenderer.invoke("mc:check-java"),
  installJava: () => ipcRenderer.invoke("mc:install-java"),

  // Custom (locally-created) instances
  createInstance: (args) => ipcRenderer.invoke("instances:create", args),
  duplicateInstance: (args) => ipcRenderer.invoke("instances:duplicate", args),
  updateInstanceSettings: (args) => ipcRenderer.invoke("instances:update-settings", args),
  scanCurseForge: () => ipcRenderer.invoke("curseforge:scan"),
  chooseCurseForgeFolder: () => ipcRenderer.invoke("curseforge:choose-folder"),
  importCurseForgeInstance: (args) => ipcRenderer.invoke("curseforge:import", args),
  installModrinthModpack: (args) => ipcRenderer.invoke("modrinth:install-modpack", args),
  readCurseForgeModpack: (args) => ipcRenderer.invoke("curseforge:read-modpack", args),
  locateCurseForgeFiles: (args) => ipcRenderer.invoke("curseforge:locate-files", args),
  discardCurseForgeModpack: (args) => ipcRenderer.invoke("curseforge:discard-modpack", args),
  installCurseForgeModpack: (args) => ipcRenderer.invoke("curseforge:install-modpack", args),
  changeModrinthModpackVersion: (args) => ipcRenderer.invoke("modrinth:change-modpack-version", args),
  onModrinthInstallProgress: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on("modrinth:install-progress", handler);
    return () => ipcRenderer.removeListener("modrinth:install-progress", handler);
  },
  onCurseForgeImportProgress: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on("curseforge:import-progress", handler);
    return () => ipcRenderer.removeListener("curseforge:import-progress", handler);
  },
  deleteInstance: (args) => ipcRenderer.invoke("instances:delete", args),
  deleteOnlineInstanceFiles: (args) => ipcRenderer.invoke("instances:delete-online", args),
  listMinecraftVersions: () => ipcRenderer.invoke("versions:list-minecraft"),
  listForgeVersions: (args) => ipcRenderer.invoke("versions:list-forge", args),
  listNeoforgeVersions: (args) => ipcRenderer.invoke("versions:list-neoforge", args),
  listFabricVersions: (args) => ipcRenderer.invoke("versions:list-fabric", args),

  // Microsoft Auth (Device Code Flow + Silent Refresh)
  startDeviceCodeAuth: (args) => ipcRenderer.invoke("ms:device-code-auth", args),
  pollToken: (args) => ipcRenderer.invoke("ms:poll-token", args),
  refreshMsToken: (args) => ipcRenderer.invoke("ms:refresh-token", args),
  xboxAuth: (args) => ipcRenderer.invoke("ms:xbox-auth", args),
  xstsAuth: (args) => ipcRenderer.invoke("ms:xsts-auth", args),
  minecraftAuth: (args) => ipcRenderer.invoke("ms:mc-auth", args),
  getMinecraftProfile: (args) => ipcRenderer.invoke("ms:mc-profile", args),

  // Skin manager
  getSkinProfile: (args) => ipcRenderer.invoke("mc:get-skin-profile", args),
  mcSessionJoin: (args) => ipcRenderer.invoke("mc:session-join", args),
  changeSkin: (args) => ipcRenderer.invoke("mc:change-skin", args),
  setCape: (args) => ipcRenderer.invoke("mc:set-cape", args),
  skinLibraryList: () => ipcRenderer.invoke("mc:skin-library-list"),
  skinLibrarySave: (args) => ipcRenderer.invoke("mc:skin-library-save", args),
  skinLibraryDelete: (args) => ipcRenderer.invoke("mc:skin-library-delete", args),
  fetchTextureB64: (args) => ipcRenderer.invoke("mc:fetch-texture-b64", args),
  getSkinUrlForUuid: (args) => ipcRenderer.invoke("mc:get-skin-url", args),
  getPlayerSkin: (args) => ipcRenderer.invoke("mc:get-player-skin", args),
  getUuidForUsername: (args) => ipcRenderer.invoke("mc:get-uuid-for-username", args),

  // File system / settings
  openInstanceFolder: (args) => ipcRenderer.invoke("mc:open-instance-folder", args),
  purgeXrayFiles: (args) => ipcRenderer.invoke("mc:purge-xray-files", args),
  setContentLocks: (args) => ipcRenderer.invoke("mc:set-content-locks", args),
  onContentLockPurged: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on("content-lock:purged", handler);
    return () => ipcRenderer.removeListener("content-lock:purged", handler);
  },
  listEmotes: (args) => ipcRenderer.invoke("mc:list-emotes", args),
  listScreenshots: (args) => ipcRenderer.invoke("mc:list-screenshots", args),
  showInstanceFile: (args) => ipcRenderer.invoke("mc:show-instance-file", args),
  libraryListContent: () => ipcRenderer.invoke("library:list-content"),
  libraryAddContent: (args) => ipcRenderer.invoke("library:add-content", args),
  libraryRemoveContent: (args) => ipcRenderer.invoke("library:remove-content", args),
  libraryInstallContent: (args) => ipcRenderer.invoke("library:install-content", args),
  galleryList: () => ipcRenderer.invoke("gallery:list"),
  galleryAdd: (args) => ipcRenderer.invoke("gallery:add", args),
  galleryRead: (args) => ipcRenderer.invoke("gallery:read", args),
  galleryRemove: (args) => ipcRenderer.invoke("gallery:remove", args),
  galleryShowFile: (args) => ipcRenderer.invoke("gallery:show-file", args),
  // Language (settings.json `language`): fixed for the life of the page;
  // setLanguage saves it, and the renderer then reloads (src/i18n setLanguage).
  language: appLanguage,
  setLanguage: (lang) => ipcRenderer.invoke("i18n:set-language", lang),
  readSettings: () => ipcRenderer.invoke("fs:read-settings"),
  writeSettings: (settings) => ipcRenderer.invoke("fs:write-settings", settings),
  readAuth: () => ipcRenderer.invoke("fs:read-auth"),
  writeAuth: (auth) => ipcRenderer.invoke("fs:write-auth", auth),
  clearAuth: () => ipcRenderer.invoke("fs:clear-auth"),
  readSecrets: () => ipcRenderer.invoke("secrets:read"),
  writeSecrets: (secrets) => ipcRenderer.invoke("secrets:write", secrets),
  getDataDir: () => ipcRenderer.invoke("fs:get-data-dir"),
  chooseDataDir: () => ipcRenderer.invoke("fs:choose-data-dir"),
  openDataDir: () => ipcRenderer.invoke("fs:open-data-dir"),

  // GitHub
  fetchModpacks: (args) => ipcRenderer.invoke("github:fetch-modpacks", args),
  createRelease: (args) => ipcRenderer.invoke("github:create-release", args),

  // App info / error reporting
  getAppVersion: () => ipcRenderer.invoke("app:get-version"),
  // Startup finished (session + Firebase): main closes the splash and shows the window.
  notifyAppReady: () => ipcRenderer.send("app:ready"),
  getAppIconDataUrl: () => ipcRenderer.invoke("app:get-icon-data-url"),
  onAppError: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on("app:error", handler);
    return () => ipcRenderer.removeListener("app:error", handler);
  },
  onUpdateInstalled: (callback) => {
    const handler = () => callback();
    ipcRenderer.on("app:update-installed", handler);
    return () => ipcRenderer.removeListener("app:update-installed", handler);
  },
  onClosedToTray: (callback) => {
    const handler = () => callback();
    ipcRenderer.on("app:closed-to-tray", handler);
    return () => ipcRenderer.removeListener("app:closed-to-tray", handler);
  },

  // Events from main process
  onInstallProgress: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on("install-progress", handler);
    return () => ipcRenderer.removeListener("install-progress", handler);
  },
  onLaunchStatus: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on("launch-status", handler);
    return () => ipcRenderer.removeListener("launch-status", handler);
  },
  onJavaInstallProgress: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on("java-install-progress", handler);
    return () => ipcRenderer.removeListener("java-install-progress", handler);
  },
  onPlaytimeSessionEnded: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on("playtime:session-ended", handler);
    return () => ipcRenderer.removeListener("playtime:session-ended", handler);
  },
  onSchematicAssetsProgress: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on("schematic-assets-progress", handler);
    return () => ipcRenderer.removeListener("schematic-assets-progress", handler);
  },

  // Servers (FTP/SFTP) — remote Minecraft server file management
  listServers: () => ipcRenderer.invoke("servers:list"),
  addServer: (args) => ipcRenderer.invoke("servers:add", args),
  updateServer: (args) => ipcRenderer.invoke("servers:update", args),
  deleteServer: (args) => ipcRenderer.invoke("servers:delete", args),
  connectServer: (args) => ipcRenderer.invoke("servers:connect", args),
  disconnectServer: (args) => ipcRenderer.invoke("servers:disconnect", args),
  listServerDirectory: (args) => ipcRenderer.invoke("servers:list-directory", args),
  downloadServerFile: (args) => ipcRenderer.invoke("servers:download-file", args),
  uploadServerFile: (args) => ipcRenderer.invoke("servers:upload-file", args),
  installServerModFromUrl: (args) => ipcRenderer.invoke("servers:install-from-url", args),
  readServerTextFile: (args) => ipcRenderer.invoke("servers:read-text-file", args),
  writeServerTextFile: (args) => ipcRenderer.invoke("servers:write-text-file", args),
  deleteServerFile: (args) => ipcRenderer.invoke("servers:delete-file", args),
  deleteServerDirectory: (args) => ipcRenderer.invoke("servers:delete-directory", args),
  createServerDirectory: (args) => ipcRenderer.invoke("servers:create-directory", args),
  renameServerPath: (args) => ipcRenderer.invoke("servers:rename", args),
  setServerDathost: (args) => ipcRenderer.invoke("servers:set-dathost", args),
  dathostGetAccount: () => ipcRenderer.invoke("dathost:get-account"),
  dathostSetAccount: (args) => ipcRenderer.invoke("dathost:set-account", args),
  dathostClearAccount: () => ipcRenderer.invoke("dathost:clear-account"),
  dathostListServers: () => ipcRenderer.invoke("dathost:list-servers"),
  dathostServerStatus: (args) => ipcRenderer.invoke("dathost:server-status", args),
  dathostPower: (args) => ipcRenderer.invoke("dathost:power", args),
  dathostConsoleRead: (args) => ipcRenderer.invoke("dathost:console-read", args),
  dathostConsoleSend: (args) => ipcRenderer.invoke("dathost:console-send", args),
  dathostMetrics: (args) => ipcRenderer.invoke("dathost:metrics", args),

  // In-game overlay (overlay.html) + its settings
  getOverlayState: () => ipcRenderer.invoke("overlay:get-state"),
  onOverlayState: (callback) => {
    const handler = (_, state) => callback(state);
    ipcRenderer.on("overlay:state", handler);
    return () => ipcRenderer.removeListener("overlay:state", handler);
  },
  closeOverlay: () => ipcRenderer.send("overlay:close"),
  openOverlayPanel: () => ipcRenderer.send("overlay:open-panel"),
  requestOverlayFocus: () => ipcRenderer.send("overlay:request-focus"),
  overlayNotify: (payload) => ipcRenderer.send("overlay:notify", payload),
  checkOverlayShortcut: (accelerator) => ipcRenderer.invoke("overlay:check-shortcut", accelerator),
});
