import { mat4, vec3 } from "gl-matrix";
import { Structure, StructureRenderer, type Resources } from "deepslate";
import { readInstanceFile } from "@/services/electron";
import { base64ToBytes } from "@/lib/emotecraft";
import { parseSchematic } from "@/lib/schematic-parser";
import { resourcesForStructure } from "@/lib/schematic-mod-resources";

/** Snapshot of a schematic for its row in the instance manager: the structure
 *  rendered once with deepslate (same engine as SchematicViewer3D) from an
 *  isometric-ish angle, in orthographic projection so it always fills the box.
 *
 *  Costly bits are kept in check: one thumbnail at a time (a queue), the mesh is
 *  built a few chunks per frame, files/structures that are too big are skipped
 *  (the row keeps its generic icon) and results — failures included — are kept
 *  in memory and in IndexedDB by sha1, so each file is rendered once per PC. */

/** Render size (square) before scaling down: a smoother downscale than
 *  rendering at the final size straight away. */
const RENDER_SIZE = 256;
const OUTPUT_SIZE = 128;
/** Parsing is synchronous: past this the file isn't read just for a thumbnail. */
const MAX_THUMB_FILE_BYTES = 6 * 1024 * 1024;
/** Past this many blocks the row keeps the generic icon. */
const MAX_THUMB_BLOCKS = 150_000;
const CHUNK_SIZE = 8;
const BLOCKS_PER_STEP = 2_000;
const FRAME_BUDGET_MS = 10;
/** Camera angles (radians), same convention as the viewer's OrbitCamera. */
const PITCH = 0.6;
const YAW = 0.75;

const DB_NAME = "alaunchi-schematic-thumbs";
const STORE = "thumbs";
/** Bump to throw away every cached thumbnail (e.g. after changing the angle). */
const CACHE_VERSION = 3;

/** null = no thumbnail for this file (too big, unreadable…). */
type ThumbResult = string | null;

const memory = new Map<string, Promise<ThumbResult>>();

// ─── IndexedDB cache ──────────────────────────────────────────────────────────

let dbPromise: Promise<IDBDatabase | null> | null = null;
function openDb(): Promise<IDBDatabase | null> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

async function dbGet(key: string): Promise<ThumbResult | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result === undefined ? undefined : (req.result as ThumbResult));
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

async function dbPut(key: string, value: ThumbResult): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    db.transaction(STORE, "readwrite").objectStore(STORE).put(value, key);
  } catch {
    /* cache only */
  }
}

// ─── Queue (one render at a time) ─────────────────────────────────────────────

let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}

const nextFrame = () => new Promise<void>((res) => setTimeout(res, 0));

// ─── Rendering ────────────────────────────────────────────────────────────────

type PlacedBlock = ReturnType<Structure["getBlocks"]>[number];

interface ChunkBuilderInternals {
  structure: unknown;
  updateStructureBuffers(chunkPositions?: [number, number, number][]): void;
}

/** Blocks grouped by CHUNK_SIZE³ chunk, then into steps of whole chunks. */
function planSteps(structure: Structure): { blocks: PlacedBlock[]; chunks: [number, number, number][] }[] {
  const byChunk = new Map<string, { pos: [number, number, number]; blocks: PlacedBlock[] }>();
  for (const b of structure.getBlocks()) {
    const pos: [number, number, number] = [
      Math.floor(b.pos[0] / CHUNK_SIZE),
      Math.floor(b.pos[1] / CHUNK_SIZE),
      Math.floor(b.pos[2] / CHUNK_SIZE),
    ];
    const key = pos.join(",");
    let entry = byChunk.get(key);
    if (!entry) byChunk.set(key, (entry = { pos, blocks: [] }));
    entry.blocks.push(b);
  }
  const steps: { blocks: PlacedBlock[]; chunks: [number, number, number][] }[] = [];
  let current = { blocks: [] as PlacedBlock[], chunks: [] as [number, number, number][] };
  for (const c of byChunk.values()) {
    current.blocks.push(...c.blocks);
    current.chunks.push(c.pos);
    if (current.blocks.length >= BLOCKS_PER_STEP) {
      steps.push(current);
      current = { blocks: [], chunks: [] };
    }
  }
  if (current.chunks.length > 0) steps.push(current);
  return steps;
}

const NOT_DRAWN = new Set(["minecraft:air", "minecraft:cave_air", "minecraft:void_air", "minecraft:structure_void"]);
const isSolid = (b: PlacedBlock) => !NOT_DRAWN.has(b.state.getName().toString());

/** Bounding box of the non-air blocks (schematic boxes often have air margins). */
function solidBounds(structure: Structure): { min: vec3; max: vec3 } | null {
  const min = vec3.fromValues(Infinity, Infinity, Infinity);
  const max = vec3.fromValues(-Infinity, -Infinity, -Infinity);
  let any = false;
  for (const b of structure.getBlocks()) {
    if (!isSolid(b)) continue;
    any = true;
    for (let i = 0; i < 3; i++) {
      if (b.pos[i] < min[i]) min[i] = b.pos[i];
      if (b.pos[i] + 1 > max[i]) max[i] = b.pos[i] + 1;
    }
  }
  return any ? { min, max } : null;
}

async function renderStructure(structure: Structure, resources: Resources): Promise<ThumbResult> {
  if (structure.getBlocks().length > MAX_THUMB_BLOCKS) return null;
  const bounds = solidBounds(structure);
  if (!bounds) return null;

  const canvas = document.createElement("canvas");
  canvas.width = RENDER_SIZE;
  canvas.height = RENDER_SIZE;
  const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true, antialias: true, alpha: true, premultipliedAlpha: false });
  if (!gl) throw new Error("WebGL no disponible");
  try {
    const renderer = new StructureRenderer(gl, Structure.EMPTY, resources, { chunkSize: CHUNK_SIZE, useInvisibleBlockBuffer: false });
    renderer.setViewport(0, 0, RENDER_SIZE, RENDER_SIZE);

    // Same progressive build as the viewer: each step's builder sees only that
    // step's blocks, while neighbour lookups (face culling) see the whole thing.
    const builder = (renderer as unknown as { chunkBuilder: ChunkBuilderInternals }).chunkBuilder;
    const size = structure.getSize();
    const steps = planSteps(structure);
    let i = 0;
    while (i < steps.length) {
      const frameStart = performance.now();
      do {
        const step = steps[i++];
        builder.structure = { getBlocks: () => step.blocks, getBlock: (p: [number, number, number]) => structure.getBlock(p), getSize: () => size };
        try {
          builder.updateStructureBuffers(step.chunks);
        } catch (e) {
          console.warn("[schematic-thumbnail] build step failed:", e);
        }
      } while (i < steps.length && performance.now() - frameStart < FRAME_BUDGET_MS);
      await nextFrame();
    }
    builder.structure = structure;
    if (gl.isContextLost()) throw new Error("Contexto WebGL perdido");

    const center = vec3.lerp(vec3.create(), bounds.min, bounds.max, 0.5);
    const view = mat4.create();
    mat4.rotate(view, view, PITCH, [1, 0, 0]);
    mat4.rotate(view, view, YAW, [0, 1, 0]);
    mat4.translate(view, view, [-center[0], -center[1], -center[2]]);
    // Frame the blocks themselves, not the schematic's box (corners of a box
    // seen at an angle leave a lot of empty space): each block is a unit cube,
    // whose projection reaches |row|·½ around its projected centre.
    const ext = [0, 1, 2].map((r) => (Math.abs(view[r]) + Math.abs(view[r + 4]) + Math.abs(view[r + 8])) / 2);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const p = vec3.create();
    for (const b of structure.getBlocks()) {
      if (!isSolid(b)) continue;
      vec3.set(p, b.pos[0] + 0.5, b.pos[1] + 0.5, b.pos[2] + 0.5);
      vec3.transformMat4(p, p, view);
      minX = Math.min(minX, p[0] - ext[0]); maxX = Math.max(maxX, p[0] + ext[0]);
      minY = Math.min(minY, p[1] - ext[1]); maxY = Math.max(maxY, p[1] + ext[1]);
      minZ = Math.min(minZ, p[2] - ext[2]); maxZ = Math.max(maxZ, p[2] + ext[2]);
    }
    // Square frame around the projected box, with a little margin.
    const half = (Math.max(maxX - minX, maxY - minY) / 2) * 1.06;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const proj = mat4.ortho(mat4.create(), cx - half, cx + half, cy - half, cy + half, -maxZ - 1, -minZ + 1);
    // deepslate derives its projection from the canvas' CSS size (0 off-DOM).
    (renderer as unknown as { projMatrix: mat4 }).projMatrix = proj;

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    renderer.drawStructure(view);

    const out = document.createElement("canvas");
    out.width = OUTPUT_SIZE;
    out.height = OUTPUT_SIZE;
    const ctx = out.getContext("2d");
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
    return out.toDataURL("image/webp", 0.9);
  } finally {
    // No renderer.dispose() in deepslate: free the GPU memory now (Chromium
    // caps live contexts at ~16).
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

// ─── Public API ───────────────────────────────────────────────────────────────

export interface SchematicThumbSource {
  modpackId: string;
  path: string;
  size: number;
  sha1: string | null;
}

/** Data URL of the schematic's thumbnail, or null if it has none. Never throws. */
export function getSchematicThumbnail(file: SchematicThumbSource, mcVersion: string, resources: Resources): Promise<ThumbResult> {
  const id = file.sha1 ?? `${file.modpackId}/${file.path}:${file.size}`;
  const key = `v${CACHE_VERSION}:${mcVersion}:${id}`;
  const cached = memory.get(key);
  if (cached) return cached;

  const job = (async (): Promise<ThumbResult> => {
    const stored = file.sha1 ? await dbGet(key) : undefined;
    if (stored !== undefined) return stored;
    if (file.size > MAX_THUMB_FILE_BYTES) return null;
    // Only a real answer is stored: a read error or a GPU hiccup can work next time.
    const { result, persist } = await enqueue(async () => {
      try {
        const base64 = await readInstanceFile(file.modpackId, file.path);
        await nextFrame();
        const fileName = file.path.slice(file.path.lastIndexOf("/") + 1);
        let structure: Structure;
        try {
          structure = parseSchematic(base64ToBytes(base64), fileName);
        } catch {
          return { result: null, persist: true }; // broken or too big: same next time
        }
        await nextFrame();
        // Modded blocks drawn with the instance's own mods/ jars.
        const withMods = await resourcesForStructure(resources, file.modpackId, structure);
        return { result: await renderStructure(structure, withMods), persist: true };
      } catch (e) {
        console.warn(`[schematic-thumbnail] ${file.path}:`, e);
        return { result: null, persist: false };
      }
    });
    if (file.sha1 && persist) void dbPut(key, result);
    else if (!persist) memory.delete(key);
    return result;
  })();
  memory.set(key, job);
  return job;
}
