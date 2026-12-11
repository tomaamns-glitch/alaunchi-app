import { resolveModrinthFiles } from "./modrinth";
import { CfNotDistributableError, resolveCurseForgeFiles } from "./curseforge";
import { cfFingerprint, isCfCheckable } from "@/lib/cf-fingerprint";
import { curseForgeFingerprintObjects } from "./electron";

import { t } from "@/i18n";
export interface Modpack {
  id: string;
  name: string;
  description: string;
  minecraftVersion: string;
  loaderType: "forge" | "fabric" | "neoforge" | "vanilla";
  version: string;
  /** Small square logo/icon — catalog thumbnails, the detail page's icon badge. */
  imageUrl: string;
  /** Wide cover image — the home screen banner and the detail page's hero strip. */
  bannerUrl: string;
  installed: boolean;
  installedVersion?: string;
  updateAvailable: boolean;
  fileCount: number;
  totalSizeMb: number;
  /** When on, clients filter/delete anything with "xray" in the filename for this pack. */
  antiXray?: boolean;
  /** "Bloqueo de contenido": players can't add mods/shaders/resource packs, and
   *  anything not shipped by the modpack is deleted from those folders. */
  lockContent?: boolean;
  /** Repo this online instance was read from ("https://github.com/owner/repo").
   *  Set by fetchModpacks — every install/update/changelog call must go to THIS
   *  repo (see lib/sources.ts), there's no global catalog anymore. */
  repoUrl?: string;
  /** Absent/"github" = published catalog pack. "custom" = created locally in the Hub, never touches GitHub. */
  source?: "github" | "custom";
  /** Only set for source === "custom" — the resolved Forge/NeoForge/Fabric build, e.g. "47.4.0". */
  loaderVersion?: string;
  /** Only set for source === "custom" — epoch ms from alaunchi-meta.json, for "recientes" sorting. */
  installedAt?: number;
  /** Only set for source === "custom" — total time played on this PC (meta.totalPlaytimeMs). */
  totalPlaytimeMs?: number;
  /** Set on a "past" online instance (lib/online-history.ts) — why it's out of
   *  the network. Such a pack has no repoUrl: no updates, no instance chat/presence. */
  outOfNetwork?: OfflineReason;
  /** Only for source === "custom": a duplicate nobody has renamed or re-imaged
   *  yet (the Hub tile shows a ↺ badge). */
  isCopy?: boolean;
  /** Only for source === "custom": installed from Modrinth or imported from
   *  CurseForge (the instance page gives its logo a card of its own). */
  isDownloaded?: boolean;
  /** Only for source === "custom": the Modrinth project it was installed from
   *  (the instance page shows that project's text and images in "Resumen"). */
  modrinthProjectId?: string;
  /** The version of that project it's on. */
  modrinthVersionId?: string;
  modrinthVersionNumber?: string;
}

/** Why an online instance became "past": you left it, its creator removed
 *  your access, or its creator deleted it. */
export type OfflineReason = "left" | "kicked" | "deleted";

export interface NewModpackData {
  id: string;
  name: string;
  description: string;
  minecraftVersion: string;
  loaderType: "forge" | "fabric" | "neoforge" | "vanilla";
  version: string;
  imageUrl: string;
  bannerUrl: string;
  antiXray?: boolean;
}

export interface SnapshotEntry {
  path: string;
  hash: string;
  size: number;
  /** SHA-1 of the file, used to look it up on Modrinth (their API only indexes sha1/sha512). */
  sha1?: string;
  /** false = the user can delete it from their instance. Absent/true = mandatory. */
  required?: boolean;
  /** Third-party file (Modrinth has one with this exact sha1): it isn't in the
   *  objects release, players download it from Modrinth's CDN (always
   *  https://cdn.modrinth.com/…; `hash` is still checked). Absent = our own
   *  object in the release, as before. */
  source?:
    | { type: "modrinth"; projectId: string; versionId: string; url: string }
    /** CurseForge file whose author allows third-party distribution: from its CDN
     *  (edge/mediafilez.forgecdn.net). One that doesn't allow it is never published. */
    | { type: "curseforge"; modId: number; fileId: number; url: string };
  /** CurseForge fingerprint (lib/cf-fingerprint.ts) of .jar/.zip files, kept in the
   *  manifest so later publishes can re-check carried-forward entries without their bytes. */
  cfFingerprint?: number;
}

export interface ChangelogEntry {
  version: string;
  publishedAt: string;
  changelog: string;
  /** Short headline shown in the update announcement and the history list —
   *  absent on entries published before this field existed. */
  title?: string;
}

export interface OptionalGroupOption {
  id: string;
  name: string;
  /** Optional files installed when this option is the one picked. */
  paths: string[];
}

export interface OptionalGroup {
  id: string;
  name: string;
  description: string;
  /** Paths of optional files (required === false) that belong to this group.
   *  For a selectable group, the union of its options' paths. */
  paths: string[];
  /** Present = "seleccionable": the player must pick exactly one option (e.g.
   *  MAPA → Xaero's minimap+worldmap OR JourneyMap) — never all of them, not
   *  even with "experiencia completa". */
  options?: OptionalGroupOption[];
}

export interface SnapshotManifest {
  schemaVersion: 2;
  version: string;
  publishedAt: string;
  objectsTag: string;
  files: SnapshotEntry[];
  changelog?: string;
  /** Headline for the current version's changelog — shown in the update
   *  announcement and as the row label in the history list. */
  changelogTitle?: string;
  /** Every past publish's own changelog, oldest first — skips publishes that left
   *  the changelog blank. Powers the "Novedades" panel. */
  changelogHistory?: ChangelogEntry[];
  /** Groupings of optional content (name/description + which files). Grouped
   *  files only install if the player picks the group on first install
   *  (components/optional-groups-dialog.tsx); ungrouped optional files install
   *  as always. The choice is kept per instance by mc:install-snapshot. */
  optionalGroups?: OptionalGroup[];
}

export interface ParsedRepo {
  owner: string;
  repo: string;
}

export function parseRepo(repoUrl: string): ParsedRepo | null {
  if (!repoUrl) return null;
  const ghMatch = repoUrl.match(/github\.com\/([^/]+)\/([^/?#]+)/);
  if (ghMatch) return { owner: ghMatch[1], repo: ghMatch[2].replace(/\.git$/, "") };
  const slashMatch = repoUrl.match(/^([^/\s]+)\/([^/\s]+)$/);
  if (slashMatch) return { owner: slashMatch[1], repo: slashMatch[2] };
  return null;
}

function rawUrl(owner: string, repo: string, filePath: string, branch = "main"): string {
  return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`;
}

interface MinimalResponse {
  status: number;
  ok: boolean;
  text(): Promise<string>;
  headers: { get(name: string): string | null };
}

/**
 * Uploads a release asset via XHR (not fetch) specifically so we get real upload
 * progress events — that's what lets the timeout below be an *inactivity* timeout
 * (no bytes moving for N seconds) instead of a total-duration one. A total-duration
 * timeout has to guess a minimum throughput, and guesses too low, a big-but-healthy
 * upload gets killed; too high, a genuinely stalled one hangs for ages. Progress
 * events sidestep the guess entirely: the timer only fires on true silence.
 */
function uploadAssetXhr(url: string, token: string, body: ArrayBuffer, inactivityMs = 25_000): Promise<MinimalResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");

    let timer: ReturnType<typeof setTimeout>;
    const resetTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => xhr.abort(), inactivityMs);
    };
    resetTimer();

    xhr.upload.onprogress = resetTimer;
    xhr.onload = () => {
      clearTimeout(timer);
      resolve({
        status: xhr.status,
        ok: xhr.status >= 200 && xhr.status < 300,
        text: async () => xhr.responseText,
        headers: { get: (name) => xhr.getResponseHeader(name) },
      });
    };
    xhr.onerror = () => {
      clearTimeout(timer);
      reject(new Error(t("Error de red durante la subida.")));
    };
    xhr.onabort = () => {
      clearTimeout(timer);
      const err = new Error("upload stalled");
      err.name = "AbortError";
      reject(err);
    };
    xhr.send(body);
  });
}

/**
 * GitHub's secondary rate limit (403, "You have exceeded a secondary rate limit")
 * fires when too many write requests land close together — exactly what our parallel
 * upload workers do on a big modpack. GitHub's own docs say to back off and retry, so
 * do that automatically instead of failing the whole publish over a transient limit.
 */
async function withRateLimitRetry<T extends MinimalResponse>(
  attempt: () => Promise<T>,
  onWaiting?: (waitSeconds: number, tryNum: number) => void
): Promise<T> {
  const MAX_ATTEMPTS = 6;
  for (let tryNum = 1; ; tryNum++) {
    const res = await attempt();
    if (res.status !== 403) return res;
    const text = await res.text();
    if (!/secondary rate limit/i.test(text) || tryNum >= MAX_ATTEMPTS) {
      throw new Error(`GitHub 403: ${text.slice(0, 300)}`);
    }
    const retryAfterHeader = res.headers.get("retry-after");
    const waitSeconds = retryAfterHeader ? parseInt(retryAfterHeader, 10) : Math.min(20 * tryNum, 120);
    onWaiting?.(waitSeconds, tryNum);
    await new Promise((r) => setTimeout(r, waitSeconds * 1000));
  }
}

// Every player reading a private repo shares its creator's read-only token (handed
// over through the access code, see lib/sources.ts) — several friends checking for updates around the same time (e.g. right after an announcement)
// can trip GitHub's secondary (burst) rate limit on that shared token even though the
// group is nowhere near the 5000/hour primary budget. Retry that automatically instead
// of surfacing it as "modpack not found" (the exact bug fetchSnapshot/fetchModpacks
// used to have by swallowing every error the same way). A truly exhausted primary
// budget fails fast instead, with the actual reset time, rather than retrying for
// minutes against a limit that won't clear until then.
const GH_API_MAX_ATTEMPTS = 6;

async function ghApiFetch(
  path: string,
  token: string,
  opts: RequestInit = {}
): Promise<any> {
  for (let tryNum = 1; ; tryNum++) {
    const res = await fetch(`https://api.github.com${path}`, {
      ...opts,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
        ...(opts.headers ?? {}),
      },
    });
    if (res.ok) {
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    }

    const body = await res.text();

    if (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0") {
      const resetEpoch = parseInt(res.headers.get("x-ratelimit-reset") || "", 10);
      const resetAt = Number.isFinite(resetEpoch) ? new Date(resetEpoch * 1000) : null;
      throw new Error(
        t("Límite de peticiones a GitHub agotado (compartido entre todos los que usan el token de este repositorio).") +
          (resetAt ? t(" Se restablece a las {toLocaleTimeString}.", { toLocaleTimeString: resetAt.toLocaleTimeString() }) : "")
      );
    }

    const isSecondaryRateLimit = res.status === 403 && /secondary rate limit/i.test(body);
    const isTransientServerError = res.status === 502 || res.status === 503 || res.status === 504;
    if ((isSecondaryRateLimit || isTransientServerError) && tryNum < GH_API_MAX_ATTEMPTS) {
      const retryAfterHeader = res.headers.get("retry-after");
      const waitSeconds = retryAfterHeader ? parseInt(retryAfterHeader, 10) : Math.min(15 * tryNum, 90);
      await new Promise((r) => setTimeout(r, waitSeconds * 1000));
      continue;
    }

    const err = new Error(`GitHub API ${res.status}: ${body}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
}

async function getFileContents(
  owner: string,
  repo: string,
  filePath: string,
  token: string
): Promise<{ content: string; sha: string } | null> {
  try {
    const data = await ghApiFetch(`/repos/${owner}/${repo}/contents/${filePath}`, token);
    // Mirror image of putFileContents' btoa(unescape(encodeURIComponent(...))) below —
    // without this, any accented character (tildes, ñ) in modpacks.json/manifest.json
    // (names, descriptions, changelog, file paths) comes back mangled, and since publish
    // flows read-modify-write these files, the corruption compounds on every publish.
    const content = decodeURIComponent(escape(atob(data.content.replace(/\n/g, ""))));
    return { content, sha: data.sha };
  } catch (e: any) {
    // Only a real 404 means "this file genuinely doesn't exist" — anything else (rate
    // limit, network drop, GitHub 5xx) used to be swallowed into the exact same null,
    // which every caller reads as "not published"/"doesn't exist yet" rather than the
    // transient failure it actually was. Let those propagate so callers can tell a
    // retryable hiccup apart from "really isn't there".
    if (e?.status === 404) return null;
    throw e;
  }
}

async function putFileContents(
  owner: string,
  repo: string,
  filePath: string,
  content: string,
  message: string,
  token: string,
  sha?: string
): Promise<void> {
  const body: any = {
    message,
    content: btoa(unescape(encodeURIComponent(content))),
  };
  if (sha) body.sha = sha;

  await ghApiFetch(`/repos/${owner}/${repo}/contents/${filePath}`, token, {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

async function deleteFileContents(
  owner: string,
  repo: string,
  filePath: string,
  message: string,
  token: string,
  sha: string
): Promise<void> {
  await ghApiFetch(`/repos/${owner}/${repo}/contents/${filePath}`, token, {
    method: "DELETE",
    body: JSON.stringify({ message, sha }),
  });
}

export async function fetchModpacks(repoUrl: string, token?: string): Promise<Modpack[]> {
  const parsed = parseRepo(repoUrl);
  if (!parsed) return [];

  const { owner, repo } = parsed;

  // Only "modpacks.json genuinely doesn't exist" (404 — a freshly configured repo with
  // nothing published yet) resolves to an empty catalog. A rate limit, network drop or
  // GitHub 5xx used to look exactly the same to callers as a real empty catalog — this
  // now propagates instead, so loadModpacks() (use-modpacks.ts) can tell the two apart
  // and show a "couldn't load, retry" state rather than a silent "you have no modpacks".
  let data: Omit<Modpack, "installed" | "installedVersion" | "updateAvailable">[];
  if (token) {
    const file = await getFileContents(owner, repo, "modpacks.json", token);
    if (!file) return [];
    data = JSON.parse(file.content);
  } else {
    const res = await fetch(rawUrl(owner, repo, "modpacks.json"), { cache: "no-store" });
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(t("GitHub {status} obteniendo el catálogo de modpacks.", { status: res.status }));
    data = await res.json();
  }

  const canonicalUrl = `https://github.com/${owner}/${repo}`;
  return data.map((mp) => ({
    ...mp,
    repoUrl: canonicalUrl,
    installed: false,
    updateAvailable: false,
  }));
}

// Short-lived manifest cache, keyed by modpackId — lets a fresh code redeem
// pre-fetch the manifest in the background so the *first* install click
// (ModpackActionBar's handleInstall, home.tsx) can skip straight to
// downloading files instead of waiting on this fetch too. Never consulted by
// an update check (that always needs the truly latest manifest, in case the
// admin republished since the pack was unlocked) — only the never-installed
// "installing" path opts into reading it.
const MANIFEST_CACHE_TTL_MS = 5 * 60 * 1000;
const manifestCache = new Map<string, { manifest: SnapshotManifest; fetchedAt: number }>();

export function cacheSnapshot(modpackId: string, manifest: SnapshotManifest): void {
  manifestCache.set(modpackId, { manifest, fetchedAt: Date.now() });
}

export function getCachedSnapshot(modpackId: string): SnapshotManifest | null {
  const entry = manifestCache.get(modpackId);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > MANIFEST_CACHE_TTL_MS) {
    manifestCache.delete(modpackId);
    return null;
  }
  return entry.manifest;
}

export async function fetchSnapshot(
  repoUrl: string,
  modpackId: string,
  token?: string
): Promise<SnapshotManifest | null> {
  const parsed = parseRepo(repoUrl);
  if (!parsed) return null;
  const { owner, repo } = parsed;
  const p = `modpacks/${modpackId}/manifest.json`;
  // Same reasoning as fetchModpacks above: only a real 404 (this modpack genuinely has
  // no manifest published) resolves to null. Anything else propagates so callers show
  // an accurate error instead of "No hay manifiesto publicado para este modpack
  // todavía" for what might actually be a rate limit or dropped connection.
  let raw: string;
  if (token) {
    const f = await getFileContents(owner, repo, p, token);
    if (!f) return null;
    raw = f.content;
  } else {
    const res = await fetch(rawUrl(owner, repo, p), { cache: "no-store" });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(t("GitHub {status} obteniendo el manifiesto de {modpackId}.", { status: res.status, modpackId }));
    raw = await res.text();
  }
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error(t("El manifiesto de {modpackId} no es JSON válido.", { modpackId }));
  }
  if (data.schemaVersion !== 2) return null;
  return data as SnapshotManifest;
}

export function snapshotBaseUrl(repoUrl: string, manifest: SnapshotManifest): string {
  const parsed = parseRepo(repoUrl);
  if (!parsed) throw new Error(t("URL de repositorio no válida."));
  return `https://github.com/${parsed.owner}/${parsed.repo}/releases/download/${manifest.objectsTag}/`;
}

const SYSTEM_FILE_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini", ".gitkeep", ".curseclient"]);
// logs/ and crash-reports/ are per-play-session runtime output, not modpack content —
// dragging in a whole instance folder (as opposed to hand-picking mods/config/etc.)
// would otherwise ship someone's old crash logs to every player.
const EXCLUDED_DIRS = new Set(["__macosx", ".git", "logs", "crash-reports"]);

export function shouldIncludeFile(relativePath: string, fileName: string): boolean {
  if (SYSTEM_FILE_NAMES.has(fileName.toLowerCase())) return false;
  const parts = relativePath.toLowerCase().split("/");
  return !parts.some((p) => EXCLUDED_DIRS.has(p));
}

export interface WalkedFile {
  file: File;
  relativePath: string;
  required?: boolean;
}

async function sha256(buf: ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(h))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha1(buf: ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest("SHA-1", buf);
  return Array.from(new Uint8Array(h))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export type PublishStage = "hashing" | "uploading" | "manifest" | "done";

export interface PublishProgress {
  stage: PublishStage;
  done: number;
  total: number;
  currentFile?: string;
  reusedFromGitHub?: number;
}

export interface ModpackUpdatePlan {
  /** Existing manifest entries carried forward unchanged — not re-hashed or re-uploaded. */
  unchanged: SnapshotEntry[];
  /** Brand-new files, or replacement content for an existing path — the only ones hashed/uploaded. */
  files: WalkedFile[];
}

/**
 * Publishes a new version from an explicit add/remove/replace diff against what's
 * currently published, instead of re-hashing an entire folder every time. Only
 * `plan.files` (added or replaced content) is hashed and uploaded; `plan.unchanged`
 * entries are carried into the new manifest as-is.
 */
export async function publishModpackUpdate(
  token: string,
  repoUrl: string,
  modpackId: string,
  plan: ModpackUpdatePlan,
  newVersion: string,
  changelog: string | undefined,
  changelogTitle: string | undefined,
  optionalGroups: OptionalGroup[] | undefined,
  onProgress: (p: PublishProgress) => void
): Promise<{ uploaded: number; reused: number; totalFiles: number; totalBytes: number }> {
  const parsed = parseRepo(repoUrl);
  if (!parsed) throw new Error(t("URL de repositorio no válida."));
  if (!token) throw new Error(t("Necesitas un token de GitHub con permiso 'repo' en Ajustes."));
  if (!newVersion) throw new Error(t("Indica el número de versión a publicar."));
  const { files } = plan;
  const { owner, repo } = parsed;

  // 1. Hash the changed files in parallel (unchanged entries already carry their hash).
  const entries: SnapshotEntry[] = new Array(files.length);
  let hashed = 0;
  onProgress({ stage: "hashing", done: 0, total: files.length });

  let hashIdx = 0;
  const HASH_CONC = 4;
  async function hashWorker() {
    while (true) {
      const i = hashIdx++;
      if (i >= files.length) return;
      const w = files[i];
      const buf = await w.file.arrayBuffer();
      const [hash, hash1] = await Promise.all([sha256(buf), sha1(buf)]);
      entries[i] = { path: w.relativePath, hash, size: w.file.size, sha1: hash1, required: w.required !== false };
      if (isCfCheckable(w.relativePath)) entries[i].cfFingerprint = cfFingerprint(buf);
      hashed++;
      onProgress({
        stage: "hashing",
        done: hashed,
        total: files.length,
        currentFile: w.relativePath,
      });
    }
  }
  await Promise.all(Array.from({ length: HASH_CONC }, () => hashWorker()));

  // 1.5. Third-party content goes by reference, never re-hosted: anything
  // Modrinth has (same sha1) points at its CDN instead of being uploaded.
  // Carried-forward entries are checked too, so a modpack published before
  // this moves its Modrinth files over on its next update (their old copies
  // stay in the release only for older versions). Throws if Modrinth can't
  // be reached — publishing would otherwise upload those jars.
  const unchangedEntries = plan.unchanged.map((e) => ({ ...e }));
  const needsCheck = [...entries, ...unchangedEntries].filter((e) => !e.source && e.sha1 && e.size > 0);
  if (needsCheck.length > 0) {
    onProgress({ stage: "hashing", done: files.length, total: files.length, currentFile: t("Buscando en Modrinth…") });
    const refs = await resolveModrinthFiles(needsCheck.map((e) => e.sha1!));
    for (const e of needsCheck) {
      const ref = refs.get(e.sha1!.toLowerCase());
      if (ref) e.source = { type: "modrinth", projectId: ref.projectId, versionId: ref.versionId, url: ref.url };
    }
  }
  // Same for CurseForge, by fingerprint (it has no sha1 lookup). A file whose
  // author forbids third-party distribution blocks the publish: it can't be
  // uploaded and can't be linked. Carried-forward entries from publishes made
  // before this gate have no fingerprint yet: it's computed once from their
  // published object (local cache, or downloaded from the release) and stored
  // in the manifest, so they're checked too. Throws if CurseForge can't be asked.
  const legacy = unchangedEntries.filter(
    (e) => !e.source && typeof e.cfFingerprint !== "number" && e.size > 0 && isCfCheckable(e.path)
  );
  if (legacy.length > 0) {
    onProgress({ stage: "hashing", done: files.length, total: files.length, currentFile: t("Revisando archivos ya publicados…") });
    const { fingerprints } = await curseForgeFingerprintObjects({
      owner,
      repo,
      tag: `${modpackId}-objects`,
      token,
      hashes: legacy.map((e) => e.hash),
    });
    for (const e of legacy) {
      const fp = fingerprints[e.hash];
      if (typeof fp === "number") e.cfFingerprint = fp;
    }
  }
  const cfCheck = [...entries, ...unchangedEntries].filter((e) => !e.source && typeof e.cfFingerprint === "number" && e.size > 0);
  if (cfCheck.length > 0) {
    onProgress({ stage: "hashing", done: files.length, total: files.length, currentFile: t("Buscando en CurseForge…") });
    const refs = await resolveCurseForgeFiles(cfCheck.map((e) => e.cfFingerprint!));
    const blocked: string[] = [];
    for (const e of cfCheck) {
      const ref = refs.get(e.cfFingerprint!);
      if (!ref) continue;
      if (ref.url) e.source = { type: "curseforge", modId: ref.modId, fileId: ref.fileId, url: ref.url };
      else blocked.push(`${ref.modName} (${e.path})`);
    }
    if (blocked.length > 0) throw new CfNotDistributableError(blocked);
  }
  const external = (e: SnapshotEntry) => !!e.source;

  // 2. Ensure objects release exists (handle create race: another client may create it concurrently)
  const objectsTag = `${modpackId}-objects`;
  let release: any;
  try {
    release = await ghApiFetch(`/repos/${owner}/${repo}/releases/tags/${objectsTag}`, token);
  } catch {
    try {
      release = await ghApiFetch(`/repos/${owner}/${repo}/releases`, token, {
        method: "POST",
        body: JSON.stringify({
          tag_name: objectsTag,
          name: `${modpackId} — files (no borrar)`,
          body: "Almacén de archivos del modpack. Gestionado automáticamente por ALaunchi. No borrar manualmente o romperás versiones anteriores.",
          draft: false,
          prerelease: true,
        }),
      });
    } catch (createErr: any) {
      // Likely 422 already_exists from a concurrent publish — refetch the existing release
      release = await ghApiFetch(`/repos/${owner}/${repo}/releases/tags/${objectsTag}`, token);
      if (!release) throw createErr;
    }
  }
  const uploadBase = (release.upload_url as string).replace("{?name,label}", "");

  // 3. List existing assets (asset name = hash, so we know what's already uploaded).
  // A modpack's objects release can hold thousands of assets after a few publishes —
  // fetch page 1 first to read the total page count off the Link header, then fetch
  // the rest in parallel instead of one page at a time (which used to make even a
  // single-file update sit through the whole history before it could start uploading).
  const existingHashes = new Set<string>();
  async function fetchAssetsPage(pageNum: number): Promise<{ items: any[]; linkHeader: string | null }> {
    const res = await withRateLimitRetry(() =>
      fetch(
        `https://api.github.com/repos/${owner}/${repo}/releases/${release.id}/assets?per_page=100&page=${pageNum}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
          },
        }
      )
    );
    if (!res.ok) throw new Error(t("Error listando assets del release ({status})", { status: res.status }));
    return { items: await res.json(), linkHeader: res.headers.get("link") };
  }

  const first = await fetchAssetsPage(1);
  for (const a of first.items) existingHashes.add(a.name);
  let lastPage = 1;
  const lastMatch = first.linkHeader?.match(/[?&]page=(\d+)[^>]*>;\s*rel="last"/);
  if (lastMatch) lastPage = parseInt(lastMatch[1], 10);

  if (lastPage > 1) {
    const remainingPages = Array.from({ length: lastPage - 1 }, (_, i) => i + 2);
    let pageIdx = 0;
    const LIST_CONC = 6;
    async function listWorker() {
      while (true) {
        const i = pageIdx++;
        if (i >= remainingPages.length) return;
        const { items } = await fetchAssetsPage(remainingPages[i]);
        for (const a of items) existingHashes.add(a.name);
      }
    }
    await Promise.all(Array.from({ length: LIST_CONC }, () => listWorker()));
  }

  // GitHub Releases rejects 0-byte assets with 422, and a zero-byte file has nothing to
  // transfer anyway — skip the upload entirely. The client reconstructs empty files from
  // the manifest (size:0) without needing to download anything.
  const EMPTY_HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

  // 3.5. Verify carried-forward ("unchanged") entries actually still exist on GitHub.
  // They're never re-uploaded here — we only have their old hash/path, not their bytes —
  // so if one went missing (e.g. from an upload that silently failed under an older,
  // less careful publish path) every future publish would otherwise keep carrying it
  // forward as "fine" forever, since nothing ever re-checks it. Catch that now instead
  // of letting installers discover it one 404 at a time.
  const missingUnchanged = unchangedEntries.filter(
    (e) => !external(e) && e.size > 0 && e.hash !== EMPTY_HASH && !existingHashes.has(e.hash)
  );
  if (missingUnchanged.length > 0) {
    throw new Error(
      t("{count} archivo(s) ya publicados no tienen su objeto en GitHub y no se pueden reparar solos (este editor no tiene sus bytes, solo el hash antiguo). Vuelve a añadirlos arrastrando el archivo de nuevo, o elimínalos, antes de publicar:", { count: missingUnchanged.length }) +
        "\n" +
        missingUnchanged.slice(0, 20).map((e) => `  ${e.path}`).join("\n") +
        (missingUnchanged.length > 20 ? "\n  " + t("...y {count} más", { count: missingUnchanged.length - 20 }) : "")
    );
  }

  // 4. Dedupe by hash; upload only what's missing.
  const uniqueByHash = new Map<string, File>();
  files.forEach((w, i) => {
    const e = entries[i];
    if (e.size === 0) return; // empty files aren't uploaded
    if (external(e)) return; // downloaded from Modrinth, never uploaded
    if (!uniqueByHash.has(e.hash)) uniqueByHash.set(e.hash, w.file);
  });

  const toUpload: Array<{ hash: string; file: File }> = [];
  for (const [hash, file] of uniqueByHash) {
    if (hash === EMPTY_HASH) continue; // belt-and-suspenders
    if (!existingHashes.has(hash)) toUpload.push({ hash, file });
  }
  const reused = uniqueByHash.size - toUpload.length;

  let uploaded = 0;
  onProgress({
    stage: "uploading",
    done: 0,
    total: toUpload.length,
    reusedFromGitHub: reused,
  });

  // Uploads one file, retrying network-level failures (a stalled connection — 5s with
  // zero progress — or a dropped connection) in place instead of giving up on the whole
  // batch. Each retry reuses the same hash, so it's always safe: GitHub either accepts
  // it fresh or tells us (422) it's already there from an earlier attempt.
  async function uploadOneFile(u: { hash: string; file: File }): Promise<"uploaded" | "reused"> {
    const ab = await u.file.arrayBuffer();
    const url = `${uploadBase}?name=${encodeURIComponent(u.hash)}`;
    const MAX_FILE_RETRIES = 4;
    let res: MinimalResponse | null = null;
    let lastErr: any = null;
    for (let attempt = 1; attempt <= MAX_FILE_RETRIES; attempt++) {
      try {
        res = await withRateLimitRetry(
          () => uploadAssetXhr(url, token, ab, 5_000),
          (waitSeconds, tryNum) =>
            onProgress({
              stage: "uploading",
              done: uploaded,
              total: toUpload.length,
              currentFile: t("Límite de GitHub alcanzado, esperando {waitSeconds}s antes de reintentar ({tryNum})...", { waitSeconds, tryNum }),
              reusedFromGitHub: reused,
            })
        );
        break;
      } catch (e: any) {
        lastErr = e;
        if (attempt < MAX_FILE_RETRIES) {
          onProgress({
            stage: "uploading",
            done: uploaded,
            total: toUpload.length,
            currentFile: t("{name}: sin respuesta, reconectando (intento {attempt}/{max})...", { name: u.file.name, attempt: attempt + 1, max: MAX_FILE_RETRIES }),
            reusedFromGitHub: reused,
          });
          await new Promise((r) => setTimeout(r, 1000 * attempt));
        }
      }
    }
    if (!res) {
      throw lastErr ?? new Error(t("No se pudo subir {name} tras {MAX_FILE_RETRIES} intentos.", { name: u.file.name, MAX_FILE_RETRIES }));
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      // 422 on this endpoint: our asset name is always a valid SHA-256 hex string with a
      // real octet-stream body, so GitHub has no other plausible validation complaint here —
      // it means an asset with this name (i.e. this exact content) already exists, uploaded
      // between our listing call and now (a concurrent publish, or an earlier retried attempt).
      // Matching GitHub's exact wording is brittle; any 422 here means "already there".
      if (res.status === 422) return "reused";
      throw new Error(t("Error subiendo objeto {slice} ({status}): {slice2}", { slice: u.hash.slice(0, 8), status: res.status, slice2: txt.slice(0, 160) }));
    }
    return "uploaded";
  }

  let upIdx = 0;
  // GitHub's own guidance for write endpoints is to avoid concurrent requests — 4 was
  // enough to trip the secondary rate limit on a big modpack's worth of uploads.
  const UP_CONC = 2;
  const failedFiles: string[] = [];
  // If one file fails for good, the next one starting fresh right after it is no
  // slower to detect a REAL outage — it just repeats the same ~25s of retries before
  // also giving up, making a dropped connection look like it's failing file after
  // file forever. Shared across workers: once several fail back-to-back, assume the
  // connection itself is down and pause for real instead of hammering it per file.
  let consecutiveFailures = 0;
  async function uploadWorker() {
    while (true) {
      const i = upIdx++;
      if (i >= toUpload.length) return;
      const u = toUpload[i];

      if (consecutiveFailures >= 3) {
        const cooldownSeconds = Math.min(30 * (consecutiveFailures - 2), 180);
        onProgress({
          stage: "uploading",
          done: uploaded,
          total: toUpload.length,
          currentFile: t("Varios archivos seguidos sin respuesta — parece que se cortó la conexión. Esperando {cooldownSeconds}s antes de seguir...", { cooldownSeconds }),
          reusedFromGitHub: reused,
        });
        await new Promise((r) => setTimeout(r, cooldownSeconds * 1000));
      }

      try {
        await uploadOneFile(u);
        uploaded++;
        consecutiveFailures = 0;
        onProgress({ stage: "uploading", done: uploaded, total: toUpload.length, currentFile: u.file.name, reusedFromGitHub: reused });
      } catch (e: any) {
        // One file failing for good (after retries) shouldn't throw away everything
        // else already in flight or already uploaded — keep this worker going and
        // report the failure at the end instead.
        consecutiveFailures++;
        failedFiles.push(u.file.name);
        onProgress({
          stage: "uploading",
          done: uploaded,
          total: toUpload.length,
          currentFile: t("{name}: falló definitivamente ({value})", { name: u.file.name, value: e?.message ?? "error" }),
          reusedFromGitHub: reused,
        });
      }
    }
  }
  await Promise.all(Array.from({ length: UP_CONC }, () => uploadWorker()));

  if (failedFiles.length > 0) {
    throw new Error(
      t("{count} archivo(s) no se pudieron subir tras varios intentos: {list}", { count: failedFiles.length, list: failedFiles.slice(0, 5).join(", ") }) +
        (failedFiles.length > 5 ? "..." : "") +
        t(". El resto sí se subió — vuelve a lanzar la actualización, se reintentará solo lo que falta.")
    );
  }

  // 5. Merge hashed adds/replacements with carried-forward entries, then write the manifest.
  const allEntries = [...unchangedEntries, ...entries].sort((a, b) => a.path.localeCompare(b.path));
  onProgress({ stage: "manifest", done: 0, total: 1 });
  const trimmedChangelog = changelog?.trim();
  const trimmedTitle = changelogTitle?.trim();
  const publishedAt = new Date().toISOString();
  const manifestPath = `modpacks/${modpackId}/manifest.json`;
  const existingManifest = await getFileContents(owner, repo, manifestPath, token);
  let priorHistory: ChangelogEntry[] = [];
  if (existingManifest) {
    try {
      priorHistory = (JSON.parse(existingManifest.content) as SnapshotManifest).changelogHistory || [];
    } catch {}
  }
  const changelogHistory = trimmedChangelog
    ? [...priorHistory, { version: newVersion, publishedAt, changelog: trimmedChangelog, ...(trimmedTitle ? { title: trimmedTitle } : {}) }]
    : priorHistory;
  const manifest: SnapshotManifest = {
    schemaVersion: 2,
    version: newVersion,
    publishedAt,
    objectsTag,
    files: allEntries,
    ...(trimmedChangelog ? { changelog: trimmedChangelog } : {}),
    ...(trimmedTitle ? { changelogTitle: trimmedTitle } : {}),
    ...(changelogHistory.length > 0 ? { changelogHistory } : {}),
    ...(optionalGroups && optionalGroups.length > 0 ? { optionalGroups } : {}),
  };
  await putFileContents(
    owner,
    repo,
    manifestPath,
    JSON.stringify(manifest, null, 2),
    `Publish ${modpackId} v${newVersion}` + (trimmedChangelog ? `\n\n${trimmedChangelog}` : ""),
    token,
    existingManifest?.sha
  );

  // 6. Update modpacks.json (version, fileCount, totalSizeMb)
  const totalBytes = allEntries.reduce((s, e) => s + e.size, 0);
  const totalSizeMb = parseFloat((totalBytes / 1_048_576).toFixed(2));
  const fileCount = allEntries.length;
  const modpacksFile = await getFileContents(owner, repo, "modpacks.json", token);
  if (!modpacksFile) {
    throw new Error(
      t("Archivos subidos y manifiesto escrito, pero modpacks.json no existe en el repo. Los clientes no detectarán la nueva versión hasta que lo crees.")
    );
  }
  let allPacks: any[];
  try {
    allPacks = JSON.parse(modpacksFile.content);
  } catch (e: any) {
    throw new Error(
      t("Archivos subidos y manifiesto escrito, pero modpacks.json contiene JSON inválido: {value}. Arréglalo manualmente en el repo.", { value: e?.message ?? e })
    );
  }
  const updated = allPacks.map((p: any) =>
    p.id === modpackId ? { ...p, version: newVersion, fileCount, totalSizeMb } : p
  );
  await putFileContents(
    owner,
    repo,
    "modpacks.json",
    JSON.stringify(updated, null, 2),
    `Bump ${modpackId} to v${newVersion}`,
    token,
    modpacksFile.sha
  );

  onProgress({ stage: "done", done: 1, total: 1, reusedFromGitHub: reused });
  return { uploaded: toUpload.length, reused, totalFiles: allEntries.length, totalBytes };
}

export async function createModpack(
  token: string,
  repoUrl: string,
  data: NewModpackData
): Promise<void> {
  const parsed = parseRepo(repoUrl);
  if (!parsed) throw new Error(t("URL de repositorio no válida."));
  if (!token) throw new Error(t("Necesitas un token de GitHub con permiso 'repo' en Ajustes."));

  const { owner, repo } = parsed;

  const modpacksFile = await getFileContents(owner, repo, "modpacks.json", token);
  let allPacks: any[] = [];
  if (modpacksFile) {
    try {
      allPacks = JSON.parse(modpacksFile.content);
    } catch {}
  }

  if (allPacks.find((p: any) => p.id === data.id)) {
    throw new Error(t("Ya existe un modpack con el ID \"{id}\".", { id: data.id }));
  }

  const newEntry = {
    id: data.id,
    name: data.name,
    description: data.description,
    minecraftVersion: data.minecraftVersion,
    loaderType: data.loaderType,
    version: data.version,
    imageUrl: data.imageUrl,
    bannerUrl: data.bannerUrl,
    fileCount: 0,
    totalSizeMb: 0,
  };

  allPacks.push(newEntry);

  await putFileContents(
    owner,
    repo,
    "modpacks.json",
    JSON.stringify(allPacks, null, 2),
    `Add modpack: ${data.name}`,
    token,
    modpacksFile?.sha
  );

  const emptyManifest: SnapshotManifest = {
    schemaVersion: 2,
    version: data.version,
    publishedAt: new Date().toISOString(),
    objectsTag: `${data.id}-objects`,
    files: [],
  };
  await putFileContents(
    owner,
    repo,
    `modpacks/${data.id}/manifest.json`,
    JSON.stringify(emptyManifest, null, 2),
    `Init manifest for ${data.id}`,
    token
  );
}

export interface ErrorReport {
  context: string;
  message: string;
  stack?: string;
  appVersion?: string;
  platform?: string;
}

// Windows/Unix home-dir paths show up in stack traces (node_modules paths, temp
// files) and carry the real OS username — strip it before anything leaves the
// machine, even though the destination is a private repo only we can read.
function sanitizePaths(text: string): string {
  return text
    .replace(/([A-Za-z]:\\Users\\)[^\\]+/gi, "$1<usuario>")
    .replace(/(\/home\/)[^/]+/g, "$1<usuario>")
    .replace(/(\/Users\/)[^/]+/g, "$1<usuario>");
}

/**
 * Best-effort crash report: opens a GitHub Issue in the modpacks repo. Never throws —
 * a broken reporter must not turn one crash into a second, more confusing one.
 */
export async function reportError(repoUrl: string, token: string, report: ErrorReport): Promise<void> {
  const parsed = parseRepo(repoUrl);
  if (!parsed || !token) return;
  const { owner, repo } = parsed;

  const title = `[auto] ${report.context}: ${sanitizePaths(report.message)}`.slice(0, 200);
  const body = [
    `**Contexto:** ${report.context}`,
    report.appVersion ? `**Versión:** ${report.appVersion}` : null,
    report.platform ? `**Plataforma:** ${report.platform}` : null,
    "",
    "```",
    sanitizePaths(report.stack || report.message),
    "```",
  ]
    .filter((line) => line !== null)
    .join("\n");

  try {
    await ghApiFetch(`/repos/${owner}/${repo}/issues`, token, {
      method: "POST",
      body: JSON.stringify({ title, body, labels: ["auto-reporte"] }),
    });
  } catch (e) {
    console.warn("[reportError] No se pudo crear el issue de reporte:", e);
  }
}

/** Patches an existing catalog entry (name/description/images/antiXray) — takes
 *  effect immediately, independent of the version-publish cycle in admin-modpack.tsx. */
export async function updateModpackMetadata(
  token: string,
  repoUrl: string,
  modpackId: string,
  updates: Partial<Pick<Modpack, "name" | "description" | "imageUrl" | "bannerUrl" | "antiXray" | "lockContent">>
): Promise<void> {
  const parsed = parseRepo(repoUrl);
  if (!parsed) throw new Error(t("URL de repositorio no válida."));
  if (!token) throw new Error(t("Necesitas un token de GitHub con permiso 'repo' en Ajustes."));

  const { owner, repo } = parsed;
  const modpacksFile = await getFileContents(owner, repo, "modpacks.json", token);
  if (!modpacksFile) throw new Error(t("No se encontró modpacks.json en el repositorio."));

  let allPacks: any[];
  try {
    allPacks = JSON.parse(modpacksFile.content);
  } catch (e: any) {
    throw new Error(t("modpacks.json contiene JSON inválido: {value}", { value: e?.message ?? e }));
  }
  if (!allPacks.find((p: any) => p.id === modpackId)) {
    throw new Error(t("No existe un modpack con el ID \"{modpackId}\".", { modpackId }));
  }
  const updated = allPacks.map((p: any) => (p.id === modpackId ? { ...p, ...updates } : p));

  await putFileContents(
    owner,
    repo,
    "modpacks.json",
    JSON.stringify(updated, null, 2),
    `Update ${modpackId} metadata`,
    token,
    modpacksFile.sha
  );
}

export async function deleteModpack(
  token: string,
  repoUrl: string,
  modpackId: string
): Promise<void> {
  const parsed = parseRepo(repoUrl);
  if (!parsed) throw new Error(t("URL de repositorio no válida."));
  if (!token) throw new Error(t("Necesitas un token de GitHub con permiso 'repo' en Ajustes."));

  const { owner, repo } = parsed;

  const modpacksFile = await getFileContents(owner, repo, "modpacks.json", token);
  if (modpacksFile) {
    try {
      const allPacks: any[] = JSON.parse(modpacksFile.content);
      const updated = allPacks.filter((p: any) => p.id !== modpackId);
      await putFileContents(
        owner, repo, "modpacks.json",
        JSON.stringify(updated, null, 2),
        `Remove modpack: ${modpackId}`,
        token,
        modpacksFile.sha
      );
    } catch {}
  }

  const manifestPath = `modpacks/${modpackId}/manifest.json`;
  const manifestFile = await getFileContents(owner, repo, manifestPath, token);
  if (manifestFile) {
    await deleteFileContents(owner, repo, manifestPath, `Delete manifest for ${modpackId}`, token, manifestFile.sha);
  }
}

// ---------------------------------------------------------------------------
// Creator repo setup (Ajustes → Mi repositorio)
// ---------------------------------------------------------------------------

export interface RepoVerification {
  /** Canonical "https://github.com/owner/repo". */
  repoUrl: string;
  /** What GitHub says — the private/public switch in Ajustes follows this. */
  isPrivate: boolean;
  /** modpacks.json didn't exist yet and was created empty ("[]"). */
  initialized: boolean;
  /** Non-blocking notes to show the creator. */
  warnings: string[];
}

/** A write that changes nothing visible: an unreferenced git blob (GitHub
 *  garbage-collects it). Needs Contents: write — so it tells a read-only token
 *  apart from a write-capable one, which the repo's `permissions` field can't
 *  do for fine-grained tokens. "empty" = the repo has no commits yet (blobs
 *  can't be created there), so the caller has to prove write access another way. */
async function probeWrite(owner: string, repo: string, token: string): Promise<"yes" | "no" | "empty"> {
  try {
    await ghApiFetch(`/repos/${owner}/${repo}/git/blobs`, token, {
      method: "POST",
      body: JSON.stringify({ content: "alaunchi-write-check", encoding: "utf-8" }),
    });
    return "yes";
  } catch (e: any) {
    if (e?.status === 409) return "empty";
    if (e?.status === 403 || e?.status === 404) return "no";
    throw e;
  }
}

function friendlyTokenError(e: any, which: string): Error {
  if (e?.status === 401) return new Error(t("El token {which} no es válido o ha caducado.", { which }));
  if (e?.status === 404)
    return new Error(t("Con el token {which} no se ve el repositorio: comprueba la URL y que el token tenga acceso a ese repo.", { which }));
  return new Error(e?.message || t("No se pudo comprobar el token {which}.", { which }));
}

/**
 * Checks a creator's repo setup end to end before it's saved:
 *  - the admin token can see the repo AND write to it (else no ADMIN button);
 *  - modpacks.json exists (created empty if not — a brand-new repo just works);
 *  - for a private repo, the players' read token can read it but NOT write —
 *    that token is handed to everyone with an access code, so a write-capable
 *    one pasted there by mistake must be refused, not shared.
 */
export async function verifyCreatorRepo(
  repoUrl: string,
  adminToken: string,
  readToken?: string
): Promise<RepoVerification> {
  const parsed = parseRepo(repoUrl);
  if (!parsed) throw new Error(t("URL de repositorio no válida. Usa https://github.com/usuario/repo o usuario/repo."));
  if (!adminToken) throw new Error(t("Falta el token de administrador."));
  const { owner, repo } = parsed;
  const warnings: string[] = [];

  let info: any;
  try {
    info = await ghApiFetch(`/repos/${owner}/${repo}`, adminToken);
  } catch (e) {
    throw friendlyTokenError(e, t("de administrador"));
  }
  // GitHub's canonical casing, so every client computes the same repo URL.
  const canonicalOwner: string = info.owner?.login ?? owner;
  const canonicalRepo: string = info.name ?? repo;
  const isPrivate = !!info.private;
  if (info.default_branch && info.default_branch !== "main") {
    warnings.push(
      t("La rama principal del repo es \"{default_branch}\". ALaunchi lee los repos públicos desde \"main\": renómbrala a \"main\" en GitHub.", { default_branch: info.default_branch })
    );
  }

  let initialized = false;
  const write = await probeWrite(canonicalOwner, canonicalRepo, adminToken);
  if (write === "no") {
    throw new Error(t("El token de administrador no puede escribir en el repo. Dale el permiso Contents: Read and write."));
  }
  const catalog = await getFileContents(canonicalOwner, canonicalRepo, "modpacks.json", adminToken);
  if (!catalog) {
    // Also proves write access on an empty repo, where probeWrite can't.
    try {
      await putFileContents(canonicalOwner, canonicalRepo, "modpacks.json", "[]\n", "Init ALaunchi catalog", adminToken);
      initialized = true;
    } catch (e: any) {
      if (e?.status === 403 || e?.status === 404) {
        throw new Error(t("El token de administrador no puede escribir en el repo. Dale el permiso Contents: Read and write."));
      }
      throw e;
    }
  }

  if (isPrivate) {
    if (!readToken) throw new Error(t("El repositorio es privado: falta el token de lectura para los jugadores."));
    if (readToken === adminToken) {
      throw new Error(t("El token de lectura no puede ser el mismo que el de administrador: se comparte con los jugadores."));
    }
    try {
      await ghApiFetch(`/repos/${canonicalOwner}/${canonicalRepo}/contents/modpacks.json`, readToken);
    } catch (e) {
      throw friendlyTokenError(e, t("de lectura"));
    }
    if ((await probeWrite(canonicalOwner, canonicalRepo, readToken)) === "yes") {
      throw new Error(
        t("El token de lectura también puede ESCRIBIR en el repo, y se compartirá con los jugadores. Crea uno con Contents: Read-only.")
      );
    }
  }

  return {
    repoUrl: `https://github.com/${canonicalOwner}/${canonicalRepo}`,
    isPrivate,
    initialized,
    warnings,
  };
}

/** The file that proves who owns a repo for ALaunchi's backend (phase 2 of the
 *  Firebase Auth migration — see functions/src/access.ts claimInstances): the
 *  Minecraft uuids of its creators. Only someone with write access can add
 *  theirs, so it's proof without the admin token ever leaving this PC. */
export const REPO_OWNER_FILE = "alaunchi-owner.json";

/** Adds `uuid` to the repo's owner file (creating it), unless it's already there. */
export async function ensureRepoOwnerFile(repoUrl: string, adminToken: string, uuid: string): Promise<void> {
  const parsed = parseRepo(repoUrl);
  if (!parsed) throw new Error(t("Repositorio no válido."));
  const { owner, repo } = parsed;
  const current = await getFileContents(owner, repo, REPO_OWNER_FILE, adminToken);
  let owners: string[] = [];
  if (current) {
    try {
      const json = JSON.parse(current.content) as { owners?: unknown };
      if (Array.isArray(json.owners)) owners = json.owners.filter((o): o is string => typeof o === "string");
    } catch {
      /* unreadable: rewritten below */
    }
  }
  const norm = (u: string) => u.replace(/-/g, "").toLowerCase();
  if (owners.some((o) => norm(o) === norm(uuid))) return;
  owners.push(uuid);
  await putFileContents(
    owner,
    repo,
    REPO_OWNER_FILE,
    JSON.stringify({ owners }, null, 2) + "\n",
    "ALaunchi: confirmar propietario del repositorio",
    adminToken,
    current?.sha
  );
}
