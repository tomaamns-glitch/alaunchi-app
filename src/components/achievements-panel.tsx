import { Check, Gift, Hammer, Compass, Users, Globe, Shirt, CalendarCheck, TreePine, Crown, Lock, type LucideIcon } from "lucide-react";
import { useAchievements, type AchievementProgress } from "@/hooks/use-achievements";
import {
  ACHIEVEMENTS,
  MEDAL_TIERS,
  goalText,
  medalLevel,
  type AchievementId,
  type CounterAchievement,
  type RewardColor,
  type SeasonalAchievement,
} from "@/lib/achievements";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

const ICONS: Record<AchievementId, LucideIcon> = {
  builder: Hammer,
  explorer: Compass,
  social: Users,
  together: Globe,
  stylist: Shirt,
  loyal: CalendarCheck,
  christmas: TreePine,
  reyes: Crown,
};

/** Round medal on a ribbon. `level` 0 = not earned (grey); 1–3 = bronce/plata/oro. */
export function MedalBadge({ id, level, size = 44, color }: { id: AchievementId; level: number; size?: number; color?: { color: string; light: string } }) {
  const Icon = ICONS[id];
  const tier = color ?? (level > 0 ? MEDAL_TIERS[level - 1] : null);
  const main = tier?.color ?? "#3a3f44";
  const light = tier?.light ?? "#555b61";
  const gid = `md-${id}-${level}-${color ? "c" : "t"}`;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 44 44" aria-hidden className="absolute inset-0">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={light} />
            <stop offset="1" stopColor={main} />
          </linearGradient>
        </defs>
        {/* Ribbon */}
        <path d="M14 2h7l-3 14h-7Z" fill={tier ? main : "#2c3034"} opacity={0.9} />
        <path d="M23 2h7l3 14h-7Z" fill={tier ? light : "#33373b"} opacity={0.75} />
        {/* Disc */}
        <circle cx="22" cy="27" r="15" fill={`url(#${gid})`} stroke="rgba(0,0,0,0.35)" strokeWidth={1.2} />
        <circle cx="22" cy="27" r="11.5" fill="rgba(0,0,0,0.22)" />
      </svg>
      <Icon
        className="absolute"
        style={{ width: size * 0.3, height: size * 0.3, left: size / 2 - size * 0.15, top: (27 / 44) * size - size * 0.15, color: tier ? "#fff" : "#6b7177" }}
        strokeWidth={2.4}
      />
    </div>
  );
}

/** Account menu → Liga → Logros: every medal with its progress and the
 *  colours it unlocks. */
export function AchievementsPanel({ uuid }: { uuid: string }) {
  return <AchievementsView progress={useAchievements(uuid)} />;
}

export function AchievementsView({ progress }: { progress: AchievementProgress }) {
  const counters = ACHIEVEMENTS.filter((a): a is CounterAchievement => a.kind === "counter");
  const seasonal = ACHIEVEMENTS.filter((a): a is SeasonalAchievement => a.kind === "seasonal");

  // Levels earned out of all there are, and colours unlocked.
  const totalLevels = counters.length * 3 + seasonal.length;
  const earnedLevels =
    counters.reduce((sum, a) => sum + medalLevel(a, progress.counts[a.id] ?? 0), 0) + seasonal.filter((a) => progress.seasons.has(a.id)).length;
  const byTier = MEDAL_TIERS.map((_, ti) => counters.filter((a) => medalLevel(a, progress.counts[a.id] ?? 0) > ti).length);

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="rounded-md border border-white/10 bg-white/[0.04] p-4 flex items-center gap-4">
        <div className="flex-1 min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">{t("Logros")}</div>
          <div className="text-xl font-bold text-white leading-tight">
            {earnedLevels} <span className="text-gray-400 font-semibold text-base">/ {totalLevels}</span>
          </div>
          <div className="text-xs text-gray-400 mt-0.5">{t("Cada medalla desbloquea un color")}</div>
        </div>
        <div className="flex items-center gap-3">
          {MEDAL_TIERS.map((m, i) => (
            <div key={m.id} className="flex flex-col items-center gap-1" title={m.name}>
              <span
                className="h-5 w-5 rounded-full border border-black/30"
                style={{ background: `linear-gradient(135deg, ${m.light}, ${m.color})`, opacity: byTier[i] > 0 ? 1 : 0.35 }}
              />
              <span className="text-[11px] font-semibold text-gray-300">{byTier[i]}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="relative flex-1 min-h-0 overflow-y-auto pr-1 -mr-1 [mask-image:linear-gradient(to_bottom,transparent,black_12px,black_calc(100%-12px),transparent)]">
        <div className="py-2 flex flex-col gap-2.5">
          {counters.map((a) => (
            <CounterRow key={a.id} achievement={a} count={progress.counts[a.id] ?? 0} loading={!progress.ready} />
          ))}
          <div className="mt-2 text-[11px] font-semibold uppercase tracking-wider text-gray-400">{t("Temporada")}</div>
          {seasonal.map((a) => (
            <SeasonalRow key={a.id} achievement={a} earned={progress.seasons.has(a.id)} />
          ))}
        </div>
      </div>
    </div>
  );
}

function CounterRow({ achievement: a, count, loading }: { achievement: CounterAchievement; count: number; loading: boolean }) {
  const level = medalLevel(a, count);
  const done = level === 3;
  const goal = a.levels[Math.min(level, 2)];
  const from = level === 0 ? 0 : a.levels[level - 1];
  const progress = done ? 1 : Math.min(1, (count - from) / (goal - from));
  const tier = level > 0 ? MEDAL_TIERS[level - 1] : null;
  const nextTier = MEDAL_TIERS[Math.min(level, 2)];

  return (
    <div className={cn("rounded-md border px-3.5 py-3 flex gap-3.5", level > 0 ? "bg-white/[0.05] border-white/10" : "bg-white/[0.02] border-white/5")}>
      <MedalBadge id={a.id} level={level} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold text-white">{a.name}</span>
          {tier && (
            <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded" style={{ background: `${tier.color}33`, color: tier.light }}>
              {tier.name}
            </span>
          )}
          <span className="ml-auto text-xs text-gray-400 tabular-nums">
            {loading && count === 0 ? "…" : done ? <Check className="h-3.5 w-3.5 text-green-400" /> : `${count} / ${goal}`}
          </span>
        </div>
        <div className="text-xs text-gray-400 mt-0.5">{done ? goalText(a, a.levels[2]) : goalText(a, goal)}</div>
        <div className="mt-2 h-1.5 rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full rounded-full transition-[width] duration-700"
            style={{ width: `${Math.round(progress * 100)}%`, background: `linear-gradient(90deg, ${nextTier.color}, ${nextTier.light})` }}
          />
        </div>
        <div className="mt-2 flex items-center gap-1.5">
          <Gift className="h-3.5 w-3.5 text-gray-500" />
          {a.rewards.map((c, i) => (
            <ColorChip key={c.name} color={c} unlocked={level > i} hint={`${MEDAL_TIERS[i].name}: ${goalText(a, a.levels[i])}`} />
          ))}
        </div>
      </div>
    </div>
  );
}

function SeasonalRow({ achievement: a, earned }: { achievement: SeasonalAchievement; earned: boolean }) {
  const tone = { color: a.reward.hex, light: "#ffffff" };
  return (
    <div className={cn("rounded-md border px-3.5 py-3 flex items-center gap-3.5", earned ? "bg-white/[0.05] border-white/10" : "bg-white/[0.02] border-white/5")}>
      <MedalBadge id={a.id} level={earned ? 1 : 0} color={earned ? tone : undefined} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold text-white">{a.name}</span>
          {earned && <Check className="ml-auto h-3.5 w-3.5 text-green-400" />}
        </div>
        <div className="text-xs text-gray-400 mt-0.5">{goalText(a)}</div>
        <div className="mt-2 flex items-center gap-1.5">
          <Gift className="h-3.5 w-3.5 text-gray-500" />
          <ColorChip color={a.reward} unlocked={earned} />
        </div>
      </div>
    </div>
  );
}

function ColorChip({ color, unlocked, hint }: { color: RewardColor; unlocked: boolean; hint?: string }) {
  return (
    <span
      title={hint ? `${color.name} — ${hint}` : color.name}
      className={cn("flex items-center gap-1.5 text-[11px] px-1.5 py-0.5 rounded", unlocked ? "bg-white/[0.07] text-gray-200" : "bg-white/[0.03] text-gray-500")}
    >
      <span
        className="h-3 w-3 rounded-full border border-black/30 flex items-center justify-center"
        style={{ background: color.hex, opacity: unlocked ? 1 : 0.3 }}
      >
        {!unlocked && <Lock className="h-2 w-2 text-white" strokeWidth={3} />}
      </span>
      {color.name}
    </span>
  );
}
