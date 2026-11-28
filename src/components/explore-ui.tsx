import { motion } from "framer-motion";
import { ArrowLeft } from "lucide-react";
import { SiCurseforge, SiModrinth } from "react-icons/si";
import { Hint } from "@/components/hint";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

import { t } from "@/i18n";
// Small pieces shared by both branches of Explorar (Modrinth in pages/explore.tsx,
// CurseForge in components/explore-curseforge.tsx).

export function FilterSelect({
  value,
  onChange,
  options,
  capitalize,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { id: string; label: string }[];
  capitalize?: boolean;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={cn("h-8 w-auto min-w-[9rem] gap-2 border-transparent bg-white/[0.06] text-xs focus:ring-0", capitalize && "capitalize")}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-72">
        {options.map((o) => (
          <SelectItem key={o.id} value={o.id} className={cn("text-xs", capitalize && "capitalize")}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <Hint label={t("Volver")}>
      <button
        type="button"
        onClick={onBack}
        className="h-8 w-8 shrink-0 flex items-center justify-center rounded-full text-gray-400 hover:bg-white/10 hover:text-white transition-colors"
        aria-label={t("Volver")}
      >
        <ArrowLeft className="h-4 w-4" />
      </button>
    </Hint>
  );
}

export function SideBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md bg-white/[0.04] p-3 space-y-1.5">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

/** The sites' own marks (Simple Icons, via react-icons), in their brand colors unless a class overrides it. */
export function ModrinthLogo({ className }: { className?: string }) {
  return <SiModrinth className={cn("text-[#1bd96a]", className)} aria-hidden />;
}
export function CurseForgeBrandLogo({ className }: { className?: string }) {
  return <SiCurseforge className={cn("text-[#F16436]", className)} aria-hidden />;
}

/** The section tabs of Explorar (Inicio, Modpacks, Mods…). */
export function ExploreTabBar<T extends string>({
  tabs,
  value,
  onChange,
  indicatorClass = "bg-accent",
}: {
  tabs: { id: T; label: string }[];
  value: T;
  onChange: (t: T) => void;
  indicatorClass?: string;
}) {
  return (
    <div className="flex items-center gap-1 overflow-x-auto">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => onChange(t.id)}
          className={cn(
            "relative px-2.5 pb-2 pt-1 text-sm font-medium whitespace-nowrap transition-colors",
            value === t.id ? "text-foreground" : "text-muted-foreground hover:text-foreground"
          )}
        >
          {t.label}
          {value === t.id && <motion.span layoutId="explore-tab" className={cn("absolute inset-x-0 -bottom-px h-0.5 rounded-full", indicatorClass)} />}
        </button>
      ))}
    </div>
  );
}
