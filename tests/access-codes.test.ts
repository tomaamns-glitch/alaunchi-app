// Códigos de acceso: formato, claves de Firebase y el cifrado del token de lectura
// de los repos privados (nunca debe poder leerse sin el código).
import { describe, expect, test, vi } from "vitest";

// Nada de Firebase de verdad en las pruebas.
vi.mock("@/lib/firebase", () => ({ rtdb: {}, functions: {} }));
vi.mock("@/services/instance-ownership", () => ({ claimMyInstances: vi.fn() }));
vi.mock("@/services/firebase-session", () => ({ ensureFirebaseSession: vi.fn() }));
vi.mock("@/lib/secure-store", () => ({ SECRET_KEYS: {}, getSecret: vi.fn(), setSecret: vi.fn() }));

const { normalizeCode, formatCode, grantKey, __test } = await import("@/services/access-codes");
const { encryptToken, decryptToken, parseEntry } = __test;

describe("formato del código", () => {
  test("da igual cómo se escriba: guiones, espacios y minúsculas", () => {
    expect(normalizeCode("abcde-fghjk")).toBe("ABCDEFGHJK");
    expect(normalizeCode(" ABCDE FGHJK ")).toBe("ABCDEFGHJK");
  });

  test("se muestra como ABCDE-FGHJK", () => {
    expect(formatCode("ABCDEFGHJK")).toBe("ABCDE-FGHJK");
    expect(formatCode("CORTO")).toBe("CORTO");
  });
});

describe("grantKey", () => {
  test("es igual para dos formas de escribir el mismo repo", () => {
    expect(grantKey("https://github.com/Ana/Packs", "survival-x7k2")).toBe(grantKey("ana/packs", "survival-x7k2"));
  });

  test("no deja caracteres prohibidos en claves de Firebase", () => {
    expect(grantKey("https://github.com/ana/mis.packs", "v1.2#x")).not.toMatch(/[.#$[\]/]/);
  });

  test("distingue el mismo id en repos de creadores distintos", () => {
    expect(grantKey("ana/packs", "survival")).not.toBe(grantKey("luis/packs", "survival"));
  });

  test("un repo no válido lanza", () => {
    expect(() => grantKey("esto no es un repo", "x")).toThrow();
  });
});

describe("cifrado del token de lectura", () => {
  const token = "token-de-prueba-secreto";

  test("con el código correcto se recupera", async () => {
    const payload = await encryptToken("ABCDEFGHJK", token);
    expect(await decryptToken("ABCDEFGHJK", payload)).toBe(token);
  });

  test("el token no aparece en claro en lo que se guarda", async () => {
    const payload = await encryptToken("ABCDEFGHJK", token);
    expect(JSON.stringify(payload)).not.toContain("secreto");
  });

  test("con otro código no se puede leer", async () => {
    const payload = await encryptToken("ABCDEFGHJK", token);
    await expect(decryptToken("ZZZZZZZZZZ", payload)).rejects.toThrow();
  });

  test("cifrar dos veces da resultados distintos (sal e IV aleatorios)", async () => {
    const a = await encryptToken("ABCDEFGHJK", token);
    const b = await encryptToken("ABCDEFGHJK", token);
    expect(a.ct).not.toBe(b.ct);
  });
});

describe("parseEntry (lo que hay en codeIndex)", () => {
  test("entrada v2 válida", () => {
    const raw = JSON.stringify({ v: 2, repoUrl: "https://github.com/a/b", modpackId: "x" });
    expect(parseEntry(raw)).toMatchObject({ repoUrl: "https://github.com/a/b", modpackId: "x" });
  });

  test("los códigos antiguos (un id suelto) se reconocen como legacy", () => {
    expect(parseEntry("survival")).toBe("legacy");
  });

  test("basura o JSON incompleto → null", () => {
    expect(parseEntry("{roto")).toBeNull();
    expect(parseEntry(JSON.stringify({ v: 1, repoUrl: "x" }))).toBeNull();
    expect(parseEntry(42)).toBeNull();
    expect(parseEntry("")).toBeNull();
  });
});
