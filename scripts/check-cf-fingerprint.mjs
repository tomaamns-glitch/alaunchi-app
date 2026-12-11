// The CurseForge fingerprint is implemented twice: electron/cf-fingerprint.js
// (main process, CommonJS) and src/lib/cf-fingerprint.ts (renderer). If they
// ever disagree, the publish/share gate silently stops recognising CurseForge
// files. Run by `npm run typecheck`. Needs Node 22.18+ (strips TS types).
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";
import { cfFingerprint as rendererFp } from "../src/lib/cf-fingerprint.ts";

const { cfFingerprint: mainFp } = createRequire(import.meta.url)("../electron/cf-fingerprint.js");

const samples = [
  new Uint8Array(0),
  new TextEncoder().encode("a"),
  new TextEncoder().encode("ab"),
  new TextEncoder().encode("abc"),
  new TextEncoder().encode("abcd \t\r\nefg"),
  ...Array.from({ length: 50 }, (_, i) => new Uint8Array(randomBytes(i * 37 + 1))),
];
// Whitespace bytes must not count (that's what makes it CurseForge's fingerprint).
const known = mainFp(new TextEncoder().encode("a b\nc"));
if (known !== mainFp(new TextEncoder().encode("abc"))) {
  console.error("cf-fingerprint: whitespace is not being stripped.");
  process.exit(1);
}
for (const s of samples) {
  if (mainFp(s) !== rendererFp(s)) {
    console.error(`cf-fingerprint: main.js and renderer disagree on a ${s.length}-byte input.`);
    process.exit(1);
  }
}
console.log("cf-fingerprint: main.js and renderer agree.");
