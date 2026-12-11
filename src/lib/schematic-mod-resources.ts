import type { Resources, Structure } from "deepslate";
import { getSchematicModAssets } from "@/services/electron";
import { extendSchematicResources } from "@/lib/schematic-resources";

/** Resources to draw one schematic of one instance: the vanilla ones, plus the
 *  models and textures of its modded blocks taken from that instance's mods/
 *  jars (`mc:get-schematic-mod-assets`). Per instance, the set of modded blocks
 *  only grows: a schematic whose blocks are already loaded reuses the same
 *  Resources (same atlas, no rebuild); a new block rebuilds once with all of them. */

interface Entry {
  loaded: Set<string>;
  resources: Promise<Resources>;
}

/** vanilla Resources → modpackId → what's loaded for it. */
const cache = new WeakMap<Resources, Map<string, Entry>>();

/** Distinct non-vanilla block ids in the structure ("create:shaft"…). */
export function moddedBlocksOf(structure: Structure): string[] {
  const out = new Set<string>();
  for (const b of structure.getBlocks()) {
    const name = b.state.getName();
    if (name.namespace !== "minecraft") out.add(name.toString());
  }
  return [...out];
}

/** Never throws: if the mods can't be read, the vanilla Resources come back
 *  (modded blocks just aren't drawn, as before). */
export function resourcesForStructure(vanilla: Resources, modpackId: string | null | undefined, structure: Structure): Promise<Resources> {
  const needed = modpackId ? moddedBlocksOf(structure) : [];
  if (!modpackId || needed.length === 0) return Promise.resolve(vanilla);

  let perPack = cache.get(vanilla);
  if (!perPack) cache.set(vanilla, (perPack = new Map()));
  const current = perPack.get(modpackId);
  if (current && needed.every((b) => current.loaded.has(b))) return current.resources;

  const loaded = new Set([...(current?.loaded ?? []), ...needed]);
  const entry: Entry = { loaded, resources: Promise.resolve(vanilla) };
  entry.resources = (async () => {
    try {
      const extra = await getSchematicModAssets(modpackId, [...loaded]);
      return await extendSchematicResources(vanilla, extra);
    } catch (e) {
      console.warn("[schematic-mod-resources]", e);
      // Try again next time instead of remembering the failure.
      if (perPack.get(modpackId) === entry) perPack.delete(modpackId);
      return vanilla;
    }
  })();
  perPack.set(modpackId, entry);
  return entry.resources;
}
