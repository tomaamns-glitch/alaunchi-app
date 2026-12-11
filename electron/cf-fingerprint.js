// CurseForge's file fingerprint: MurmurHash2 (32-bit, seed 1) over the file's
// bytes with every whitespace byte (tab, LF, CR, space) removed first. It's what
// /v1/fingerprints matches against — CurseForge has no lookup by sha1.
//
// The renderer has its own copy in src/lib/cf-fingerprint.ts (this file is
// CommonJS for main.js). `npm run typecheck` runs scripts/check-cf-fingerprint.mjs,
// which fails if the two ever disagree — the publish/share gate would silently
// stop recognising CurseForge files otherwise.

/** @param {Uint8Array} src */
function cfFingerprint(src) {
  const b = new Uint8Array(src.length);
  let n = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c !== 9 && c !== 10 && c !== 13 && c !== 32) b[n++] = c;
  }

  const m = 0x5bd1e995;
  let h = (1 ^ n) >>> 0;
  let i = 0;
  let len = n;
  while (len >= 4) {
    let k = b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24);
    k = Math.imul(k, m);
    k ^= k >>> 24;
    k = Math.imul(k, m);
    h = Math.imul(h, m) ^ k;
    i += 4;
    len -= 4;
  }
  switch (len) {
    case 3:
      h ^= b[i + 2] << 16;
    // falls through
    case 2:
      h ^= b[i + 1] << 8;
    // falls through
    case 1:
      h ^= b[i];
      h = Math.imul(h, m);
  }
  h ^= h >>> 13;
  h = Math.imul(h, m);
  h ^= h >>> 15;
  return h >>> 0;
}

module.exports = { cfFingerprint };
