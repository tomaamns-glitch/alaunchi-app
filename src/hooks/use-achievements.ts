import { useEffect, useMemo, useState } from "react";
import { useCustomInstances } from "@/hooks/use-custom-instances";
import { useModpacks } from "@/hooks/use-modpacks";
import { getInstalledModpacksMeta } from "@/services/electron";
import { subscribeFriends } from "@/services/friends";
import { listSkinLibrary } from "@/services/skin";
import { getMySource, sameRepo } from "@/lib/sources";
import { normUuid } from "@/lib/playtime";
import { isChristmasSeason } from "@/lib/christmas";
import { isReyesSeason, type AchievementId } from "@/lib/achievements";

/** What this PC remembers for an account: the best count ever seen for each
 *  medal, the days the app was opened and the seasons it was opened in. */
interface StoredAchievements {
  best: Partial<Record<AchievementId, number>>;
  days: string[];
  seasons: AchievementId[];
}

const storageKey = (uuid: string) => `alaunchi_achievements:${normUuid(uuid)}`;

function readStored(uuid: string): StoredAchievements {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(uuid)) ?? "null");
    if (raw && typeof raw === "object") {
      return {
        best: raw.best && typeof raw.best === "object" ? raw.best : {},
        days: Array.isArray(raw.days) ? raw.days : [],
        seasons: Array.isArray(raw.seasons) ? raw.seasons : [],
      };
    }
  } catch {
    /* empty or blocked storage */
  }
  return { best: {}, days: [], seasons: [] };
}

function writeStored(uuid: string, data: StoredAchievements): void {
  try {
    localStorage.setItem(storageKey(uuid), JSON.stringify(data));
  } catch {
    /* storage blocked: progress just isn't remembered */
  }
}

function today(date = new Date()): string {
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${m}-${d}`;
}

/** Notes that the app was opened today (for "Fiel" and the seasonal medals).
 *  Called whenever the account menu mounts; cheap and idempotent. */
export function recordAppDay(uuid: string): void {
  const data = readStored(uuid);
  const now = new Date();
  const day = today(now);
  let changed = false;
  if (!data.days.includes(day)) {
    data.days.push(day);
    changed = true;
  }
  const seasons: AchievementId[] = [];
  if (isChristmasSeason(now)) seasons.push("christmas");
  if (isReyesSeason(now)) seasons.push("reyes");
  for (const s of seasons) {
    if (!data.seasons.includes(s)) {
      data.seasons.push(s);
      changed = true;
    }
  }
  if (changed) writeStored(uuid, data);
}

export interface AchievementProgress {
  /** Count for each counter medal (best ever seen). */
  counts: Partial<Record<AchievementId, number>>;
  /** Seasonal medals earned. */
  seasons: Set<AchievementId>;
  /** False until every source has answered at least once. */
  ready: boolean;
}

/** Live progress of every medal for this account. Each source fills its own
 *  count as it arrives; the highest value ever seen is stored, so a medal is
 *  never lost. */
export function useAchievements(uuid: string): AchievementProgress {
  const instances = useCustomInstances((s) => s.instances);
  const instancesLoaded = useCustomInstances((s) => s.loaded);
  const modpacks = useModpacks((s) => s.modpacks);

  const [explorer, setExplorer] = useState<number | null>(null);
  const [social, setSocial] = useState<number | null>(null);
  const [stylist, setStylist] = useState<number | null>(null);
  const [stored, setStored] = useState(() => readStored(uuid));

  useEffect(() => {
    recordAppDay(uuid);
    setStored(readStored(uuid));
    if (!useCustomInstances.getState().loaded) void useCustomInstances.getState().loadInstances();

    let cancelled = false;
    const me = normUuid(uuid);
    getInstalledModpacksMeta()
      .then((metas) => {
        // Instances this account has played at least a minute.
        const played = Object.values(metas as Record<string, any>).filter((m) => {
          if (!m) return false;
          const ms = m.playtimeByAccount && typeof m.playtimeByAccount === "object" ? Number(m.playtimeByAccount[me]) : Number(m.totalPlaytimeMs);
          return (ms || 0) >= 60_000;
        });
        if (!cancelled) setExplorer(played.length);
      })
      .catch(() => !cancelled && setExplorer(0));
    listSkinLibrary()
      .then((skins) => !cancelled && setStylist(skins.length))
      .catch(() => !cancelled && setStylist(0));
    const unsub = subscribeFriends(uuid, (friends) => !cancelled && setSocial(Object.keys(friends).length));
    return () => {
      cancelled = true;
      unsub();
    };
  }, [uuid]);

  // Online instances you joined — not the ones in your own repo.
  const together = useMemo(() => {
    const mine = getMySource()?.repoUrl;
    return modpacks.filter((p) => !mine || !sameRepo(p.repoUrl, mine)).length;
  }, [modpacks]);

  const live: Partial<Record<AchievementId, number | null>> = {
    builder: instancesLoaded ? instances.length : null,
    explorer,
    social,
    together,
    stylist,
    loyal: stored.days.length,
  };

  // Keep the best of what's stored and what's live, and save it if it grew.
  const counts = useMemo(() => {
    const out: Partial<Record<AchievementId, number>> = { ...stored.best };
    for (const [id, n] of Object.entries(live) as [AchievementId, number | null][]) {
      if (n !== null && n !== undefined) out[id] = Math.max(out[id] ?? 0, n);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stored, instancesLoaded, instances.length, explorer, social, together, stylist]);

  useEffect(() => {
    const grew = (Object.keys(counts) as AchievementId[]).some((id) => (counts[id] ?? 0) > (stored.best[id] ?? 0));
    if (!grew) return;
    const next = { ...readStored(uuid), best: counts };
    writeStored(uuid, next);
    setStored(next);
  }, [counts, stored, uuid]);

  return {
    counts,
    seasons: new Set(stored.seasons),
    ready: instancesLoaded && explorer !== null && social !== null && stylist !== null,
  };
}
