import { useEffect, useMemo, useRef, useState } from "react";
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDown, Crown, HardDrive, Loader2, MemoryStick, Send, ShieldOff, UserX, Users } from "lucide-react";
import { toast } from "@/lib/toast";
import { Hint } from "@/components/hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Head } from "@/components/player-picker";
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
import { formatBytes } from "@/lib/format";
import { getUuidForUsername } from "@/services/skin";
import {
  getDathostMetrics,
  readDathostConsole,
  sendDathostConsole,
  type DathostMetrics,
  type DathostStatus,
} from "@/services/servers";
import { localeTag, t, tn } from "@/i18n";

/**
 * The DatHost tabs of the Servers page (next to Archivos): Consola, Jugadores and
 * Recursos. Everything goes through main's DatHost calls (electron/main.js); the
 * player actions are just console commands.
 */

// ── Consola ────────────────────────────────────────────────────────────────

const CONSOLE_POLL_MS = 2_500;
const ESC = String.fromCharCode(27);
const ANSI = new RegExp(`${ESC}\\[[0-9;]*[A-Za-z]`, "g");

function lineTone(line: string): string {
  if (/\b(ERROR|SEVERE|FATAL)\b|Exception/.test(line)) return "text-red-300";
  if (/\bWARN(ING)?\b/.test(line)) return "text-amber-300";
  if (/^> /.test(line)) return "text-accent";
  return "text-gray-300";
}

export function DathostConsole({ serverId, on }: { serverId: string; on: boolean }) {
  const [lines, setLines] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const reqId = useRef(0);

  const load = async () => {
    const id = ++reqId.current;
    try {
      const l = await readDathostConsole(serverId, 500);
      if (id !== reqId.current) return;
      setLines(l.map((x) => x.replace(ANSI, "")));
      setError(null);
    } catch (e: any) {
      if (id === reqId.current) setError(e?.message || t("No se pudo leer la consola."));
    }
  };

  useEffect(() => {
    setLines(null);
    load();
    if (!on) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, CONSOLE_POLL_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId, on]);

  // Follows the end of the log, unless the user scrolled up to read.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && atBottom) el.scrollTop = el.scrollHeight;
  }, [lines, atBottom]);

  const send = async () => {
    const cmd = input.trim().replace(/^\//, "");
    if (!cmd || sending) return;
    setSending(true);
    try {
      await sendDathostConsole(serverId, cmd);
      setHistory((h) => [...h.filter((x) => x !== cmd), cmd].slice(-50));
      setHistoryIdx(null);
      setInput("");
      setAtBottom(true);
      setTimeout(load, 700);
    } catch (e: any) {
      toast.error(e?.message || t("No se pudo enviar el comando."));
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      send();
    } else if (e.key === "ArrowUp" && history.length) {
      e.preventDefault();
      const i = historyIdx === null ? history.length - 1 : Math.max(historyIdx - 1, 0);
      setHistoryIdx(i);
      setInput(history[i]);
    } else if (e.key === "ArrowDown" && historyIdx !== null) {
      e.preventDefault();
      const i = historyIdx + 1;
      if (i >= history.length) {
        setHistoryIdx(null);
        setInput("");
      } else {
        setHistoryIdx(i);
        setInput(history[i]);
      }
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="relative flex-1 min-h-0">
        <div
          ref={scrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
            if (bottom !== atBottom) setAtBottom(bottom);
          }}
          className="absolute inset-0 overflow-auto bg-black/40 px-3 py-2 font-mono text-[11.5px] leading-[1.45] select-text"
        >
          {lines === null && !error ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : error ? (
            <p className="text-amber-400 py-4">{error}</p>
          ) : lines!.length === 0 ? (
            <p className="text-muted-foreground py-4">{on ? t("La consola está vacía.") : t("El servidor está apagado.")}</p>
          ) : (
            lines!.map((l, i) => (
              <div key={i} className={cn("whitespace-pre-wrap break-all", lineTone(l))}>
                {l || " "}
              </div>
            ))
          )}
        </div>
        {!atBottom && (
          <button
            type="button"
            onClick={() => setAtBottom(true)}
            className="absolute bottom-3 right-4 flex items-center gap-1 rounded-full bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-foreground shadow-lg"
          >
            <ArrowDown className="h-3 w-3" /> {t("Ir al final")}
          </button>
        )}
      </div>
      <div className="shrink-0 flex items-center gap-2 border-t border-white/10 px-3 py-2">
        <span className="font-mono text-sm text-accent">{">"}</span>
        <Input
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            setHistoryIdx(null);
          }}
          onKeyDown={onKeyDown}
          disabled={!on}
          placeholder={on ? t("Escribe un comando (sin /): say Hola, whitelist add Nombre…") : t("Enciende el servidor para usar la consola.")}
          className="h-8 font-mono text-xs bg-background/50 border-white/10"
          spellCheck={false}
        />
        <Button size="sm" className="h-8" disabled={!on || !input.trim() || sending} onClick={send}>
          {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
        </Button>
      </div>
    </div>
  );
}

// ── Jugadores ──────────────────────────────────────────────────────────────

const VALID_NAME = /^[A-Za-z0-9_]{1,16}$/;
const uuidCache = new Map<string, Promise<string | null>>();
function uuidFor(name: string): Promise<string | null> {
  const key = name.toLowerCase();
  if (!uuidCache.has(key)) uuidCache.set(key, getUuidForUsername(name).catch(() => null));
  return uuidCache.get(key)!;
}

function PlayerHead({ name }: { name: string }) {
  const [uuid, setUuid] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    uuidFor(name).then((u) => !cancelled && setUuid(u));
    return () => {
      cancelled = true;
    };
  }, [name]);
  return uuid ? (
    <Head uuid={uuid} username={name} className="h-9 w-9" />
  ) : (
    <div className="h-9 w-9 shrink-0 rounded-md bg-accent/20 text-accent text-xs font-bold flex items-center justify-center">
      {name.charAt(0).toUpperCase()}
    </div>
  );
}

type PlayerAction = "op" | "deop" | "kick";

export function DathostPlayers({ serverId, status, onChanged }: { serverId: string; status: DathostStatus | null; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [kickTarget, setKickTarget] = useState<string | null>(null);
  const on = !!status?.on && !status.booting;
  const players = status?.players ?? [];

  const act = async (name: string, action: PlayerAction) => {
    if (!VALID_NAME.test(name)) return;
    setKickTarget(null);
    setBusy(`${action}:${name}`);
    try {
      await sendDathostConsole(serverId, `${action} ${name}`);
      toast.success(
        action === "op" ? t("{name} ahora es operador.", { name }) : action === "deop" ? t("{name} ya no es operador.", { name }) : t("{name} expulsado del servidor.", { name })
      );
      if (action === "kick") setTimeout(onChanged, 1500);
    } catch (e: any) {
      toast.error(e?.message || t("No se pudo enviar el comando."));
    } finally {
      setBusy(null);
    }
  };

  if (!status) {
    return (
      <div className="flex-1 flex justify-center py-16">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-4">
      {!on ? (
        <p className="py-16 text-center text-sm text-muted-foreground">{t("El servidor está apagado.")}</p>
      ) : status.playersOnline === 0 ? (
        <div className="py-16 flex flex-col items-center gap-2 text-muted-foreground">
          <Users className="h-7 w-7 opacity-60" />
          <p className="text-sm">{t("Nadie conectado")}</p>
        </div>
      ) : (
        <>
          <p className="mb-3 text-xs text-muted-foreground">{tn(status.playersOnline, "{n} jugador conectado", "{n} jugadores conectados")}</p>
          {players.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("DatHost aún no ha mandado sus nombres.")}</p>
          ) : (
            <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" }}>
              {players.map((name) => (
                <div key={name} className="flex items-center gap-3 rounded-md bg-white/[0.04] px-3 py-2">
                  <PlayerHead name={name} />
                  <span className="flex-1 min-w-0 truncate text-sm font-medium text-white">{name}</span>
                  {VALID_NAME.test(name) && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <Hint label={t("Hacer operador")}>
                        <Button size="icon" variant="ghost" className="h-7 w-7" disabled={!!busy} onClick={() => act(name, "op")} aria-label={t("Hacer operador")}>
                          {busy === `op:${name}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Crown className="h-3.5 w-3.5 text-amber-300" />}
                        </Button>
                      </Hint>
                      <Hint label={t("Quitar operador")}>
                        <Button size="icon" variant="ghost" className="h-7 w-7" disabled={!!busy} onClick={() => act(name, "deop")} aria-label={t("Quitar operador")}>
                          {busy === `deop:${name}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldOff className="h-3.5 w-3.5" />}
                        </Button>
                      </Hint>
                      <Hint label={t("Expulsar")}>
                        <Button size="icon" variant="ghost" className="h-7 w-7 text-red-300 hover:text-red-200" disabled={!!busy} onClick={() => setKickTarget(name)} aria-label={t("Expulsar")}>
                          {busy === `kick:${name}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserX className="h-3.5 w-3.5" />}
                        </Button>
                      </Hint>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <AlertDialog open={!!kickTarget} onOpenChange={(o) => !o && setKickTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("¿Expulsar a {name}?", { name: kickTarget ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("Saldrá del servidor, pero puede volver a entrar.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => kickTarget && act(kickTarget, "kick")}>{t("Expulsar")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ── Recursos ───────────────────────────────────────────────────────────────

const METRICS_POLL_MS = 60_000;
const ACCENT = "hsl(var(--accent))";
const GRID = "rgba(255,255,255,0.06)";
const AXIS = "rgba(255,255,255,0.45)";

const timeLabel = (ms: number) => new Date(ms).toLocaleTimeString(localeTag(), { hour: "2-digit", minute: "2-digit" });
const dateTimeLabel = (ms: number) =>
  new Date(ms).toLocaleString(localeTag(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(bytes >= 10 * 1024 ** 3 ? 0 : 1)} GB`;

function StatTile({ icon: Icon, label, value, sub }: { icon: typeof MemoryStick; label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-md bg-white/[0.04] px-4 py-3 min-w-0">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        <Icon className="h-3.5 w-3.5" /> {label}
      </p>
      <p className="mt-1 text-2xl font-bold text-white tabular-nums">{value}</p>
      {sub && <p className="text-[11px] text-muted-foreground tabular-nums">{sub}</p>}
    </div>
  );
}

function ChartTooltip({ active, payload, format }: { active?: boolean; payload?: any[]; format: (v: number) => string }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload as { t: number; v: number };
  return (
    <div className="rounded-md border border-white/10 bg-popover/95 px-2.5 py-1.5 text-xs shadow-lg backdrop-blur">
      <p className="text-muted-foreground">{dateTimeLabel(p.t)}</p>
      <p className="font-semibold text-white tabular-nums">{format(p.v)}</p>
    </div>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md bg-white/[0.04] p-4">
      <p className="mb-3 text-sm font-semibold text-white">{title}</p>
      <div className="h-48">{children}</div>
    </div>
  );
}

export function DathostResources({ serverId, status }: { serverId: string; status: DathostStatus | null }) {
  const [metrics, setMetrics] = useState<DathostMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setMetrics(null);
    const load = () =>
      getDathostMetrics(serverId).then(
        (m) => {
          if (cancelled) return;
          setMetrics(m);
          setError(null);
        },
        (e) => !cancelled && setError(e?.message || t("No se pudieron leer los recursos."))
      );
    load();
    const timer = setInterval(() => document.visibilityState === "visible" && load(), METRICS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [serverId]);

  const memory = metrics?.memory ?? [];
  const players = metrics?.players ?? [];
  const lastMem = memory.length ? memory[memory.length - 1].v : null;
  const peakMem = useMemo(() => (memory.length ? Math.max(...memory.map((p) => p.v)) : null), [memory]);
  const memMax = peakMem ? Math.ceil((peakMem * 1.15) / 1024 ** 3) * 1024 ** 3 : undefined;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
      {error && <p className="text-xs text-amber-400">{error}</p>}
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" }}>
        <StatTile
          icon={MemoryStick}
          label={t("RAM ahora")}
          value={status?.on && lastMem !== null ? gb(lastMem) : "—"}
          sub={peakMem !== null ? t("Pico: {value}", { value: gb(peakMem) }) : undefined}
        />
        <StatTile
          icon={Users}
          label={t("Jugadores")}
          value={status ? String(status.playersOnline) : "—"}
          sub={players.length ? t("Máximo: {n}", { n: Math.max(...players.map((p) => p.v)) }) : undefined}
        />
        <StatTile
          icon={HardDrive}
          label={t("Disco")}
          value={status?.diskUsageBytes ? formatBytes(status.diskUsageBytes) : "—"}
          sub={status?.maxDiskGb ? t("de {value} GB", { value: status.maxDiskGb }) : undefined}
        />
      </div>

      {metrics === null && !error ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          <ChartCard title={t("Memoria RAM")}>
            {memory.length < 2 ? (
              <p className="pt-16 text-center text-xs text-muted-foreground">{t("DatHost aún no tiene datos de memoria.")}</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={memory} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                  <defs>
                    <linearGradient id="dathost-mem" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={ACCENT} stopOpacity={0.35} />
                      <stop offset="100%" stopColor={ACCENT} stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={timeLabel} stroke={AXIS} fontSize={10} tickLine={false} axisLine={false} minTickGap={40} />
                  <YAxis dataKey="v" domain={[0, memMax ?? "auto"]} tickFormatter={gb} stroke={AXIS} fontSize={10} tickLine={false} axisLine={false} width={48} />
                  <Tooltip content={<ChartTooltip format={gb} />} cursor={{ stroke: AXIS, strokeWidth: 1, strokeDasharray: "3 3" }} />
                  <Area type="monotone" dataKey="v" stroke={ACCENT} strokeWidth={2} fill="url(#dathost-mem)" dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "hsl(var(--card))" }} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <ChartCard title={t("Jugadores conectados")}>
            {players.length < 2 ? (
              <p className="pt-16 text-center text-xs text-muted-foreground">{t("DatHost aún no tiene datos de jugadores.")}</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={players} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="t" type="number" scale="time" domain={["dataMin", "dataMax"]} tickFormatter={timeLabel} stroke={AXIS} fontSize={10} tickLine={false} axisLine={false} minTickGap={40} />
                  <YAxis dataKey="v" allowDecimals={false} domain={[0, (max: number) => Math.max(max + 1, 4)]} stroke={AXIS} fontSize={10} tickLine={false} axisLine={false} width={48} />
                  <Tooltip content={<ChartTooltip format={(v) => tn(v, "{n} jugador", "{n} jugadores")} />} cursor={{ stroke: AXIS, strokeWidth: 1, strokeDasharray: "3 3" }} />
                  <Line type="stepAfter" dataKey="v" stroke={ACCENT} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "hsl(var(--card))" }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </ChartCard>

          <p className="text-[11px] text-muted-foreground">{t("DatHost no da el uso de CPU por su API, así que no se puede mostrar.")}</p>
        </>
      )}
    </div>
  );
}
