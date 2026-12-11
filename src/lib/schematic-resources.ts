import { BlockColors, BlockDefinition, BlockModel, Identifier, TextureAtlas, type Resources } from "deepslate";
import type { SchematicAssetsBundle } from "@/services/electron";

function base64ToBlob(base64: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: "image/png" });
}

type Json = Record<string, any>;

const withNs = (id: string) => (id.includes(":") ? id : `minecraft:${id}`);

// Blocks that are full cubes but see-through: hiding the faces next to them
// would leave holes. Checked against the block id and its textures.
const SEE_THROUGH = /glass|leaves|ice|slime|honey|barrier|spawner|beacon|cobweb|scaffolding|mangrove_roots|vault|trial_spawner/;

/** True when a model (following its parents) is exactly one full 16×16×16
 *  element with all six faces, not rotated, and not cutout/translucent. */
function isFullCubeModel(models: Record<string, unknown>, id: string): boolean {
  let model = models[withNs(id)] as Json | undefined;
  let elements: Json[] | undefined;
  let renderType: string | undefined;
  const textures: string[] = [];
  for (let depth = 0; model && depth < 16; depth++) {
    renderType ??= model.render_type;
    if (model.textures) textures.push(...Object.values(model.textures as Record<string, string>));
    if (!elements && Array.isArray(model.elements)) elements = model.elements;
    if (!model.parent) break;
    model = models[withNs(model.parent)] as Json | undefined;
  }
  if (renderType && !/solid/.test(renderType)) return false;
  if (textures.some((t) => SEE_THROUGH.test(t))) return false;
  if (!elements || elements.length !== 1) return false;
  const [e] = elements;
  const full = (v: unknown, n: number) => Array.isArray(v) && v.every((c) => c === n);
  if (!full(e.from, 0) || !full(e.to, 16) || e.rotation) return false;
  const faces = e.faces ?? {};
  return ["down", "up", "north", "south", "west", "east"].every((f) => !!faces[f]);
}

/** Every model a blockstates file can use (variants and multipart). */
function modelsOf(blockstate: Json): string[] {
  const out: string[] = [];
  const take = (v: unknown) => {
    for (const m of Array.isArray(v) ? v : [v]) if (m && typeof (m as Json).model === "string") out.push((m as Json).model);
  };
  if (blockstate.variants) Object.values(blockstate.variants).forEach(take);
  if (Array.isArray(blockstate.multipart)) blockstate.multipart.forEach((part: Json) => take(part.apply));
  return out;
}

/** Blocks whose every model is an opaque full cube — their neighbours' touching
 *  faces can be skipped. Without this every face of every block got meshed: a
 *  ~44k-block redstone farm went past a million faces and froze the app. */
function opaqueBlocks(bundle: SchematicAssetsBundle): Set<string> {
  const opaque = new Set<string>();
  for (const [id, json] of Object.entries(bundle.blockstates)) {
    if (SEE_THROUGH.test(id)) continue;
    const models = modelsOf(json as Json);
    if (models.length > 0 && models.every((m) => isFullCubeModel(bundle.models, m))) opaque.add(withNs(id));
  }
  return opaque;
}

/** Blocks renamed between versions, both ways round: a schematic saved in one
 *  version and shown with another version's assets would otherwise lose them
 *  (a 1.20.1 build's "grass" doesn't exist in 1.21's assets). */
const RENAMED_BLOCKS: [string, string][] = [
  ["minecraft:grass", "minecraft:short_grass"], // 1.20.3
  ["minecraft:grass_path", "minecraft:dirt_path"], // 1.17
  ["minecraft:chain", "minecraft:iron_chain"], // 1.21.9
];

/** Textures deepslate asks for under a name the game doesn't use. */
const TEXTURE_ALIASES: Record<string, string> = {
  // The banner's pole and cloth (banner/base.png is only the "base" pattern mask).
  "minecraft:entity/banner/banner_base": "minecraft:entity/banner_base",
};

/** Texture atlas with every texture at its own size. deepslate's
 *  TextureAtlas.fromBlobs copies only the top-left 16×16 of each one, which is
 *  right for block textures (animated ones are vertical strips of 16×16
 *  frames) but not for the entity textures its special renderers use (a chest
 *  is 64×64, a sign 64×32): their model UVs span the whole image. Shelf-packed
 *  into a square power-of-two canvas; slot 0 (top-left 16×16) holds the
 *  "missing" pattern, which is what TextureAtlas returns for unknown ids. */
interface DecodedTexture {
  id: string;
  img: ImageBitmap;
  w: number;
  h: number;
}

async function decodeTextures(textures: Record<string, string>): Promise<DecodedTexture[]> {
  const items = await Promise.all(
    Object.entries(textures).map(async ([id, base64]) => {
      try {
        const img = await createImageBitmap(base64ToBlob(base64));
        // Animated textures are vertical strips of square frames: the first
        // frame only. Entity textures are drawn whole (64×32 signs etc.).
        const w = img.width;
        const isEntity = id.slice(id.indexOf(":") + 1).startsWith("entity/");
        const h = !isEntity && img.height > w && img.height % w === 0 ? w : img.height;
        return w > 0 && h > 0 ? { id, img, w, h } : null;
      } catch {
        return null;
      }
    })
  );
  return items.filter((x): x is DecodedTexture => !!x);
}

async function buildAtlas(decoded: DecodedTexture[]): Promise<TextureAtlas> {
  const items = [...decoded].sort((a, b) => b.h - a.h || b.w - a.w);

  const area = items.reduce((n, t) => n + t.w * t.h, 256);
  let size = 16;
  while (size * size < area) size *= 2;
  const maxSide = Math.max(16, ...items.map((t) => t.w));
  while (size < maxSide) size *= 2;

  // Shelf packing; grow the canvas and retry until everything fits.
  let placed: Map<string, [number, number]>;
  for (;;) {
    placed = new Map();
    let x = 16; // 0..16 of the first shelf: the "missing" texture
    let y = 0;
    let shelf = Math.max(16, items[0]?.h ?? 16);
    let fits = true;
    for (const t of items) {
      if (x + t.w > size) {
        y += shelf;
        x = 0;
        shelf = t.h;
      }
      if (y + t.h > size) {
        fits = false;
        break;
      }
      placed.set(t.id, [x, y]);
      x += t.w;
    }
    if (fits) break;
    size *= 2;
  }

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, 16, 16);
  ctx.fillStyle = "magenta";
  ctx.fillRect(0, 0, 8, 8);
  ctx.fillRect(8, 8, 8, 8);
  const idMap: Record<string, [number, number, number, number]> = {};
  for (const t of items) {
    const [x, y] = placed.get(t.id)!;
    ctx.drawImage(t.img, 0, 0, t.w, t.h, x, y, t.w, t.h);
    idMap[t.id] = [x / size, y / size, (x + t.w) / size, (y + t.h) / size];
  }
  return new TextureAtlas(ctx.getImageData(0, 0, size, size), idMap);
}

/** The vanilla bundle each Resources was built from, and its decoded textures
 *  (decoding ~1500 PNGs is the slow part: done once per MC version). */
const vanillaOf = new WeakMap<Resources, { bundle: SchematicAssetsBundle; decoded: DecodedTexture[] }>();

/** Builds a deepslate Resources object (blockstates, models, texture atlas)
 *  from a raw asset bundle extracted from a Minecraft version's vanilla client
 *  jar. Blocks from mods (not in the vanilla jar) simply have no definition —
 *  deepslate skips them silently rather than crashing — unless their assets are
 *  added with extendSchematicResources. */
export async function buildSchematicResources(bundle: SchematicAssetsBundle): Promise<Resources> {
  const decoded = await decodeTextures(bundle.textures);
  const resources = await assembleResources(bundle, decoded);
  vanillaOf.set(resources, { bundle, decoded });
  return resources;
}

/** Vanilla Resources (from buildSchematicResources) plus modded blocks' assets
 *  (getSchematicModAssets). Returns `base` itself when there's nothing to add. */
export async function extendSchematicResources(base: Resources, extra: SchematicAssetsBundle): Promise<Resources> {
  const vanilla = vanillaOf.get(base);
  if (!vanilla || Object.keys(extra.blockstates).length === 0) return base;
  const merged: SchematicAssetsBundle = {
    blockstates: { ...vanilla.bundle.blockstates, ...extra.blockstates },
    models: { ...vanilla.bundle.models, ...extra.models },
    textures: { ...vanilla.bundle.textures, ...extra.textures },
  };
  const decoded = vanilla.decoded.concat(await decodeTextures(extra.textures));
  addModTints(extra);
  const resources = await assembleResources(merged, decoded);
  vanillaOf.set(resources, vanilla);
  return resources;
}

const FOLIAGE_TINT: [number, number, number] = [0x48 / 255, 0xb5 / 255, 0x18 / 255];
const GRASS_TINT: [number, number, number] = [124 / 255, 189 / 255, 107 / 255];
const WATER_TINT: [number, number, number] = [0x3f / 255, 0x76 / 255, 0xe4 / 255];

/** deepslate tints by the block's name WITHOUT namespace (BlockColors.maple_leaves)
 *  and only knows vanilla blocks, so a mod's leaves came out grey. For modded
 *  blocks with tinted faces, guess the biome colour from the name. Never
 *  overrides an entry deepslate already has. */
function addModTints(extra: SchematicAssetsBundle) {
  const colors = BlockColors as Record<string, (props: Record<string, string>) => [number, number, number]>;
  const tinted = (modelId: string, depth = 0): boolean => {
    // Vanilla parents with tinted faces that mods build on.
    if (/^minecraft:block\/(leaves|tinted_cross|tinted_flower_pot_cross|grass_block|vine|lily_pad)$/.test(withNs(modelId))) return true;
    const model = extra.models[withNs(modelId)] as Json | undefined;
    if (!model || depth > 16) return false;
    if (Array.isArray(model.elements) && model.elements.some((e: Json) => Object.values(e?.faces ?? {}).some((f: any) => f?.tintindex !== undefined))) return true;
    return typeof model.parent === "string" && tinted(model.parent, depth + 1);
  };
  for (const [id, json] of Object.entries(extra.blockstates)) {
    const name = id.slice(id.indexOf(":") + 1);
    if (colors[name] || !modelsOf(json as Json).some((m) => tinted(m))) continue;
    const tint = /leaves|vine|hedge|bush|foliage/.test(name)
      ? FOLIAGE_TINT
      : /grass|fern|sprout|moss|clover|lily_pad/.test(name)
        ? GRASS_TINT
        : /water/.test(name)
          ? WATER_TINT
          : null;
    if (tint) colors[name] = () => tint;
  }
}

async function assembleResources(bundle: SchematicAssetsBundle, decoded: DecodedTexture[]): Promise<Resources> {
  const blockDefinitions: Record<string, BlockDefinition> = {};
  for (const [id, json] of Object.entries(bundle.blockstates)) {
    try {
      blockDefinitions[id] = BlockDefinition.fromJson(json);
    } catch {
      /* a mod's blockstate in a format deepslate can't read: not drawn */
    }
  }
  const alias = new Map<string, string>();
  for (const [a, b] of RENAMED_BLOCKS) {
    if (!blockDefinitions[a] && blockDefinitions[b]) alias.set(a, b);
    else if (!blockDefinitions[b] && blockDefinitions[a]) alias.set(b, a);
  }
  const resolve = (id: { toString(): string }) => {
    const key = id.toString();
    return alias.get(key) ?? key;
  };

  const blockModels: Record<string, BlockModel> = {};
  for (const [id, json] of Object.entries(bundle.models)) {
    try {
      blockModels[id] = BlockModel.fromJson(json);
    } catch {
      /* unreadable model (custom loaders of some mods): not drawn */
    }
  }
  // Resolves `parent` chains (e.g. cube_all -> cube -> block/block) now, once,
  // rather than re-walking them on every mesh build.
  for (const model of Object.values(blockModels)) {
    try {
      model.flatten({ getBlockModel: (id) => blockModels[id.toString()] ?? null });
    } catch {
      /* broken parent chain: left as is */
    }
  }

  const atlas = await buildAtlas(decoded);
  const opaque = opaqueBlocks(bundle);

  return {
    getBlockDefinition: (id) => blockDefinitions[resolve(id)] ?? null,
    getBlockModel: (id) => blockModels[id.toString()] ?? null,
    getTextureUV: (id) => {
      const alias = TEXTURE_ALIASES[id.toString()];
      return atlas.getTextureUV(alias ? Identifier.parse(alias) : id);
    },
    getTextureAtlas: () => atlas.getTextureAtlas(),
    // One atlas pixel in UV units: the shader insets each face by half of it so
    // neighbouring textures don't bleed in.
    getPixelSize: () => atlas.getPixelSize(),
    // Faces touching an opaque full cube are hidden (see opaqueBlocks).
    getBlockFlags: (id) => ({ opaque: opaque.has(resolve(id)) }),
    getBlockProperties: () => null,
    getDefaultBlockProperties: () => null,
  };
}
