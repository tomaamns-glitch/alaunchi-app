// electron/content-dedupe.js — que una descarga no meta un mod que ya está en la instancia.
// Los "jars" son archivos de texto: jarOwnIds se sustituye por uno que lee los ids del
// contenido ("ids:fabric-api,fabric"), así no hacen falta jars de verdad.
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const require = createRequire(import.meta.url);
const { createContentDedupe } = require("../electron/content-dedupe.js");

const sha1Of = async (p: string) => createHash("sha1").update(await fs.readFile(p)).digest("hex");
const fakeJarIds = async (p: string) => {
  const m = /^ids:(.*)$/m.exec(await fs.readFile(p, "utf8"));
  return m ? m[1].split(",") : [];
};

let inst: string;
let n = 0;
const dedupe = () => createContentDedupe({ cachedSha1: sha1Of, hashFileSha1: sha1Of, jarOwnIds: fakeJarIds });

/** Simula mc:download-instance-file con dedupe: "descarga" `content` como `rel`. */
async function download(d: ReturnType<typeof dedupe>, rel: string, content: string) {
  const target = path.join(inst, rel);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp.${process.pid}.${(n++).toString(36)}`;
  await fs.writeFile(tmp, content);
  return d.placeUnlessDuplicate("test", inst, rel, tmp, target, await sha1Of(tmp));
}
const list = async (dir: string) => (await fs.readdir(path.join(inst, dir))).sort();

beforeEach(async () => {
  inst = await fs.mkdtemp(path.join(os.tmpdir(), "alaunchi-test-"));
});
afterEach(async () => {
  await fs.rm(inst, { recursive: true, force: true });
});

describe("placeUnlessDuplicate", () => {
  test("la primera descarga entra", async () => {
    const d = dedupe();
    expect(await download(d, "mods/fabric-api-a.jar", "ids:fabric-api\nv1")).toBeNull();
    expect(await list("mods")).toEqual(["fabric-api-a.jar"]);
  });

  test("mismos bytes con otro nombre → same-file", async () => {
    const d = dedupe();
    await download(d, "mods/a.jar", "ids:sodium\nv1");
    const r = await download(d, "mods/copia.jar", "ids:sodium\nv1");
    expect(r).toMatchObject({ skipped: "same-file", existingPath: "mods/a.jar" });
    expect(await list("mods")).toEqual(["a.jar"]); // y el temporal se borra
  });

  test("otra build del mismo mod (otra web) → same-mod", async () => {
    const d = dedupe();
    await download(d, "mods/fabric-api-modrinth.jar", "ids:fabric-api,fabric\nv1");
    const r = await download(d, "mods/fabric-api-curseforge.jar", "ids:fabric-api\nv2");
    expect(r).toMatchObject({ skipped: "same-mod", existingPath: "mods/fabric-api-modrinth.jar", modIds: ["fabric-api"] });
  });

  test("cuenta aunque el que hay esté desactivado", async () => {
    const d = dedupe();
    await fs.mkdir(path.join(inst, "mods"));
    await fs.writeFile(path.join(inst, "mods/jei.jar.disabled"), "ids:jei\nv1");
    const r = await download(d, "mods/jei-new.jar", "ids:jei\nv2");
    expect(r).toMatchObject({ skipped: "same-mod", existingPath: "mods/jei.jar.disabled" });
  });

  test("pisar el mismo nombre (actualizar) no es un duplicado de sí mismo", async () => {
    const d = dedupe();
    await download(d, "mods/jei.jar", "ids:jei\nv1");
    expect(await download(d, "mods/jei.jar", "ids:jei\nv2")).toBeNull();
    expect(await fs.readFile(path.join(inst, "mods/jei.jar"), "utf8")).toContain("v2");
  });

  test("un mod distinto entra", async () => {
    const d = dedupe();
    await download(d, "mods/jei.jar", "ids:jei\nv1");
    expect(await download(d, "mods/emi.jar", "ids:emi\nv1")).toBeNull();
  });

  test("fuera de mods/ solo cuentan los bytes, no los ids", async () => {
    const d = dedupe();
    await download(d, "resourcepacks/faithful.zip", "pack v1");
    expect(await download(d, "resourcepacks/faithful-2.zip", "pack v1")).toMatchObject({ skipped: "same-file" });
    expect(await download(d, "resourcepacks/otro.zip", "pack v2")).toBeNull();
  });

  test("dos descargas a la vez de la misma dependencia: solo entra una", async () => {
    const d = dedupe();
    const [a, b] = await Promise.all([
      download(d, "mods/fabric-api-1.jar", "ids:fabric-api\nv1"),
      download(d, "mods/fabric-api-2.jar", "ids:fabric-api\nv2"),
    ]);
    expect([a, b].filter((r) => r === null)).toHaveLength(1);
    expect(await list("mods")).toHaveLength(1);
  });
});
