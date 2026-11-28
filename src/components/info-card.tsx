import type { ComponentType, ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

// The little explanation cards of the content manager's rows (not on
// Modrinth, missing dependencies, who needs a mod, where it runs, what its
// author declares). Same look as the rows themselves: dark glass, a thin
// border and a line of light along the top — in the warning's colour.

export type InfoTone = "danger" | "warning" | "info";

const TONE: Record<InfoTone, { border: string; line: string; badge: string }> = {
  danger: {
    border: "border-red-500/30",
    line: "before:bg-[linear-gradient(to_right,transparent,rgb(248_113_113/0.7),transparent)]",
    badge: "bg-red-500/15 text-red-400",
  },
  warning: {
    border: "border-yellow-400/30",
    line: "before:bg-[linear-gradient(to_right,transparent,rgb(250_204_21/0.7),transparent)]",
    badge: "bg-yellow-400/15 text-yellow-400",
  },
  info: {
    border: "border-accent/30",
    line: "before:bg-[linear-gradient(to_right,transparent,hsl(var(--accent)/0.7),transparent)]",
    badge: "bg-accent/15 text-accent",
  },
};

/** Classes for a TooltipContent/PopoverContent holding an InfoCard (they
 *  override the amber tooltip / plain popover defaults). */
export function infoCardSurface(tone: InfoTone, className?: string): string {
  return cn(
    "z-[60] w-72 overflow-hidden rounded-lg border bg-background/90 backdrop-blur-xl p-3 text-gray-100 shadow-[0_12px_32px_rgba(0,0,0,0.45)]",
    "relative before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:content-['']",
    TONE[tone].border,
    TONE[tone].line,
    className
  );
}

/** Icon badge + title + body. */
export function InfoCard({
  tone,
  icon: Icon,
  title,
  children,
}: {
  tone: InfoTone;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex gap-2.5 text-left">
      <span className={cn("h-7 w-7 rounded-full flex items-center justify-center shrink-0", TONE[tone].badge)}>
        <Icon className="h-3.5 w-3.5" strokeWidth={2.5} />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="text-[13px] font-semibold text-gray-100 leading-snug">{title}</p>
        {children && <div className="mt-1 text-xs text-gray-400 leading-relaxed">{children}</div>}
      </div>
    </div>
  );
}

/** A list inside an InfoCard: small dots instead of browser bullets. */
export function InfoList({ items }: { items: ReactNode[] }) {
  return (
    <ul className="mt-1.5 flex flex-col gap-1">
      {items.map((item, i) => (
        <li key={i} className="flex items-start gap-2 text-gray-300">
          <span className="mt-[7px] h-1 w-1 rounded-full bg-current opacity-60 shrink-0" aria-hidden />
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** Hover card: the trigger plus an InfoCard in a tooltip. */
export function InfoTip({
  tone,
  icon,
  title,
  children,
  trigger,
}: {
  tone: InfoTone;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  title: ReactNode;
  children?: ReactNode;
  trigger: ReactNode;
}) {
  return (
    <Tooltip delayDuration={150}>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent side="bottom" align="start" sideOffset={6} className={infoCardSurface(tone)}>
        <InfoCard tone={tone} icon={icon} title={title}>
          {children}
        </InfoCard>
      </TooltipContent>
    </Tooltip>
  );
}
