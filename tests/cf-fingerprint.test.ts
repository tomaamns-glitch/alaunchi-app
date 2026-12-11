// El fingerprint de CurseForge está dos veces (main y renderer): deben dar lo mismo,
// o un mod se identificaría en un sitio y no en el otro.
import { createRequire } from "node:module";
import { describe, expect, test } from "vitest";
import { cfFingerprint, isCfCheckable } from "@/lib/cf-fingerprint";

const require = createRequire(import.meta.url);
const main = require("../electron/cf-fingerprint.js");

function randomBytes(n: number, seed: number) {
  const out = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    out[i] = x & 0xff;
  }
  return out;
}

describe("cfFingerprint", () => {
  test.each([0, 1, 3, 4, 5, 1000, 65537])("main y renderer coinciden (%i bytes)", (n) => {
    const bytes = randomBytes(n, n + 7);
    expect(cfFingerprint(bytes)).toBe(main.cfFingerprint(Buffer.from(bytes)));
  });

  test("ignora espacios, tabuladores y saltos de línea (como CurseForge)", () => {
    const a = new TextEncoder().encode("hola mundo\n");
    const b = new TextEncoder().encode("hola\tmundo");
    expect(cfFingerprint(a)).toBe(cfFingerprint(b));
  });

  test("es un entero de 32 bits sin signo", () => {
    const fp = cfFingerprint(randomBytes(500, 1));
    expect(Number.isInteger(fp)).toBe(true);
    expect(fp).toBeGreaterThanOrEqual(0);
    expect(fp).toBeLessThan(2 ** 32);
  });

  test("solo se calculan para .jar y .zip", () => {
    expect(isCfCheckable("mods/sodium.jar")).toBe(true);
    expect(isCfCheckable("resourcepacks/Faithful.ZIP")).toBe(true);
    expect(isCfCheckable("config/sodium.json")).toBe(false);
  });
});
