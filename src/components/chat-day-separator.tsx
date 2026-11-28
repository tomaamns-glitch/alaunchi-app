import { differenceInCalendarDays, format, isSameDay } from "date-fns";

import { t, dateLocale } from "@/i18n";
/** WhatsApp-style day label: "Hoy", "Ayer", the weekday within the last week,
 *  and the full date beyond that (with the year only if it isn't this one). */
export function chatDayLabel(timestamp: number, now = Date.now()): string {
  const days = differenceInCalendarDays(now, timestamp);
  if (days === 0) return t("Hoy");
  if (days === 1) return t("Ayer");
  if (days > 1 && days < 7) {
    const weekday = format(timestamp, "EEEE", { locale: dateLocale() });
    return weekday.charAt(0).toUpperCase() + weekday.slice(1);
  }
  const sameYear = new Date(timestamp).getFullYear() === new Date(now).getFullYear();
  return format(timestamp, sameYear ? t("d 'de' MMMM") : t("d 'de' MMMM 'de' yyyy"), { locale: dateLocale() });
}

/** True when `timestamp` starts a new day compared to the previous message. */
export function startsNewDay(timestamp: number | undefined, prevTimestamp: number | undefined): boolean {
  if (!timestamp) return false;
  return !prevTimestamp || !isSameDay(timestamp, prevTimestamp);
}

export function ChatDaySeparator({ timestamp }: { timestamp: number }) {
  return (
    <div className="flex justify-center py-1.5 select-none">
      <span className="rounded-full bg-white/10 px-3 py-0.5 text-[10px] font-medium text-gray-300 shadow-sm">
        {chatDayLabel(timestamp)}
      </span>
    </div>
  );
}
