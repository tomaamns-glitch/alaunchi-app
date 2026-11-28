import { useEffect, useState } from "react";
import { getInstalledModpacksMeta } from "@/services/electron";
import { getPublishedPlaytime } from "@/services/public-profile";
import { localPlaytimeFor } from "@/lib/playtime";

/** Total time this account has played: what this PC tracked, or the published
 *  total if it's higher (new PC, another device) — the same figure the profile
 *  shows. `null` while it's still being read. */
export function useMyPlaytime(uuid: string | null): number | null {
  const [ms, setMs] = useState<number | null>(null);
  useEffect(() => {
    if (!uuid) return;
    let cancelled = false;
    getInstalledModpacksMeta()
      .then((meta) => localPlaytimeFor(meta as Record<string, any>, uuid))
      .catch(() => 0)
      .then((local) => {
        if (cancelled) return;
        setMs(local);
        getPublishedPlaytime(uuid)
          .then((remote) => !cancelled && remote > local && setMs(remote))
          .catch(() => {});
      });
    return () => {
      cancelled = true;
    };
  }, [uuid]);
  return ms;
}
