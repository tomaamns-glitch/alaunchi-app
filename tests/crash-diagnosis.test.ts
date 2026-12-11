// electron/crash-diagnosis.js — lo que el diagnóstico lee de los jars y del log.
import { createRequire } from "node:module";
import { describe, expect, test } from "vitest";

const require = createRequire(import.meta.url);
const { _internal } = require("../electron/crash-diagnosis.js");
const { redact, matchesFabricRange, matchesMavenRange, parseModsToml } = _internal;

describe("redact (los hs_err llevan la línea de comandos con el token)", () => {
  test("oculta el token de Minecraft, xuid y clientId", () => {
    const out = redact("java --accessToken abc.def.ghi --xuid 12345 --clientId xyz --username Steve");
    expect(out).not.toContain("abc.def.ghi");
    expect(out).not.toContain("12345");
    expect(out).not.toContain("xyz");
    expect(out).toContain("--username Steve");
  });

  test("oculta cualquier JWT suelto", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    expect(redact(`token=${jwt} fin`)).toBe("token=[token oculto] fin");
  });

  test("quita el nombre de usuario de Windows de las rutas", () => {
    expect(redact("C:\\Users\\adrian\\.alaunchi\\x")).not.toContain("adrian");
  });

  test("no rompe con null o vacío", () => {
    expect(redact(null)).toBe("");
    expect(redact("")).toBe("");
  });
});

describe("matchesFabricRange (fabric.mod.json → depends.minecraft)", () => {
  test.each([
    [">=1.20 <1.21", "1.20.1", true],
    [">=1.20 <1.21", "1.21", false],
    ["~1.20.1", "1.20.1", true],
    ["1.20.x", "1.20.4", true],
    ["1.20.x", "1.21.1", false],
    ["*", "1.8.9", true],
    [["1.19.2", "1.20.1"], "1.20.1", true],
    [["1.19.2", "1.20.1"], "1.18.2", false],
  ])("%j con %s → %s", (range, mc, expected) => {
    expect(matchesFabricRange(range, mc)).toBe(expected);
  });

  test("versión que no se entiende → null (no se acusa al mod)", () => {
    expect(matchesFabricRange(">=1.20", "snapshot-raro")).toBeNull();
  });
});

describe("matchesMavenRange (mods.toml → versionRange)", () => {
  test.each([
    ["[1.20,1.21)", "1.20.1", true],
    ["[1.20,1.21)", "1.21", false],
    ["[1.20.1]", "1.20.1", true],
    ["[1.20.1]", "1.20.2", false],
    ["[1.19,)", "1.21.4", true],
    ["(,1.18]", "1.20.1", false],
    ["*", "1.20.1", true],
    ["1.20.1", "1.16.5", true], // sin corchetes = recomendación, no requisito
  ])("%s con %s → %s", (range, mc, expected) => {
    expect(matchesMavenRange(range, mc)).toBe(expected);
  });
});

describe("parseModsToml", () => {
  test("lee mods y dependencias en tablas [[...]]", () => {
    const toml = `
modLoader="javafml"
[[mods]]
modId="create"
version="0.5.1"
[[dependencies.create]]
modId="minecraft"
mandatory=true
versionRange="[1.20.1,1.20.2)"
[[dependencies.create]]
modId="flywheel"
type="required"
`;
    const { mods, deps } = parseModsToml(toml);
    expect(mods.map((m: { modId: string }) => m.modId)).toEqual(["create"]);
    expect(deps.map((d: { modId: string }) => d.modId)).toEqual(["minecraft", "flywheel"]);
    expect(deps[0].owner).toBe("create");
    expect(deps[0].versionRange).toBe("[1.20.1,1.20.2)");
  });

  test("ignora comentarios y entiende arrays en línea", () => {
    const toml = `# comentario
mods = [ { modId = "jei", version = "15.0" } ]
dependencies.jei = [ { modId = "forge", mandatory = true } ]`;
    const { mods, deps } = parseModsToml(toml);
    expect(mods[0].modId).toBe("jei");
    expect(deps[0]).toMatchObject({ owner: "jei", modId: "forge" });
  });
});
