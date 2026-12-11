import { useEffect, useMemo, useState } from "react";
import { Check, Download, Loader2, Lock } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { LoaderIcon } from "@/components/loader-icon";
import { ProjectIcon } from "@/components/admin-modrinth-browser";
import { useCustomInstances } from "@/hooks/use-custom-instances";
import { useModpacks } from "@/hooks/use-modpacks";
import type { Modpack } from "@/services/github";
import { cn } from "@/lib/utils";
import { getMySource, sameRepo } from "@/lib/sources";
import { t, tn } from "@/i18n";

const LOADER_NAME: Record<string, string> = { fabric: "Fabric", forge: "Forge", neoforge: "NeoForge", quilt: "Quilt", vanilla: "Vanilla" };

/**
 * Explorar → a mod / shader / resource pack → Instalar: every installed instance, the ones it can
 * go into first (by loader for mods, and Minecraft version), each with its own Instalar button.
 * The rest are listed greyed out with why. The caller does the actual install (`onInstall`).
 */
export function InstallToInstanceDialog({
  open,
  onOpenChange,
  title,
  iconUrl,
  isMod,
  loaders,
  gameVersions,
  note,
  blocked,
  onInstall,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  iconUrl: string | null;
  /** Mods need an instance with a matching loader; shaders and resource packs only the version. */
  isMod: boolean;
  /** What the chosen version (or the project, if none chosen) supports. Empty = no limit. */
  loaders: string[];
  gameVersions: string[];
  /** What gets installed ("la última compatible" / a chosen version), shown under the title. */
  note?: React.ReactNode;
  /** When set, nothing can be installed (e.g. the author doesn't allow downloads) and this says why. */
  blocked?: string | null;
  /** Installs into that instance; true when it ended up there (or already was). */
  onInstall: (instance: Modpack) => Promise<boolean>;
}) {
  const custom = useCustomInstances((s) => s.instances);
  const loadInstances = useCustomInstances((s) => s.loadInstances);
  const online = useModpacks((s) => s.modpacks);
  useEffect(() => {
    if (open && custom.length === 0) loadInstances();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const [state, setState] = useState<Record<string, "busy" | "done">>({});
  useEffect(() => {
    if (!open) setState({});
  }, [open]);

  const rows = useMemo(() => {
    const all: Modpack[] = [...custom, ...online.filter((p) => p.installed)];
    // Same rule as the manager (and main.js' content locks): the creator's own
    // instances and private ones are never locked.
    const myRepo = getMySource()?.repoUrl;
    const isLocked = (p: Modpack) => !!p.lockContent && p.source !== "custom" && !sameRepo(p.repoUrl, myRepo);
    const loaderList = loaders.filter((l) => l !== "minecraft");
    return all
      .map((p) => {
        let reason: string | null = null;
        if (isLocked(p)) reason = t("El creador ha bloqueado su contenido");
        else if (isMod && (!p.loaderType || p.loaderType === "vanilla")) reason = t("Sin modloader");
        else if (isMod && loaderList.length > 0 && !loaderList.includes(p.loaderType))
          reason = t("No hay versión para {loader}", { loader: LOADER_NAME[p.loaderType] ?? p.loaderType });
        else if (gameVersions.length > 0 && !gameVersions.includes(p.minecraftVersion))
          reason = t("No hay versión para Minecraft {v}", { v: p.minecraftVersion });
        return { pack: p, reason, locked: isLocked(p) };
      })
      .sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || a.pack.name.localeCompare(b.pack.name));
  }, [custom, online, isMod, loaders, gameVersions]);
  const compatible = rows.filter((r) => !r.reason).length;

  const install = async (p: Modpack) => {
    setState((s) => ({ ...s, [p.id]: "busy" }));
    const ok = await onInstall(p).catch(() => false);
    setState((s) => {
      const next = { ...s };
      if (ok) next[p.id] = "done";
      else delete next[p.id];
      return next;
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The app's glass panel (bg-gray-950 is navy: it looked like Medianoche on the default theme). */}
      <DialogContent className="max-w-lg border-transparent bg-gray-500/15 backdrop-blur-xl shadow-[0_8px_24px_rgba(0,0,0,0.35)] text-foreground sm:rounded-md p-0 gap-0 overflow-hidden">
        <div aria-hidden className="pointer-events-none absolute top-0 inset-x-0 h-px bg-[linear-gradient(to_right,transparent,hsl(var(--accent)/0.8),transparent)]" />
        <DialogHeader className="px-5 pt-5 pb-4 border-b border-white/10 text-left">
          <div className="flex items-center gap-3">
            <ProjectIcon url={iconUrl} title={title} className="h-11 w-11 rounded-md shrink-0" />
            <div className="min-w-0">
              <DialogTitle className="text-base truncate">{t("Instalar {title}", { title })}</DialogTitle>
              <DialogDescription className="text-xs">
                {rows.length === 0
                  ? t("No tienes instancias instaladas.")
                  : tn(compatible, "{n} instancia compatible", "{n} instancias compatibles")}
              </DialogDescription>
            </div>
          </div>
          {note && <div className="mt-3 text-[11px] text-muted-foreground">{note}</div>}
          {blocked && <p className="mt-3 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-300">{blocked}</p>}
        </DialogHeader>

        <div className="max-h-[55vh] overflow-y-auto p-2 [scrollbar-width:thin]">
          {rows.map(({ pack, reason, locked }) => {
            const st = state[pack.id];
            return (
              <div
                key={pack.id}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2.5",
                  reason ? "opacity-50" : "hover:bg-white/[0.05]"
                )}
              >
                {pack.imageUrl ? (
                  <img src={pack.imageUrl} alt="" className="h-10 w-10 rounded-md object-cover shrink-0 bg-black/30" />
                ) : (
                  <div className="h-10 w-10 rounded-md shrink-0 bg-white/[0.06] flex items-center justify-center">
                    <LoaderIcon loader={pack.loaderType} className="h-5 w-5" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-white truncate">{pack.name}</p>
                  <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground truncate">
                    {reason ? (
                      <>
                        {locked && <Lock className="h-3 w-3 shrink-0" />}
                        {reason}
                      </>
                    ) : (
                      <>
                        {pack.loaderType !== "vanilla" && <LoaderIcon loader={pack.loaderType} className="h-3 w-3" />}
                        {LOADER_NAME[pack.loaderType] ?? pack.loaderType} · {pack.minecraftVersion}
                      </>
                    )}
                  </p>
                </div>
                {!reason &&
                  (st === "done" ? (
                    <span className="flex items-center gap-1 text-xs font-semibold text-accent px-2">
                      <Check className="h-4 w-4" /> {t("Instalado")}
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      disabled={st === "busy" || !!blocked}
                      onClick={() => install(pack)}
                      className="h-8 px-3 text-xs font-bold bg-accent/15 hover:bg-accent/25 text-accent border border-accent/30"
                    >
                      {st === "busy" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5 mr-1" />}
                      {st === "busy" ? "" : t("Instalar")}
                    </Button>
                  ))}
              </div>
            );
          })}
          {rows.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">{t("No tienes instancias instaladas.")}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
