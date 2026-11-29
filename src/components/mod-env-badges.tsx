import { Monitor, Server, User, Info, ShieldAlert, Network } from "lucide-react";
import { InfoList, InfoTip } from "@/components/info-card";
import { t } from "@/i18n";

// Where a mod runs and what its author declares about it, as Modrinth reports
// them (environment + disclosure_types). Both are filled in by the author, so
// the wording says "según Modrinth" instead of stating it as fact.

type Side = "client" | "server" | "both" | "either" | "singleplayer";

const ENVIRONMENT: Record<string, { side: Side; label: string; detail: string }> = {
  client_only: {
    side: "client",
    label: t("Solo cliente"),
    detail: t("Va en tu juego. En un servidor no hace falta ni funciona."),
  },
  client_only_server_optional: {
    side: "client",
    label: t("Cliente (servidor opcional)"),
    detail: t("Va en tu juego. Si el servidor también lo tiene, puede hacer algo más."),
  },
  server_only: {
    side: "server",
    label: t("Solo servidor"),
    detail: t("Solo hace algo en el servidor (o en un mundo de un jugador). En el juego de cada jugador no hace falta."),
  },
  dedicated_server_only: {
    side: "server",
    label: t("Solo servidor dedicado"),
    detail: t("Solo funciona en un servidor dedicado, no en tu juego ni en un mundo de un jugador."),
  },
  client_and_server: {
    side: "both",
    label: t("Cliente y servidor"),
    detail: t("Tiene que estar en tu juego y en el servidor para funcionar en multijugador."),
  },
  client_or_server_prefers_both: {
    side: "either",
    label: t("Cliente o servidor"),
    detail: t("Funciona en cualquiera de los dos, pero lo ideal es tenerlo en ambos."),
  },
  client_or_server: {
    side: "either",
    label: t("Cliente o servidor"),
    detail: t("Funciona en tu juego, en el servidor o en los dos."),
  },
  // CurseForge only tags a file "Client" and/or "Server": with both, it runs on either side,
  // without saying whether multiplayer needs it on both.
  cf_client_and_server: {
    side: "both",
    label: t("Cliente y servidor"),
    detail: t("Va en tu juego y en el servidor."),
  },
  singleplayer_only: {
    side: "singleplayer",
    label: t("Solo un jugador"),
    detail: t("Solo funciona en mundos de un jugador, no en servidores."),
  },
};

const DISCLOSURES: Record<string, string> = {
  ai_content: t("Tiene contenido hecho con IA"),
  ai_content_code: t("Código hecho con IA"),
  ai_content_text: t("Textos hechos con IA"),
  ai_content_assets: t("Texturas, modelos o sonidos hechos con IA"),
  ai_functionality: t("Usa IA en sus funciones"),
  telemetry: t("Envía datos de uso (telemetría)"),
  telemetry_opt_in: t("Puede enviar datos de uso, solo si lo activas"),
  telemetry_opt_out: t("Envía datos de uso, pero se puede desactivar"),
  telemetry_always_active: t("Envía datos de uso siempre, sin poder desactivarlo"),
  paid_features: t("Tiene funciones de pago"),
  derivative_work: t("Basado en el trabajo de otro autor"),
};
/** Worth a warning colour rather than a plain info icon. */
const SERIOUS = new Set(["telemetry", "telemetry_always_active", "paid_features"]);

function SideIcons({ side }: { side: Side }) {
  const cls = "h-3 w-3 shrink-0";
  if (side === "client") return <Monitor className={cls} />;
  if (side === "server") return <Server className={cls} />;
  if (side === "singleplayer") return <User className={cls} />;
  return (
    <>
      <Monitor className={cls} />
      <Server className={`${cls} ${side === "either" ? "opacity-60" : ""}`} />
    </>
  );
}

const SIDE_ICON: Record<Side, typeof Monitor> = {
  client: Monitor,
  server: Server,
  singleplayer: User,
  both: Network,
  either: Network,
};

/** Small chip: where the mod runs. Nothing when Modrinth (or CurseForge) doesn't know. */
export function ModSideBadge({ environment, source = "modrinth" }: { environment: string[]; source?: "modrinth" | "curseforge" }) {
  const known = Array.from(new Set(environment)).filter((e) => ENVIRONMENT[e]);
  if (known.length === 0) return null;
  // Several values (one per group of versions): one icon if they all run on
  // the same side, "Varía" otherwise; the card lists them all.
  const sides = new Set(known.map((e) => ENVIRONMENT[e].side));
  const varies = sides.size > 1;
  const main = ENVIRONMENT[known[0]];
  const several = known.length > 1;
  return (
    <InfoTip
      tone="info"
      icon={varies ? Network : SIDE_ICON[main.side]}
      title={several ? t("Depende de la versión") : main.label}
      trigger={
        <span
          className="inline-flex items-center gap-0.5 rounded-md border border-white/15 px-1.5 py-0.5 text-muted-foreground hover:text-gray-200 hover:border-white/25 transition-colors shrink-0 cursor-default"
          aria-label={several ? t("Depende de la versión") : main.label}
        >
          {varies ? <span className="text-[10px] font-medium">{t("Varía")}</span> : <SideIcons side={main.side} />}
        </span>
      }
    >
      {several ? (
        <>
          {t("Según Modrinth, cada versión del mod va en un sitio distinto:")}
          <InfoList items={known.map((e) => ENVIRONMENT[e].label)} />
        </>
      ) : (
        <>
          {main.detail}
          <p className="mt-1.5 text-[11px] text-gray-500">
            {source === "curseforge" ? t("Lo indica el autor en CurseForge.") : t("Lo indica el autor en Modrinth.")}
          </p>
        </>
      )}
    </InfoTip>
  );
}

/** Icon with what the author declares (AI, telemetry, paid features…). */
export function ModDisclosuresBadge({ disclosures }: { disclosures: string[] }) {
  // The generic "ai_content"/"telemetry" say nothing more once a specific one
  // is there (telemetry + telemetry_opt_in = off unless you turn it on).
  const has = (prefix: string) => disclosures.some((d) => d.startsWith(prefix));
  const shown = Array.from(new Set(disclosures)).filter(
    (d) => !(d === "ai_content" && has("ai_content_")) && !(d === "telemetry" && has("telemetry_"))
  );
  if (shown.length === 0) return null;
  const serious = shown.some((d) => SERIOUS.has(d));
  const Icon = serious ? ShieldAlert : Info;
  return (
    <InfoTip
      tone={serious ? "warning" : "info"}
      icon={Icon}
      title={t("Lo que declara el autor")}
      trigger={
        <span
          className={`inline-flex shrink-0 cursor-default transition-colors ${
            serious ? "text-yellow-400" : "text-muted-foreground hover:text-gray-200"
          }`}
          aria-label={t("Lo que declara el autor")}
        >
          <Icon className="h-4 w-4" strokeWidth={2.25} />
        </span>
      }
    >
      {t("En su página de Modrinth:")}
      <InfoList items={shown.map((d) => DISCLOSURES[d] ?? d)} />
    </InfoTip>
  );
}
