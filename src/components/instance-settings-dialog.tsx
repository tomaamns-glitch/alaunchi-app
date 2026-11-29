import { useEffect, useRef, useState } from "react";
import { Cpu, ImagePlus, Info, Layers, Loader2, Lock, Trash2 } from "lucide-react";
import { toast } from "@/lib/toast";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { BannerCropDialog } from "@/components/image-cropper";
import { useCustomInstances } from "@/hooks/use-custom-instances";
import { useModpacks } from "@/hooks/use-modpacks";
import { VersionCombobox, type VersionOption } from "@/components/version-combobox";
import { getInstalledModpacksMeta, listFabricVersions, prepareInstanceInBackground, listForgeVersions, listNeoforgeVersions, readSettings, updateInstanceSettings } from "@/services/electron";
import { cn } from "@/lib/utils";
import type { Modpack } from "@/services/github";

import { t } from "@/i18n";
const BANNER_ASPECT = 16 / 7;
const MIN_RAM = 1024;
const MAX_RAM = 16384;

const LOADER_LABELS: Record<string, string> = { fabric: "Fabric", forge: "Forge", neoforge: "NeoForge" };

/** Builds of `loader` for this MC version, newest first, marked like in "Nueva instancia". */
async function loadLoaderVersions(loader: string, mc: string): Promise<VersionOption[]> {
  if (loader === "forge") {
    return (await listForgeVersions(mc)).map((v) => ({
      value: v.version,
      label: v.version,
      badge: v.recommended ? t("Recomendada") : v.latest ? t("Última") : undefined,
    }));
  }
  if (loader === "neoforge") {
    return (await listNeoforgeVersions(mc)).map((v) => ({ value: v.version, label: v.version, badge: /beta|alpha/i.test(v.version) ? "Beta" : undefined }));
  }
  return (await listFabricVersions(mc)).map((v) => ({ value: v.version, label: v.version, badge: v.stable ? undefined : "Beta" }));
}

const formatRam = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1).replace(/\.0$/, "")} GB` : `${mb} MB`);

/** "unchanged" until the player touches it, then the new data URL or null (removed). */
type ImageEdit = { kind: "unchanged" } | { kind: "set"; dataUrl: string } | { kind: "removed" };

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/**
 * Gestor de instancia → ⋮ → Configuración: banner, picture, name and the RAM
 * this instance gets. On a private instance all of it is editable. On an online
 * one the name and images belong to the creator and are locked (padlock instead
 * of the change buttons); only the RAM is the player's to set.
 */
export function InstanceSettingsDialog({ pack, open, onOpenChange }: { pack: Modpack; open: boolean; onOpenChange: (open: boolean) => void }) {
  const isCustom = pack.source === "custom";
  // Online instance: name/banner/picture are the creator's, not editable here.
  const looksLocked = !isCustom;
  const [name, setName] = useState(pack.name);
  const [icon, setIcon] = useState<ImageEdit>({ kind: "unchanged" });
  const [banner, setBanner] = useState<ImageEdit>({ kind: "unchanged" });
  const [cropping, setCropping] = useState<{ target: "icon" | "banner"; src: string } | null>(null);
  const [globalRam, setGlobalRam] = useState(2048);
  const [customRam, setCustomRam] = useState(false);
  const [ram, setRam] = useState(4096);
  const [initialRam, setInitialRam] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  // Private instances: which loader build they launch with (alaunchi-meta.json loaderVersion).
  const [loaderInfo, setLoaderInfo] = useState<{ type: string; mc: string; version: string | null } | null>(null);
  const [loaderVersion, setLoaderVersion] = useState<string | null>(null);
  const [loaderVersions, setLoaderVersions] = useState<VersionOption[]>([]);
  const [loaderVersionsLoading, setLoaderVersionsLoading] = useState(false);
  const iconInput = useRef<HTMLInputElement>(null);
  const bannerInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setName(pack.name);
    setIcon({ kind: "unchanged" });
    setBanner({ kind: "unchanged" });
    readSettings().then((s) => setGlobalRam(Number(s.maxMemoryMb) >= 512 ? Number(s.maxMemoryMb) : 2048));
    getInstalledModpacksMeta().then((all) => {
      const meta = all[pack.id] ?? {};
      const own = Number(meta.maxMemoryMb) >= 512 ? Number(meta.maxMemoryMb) : null;
      setInitialRam(own);
      setCustomRam(own !== null);
      if (own !== null) setRam(own);
      const type = String(meta.loaderType || pack.loaderType || "").toLowerCase();
      const mc = String(meta.minecraftVersion || pack.minecraftVersion || "");
      if (isCustom && LOADER_LABELS[type] && mc) {
        const version = typeof meta.loaderVersion === "string" && meta.loaderVersion ? meta.loaderVersion : null;
        setLoaderInfo({ type, mc, version });
        setLoaderVersion(version);
      } else {
        setLoaderInfo(null);
      }
    });
  }, [open, pack.id, pack.name]);

  useEffect(() => {
    if (!open || !loaderInfo) return;
    let cancelled = false;
    setLoaderVersionsLoading(true);
    loadLoaderVersions(loaderInfo.type, loaderInfo.mc)
      .then((options) => {
        if (cancelled) return;
        // The current build stays selectable even if the list no longer offers it.
        if (loaderInfo.version && !options.some((o) => o.value === loaderInfo.version)) {
          options = [{ value: loaderInfo.version, label: loaderInfo.version }, ...options];
        }
        setLoaderVersions(options.map((o) => (o.value === loaderInfo.version ? { ...o, badge: t("Actual") } : o)));
      })
      .catch(() => {
        if (!cancelled) toast.error(t("No se pudo cargar la lista de versiones de {value}.", { value: LOADER_LABELS[loaderInfo.type] }));
      })
      .finally(() => {
        if (!cancelled) setLoaderVersionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, loaderInfo]);

  // Starting the custom value from the global one is the least surprising.
  const toggleCustomRam = (on: boolean) => {
    setCustomRam(on);
    if (on && initialRam === null) setRam(Math.min(MAX_RAM, Math.max(MIN_RAM, globalRam)));
  };

  const pickFile = async (target: "icon" | "banner", file: File | undefined) => {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      toast.error(t("La imagen pesa demasiado (máximo 15 MB)."));
      return;
    }
    setCropping({ target, src: await readFileAsDataUrl(file) });
  };

  const shownIcon = icon.kind === "set" ? icon.dataUrl : icon.kind === "removed" ? "" : pack.imageUrl;
  const shownBanner = banner.kind === "set" ? banner.dataUrl : banner.kind === "removed" ? "" : pack.bannerUrl;
  const ramChanged = customRam ? ram !== initialRam : initialRam !== null;
  const loaderChanged = !!loaderInfo && !!loaderVersion && loaderVersion !== loaderInfo.version;
  const dirty = name.trim() !== pack.name || icon.kind !== "unchanged" || banner.kind !== "unchanged" || ramChanged || loaderChanged;

  const refresh = async () => {
    if (isCustom) await useCustomInstances.getState().loadInstances();
    else await useModpacks.getState().loadModpacks();
  };

  const save = async () => {
    if (!name.trim()) {
      toast.error(t("El nombre no puede estar vacío."));
      return;
    }
    setSaving(true);
    try {
      const saved = await updateInstanceSettings({
        id: pack.id,
        ...(name.trim() !== pack.name ? { name: name.trim() } : {}),
        ...(icon.kind !== "unchanged" ? { iconDataUrl: icon.kind === "set" ? icon.dataUrl : null } : {}),
        ...(banner.kind !== "unchanged" ? { bannerDataUrl: banner.kind === "set" ? banner.dataUrl : null } : {}),
        ...(ramChanged ? { maxMemoryMb: customRam ? ram : null } : {}),
        ...(loaderChanged && loaderVersion ? { loaderVersion } : {}),
      });
      await refresh();
      if (loaderChanged) {
        // Download the new loader build and its libraries now (progress on the instance), not on the next "Jugar".
        prepareInstanceInBackground({ ...saved, id: pack.id, name: saved?.name || pack.name });
        toast.success(t("Configuración guardada. Instalando {value} {loaderVersion}…", { value: LOADER_LABELS[loaderInfo!.type], loaderVersion }));
      } else {
        toast.success(t("Configuración guardada."));
      }
      onOpenChange(false);
    } catch (e: any) {
      toast.error(e?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") || t("No se pudo guardar."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(v) => !saving && onOpenChange(v)}>
        <DialogContent className="border-transparent bg-gray-500/15 backdrop-blur-xl shadow-[0_8px_24px_rgba(0,0,0,0.35)] text-foreground max-w-lg p-0 gap-0 overflow-hidden sm:rounded-md">
          <DialogHeader className="px-5 pt-4 pb-3">
            <DialogTitle className="text-white">{t("Configuración de la instancia")}</DialogTitle>
            <DialogDescription className="text-xs">
              {isCustom
                ? t("Cambia cómo se ve esta instancia y cuánta memoria usa.")
                : t("El nombre y las imágenes de una instancia online los decide su creador. Aquí puedes ajustar la memoria.")}
            </DialogDescription>
          </DialogHeader>

          <div className="px-5 pb-4 space-y-5 max-h-[68vh] overflow-y-auto">
            {/* Banner with the picture over it, like the instance header. */}
            <div className="space-y-2">
              {looksLocked ? (
              <div className="relative">
                <div
                  className="relative block w-full overflow-hidden rounded-md border border-transparent bg-white/[0.06]"
                  style={{ aspectRatio: String(BANNER_ASPECT) }}
                >
                  {shownBanner ? (
                    <img src={shownBanner} alt="" className="absolute inset-0 h-full w-full object-cover" />
                  ) : (
                    <span className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">{t("Sin banner")}</span>
                  )}
                  <span
                    className="absolute top-2 right-2 h-7 w-7 flex items-center justify-center rounded-full bg-black/60 text-white/90"
                    title={t("El banner lo decide el creador de la instancia")}
                  >
                    <Lock className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="absolute -bottom-6 left-4 h-20 w-20 overflow-hidden rounded-md border-2 border-black/40 bg-black/60 shadow-xl">
                  {shownIcon ? (
                    <img src={shownIcon} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-2xl font-black text-accent/60">
                      {pack.name.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span
                    className="absolute bottom-1 right-1 h-6 w-6 flex items-center justify-center rounded-full bg-black/60 text-white/90"
                    title={t("La foto la decide el creador de la instancia")}
                  >
                    <Lock className="h-3 w-3" />
                  </span>
                </div>
              </div>
              ) : (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => bannerInput.current?.click()}
                  className="group relative block w-full overflow-hidden rounded-md border border-transparent bg-white/[0.06] hover:border-accent/50 transition-colors"
                  style={{ aspectRatio: String(BANNER_ASPECT) }}
                  title={t("Cambiar banner")}
                >
                  {shownBanner ? (
                    <img src={shownBanner} alt="" className="absolute inset-0 h-full w-full object-cover" />
                  ) : (
                    <span className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">{t("Sin banner")}</span>
                  )}
                  <span className="absolute inset-0 flex items-center justify-center gap-1.5 bg-black/50 text-xs font-semibold text-white opacity-0 group-hover:opacity-100 transition-opacity">
                    <ImagePlus className="h-4 w-4" /> {t("Cambiar banner")}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => iconInput.current?.click()}
                  className="group absolute -bottom-6 left-4 h-20 w-20 overflow-hidden rounded-md border-2 border-black/40 bg-black/60 shadow-xl"
                  title={t("Cambiar foto")}
                >
                  {shownIcon ? (
                    <img src={shownIcon} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center text-2xl font-black text-accent/60">
                      {(name || pack.name).charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity">
                    <ImagePlus className="h-5 w-5 text-white" />
                  </span>
                </button>
              </div>
              )}
              <div className="flex justify-end gap-1.5 pt-1 min-h-7">
                {!looksLocked && (
                <>
                {shownIcon && (
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" onClick={() => setIcon({ kind: "removed" })}>
                    <Trash2 className="mr-1 h-3 w-3" /> {t("Quitar foto")}
                  </Button>
                )}
                {shownBanner && (
                  <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" onClick={() => setBanner({ kind: "removed" })}>
                    <Trash2 className="mr-1 h-3 w-3" /> {t("Quitar banner")}
                  </Button>
                )}
                </>
                )}
              </div>
              <input ref={iconInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => { pickFile("icon", e.target.files?.[0]); e.target.value = ""; }} />
              <input ref={bannerInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => { pickFile("banner", e.target.files?.[0]); e.target.value = ""; }} />
            </div>

            <div className="space-y-1.5">
              <Label className="text-gray-200 flex items-center gap-1.5">
                {t("Nombre")}
                {looksLocked && <Lock className="h-3 w-3 text-muted-foreground" />}
              </Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={64}
                disabled={looksLocked}
                title={looksLocked ? t("El nombre lo decide el creador de la instancia") : undefined}
                className="bg-background/50 border-white/10"
              />
            </div>

            {loaderInfo && (
              <div className="rounded-md border border-transparent bg-gray-500/10 p-4 space-y-3">
                <div className="flex items-center gap-3">
                  <Layers className="h-4 w-4 text-accent shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-100">{t("Versión de {value}", { value: LOADER_LABELS[loaderInfo.type] })}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {loaderInfo.version
                        ? t("Ahora usa la {version} (Minecraft {mc}).", { version: loaderInfo.version, mc: loaderInfo.mc })
                        : t("Usa la más reciente para Minecraft {mc}.", { mc: loaderInfo.mc })}
                    </p>
                  </div>
                </div>
                <VersionCombobox
                  value={loaderVersion}
                  onChange={setLoaderVersion}
                  options={loaderVersions}
                  loading={loaderVersionsLoading}
                  placeholder={t("Elige una versión")}
                  emptyText={t("No hay builds para esta versión de Minecraft.")}
                />
                <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                  <Info className="h-3 w-3 shrink-0 mt-0.5" />
                  {t("Se descarga e instala al guardar. Algunos mods piden una versión mínima del loader.")}
                </p>
              </div>
            )}

            <div className="rounded-md border border-transparent bg-gray-500/10 p-4 space-y-3">
              <div className="flex items-center gap-3">
                <Cpu className="h-4 w-4 text-accent shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-100">{t("Memoria RAM propia")}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {customRam ? t("Esta instancia usa su propia cantidad.") : t("Usa la de Ajustes ({globalRam}).", { globalRam: formatRam(globalRam) })}
                  </p>
                </div>
                <Switch checked={customRam} onCheckedChange={toggleCustomRam} className="data-[state=checked]:bg-accent data-[state=unchecked]:bg-white/20" />
              </div>
              <div className={cn("space-y-2 transition-opacity", !customRam && "opacity-40 pointer-events-none")}>
                <div className="flex justify-between text-xs">
                  <span className="text-muted-foreground">{t("Memoria máxima")}</span>
                  <span className="font-bold text-accent tabular-nums">{formatRam(ram)}</span>
                </div>
                <Slider min={MIN_RAM} max={MAX_RAM} step={512} value={[ram]} onValueChange={([v]) => setRam(v)} className="[&>span:first-child]:bg-white/10 [&>span:first-child>span]:bg-accent [&_[role=slider]]:border-accent/70 [&_[role=slider]]:focus-visible:ring-0" />
                <div className="flex justify-between text-[10px] text-muted-foreground">
                  <span>{formatRam(MIN_RAM)}</span>
                  <span>{formatRam(MAX_RAM)}</span>
                </div>
              </div>
              <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                <Info className="h-3 w-3 shrink-0 mt-0.5" />
                {t("Se aplica la próxima vez que abras el juego.")}
              </p>
            </div>
          </div>

          <div className="px-5 py-3 flex items-center gap-2">
            {/* No Cancelar: the dialog's ✕ already closes it without saving. */}
            <Button onClick={save} disabled={saving || !dirty} className="ml-auto bg-accent hover:bg-accent/90 text-accent-foreground font-bold border-transparent">
              {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {t("Guardar")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <BannerCropDialog
        src={cropping?.src ?? null}
        aspect={cropping?.target === "icon" ? 1 : BANNER_ASPECT}
        title={cropping?.target === "icon" ? t("Encuadrar la foto") : t("Encuadrar el banner")}
        exportWidth={cropping?.target === "icon" ? 256 : 1600}
        format={cropping?.target === "icon" ? "png" : "jpeg"}
        onOpenChange={(o) => !o && setCropping(null)}
        onApply={(dataUrl) => {
          if (cropping?.target === "icon") setIcon({ kind: "set", dataUrl });
          else setBanner({ kind: "set", dataUrl });
          setCropping(null);
        }}
      />
    </>
  );
}
