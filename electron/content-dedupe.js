// Duplicate guard for content downloads into an instance (mc:download-instance-file
// with `dedupe`). The same mod can reach an instance by several roads — Modrinth or
// CurseForge (different file names, sometimes different bytes), as a dependency of two
// mods installed one right after the other, from the chat… The renderer checks first
// (src/lib/mod-dependencies.ts), but only main sees the folder as it really is, so a
// download is dropped when the folder already has the same file (any name, on or off)
// or, for mods, a jar that declares one of the same mod ids (Forge refuses to start with
// two, Fabric keeps one at random). Checked and moved into place under a per-instance
// lock, so two parallel downloads of one dependency can't both land.
//
// Its own module (no Electron) so scripts/test-content-dedupe.mjs can run it.

const fs = require("fs/promises");
const path = require("path");

const DISABLED_SUFFIX = ".disabled";
const isModJarName = (name) => /\.jar(\.disabled)?$/i.test(name);
/** The temporary names mc:download-instance-file downloads to. */
const isTempName = (name) => /\.tmp\.\d+\.\w+$/.test(name);

/**
 * @param {object} deps
 * @param {(abs: string, stat?: import("fs").Stats) => Promise<string>} deps.cachedSha1
 * @param {(abs: string) => Promise<string>} deps.hashFileSha1
 * @param {(abs: string) => Promise<string[]>} deps.jarOwnIds
 * @param {number} [deps.maxCache]
 */
function createContentDedupe({ cachedSha1, hashFileSha1, jarOwnIds, maxCache = 20000 }) {
  const jarIdsCache = new Map(); // absPath -> { size, mtimeMs, ids }
  async function cachedJarOwnIds(filePath, stat) {
    const st = stat || (await fs.stat(filePath));
    const hit = jarIdsCache.get(filePath);
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.ids;
    const ids = await jarOwnIds(filePath).catch(() => []);
    jarIdsCache.delete(filePath);
    jarIdsCache.set(filePath, { size: st.size, mtimeMs: st.mtimeMs, ids });
    if (jarIdsCache.size > maxCache) jarIdsCache.delete(jarIdsCache.keys().next().value);
    return ids;
  }

  /** { [relPath]: ids } of every mod jar of an instance (on or off; paths as on disk). */
  async function instanceJarIds(instanceDir) {
    const modsDir = path.join(instanceDir, "mods");
    const entries = await fs.readdir(modsDir, { withFileTypes: true }).catch(() => []);
    const out = {};
    // A few at a time: a cold 300-mod folder opens 300 zips.
    const jars = entries.filter((e) => e.isFile() && isModJarName(e.name));
    for (let i = 0; i < jars.length; i += 8) {
      await Promise.all(
        jars.slice(i, i + 8).map(async (e) => {
          const abs = path.join(modsDir, e.name);
          try {
            out[`mods/${e.name}`] = await cachedJarOwnIds(abs, await fs.stat(abs));
          } catch {
            /* vanished meanwhile */
          }
        })
      );
    }
    return out;
  }

  const locks = new Map(); // modpackId -> tail of its queue
  /** Runs `fn` after every earlier one for the same instance (each also runs if the previous failed). */
  function withInstanceWriteLock(modpackId, fn) {
    const prev = locks.get(modpackId) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => {});
    locks.set(modpackId, tail);
    tail.then(() => {
      if (locks.get(modpackId) === tail) locks.delete(modpackId);
    });
    return run;
  }

  /** A file of `dir` (other than `exceptAbs`) with these exact bytes, or null. Only files of
   *  the same size are hashed, so it costs nothing in a big folder. */
  async function sameFileIn(dir, sha1, size, exceptAbs) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (!e.isFile() || isTempName(e.name)) continue;
      const abs = path.join(dir, e.name);
      if (abs === exceptAbs) continue;
      try {
        const st = await fs.stat(abs);
        if (st.size !== size) continue;
        if ((await cachedSha1(abs, st)) === sha1) return e.name;
      } catch {
        /* vanished meanwhile */
      }
    }
    return null;
  }

  /**
   * Why the file just downloaded to `tmpPath` shouldn't go to `target` (`relPath` inside
   * `instanceDir`): { skipped: "same-file" | "same-mod", existingPath, modIds? } — or null
   * when it should.
   */
  async function duplicateOf(instanceDir, relPath, tmpPath, target, knownSha1) {
    const dir = path.dirname(target);
    const relDir = path.posix.dirname(String(relPath).replace(/\\/g, "/"));
    const st = await fs.stat(tmpPath);
    const sha1 = knownSha1 || (await hashFileSha1(tmpPath));
    // The very same file already there (overwriting it with itself changes nothing).
    const targetSha1 = await fs.stat(target).then((s) => (s.size === st.size ? cachedSha1(target, s) : null), () => null);
    if (targetSha1 === sha1) return { skipped: "same-file", existingPath: relPath };
    const same = await sameFileIn(dir, sha1, st.size, target);
    if (same) return { skipped: "same-file", existingPath: `${relDir}/${same}` };
    if (relDir.toLowerCase() !== "mods" || !/\.jar$/i.test(target)) return null;
    const ids = await jarOwnIds(tmpPath).catch(() => []);
    if (ids.length === 0) return null;
    const wanted = new Set(ids.map((id) => id.toLowerCase()));
    const existing = await instanceJarIds(instanceDir);
    const targetRel = `mods/${path.basename(target)}`;
    for (const [rel, theirs] of Object.entries(existing)) {
      // The file this download replaces (same name) doesn't count.
      if (rel === targetRel || rel === `${targetRel}${DISABLED_SUFFIX}`) continue;
      const shared = theirs.filter((id) => wanted.has(id.toLowerCase()));
      if (shared.length > 0) return { skipped: "same-mod", existingPath: rel, modIds: shared };
    }
    return null;
  }

  /**
   * Puts a verified download (`tmpPath`) in place, unless it's a duplicate: then it's
   * deleted and the reason returned. Serialised per instance.
   */
  function placeUnlessDuplicate(modpackId, instanceDir, relPath, tmpPath, target, knownSha1) {
    return withInstanceWriteLock(modpackId, async () => {
      const dup = await duplicateOf(instanceDir, relPath, tmpPath, target, knownSha1);
      if (dup) {
        await fs.unlink(tmpPath).catch(() => {});
        return dup;
      }
      await fs.rename(tmpPath, target);
      return null;
    });
  }

  return { instanceJarIds, duplicateOf, placeUnlessDuplicate, withInstanceWriteLock };
}

module.exports = { createContentDedupe };
