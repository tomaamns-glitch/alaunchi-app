import { ref as dbRef, get, set } from "firebase/database";
import { ref as storageRef, uploadString, getDownloadURL } from "firebase/storage";
import { rtdb, storage } from "@/lib/firebase";
import { isImageBase64, uploadModeratedSharedImage } from "@/services/image-moderation";
import { resolveModrinthFiles } from "@/services/modrinth";
import { CfNotDistributableError, resolveCurseForgeFiles } from "@/services/curseforge";
import { cfFingerprint } from "@/lib/cf-fingerprint";

export type ContentCategory =
  | "mods"
  | "shaderpacks"
  | "resourcepacks"
  | "emotes"
  | "schematics"
  | "skins"
  | "screenshots";

export interface SharedContent {
  category: ContentCategory;
  fileName: string;
  displayName: string;
  iconUrl: string | null;
  sha1: string;
  size: number;
  downloadUrl: string;
  /** The sender's own source instance — absent for "skins" (account-wide, not
   *  tied to any instance) and always absent for isReference content (a
   *  favorite has no file of its own to point at). NOT necessarily something
   *  the recipient has: only used as a direct-install target when the message
   *  itself was sent in that exact carousel instance's mode (see
   *  ChatMessage.carouselInstanceId) and the recipient has that instance too
   *  — otherwise the recipient goes through content-compat.ts instead. */
  modpackId?: string;
  /** Only set for category === "schematics" — which of the two destination
   *  folders (Litematica vs WorldEdit/FAWE) to write into on download. */
  schematicSource?: "litematica" | "worldedit";
  /** Only set for category === "skins". */
  skinVariant?: "slim" | "classic";
  /** Modrinth project id for mods/shaderpacks/resourcepacks that were
   *  identified (via identifyModrinthFiles) or shared as a favorite reference.
   *  Lets a recipient who doesn't have modpackId run compatibility detection
   *  (content-compat.ts) against their own instances instead. */
  modrinthProjectId?: string;
  /** True for content shared from a favorite (services/favorites.ts) — a
   *  Modrinth bookmark with no local file behind it. sha1/downloadUrl/size
   *  above are empty placeholders, not real: the actual file for a specific
   *  destination instance is resolved fresh from Modrinth (via
   *  content-compat.ts, which already needs to hit the Modrinth API to check
   *  compatibility) once the recipient picks where to install it. */
  isReference?: boolean;
}

/**
 * Returns a URL any recipient can download the file from. Third-party content
 * is never re-hosted: if Modrinth has a file with this exact sha1, the URL is
 * Modrinth's own CDN and nothing is uploaded (the recipient still checks the
 * sha1 on download). Only content Modrinth doesn't know — the group's own mods,
 * configs, emotes, schematics — goes to our content-object store, deduplicated
 * by hash in RTDB (`contentObjects/{sha1}`), so sharing it twice never
 * re-uploads it. Throws if Modrinth can't be asked (ModrinthLookupError).
 * CurseForge files are linked from its CDN, or refused (CfNotDistributableError)
 * if their author doesn't allow third-party distribution.
 */
export async function uploadSharedContent(fileBase64: string, sha1: string): Promise<string> {
  // Images (screenshots, skins) are seen by the recipient, so they go through
  // moderation — the function handles the dedupe registry itself.
  if (isImageBase64(fileBase64)) return uploadModeratedSharedImage(fileBase64, sha1);

  const onModrinth = (await resolveModrinthFiles([sha1])).get(sha1.toLowerCase());
  if (onModrinth) return onModrinth.url;

  // CurseForge, by fingerprint: linked from its CDN if the author allows it,
  // never uploaded either way. Throws (CurseForgeError) if it can't be asked.
  // Only zip archives (jars, resource/shader packs) can be CurseForge projects.
  if (fileBase64.startsWith("UEsD")) {
    const bytes = Uint8Array.from(atob(fileBase64), (c) => c.charCodeAt(0));
    const fp = cfFingerprint(bytes);
    const onCurseForge = (await resolveCurseForgeFiles([fp])).get(fp);
    if (onCurseForge) {
      if (onCurseForge.url) return onCurseForge.url;
      throw new CfNotDistributableError([onCurseForge.modName]);
    }
  }

  const registryRef = dbRef(rtdb, `contentObjects/${sha1}`);
  const existing = await get(registryRef);
  if (existing.exists()) {
    return existing.val().downloadUrl as string;
  }

  const objectRef = storageRef(storage, `content-objects/${sha1}`);
  await uploadString(objectRef, fileBase64, "base64");
  const downloadUrl = await getDownloadURL(objectRef);
  await set(registryRef, { downloadUrl, uploadedAt: Date.now() });
  return downloadUrl;
}

/** Fetches a shared-content download URL (Firebase Storage) directly in the
 *  renderer and returns its bytes as base64 — used for categories with no
 *  instance-file destination (skins), where downloadInstanceFile doesn't
 *  apply. Not routed through the mc:fetch-texture-b64 IPC proxy: that one
 *  enforces a Mojang-only host allowlist unrelated to Storage's public,
 *  CORS-friendly download URLs. */
export async function fetchAsBase64(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
