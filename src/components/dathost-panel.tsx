import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Copy, Loader2, LogOut, Power, PowerOff, RefreshCw, RotateCcw, Users } from "lucide-react";
import { toast } from "@/lib/toast";
import { Hint } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import {
  clearDathostAccount,
  dathostPower,
  getDathostAccount,
  getDathostStatus,
  listDathostServers,
  setDathostAccount,
  setServerDathost,
  type DathostAccount,
  type DathostPowerAction,
  type DathostServer,
  type DathostStatus,
  type ServerEntry,
} from "@/services/servers";
import { t, tn } from "@/i18n";

/**
 * DatHost on the Servers page: only turning the server on/off and seeing how it
 * is (files keep going through FTP/SFTP). The account's password lives encrypted
 * in main (electron/main.js, "DatHost"); a server entry just remembers which
 * DatHost server it is.
 */

/** DatHost's own mark: its name in a rounded tile (no bundled brand asset). */
export function DathostMark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center justify-center rounded-[4px] bg-[#2563eb] font-black text-white leading-none", className)} aria-hidden>
      D
    </span>
  );
}

const POLL_IDLE_MS = 20_000;
const POLL_BUSY_MS = 4_000;
/** After a button, how long to keep polling fast while DatHost catches up. */
const PENDING_MAX_MS = 3 * 60_000;

type Phase = "on" | "booting" | "off";
const phaseOf = (s: DathostStatus): Phase => (s.booting ? "booting" : s.on ? "on" : "off");

/** A linked server's status, kept fresh (shared by the bar and the Jugadores tab). */
export function useDathostStatus(serverId: string | null) {
  const [status, setStatus] = useState<DathostStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // After a button: what we're waiting for, until DatHost reports it.
  const [pending, setPending] = useState<{ action: DathostPowerAction; since: number } | null>(null);
  const reqId = useRef(0);

  const refresh = useCallback(async () => {
    if (!serverId) return;
    const id = ++reqId.current;
    setLoading(true);
    try {
      const s = await getDathostStatus(serverId);
      if (id !== reqId.current) return;
      setStatus(s);
      setError(null);
    } catch (e: any) {
      if (id !== reqId.current) return;
      setError(e?.message || t("No se pudo leer el estado del servidor."));
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [serverId]);

  useEffect(() => {
    reqId.current++;
    setStatus(null);
    setError(null);
    setPending(null);
    setLoading(false);
    refresh();
  }, [refresh]);

  // A pending action is done once DatHost shows its result (a restart: booting, then on).
  useEffect(() => {
    if (!pending || !status) return;
    const phase = phaseOf(status);
    const done =
      (pending.action === "stop" && phase === "off") ||
      (pending.action === "start" && phase === "on") ||
      (pending.action === "restart" && phase === "on" && Date.now() - pending.since > 8_000);
    if (done || Date.now() - pending.since > PENDING_MAX_MS) setPending(null);
  }, [status, pending]);

  // Polls while the page is visible: fast while something is changing.
  const fast = !!pending || status?.booting;
  useEffect(() => {
    if (!serverId) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, fast ? POLL_BUSY_MS : POLL_IDLE_MS);
    return () => clearInterval(timer);
  }, [fast, refresh, serverId]);

  return { status, error, loading, pending, setPending, refresh };
}
export type DathostStatusState = ReturnType<typeof useDathostStatus>;

export function DathostStatusBar({ server, state, onUnlink }: { server: ServerEntry; state: DathostStatusState; onUnlink: () => void }) {
  const serverId = server.dathostServerId!;
  const { status, error, loading, pending, setPending, refresh } = state;
  const [busy, setBusy] = useState<DathostPowerAction | null>(null);
  const [confirm, setConfirm] = useState<DathostPowerAction | null>(null);
  const [copied, setCopied] = useState(false);

  const run = async (action: DathostPowerAction) => {
    setConfirm(null);
    setBusy(action);
    try {
      await dathostPower(serverId, action);
      setPending({ action, since: Date.now() });
      toast.success(
        action === "stop" ? t("Apagando {name}…", { name: server.name }) : action === "restart" ? t("Reiniciando {name}…", { name: server.name }) : t("Encendiendo {name}…", { name: server.name })
      );
      refresh();
    } catch (e: any) {
      toast.error(e?.message || t("DatHost no ha podido hacerlo."));
    } finally {
      setBusy(null);
    }
  };

  // Stopping or restarting kicks whoever is playing: ask first only then.
  const ask = (action: DathostPowerAction) => (status && status.playersOnline > 0 ? setConfirm(action) : run(action));

  const phase = status ? phaseOf(status) : null;
  const label =
    pending?.action === "stop" && phase !== "off"
      ? t("Apagando…")
      : pending && phase !== "on"
        ? t("Arrancando…")
        : pending?.action === "restart"
          ? t("Reiniciando…")
          : phase === "booting"
            ? t("Arrancando…")
            : phase === "on"
              ? t("Encendido")
              : phase === "off"
                ? t("Apagado")
                : t("Comprobando…");
  const dot = pending || phase === "booting" ? "bg-amber-400 animate-pulse" : phase === "on" ? "bg-green-400" : phase === "off" ? "bg-gray-500" : "bg-gray-600";
  const address = status?.address ? (status.port ? `${status.address}:${status.port}` : status.address) : null;
  const locked = !!busy || !!pending || !status;

  return (
    <div className="shrink-0 border-b border-white/10 px-3 py-2.5 flex items-center gap-3 flex-wrap">
      <Hint label={t("Servidor de DatHost: {name}", { name: status?.name || serverId })}>
        <span className="flex items-center gap-2 min-w-0">
          <DathostMark className="h-4 w-4 text-[10px]" />
          <span className={cn("h-2 w-2 rounded-full shrink-0", dot)} />
          <span className="text-sm font-semibold text-white">{label}</span>
        </span>
      </Hint>

      {status && phase === "on" && !pending && (
        <Hint label={status.players.length ? status.players.join(", ") : t("Nadie conectado")}>
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Users className="h-3.5 w-3.5" />
            {tn(status.playersOnline, "{n} jugador", "{n} jugadores")}
          </span>
        </Hint>
      )}

      {address && (
        <Hint label={copied ? t("¡Copiada!") : t("Copiar dirección")}>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(address).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-mono text-muted-foreground hover:text-white hover:bg-white/5 transition-colors"
          >
            {copied ? <Check className="h-3 w-3 text-accent" /> : <Copy className="h-3 w-3" />}
            {address}
          </button>
        </Hint>
      )}

      {(error || status?.error || status?.maintenance) && (
        <span className="flex items-center gap-1 text-xs text-amber-400 min-w-0">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate max-w-[22rem]" title={error || status?.error || undefined}>
            {error || status?.error || t("DatHost está haciendo mantenimiento en este servidor.")}
          </span>
        </span>
      )}

      <div className="ml-auto flex items-center gap-1.5">
        <Hint label={t("Actualizar estado")}>
          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={refresh} disabled={loading} aria-label={t("Actualizar estado")}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </Button>
        </Hint>
        {phase === "off" ? (
          <Button size="sm" className="h-7 px-3 text-xs font-bold bg-green-600 hover:bg-green-500 text-white" disabled={locked} onClick={() => run("start")}>
            {busy === "start" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Power className="mr-1.5 h-3.5 w-3.5" />}
            {t("Encender")}
          </Button>
        ) : (
          <>
            <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={locked} onClick={() => ask("restart")}>
              {busy === "restart" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="mr-1.5 h-3.5 w-3.5" />}
              {t("Reiniciar")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs border-red-500/40 text-red-300 hover:bg-red-500/10 hover:text-red-200"
              disabled={locked}
              onClick={() => ask("stop")}
            >
              {busy === "stop" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <PowerOff className="mr-1.5 h-3.5 w-3.5" />}
              {t("Apagar")}
            </Button>
          </>
        )}
        <Hint label={t("Desenlazar de DatHost")}>
          <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground" onClick={onUnlink} aria-label={t("Desenlazar de DatHost")}>
            <LogOut className="h-3.5 w-3.5" />
          </Button>
        </Hint>
      </div>

      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === "stop" ? t("¿Apagar {name}?", { name: server.name }) : t("¿Reiniciar {name}?", { name: server.name })}</AlertDialogTitle>
            <AlertDialogDescription>
              {tn(
                status?.playersOnline ?? 0,
                "Hay {n} jugador conectado y se quedará fuera de la partida.",
                "Hay {n} jugadores conectados y se quedarán fuera de la partida."
              )}
              {status?.players.length ? ` (${status.players.join(", ")})` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => confirm && run(confirm)}>{confirm === "stop" ? t("Apagar") : t("Reiniciar")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** ⋮ → "Enlazar con DatHost": the account (once per PC), then which of its servers this is. */
export function DathostLinkDialog({
  server,
  onOpenChange,
  onLinked,
}: {
  server: ServerEntry | null;
  onOpenChange: (open: boolean) => void;
  onLinked: (updated: ServerEntry) => void;
}) {
  const open = !!server;
  const [account, setAccount] = useState<DathostAccount | null | undefined>(undefined);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // Main account made with Google sign-in (no password): a second account invited to it.
  const [viaGoogle, setViaGoogle] = useState(false);
  const [ownerEmail, setOwnerEmail] = useState("");
  const [savingAccount, setSavingAccount] = useState(false);
  const [list, setList] = useState<DathostServer[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [linking, setLinking] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setList(null);
    setListError(null);
    try {
      setList(await listDathostServers());
    } catch (e: any) {
      setListError(e?.message || t("No se pudo leer tu cuenta de DatHost."));
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setPassword("");
    setAccount(undefined);
    getDathostAccount().then((a) => {
      setAccount(a);
      if (a) loadList();
    });
  }, [open, loadList]);

  const saveAccount = async () => {
    setSavingAccount(true);
    try {
      const a = await setDathostAccount(email, password, viaGoogle ? ownerEmail : null);
      setAccount(a);
      setPassword("");
      loadList();
    } catch (e: any) {
      toast.error(e?.message || t("No se pudo conectar con DatHost."));
    } finally {
      setSavingAccount(false);
    }
  };

  const forgetAccount = async () => {
    await clearDathostAccount().catch(() => {});
    setAccount(null);
    setList(null);
    toast.success(t("Cuenta de DatHost olvidada en este equipo."));
  };

  const link = async (d: DathostServer) => {
    if (!server) return;
    setLinking(d.id);
    try {
      const updated = await setServerDathost(server.id, d.id);
      onLinked(updated);
      onOpenChange(false);
      toast.success(t("{name} enlazado con DatHost.", { name: server.name }));
    } catch (e: any) {
      toast.error(e?.message || t("No se pudo enlazar."));
    } finally {
      setLinking(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <DathostMark className="h-5 w-5 text-xs" /> {t("Enlazar con DatHost")}
          </DialogTitle>
          <DialogDescription>
            {t("Para encender, apagar y ver el estado de {name} desde ALaunchi. Los archivos siguen yendo por FTP.", { name: server?.name ?? "" })}
          </DialogDescription>
        </DialogHeader>

        {account === undefined ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : account === null ? (
          <div className="space-y-3">
            <label className="flex items-center justify-between gap-3 rounded-md border border-white/10 bg-white/[0.03] px-3 py-2 cursor-pointer">
              <span className="text-sm">{t("Entro en DatHost con Google")}</span>
              <Switch checked={viaGoogle} onCheckedChange={setViaGoogle} />
            </label>
            {viaGoogle && (
              <>
                <div className="rounded-md bg-sky-500/10 border border-sky-500/20 px-3 py-2 text-[11px] text-sky-100 leading-relaxed space-y-1">
                  <p>{t("La API de DatHost no admite entrar con Google. Para usarla:")}</p>
                  <ol className="list-decimal pl-4 space-y-0.5">
                    <li>{t("Crea en DatHost una segunda cuenta con email y contraseña (sin Google).")}</li>
                    <li>{t("Con tu cuenta de siempre, ve a Account → Shared Account Access y añade el email de esa segunda cuenta.")}</li>
                    <li>{t("Escribe aquí abajo el email de tu cuenta de siempre y los datos de la segunda.")}</li>
                  </ol>
                  <p className="text-sky-100/70">{t("La cuenta invitada puede encender, apagar, editar y borrar servers, pero no ve la facturación.")}</p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="dathost-owner">{t("Email de tu cuenta de DatHost (la de Google)")}</Label>
                  <Input id="dathost-owner" type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} autoFocus />
                </div>
              </>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="dathost-email">{viaGoogle ? t("Email de la cuenta invitada") : t("Email de DatHost")}</Label>
              <Input id="dathost-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dathost-password">{viaGoogle ? t("Contraseña de la cuenta invitada") : t("Contraseña de DatHost")}</Label>
              <Input
                id="dathost-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && email && password && (!viaGoogle || ownerEmail.trim()) && saveAccount()}
              />
            </div>
            <p className="text-[11px] text-muted-foreground leading-snug">
              {t("DatHost no tiene claves de API: solo deja entrar con el email y la contraseña de la cuenta. Se guarda cifrada en este equipo, como la del FTP, y solo se usa para hablar con DatHost.")}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="truncate">
                {account.ownerEmail
                  ? t("Cuenta: {owner} (con {email})", { owner: account.ownerEmail, email: account.email })
                  : t("Cuenta: {email}", { email: account.email })}
              </span>
              <button type="button" onClick={forgetAccount} className="ml-auto shrink-0 hover:text-white underline underline-offset-2">
                {t("Usar otra cuenta")}
              </button>
            </div>
            {listError ? (
              <div className="space-y-2 py-2">
                <p className="text-xs text-amber-400">{listError}</p>
                <Button size="sm" variant="outline" onClick={loadList}>
                  {t("Reintentar")}
                </Button>
              </div>
            ) : list === null ? (
              <div className="flex justify-center py-6">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : list.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center">{t("Esta cuenta no tiene ningún servidor.")}</p>
            ) : (
              <div className="max-h-72 overflow-y-auto space-y-1">
                {list.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    disabled={!!linking}
                    onClick={() => link(d)}
                    className={cn(
                      "w-full flex items-center gap-2.5 rounded-md border px-3 py-2 text-left transition-colors",
                      server?.dathostServerId === d.id ? "border-accent/40 bg-accent/10" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.07]"
                    )}
                  >
                    <span className={cn("h-2 w-2 rounded-full shrink-0", d.on ? "bg-green-400" : "bg-gray-500")} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-white truncate">{d.name || d.id}</p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {d.game}
                        {d.address ? ` · ${d.address}${d.port ? `:${d.port}` : ""}` : ""}
                      </p>
                    </div>
                    {linking === d.id && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {account === null && (
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("Cancelar")}
            </Button>
            <Button onClick={saveAccount} disabled={!email.trim() || !password || (viaGoogle && !ownerEmail.trim()) || savingAccount}>
              {savingAccount && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t("Conectar")}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
