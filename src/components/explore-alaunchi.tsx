import { useEffect, useMemo, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import { HTML_SANITIZE_SCHEMA } from "@/lib/markdown-schema";
import { toast, notify } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { ProjectIcon } from "@/components/admin-modrinth-browser";
import { InstallToInstanceDialog } from "@/components/install-to-instance-dialog";
import { LoaderChips } from "@/components/loader-chips";
import { ALaunchiLogo, BackButton, ExploreCard, ResultCount, ResultsLayout, SideBlock, ViewToggle, useExploreView } from "@/components/explore-ui";
import { downloadInstanceFile } from "@/services/electron";
import { formatBytes } from "@/lib/format";
import {
  LIBRARY_LOADER_LABELS,
  compatibleBuild,
  subscribeLibraryMods,
  type LibraryBuild,
  type LibraryMod,
} from "@/services/mod-library";
import type { Modpack } from "@/services/github";
import { t } from "@/i18n";

/**
 * Explorar → ALaunchi: the app's own mods (services/mod-library.ts), next to
 * Modrinth and CurseForge. Same cards and views as the sites; a mod installs into
 * an instance only with a build for its exact Minecraft version + loader.
 */

const buildsOf = (mod: LibraryMod) =>
  Object.values(mod.builds).sort((a, b) => b.mcVersion.localeCompare(a.mcVersion, undefined, { numeric: true }) || a.loader.localeCompare(b.loader));

/** Puts a mod's build for that instance into it; true when it's there afterwards. */
async function installAlaunchiMod(mod: LibraryMod, inst: Modpack): Promise<boolean> {
  const build = compatibleBuild(mod, inst.minecraftVersion, inst.loaderType);
  if (!build) {
    toast.error(t("{title} no tiene versión para Minecraft {minecraftVersion} con {loader}.", { title: mod.name, minecraftVersion: inst.minecraftVersion, loader: inst.loaderType }));
    return false;
  }
  try {
    // `dedupe`: the same jar (or one declaring the same mod id) already there isn't added again.
    const r = await downloadInstanceFile(inst.id, `mods/${build.fileName}`, build.downloadUrl, build.sha1, { dedupe: true });
    if (r.skipped) notify.info(t("{title} ya está instalado en {name}.", { title: mod.name, name: inst.name }));
    else notify.success(t("{title} instalado en {name}.", { title: mod.name, name: inst.name }));
    return true;
  } catch (e: any) {
    toast.error(e?.message || t("No se pudo instalar."));
    return false;
  }
}

/** ALaunchi's mods, live (an empty list if they can't be read; `quiet`: without saying so,
 *  where they're only an extra next to the sites' results). */
export function useAlaunchiMods(quiet = false): LibraryMod[] | null {
  const [mods, setMods] = useState<LibraryMod[] | null>(null);
  useEffect(
    () =>
      subscribeLibraryMods(setMods, () => {
        setMods([]);
        if (!quiet) toast.error(t("No se pudieron cargar los mods de ALaunchi."));
      }),
    [quiet]
  );
  return mods;
}

/** Search on ALaunchi's mods: name, description or author; only mods with some build. */
export function filterAlaunchiMods(
  mods: LibraryMod[],
  { query, gameVersion = null, loader = null }: { query: string; gameVersion?: string | null; loader?: string | null }
): LibraryMod[] {
  const q = query.trim().toLowerCase();
  return mods
    .filter((m) => {
      const builds = Object.values(m.builds);
      return builds.some((b) => (!gameVersion || b.mcVersion === gameVersion) && (!loader || b.loader === loader));
    })
    .filter((m) => !q || m.name.toLowerCase().includes(q) || m.description.toLowerCase().includes(q) || m.author.toLowerCase().includes(q))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Instalar → which instance: only those with a build for their exact version + loader can take it. */
function ALaunchiInstallDialog({ mod, onClose }: { mod: LibraryMod | null; onClose: () => void }) {
  const builds = mod ? buildsOf(mod) : [];
  return (
    <InstallToInstanceDialog
      open={!!mod}
      onOpenChange={(o) => !o && onClose()}
      title={mod?.name ?? ""}
      iconUrl={mod?.icon || null}
      isMod
      loaders={[...new Set(builds.map((b) => b.loader))]}
      gameVersions={[...new Set(builds.map((b) => b.mcVersion))]}
      note={t("La versión hecha para la de cada instancia")}
      onInstall={(inst) => (mod ? installAlaunchiMod(mod, inst) : Promise.resolve(false))}
    />
  );
}

/** One ALaunchi mod as an Explorar card, with its own Instalar. */
export function ALaunchiModCard({ mod, onOpen }: { mod: LibraryMod; onOpen: () => void }) {
  const [view] = useExploreView();
  const [installing, setInstalling] = useState(false);
  return (
    <>
      <ExploreCard
        view={view}
        onOpen={onOpen}
        iconUrl={mod.icon || null}
        title={mod.name}
        badge={
          <span title={t("Mod de ALaunchi")}>
            <ALaunchiLogo className="h-3.5 w-3.5" />
          </span>
        }
        author={mod.author ? t("de {author}", { author: mod.author }) : undefined}
        description={mod.description}
        loaders={[...new Set(Object.values(mod.builds).map((b) => b.loader))]}
        onInstall={() => setInstalling(true)}
      />
      <ALaunchiInstallDialog mod={installing ? mod : null} onClose={() => setInstalling(false)} />
    </>
  );
}

/** Explorar → ALaunchi: every ALaunchi mod. */
export function ALaunchiExplore({ query, onOpenMod }: { query: string; onOpenMod: (modId: string) => void }) {
  const mods = useAlaunchiMods();
  const [view, setView] = useExploreView();
  const shown = useMemo(() => filterAlaunchiMods(mods ?? [], { query }), [mods, query]);

  return (
    <div>
      <div className="sticky top-0 z-10 bg-gray-500/10 backdrop-blur-xl border-b border-white/10 px-4 py-2.5 flex items-center gap-3">
        <p className="flex items-center gap-2 text-sm font-semibold text-white">
          <ALaunchiLogo className="h-4 w-4" /> {t("Mods de ALaunchi")}
        </p>
        <div className="ml-auto flex items-center gap-2">
          {mods !== null && <ResultCount total={String(shown.length)} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>
      <div className="p-4">
        {mods === null ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : shown.length === 0 ? (
          <p className="py-16 text-center text-sm text-muted-foreground">
            {query.trim() ? t("No hay resultados para «{query}».", { query: query.trim() }) : t("Todavía no hay mods de ALaunchi.")}
          </p>
        ) : (
          <ResultsLayout view={view}>
            {shown.map((mod) => (
              <ALaunchiModCard key={mod.id} mod={mod} onOpen={() => onOpenMod(mod.id)} />
            ))}
          </ResultsLayout>
        )}
      </div>
    </div>
  );
}

/** An ALaunchi mod's page (opened from ALaunchi or from Todo). */
export function ALaunchiModPage({ modId, onBack }: { modId: string; onBack: () => void }) {
  const mods = useAlaunchiMods();
  const [installing, setInstalling] = useState(false);
  const mod = mods?.find((m) => m.id === modId) ?? null;
  if (mods === null) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!mod) {
    return (
      <div className="p-5 space-y-4">
        <BackButton onBack={onBack} />
        <p className="text-center text-sm text-muted-foreground">{t("Este mod ya no está disponible.")}</p>
      </div>
    );
  }
  return (
    <>
      <ALaunchiModView mod={mod} onBack={onBack} onInstall={() => setInstalling(true)} />
      <ALaunchiInstallDialog mod={installing ? mod : null} onClose={() => setInstalling(false)} />
    </>
  );
}

function ALaunchiModView({ mod, onBack, onInstall }: { mod: LibraryMod; onBack: () => void; onInstall: () => void }) {
  const builds = buildsOf(mod);
  return (
    <div className="p-5 space-y-5">
      <BackButton onBack={onBack} />
      <div className="flex items-start gap-4">
        <ProjectIcon url={mod.icon || null} title={mod.name} className="h-20 w-20 rounded-lg shadow-lg" />
        <div className="min-w-0 flex-1">
          <h2 className="text-2xl font-bold text-white flex items-center gap-2 min-w-0">
            <span className="truncate">{mod.name}</span>
            <span title={t("Mod de ALaunchi")}>
              <ALaunchiLogo className="h-5 w-5" />
            </span>
          </h2>
          {mod.author && <p className="text-xs text-muted-foreground">{t("de {author}", { author: mod.author })}</p>}
          <p className="mt-1.5 text-sm text-gray-300 select-text">{mod.description}</p>
        </div>
        <Button onClick={onInstall} className="shrink-0 bg-accent hover:bg-accent/90 text-accent-foreground font-bold gap-2">
          <Download className="h-4 w-4" /> {t("Instalar")}
        </Button>
      </div>
      <div className="flex flex-col lg:flex-row gap-5 items-start">
        <div className="min-w-0 flex-1">
          {mod.details ? (
            <div className="prose prose-sm prose-invert max-w-none prose-img:rounded-md prose-a:text-accent select-text">
              <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, [rehypeSanitize, HTML_SANITIZE_SCHEMA]]}>
                {mod.details}
              </ReactMarkdown>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("Sin descripción detallada.")}</p>
          )}
        </div>
        <div className="w-full lg:w-72 shrink-0 space-y-3">
          <SideBlock title={t("Versiones")}>
            <div className="space-y-1.5">
              {builds.map((b: LibraryBuild) => (
                <div key={`${b.mcVersion}-${b.loader}`} className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-white">{b.mcVersion}</span>
                  <LoaderChips loaders={[b.loader]} />
                  <span className="ml-auto text-muted-foreground truncate" title={b.fileName}>
                    {b.modVersion ? `v${b.modVersion}` : LIBRARY_LOADER_LABELS[b.loader]} · {formatBytes(b.size)}
                  </span>
                </div>
              ))}
            </div>
          </SideBlock>
        </div>
      </div>
    </div>
  );
}
