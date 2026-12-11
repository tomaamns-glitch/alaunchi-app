// Tests electron/content-dedupe.js (the duplicate guard of mc:download-instance-file) with
// real mod jars: `node scripts/test-content-dedupe.mjs <folder with jars>`. The folder needs
//   fabric-api-a.jar, fabric-api-b.jar  — two different builds of Fabric API
//   other.jar                           — any other mod
// It builds a throwaway instance in the system temp folder and deletes it at the end.
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { createContentDedupe } = require("../electron/content-dedupe.js");
const { jarOwnIds } = require("../electron/crash-diagnosis.js");

const src = process.argv[2];
if (!src) {
  console.error("Uso: node scripts/test-content-dedupe.mjs <carpeta con fabric-api-a.jar, fabric-api-b.jar y other.jar>");
  process.exit(2);
}
const sha1Of = async (p) => createHash("sha1").update(await fs.readFile(p)).digest("hex");
const dedupe = createContentDedupe({ cachedSha1: (p) => sha1Of(p), hashFileSha1: sha1Of, jarOwnIds });

const inst = await fs.mkdtemp(path.join(os.tmpdir(), "alaunchi-dedupe-"));
const mods = path.join(inst, "mods");
await fs.mkdir(mods);
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "OK  " : "FAIL"} ${name}${extra ? ` — ${extra}` : ""}`);
  if (!ok) failed++;
};
/** Simulates mc:download-instance-file with dedupe: "downloads" `file` as mods/`name`. */
let n = 0;
const download = async (file, name) => {
  const target = path.join(mods, name);
  const tmp = `${target}.tmp.${process.pid}.${(n++).toString(36)}`;
  await fs.copyFile(path.join(src, file), tmp);
  return dedupe.placeUnlessDuplicate("test", inst, `mods/${name}`, tmp, target, await sha1Of(tmp));
};
const list = async () => (await fs.readdir(mods)).sort();

try {
  check("primera descarga entra", (await download("fabric-api-a.jar", "fabric-api-a.jar")) === null);
  const same = await download("fabric-api-a.jar", "copia-con-otro-nombre.jar");
  check("mismos bytes con otro nombre → same-file", same?.skipped === "same-file", JSON.stringify(same));
  const mod = await download("fabric-api-b.jar", "fabric-api-b.jar");
  check("otra build del mismo mod (otra web) → same-mod", mod?.skipped === "same-mod" && mod.existingPath === "mods/fabric-api-a.jar", JSON.stringify(mod));
  check("otro mod distinto entra", (await download("other.jar", "other.jar")) === null);

  // Disabled copy still counts.
  await fs.rename(path.join(mods, "fabric-api-a.jar"), path.join(mods, "fabric-api-a.jar.disabled"));
  const off = await download("fabric-api-b.jar", "fabric-api-b.jar");
  check("cuenta aunque esté desactivado", off?.skipped === "same-mod", JSON.stringify(off));
  await fs.rename(path.join(mods, "fabric-api-a.jar.disabled"), path.join(mods, "fabric-api-a.jar"));

  // Replacing a file with the same name isn't a duplicate of itself.
  check("pisar el mismo nombre no es duplicado", (await download("fabric-api-b.jar", "fabric-api-a.jar")) === null);

  // Two mods needing the same dependency at once (different builds/names): only one lands.
  await fs.rm(path.join(mods, "fabric-api-a.jar"));
  const [x, y] = await Promise.all([download("fabric-api-a.jar", "fabric-api-a.jar"), download("fabric-api-b.jar", "fabric-api-b.jar")]);
  const files = await list();
  const fabricFiles = files.filter((f) => f.startsWith("fabric-api"));
  check("dos descargas en paralelo → una sola copia", fabricFiles.length === 1 && [x, y].filter(Boolean).length === 1, `${fabricFiles.join(", ")}`);
  check("no quedan temporales", !files.some((f) => f.includes(".tmp.")), files.join(", "));

  const ids = await dedupe.instanceJarIds(inst);
  check("mods:jar-ids lista ids por archivo", Object.keys(ids).length === 2 && Object.values(ids).some((v) => v.includes("fabric-api")), JSON.stringify(ids));
} finally {
  await fs.rm(inst, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} fallo(s)` : "\nTodo bien");
process.exit(failed ? 1 : 0);
