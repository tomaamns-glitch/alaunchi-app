import { SiCurseforge, SiModrinth } from "react-icons/si";
import { cn } from "@/lib/utils";

/** The three places content comes from: Modrinth, CurseForge and ALaunchi's own mods. */
export type ContentSourceId = "modrinth" | "curseforge" | "alaunchi";

/** The sites' own marks (Simple Icons, via react-icons), in their brand colors unless a class overrides it. */
export function ModrinthLogo({ className }: { className?: string }) {
  return <SiModrinth className={cn("text-[#1bd96a]", className)} aria-hidden />;
}
export function CurseForgeBrandLogo({ className }: { className?: string }) {
  return <SiCurseforge className={cn("text-[#F16436]", className)} aria-hidden />;
}
/** ALaunchi's own mods (the group's catalog, services/mod-library.ts): the app's logo. */
export function ALaunchiLogo({ className }: { className?: string }) {
  return <img src="./logo.png" alt="" draggable={false} className={cn("shrink-0 object-contain", className)} aria-hidden />;
}

/** The mark of a content source, for the mixed lists. */
export function SourceLogo({ source, className }: { source: ContentSourceId; className?: string }) {
  if (source === "curseforge") return <CurseForgeBrandLogo className={className} />;
  if (source === "alaunchi") return <ALaunchiLogo className={className} />;
  return <ModrinthLogo className={className} />;
}

export const SOURCE_NAME: Record<ContentSourceId, string> = {
  modrinth: "Modrinth",
  curseforge: "CurseForge",
  alaunchi: "ALaunchi",
};
