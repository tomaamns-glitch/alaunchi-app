import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Download, FolderOpen, Loader2, Undo2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { locateCurseForgeFiles } from "@/services/electron";
import type { CfManualFile } from "@/services/curseforge-modpack";
import { cn } from "@/lib/utils";
import { t, tn } from "@/i18n";

/**
 * Files of a CurseForge modpack whose authors don't allow other apps to
 * download them. ALaunchi never fetches them: the player downloads each one
 * from CurseForge's site, and this dialog finds them in Descargas by itself
 * (checked every few seconds and whenever the window gets focus; main.js only
 * accepts a file with the expected sha1). "Elegir archivos…" covers a different
 * download folder. When Modrinth has another version of the same mod, the
 * player may choose it instead (warned: the pack expects the exact one).
 * Installing without some of them is allowed, with a warning.
 */
export function CurseForgeManualFilesDialog({
  open,
  token,
  files,
  onCancel,
  onInstall,
}: {
  open: boolean;
  token: string | null;
  files: CfManualFile[];
  onCancel: () => void;
  /** With the fileIds found on disk, and those to take from Modrinth's other version. */
  onInstall: (found: number[], useAlternative: number[]) => void;
}) {
  const [found, setFound] = useState<Set<number>>(new Set());
  const [useAlt, setUseAlt] = useState<Set<number>>(new Set());
  const toggleAlt = (id: number) =>
    setUseAlt((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const [picking, setPicking] = useState(false);
  const query = useMemo(() => files.map((f) => ({ fileId: f.fileId, fileName: f.fileName, sha1: f.sha1 })), [files]);

  useEffect(() => {
    if (!open) {
      setFound(new Set());
      setUseAlt(new Set());
    }
  }, [open]);

  useEffect(() => {
    if (!open || !token) return;
    let cancelled = false;
    const scan = () =>
      locateCurseForgeFiles({ token, files: query })
        .then((ids) => !cancelled && setFound(new Set(ids)))
        .catch(() => {});
    scan();
    const timer = window.setInterval(scan, 3000);
    window.addEventListener("focus", scan);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", scan);
    };
  }, [open, token, query]);

  const pick = async () => {
    if (!token) return;
    setPicking(true);
    try {
      setFound(new Set(await locateCurseForgeFiles({ token, files: query, pick: true })));
    } finally {
      setPicking(false);
    }
  };

  // A file found on disk wins over the alternative.
  const resolved = (id: number) => found.has(id) || useAlt.has(id);
  const missing = files.filter((f) => !resolved(f.fileId)).length;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent className="max-w-xl bg-card border-white/10">
        <DialogHeader>
          <DialogTitle>{tn(files.length, "Falta {n} archivo por descargar a mano", "Faltan {n} archivos por descargar a mano")}</DialogTitle>
          <DialogDescription>
            {t(
              "Sus autores no permiten que otras apps los descarguen. Bájalos desde CurseForge (se guardan en Descargas) y ALaunchi los encontrará solo."
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[50vh] overflow-y-auto -mx-1 px-1 space-y-1.5">
          {files.map((f) => {
            const ok = found.has(f.fileId);
            const alt = !ok && useAlt.has(f.fileId) ? f.alternative : undefined;
            return (
              <div
                key={f.fileId}
                className={cn(
                  "flex items-center gap-3 rounded-md border px-3 py-2",
                  ok
                    ? "border-emerald-500/30 bg-emerald-500/[0.06]"
                    : alt
                      ? "border-amber-500/30 bg-amber-500/[0.06]"
                      : "border-white/10 bg-white/[0.03]"
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-white truncate">{f.title}</p>
                  <p className="text-[11px] font-mono text-muted-foreground truncate">{f.fileName}</p>
                  {alt && (
                    <p className="mt-0.5 flex items-center gap-1 text-[11px] text-amber-300">
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      {t("Se usará {version} de Modrinth: no es la versión del modpack.", { version: alt.versionNumber })}
                    </p>
                  )}
                </div>
                {ok ? (
                  <span className="flex items-center gap-1 text-xs font-semibold text-emerald-400 shrink-0">
                    <Check className="h-4 w-4" /> {t("Encontrado")}
                  </span>
                ) : alt ? (
                  <Button size="sm" variant="ghost" className="h-8 gap-1.5 text-muted-foreground shrink-0" onClick={() => toggleAlt(f.fileId)}>
                    <Undo2 className="h-3.5 w-3.5" /> {t("Deshacer")}
                  </Button>
                ) : (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {f.alternative && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 text-xs text-muted-foreground hover:text-white"
                        title={t("Otra versión del mismo mod. Puede que el modpack no arranque o funcione distinto con ella.")}
                        onClick={() => toggleAlt(f.fileId)}
                      >
                        {t("Usar {version} de Modrinth", { version: f.alternative.versionNumber })}
                      </Button>
                    )}
                    {f.downloadPage && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5 border-white/15"
                        onClick={() => window.open(f.downloadPage!, "_blank")}
                      >
                        <Download className="h-3.5 w-3.5" /> {t("Descargar")}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          {missing > 0 ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              {tn(missing, "Esperando {n} archivo en Descargas…", "Esperando {n} archivos en Descargas…")}
            </>
          ) : (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              {t("Ya están todos.")}
            </>
          )}
        </p>

        <div className="flex items-center gap-2 pt-1">
          <Button variant="ghost" onClick={pick} disabled={picking} className="gap-1.5 text-muted-foreground">
            <FolderOpen className="h-4 w-4" /> {t("Elegir archivos…")}
          </Button>
          <div className="ml-auto flex items-center gap-2">
            <Button variant="outline" className="border-white/15" onClick={onCancel}>
              {t("Cancelar")}
            </Button>
            <Button
              onClick={() => onInstall([...found], [...useAlt].filter((id) => !found.has(id)))}
              className={cn("font-bold", missing === 0 ? "bg-accent hover:bg-accent/90 text-accent-foreground" : "bg-amber-500/90 hover:bg-amber-500 text-black")}
            >
              {missing === 0 ? t("Instalar") : tn(missing, "Instalar sin {n}", "Instalar sin {n}")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
