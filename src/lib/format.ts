import { t, tn } from "@/i18n";
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** Compact "time since" for tight spaces (player rows) — "13h" instead of
 *  date-fns' "alrededor de 13 horas", so the name next to it doesn't get
 *  squeezed out. */
export function formatCompactAgo(timestamp: number): string {
  const minutes = Math.floor((Date.now() - timestamp) / 60_000);
  if (minutes < 1) return t("ahora");
  if (minutes < 60) return `${minutes}min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  const months = Math.floor(days / 30);
  return tn(months, "{n}mes", "{n}meses");
}

export function formatPlaytime(ms: number): string {
  const totalMinutes = Math.round(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return t("{minutes} min jugados", { minutes });
  if (minutes === 0) return t("{hours} h jugadas", { hours });
  return t("{hours} h {minutes} min jugadas", { hours, minutes });
}

/** formatPlaytime without the "jugados" — next to a clock icon it's implied. */
export function formatPlaytimeShort(ms: number): string {
  const totalMinutes = Math.round(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return t("{minutes} min", { minutes });
  if (minutes === 0) return `${hours} h`;
  return t("{hours} h {minutes} min", { hours, minutes });
}
