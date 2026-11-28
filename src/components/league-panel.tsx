import { useLayoutEffect, useMemo, useRef } from "react";
import { Check, Gift, Lock } from "lucide-react";
import { useMyPlaytime } from "@/hooks/use-my-playtime";
import { connectorFill, LEAGUES, leagueStanding, tierLabel, type League, type LeagueStanding } from "@/lib/leagues";
import { cn } from "@/lib/utils";
import { localeTag, t, tr } from "@/i18n";

/** Shield-shaped emblem in the league's colours. `locked` draws it grey. */
export function LeagueEmblem({ league, size = 40, locked = false }: { league: League; size?: number; locked?: boolean }) {
  const id = `lg-${league.id}-${locked ? "l" : "u"}`;
  const color = locked ? "#3a3f44" : league.color;
  const light = locked ? "#555b61" : league.light;
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden className="shrink-0">
      <defs>
        <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={light} />
          <stop offset="1" stopColor={color} />
        </linearGradient>
      </defs>
      {!locked && <path d="M20 2 35 8v11c0 9.5-6.4 16.4-15 19C11.4 35.4 5 28.5 5 19V8Z" fill={league.color} opacity={0.35} transform="translate(0 1.5)" />}
      <path d="M20 2 35 8v11c0 9.5-6.4 16.4-15 19C11.4 35.4 5 28.5 5 19V8Z" fill={`url(#${id}-g)`} stroke="rgba(0,0,0,0.35)" strokeWidth={1.2} />
      <path d="M20 6.5 31 11v8c0 7-4.6 12.2-11 14.4C13.6 31.2 9 26 9 19v-8Z" fill="rgba(0,0,0,0.18)" />
      {/* Gem in the middle. */}
      <path d="M20 12.5 26 19l-6 7.5-6-7.5Z" fill={light} opacity={locked ? 0.5 : 0.95} />
      <path d="M20 12.5 26 19h-12Z" fill="#fff" opacity={locked ? 0.1 : 0.35} />
    </svg>
  );
}

function formatHours(h: number): string {
  if (h < 1) return t("{n} min", { n: Math.round(h * 60) });
  return t("{n} h", { n: Math.floor(h).toLocaleString(localeTag()) });
}

/** Account menu → Liga: your league and every league joined by a vertical
 *  line, highest at the top. The line fills from the bottom up to where you are. */
export function LeaguePanel({ uuid }: { uuid: string }) {
  return <LeagueView playtimeMs={useMyPlaytime(uuid)} />;
}

/** The panel for a given playtime (`null` = still loading). */
export function LeagueView({ playtimeMs }: { playtimeMs: number | null }) {
  const standing = useMemo(() => leagueStanding(playtimeMs ?? 0), [playtimeMs]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLDivElement>(null);

  // Open on your league (centred), not at the top of the list.
  useLayoutEffect(() => {
    const box = scrollRef.current;
    const row = currentRef.current;
    if (!box || !row || playtimeMs === null) return;
    box.scrollTop = row.offsetTop - box.clientHeight / 2 + row.clientHeight / 2;
  }, [playtimeMs, standing.leagueIndex]);

  const ordered = [...LEAGUES.keys()].reverse();

  return (
    <div className="h-full flex flex-col gap-4">
      <LeagueHeader standing={standing} loading={playtimeMs === null} />

      <div ref={scrollRef} className="relative flex-1 min-h-0 overflow-y-auto pr-1 -mr-1 [mask-image:linear-gradient(to_bottom,transparent,black_12px,black_calc(100%-12px),transparent)]">
        <div className="py-2">
          {ordered.map((index, i) => (
            <LeagueRow
              key={LEAGUES[index].id}
              ref={index === standing.leagueIndex ? currentRef : undefined}
              index={index}
              standing={standing}
              isLast={i === ordered.length - 1}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function LeagueHeader({ standing, loading }: { standing: LeagueStanding; loading: boolean }) {
  const { league, next, progress } = standing;
  return (
    <div
      className="relative overflow-hidden rounded-md border border-white/10 bg-white/[0.04] p-4 flex items-center gap-4"
      style={{ boxShadow: `inset 0 0 40px ${league.color}22` }}
    >
      <LeagueEmblem league={league} size={56} />
      <div className="flex-1 min-w-0">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">{t("Tu liga")}</div>
        <div className="text-xl font-bold text-white leading-tight">{loading ? "…" : standing.label}</div>
        <div className="text-xs text-gray-400 mt-0.5">{loading ? t("Leyendo tu tiempo jugado…") : t("{hours} jugadas", { hours: formatHours(standing.hours) })}</div>
        {next && !loading && (
          <div className="mt-2.5">
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full transition-[width] duration-700"
                style={{
                  width: `${Math.round(progress * 100)}%`,
                  background: `linear-gradient(90deg, ${league.color}, ${league.light})`,
                }}
              />
            </div>
            <div className="mt-1 text-[11px] text-gray-400">
              {tr("Faltan {hours} para {next}", {
                hours: <span className="font-semibold text-gray-200">{formatHours(Math.max(0, next.hours - standing.hours))}</span>,
                next: <span className="font-semibold text-gray-200">{next.label}</span>,
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface LeagueRowProps {
  index: number;
  standing: LeagueStanding;
  isLast: boolean;
  ref?: React.Ref<HTMLDivElement>;
}

function LeagueRow({ index, standing, isLast, ref }: LeagueRowProps) {
  const league = LEAGUES[index];
  const reached = standing.leagueIndex >= index;
  const current = standing.leagueIndex === index;
  // Line from this league down to the one below it.
  const fill = isLast ? 0 : connectorFill(standing, index);
  const below = LEAGUES[index - 1];

  return (
    <div ref={ref} className="flex gap-4">
      {/* Emblem + the line to the league below. */}
      <div className="w-12 shrink-0 flex flex-col items-center">
        <div className={cn("relative rounded-full p-1", current && "bg-white/[0.06]")} style={current ? { boxShadow: `0 0 18px ${league.color}66` } : undefined}>
          <LeagueEmblem league={league} size={40} locked={!reached} />
        </div>
        {!isLast && (
          <div className="relative flex-1 w-1 min-h-6 my-1 rounded-full bg-white/10 overflow-hidden">
            <div
              className="absolute bottom-0 inset-x-0 rounded-full transition-[height] duration-700"
              style={{
                height: `${Math.round(fill * 100)}%`,
                background: below ? `linear-gradient(to top, ${below.color}, ${league.color})` : league.color,
              }}
            />
          </div>
        )}
      </div>

      <div
        className={cn(
          "flex-1 min-w-0 mb-4 rounded-md border px-3.5 py-3",
          current ? "bg-white/[0.06] border-white/15" : "bg-white/[0.02] border-white/5",
          !reached && "opacity-70",
        )}
      >
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold text-white">{league.name}</span>
          {current && (
            <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded" style={{ background: `${league.color}33`, color: league.light }}>
              {t("Estás aquí")}
            </span>
          )}
          {!reached && <Lock className="h-3.5 w-3.5 text-gray-500" />}
          <span className="ml-auto text-xs text-gray-400">{league.tiers[0] === 0 ? t("Inicio") : t("Desde {hours}", { hours: formatHours(league.tiers[0]) })}</span>
        </div>

        {league.tiers.length > 1 && (
          <div className="mt-2 flex gap-1.5">
            {league.tiers.map((hours, tier) => {
              const done = standing.hours >= hours;
              const here = current && standing.tier === tier;
              return (
                <span
                  key={tier}
                  title={`${tierLabel(league, tier)}: ${formatHours(hours)}`}
                  className={cn(
                    "flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded border",
                    here ? "text-white border-white/30" : done ? "text-gray-200 border-white/10 bg-white/[0.05]" : "text-gray-500 border-white/5",
                  )}
                  style={here ? { background: `${league.color}40` } : undefined}
                >
                  {done && <Check className="h-3 w-3" />}
                  {tierLabel(league, tier).split(" ").pop()}
                  <span className="font-normal text-gray-400">· {formatHours(hours)}</span>
                </span>
              );
            })}
          </div>
        )}

        {league.rewards.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <Gift className="h-3.5 w-3.5 text-gray-400" />
            {league.rewards.map((r) => (
              <span key={r} className="text-[11px] px-2 py-0.5 rounded bg-white/[0.05] text-gray-300">
                {r}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
