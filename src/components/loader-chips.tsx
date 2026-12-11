import { LoaderIcon } from "@/components/loader-icon";

const LABEL: Record<string, string> = {
  fabric: "Fabric",
  forge: "Forge",
  neoforge: "NeoForge",
  quilt: "Quilt",
  iris: "Iris",
  optifine: "OptiFine",
  canvas: "Canvas",
  vanilla: "Vanilla",
  minecraft: "Minecraft",
  datapack: "Data pack",
};

/** Loaders the app has its own mark for (the rest show just the name). */
const WITH_ICON = new Set(["fabric", "forge", "neoforge", "quilt", "vanilla", "minecraft"]);

/** A project's loaders as small boxes: just the app's loader mark (name on hover), or the name when there is no mark. */
export function LoaderChips({ loaders, max = 4 }: { loaders: string[]; max?: number }) {
  const list = [...new Set(loaders.map((l) => l.toLowerCase()))];
  const shown = list.slice(0, max);
  const rest = list.length - shown.length;
  return (
    <>
      {shown.map((l) => {
        const name = LABEL[l] ?? l.charAt(0).toUpperCase() + l.slice(1);
        return (
          <span
            key={l}
            title={name}
            className="flex h-5 items-center justify-center shrink-0 rounded-md border border-white/10 bg-white/[0.05] px-1.5 text-gray-300"
          >
            {WITH_ICON.has(l) ? <LoaderIcon loader={l} title={name} className="h-3.5 w-3.5" /> : name}
          </span>
        );
      })}
      {rest > 0 && <span className="shrink-0 text-muted-foreground">+{rest}</span>}
    </>
  );
}
