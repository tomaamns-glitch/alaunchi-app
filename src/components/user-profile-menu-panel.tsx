import { Hint } from "@/components/hint";
import { useEffect, useState } from "react";
import {
  Boxes,
  Clock,
  Download,
  ExternalLink,
  Gamepad2,
  Heart,
  Loader2,
  Lock,
  MessageSquare,
  MoreVertical,
  UserMinus,
  Flag,
  UserPlus,
} from "lucide-react";
import { toast, notify } from "@/lib/toast";
import { useModpacks } from "@/hooks/use-modpacks";
import { usePlayerSkinUrl } from "@/hooks/use-player-head";
import { useChatHeads } from "@/hooks/use-chat-heads";
import { useBlocks } from "@/hooks/use-blocks";
import { ReportDialog } from "@/components/report-dialog";
import { CharacterCard } from "@/components/character-card";
import { ProfileFrame } from "@/components/profile-frame";
import { InstallFavoriteDialog } from "@/components/install-favorite-dialog";
import { subscribeProfile, visibleOnlineInstances, type PublicProfileSnapshot, type PublicInstanceSummary } from "@/services/public-profile";
import { removeFriend, sendFriendRequest, subscribeFriends, subscribeSentRequests } from "@/services/friends";
import { DEFAULT_PROFILE_BANNER } from "@/services/banner";
import { toSkinEffect } from "@/lib/decoration-catalog";
import { installOnlineInstance } from "@/lib/install-online-instance";
import { installFromRecipe } from "@/lib/instance-recipe";
import { formatPlaytime } from "@/lib/format";
import { subscribePlayerPlaytime } from "@/services/presence";
import type { Modpack } from "@/services/github";
import type { FavoriteCategory, FavoriteEntry } from "@/services/favorites";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { BannerMedia } from "@/components/banner-media";

import { t, tn } from "@/i18n";
type Tab = "online" | "private" | "favorites";

const TABS: { id: Tab; label: string }[] = [
  { id: "online", label: t("Online") },
  { id: "private", label: t("Privadas") },
  { id: "favorites", label: t("Favoritas") },
];

const FAV_PATH: Record<FavoriteCategory, string> = {
  mods: "mod",
  shaderpacks: "shader",
  resourcepacks: "resourcepack",
};

interface UserProfileMenuViewProps {
  targetUuid: string;
  myUuid: string;
  myUsername: string;
  /** "Volver" under the character. */
  /** Under the character (the account menu now puts Volver in its bottom bar). */
  backButton?: React.ReactNode;
  /** Navigates somewhere, closing the account menu. */
  onNavigate: (path: string) => void;
  /** The account menu finished opening (see CharacterCard). */
  ready?: boolean;
}

/** Someone else's profile inside the account menu: their character on the
 *  left (same spot/size as yours in the other screens), a compact card +
 *  content tabs on the right. EXPERIMENTAL — the full /profile/:uuid page
 *  (pages/public-profile.tsx) is untouched and still reachable from ⋮. */
export function UserProfileMenuView({ targetUuid, myUuid, myUsername, backButton, onNavigate, ready = true }: UserProfileMenuViewProps) {
  const { modpacks, loadModpacks } = useModpacks();
  const openChat = useChatHeads((s) => s.openChat);
  const [profile, setProfile] = useState<PublicProfileSnapshot | null | undefined>(undefined);
  // Blocked by them (services/blocks.ts): their profile stays closed to you —
  // also if it was already open when they blocked you.
  const blockedMe = useBlocks((s) => s.blockedBy.has(targetUuid));
  const [reportOpen, setReportOpen] = useState(false);
  const [isFriend, setIsFriend] = useState(false);
  const [sentRequest, setSentRequest] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    // Only if nobody has tried yet: Inicio swaps its whole screen (footer and
    // this menu included) for a spinner while the catalog loads, so reloading
    // it from here — e.g. after it failed — would unmount the menu we're in.
    const { modpacks: loaded, loading, error } = useModpacks.getState();
    if (loaded.length === 0 && !loading && !error) loadModpacks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setProfile(undefined);
    return subscribeProfile(targetUuid, setProfile);
  }, [targetUuid]);

  useEffect(() => subscribeSentRequests(myUuid, (r) => setSentRequest(!!r[targetUuid])), [myUuid, targetUuid]);
  useEffect(() => subscribeFriends(myUuid, (f) => setIsFriend(!!f[targetUuid])), [myUuid, targetUuid]);

  // By uuid (session server + texture proxy, cached) — same as your own
  // character in the menu; no username → uuid lookup needed.
  const skinUrl = usePlayerSkinUrl(targetUuid);

  const handleAddFriend = async () => {
    if (!profile) return;
    setSending(true);
    try {
      await sendFriendRequest(myUuid, myUsername, targetUuid, profile.username);
      setSentRequest(true);
    } catch {
      toast.error(t("No se pudo enviar la solicitud."));
    } finally {
      setSending(false);
    }
  };

  const handleRemoveFriend = async () => {
    try {
      await removeFriend(myUuid, targetUuid);
    } catch {
      toast.error(t("No se pudo eliminar el amigo."));
    }
  };

  if (blockedMe) {
    return (
      <div className="flex h-[340px] w-[40rem] flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        <p>{t("Este jugador no está disponible.")}</p>
        {backButton}
      </div>
    );
  }

  return (
    <div className="flex gap-6">
      {/* Same card as your own character in the menu. Keyed by player so
          switching profiles starts from a fresh viewer. */}
      <CharacterCard
        key={targetUuid}
        skinUrl={profile ? skinUrl : null}
        effect={profile ? toSkinEffect(profile.avatarDecoration) : "none"}
        ready={ready}
        loading={profile !== null}
        frame={profile?.frameOnCharacter ? profile.frame : null}
        frameColor={profile?.frameColor}
      >
        {backButton}
      </CharacterCard>

      <div className="w-[29rem] h-[300px]">
        {profile === undefined ? (
          <div className="h-full flex items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-accent" />
          </div>
        ) : profile === null ? (
          <div className="h-full flex items-center justify-center text-center px-6">
            <p className="text-sm text-muted-foreground">{t("Este jugador todavía no tiene un perfil que mostrar.")}</p>
          </div>
        ) : (
          <UserProfileBody
            targetUuid={targetUuid}
            profile={profile}
            modpacks={modpacks}
            friendState={isFriend ? "friends" : sentRequest ? "sent" : "none"}
            sending={sending}
            onAddFriend={handleAddFriend}
            onRemoveFriend={handleRemoveFriend}
            // openChat closes the menu itself (useHeaderOverlay).
            onOpenChat={() => openChat(targetUuid)}
            onOpenFullPage={() => onNavigate(`/profile/${targetUuid}`)}
            onOpenOnline={(id) => onNavigate(`/modpack/${id}`)}
            onReport={() => setReportOpen(true)}
          />
        )}
        {profile && (
          <ReportDialog
            open={reportOpen}
            onOpenChange={setReportOpen}
            targetUuid={targetUuid}
            targetName={profile.username}
            source="profile"
          />
        )}
      </div>
    </div>
  );
}

function UserProfileBody({
  targetUuid,
  profile,
  modpacks,
  friendState,
  sending,
  onAddFriend,
  onRemoveFriend,
  onOpenChat,
  onOpenFullPage,
  onOpenOnline,
  onReport,
}: {
  targetUuid: string;
  profile: PublicProfileSnapshot;
  modpacks: Modpack[];
  friendState: "none" | "sent" | "friends";
  sending: boolean;
  onAddFriend: () => void;
  onRemoveFriend: () => void;
  onOpenChat: () => void;
  onOpenFullPage: () => void;
  onOpenOnline: (id: string) => void;
  onReport: () => void;
}) {
  const [tab, setTab] = useState<Tab>("online");
  const [installFavorite, setInstallFavorite] = useState<FavoriteEntry | null>(null);
  const onlinePacks = visibleOnlineInstances(profile, modpacks);
  const contentVisible = profile.visibility !== "friends" || friendState === "friends";
  const totalInstances = onlinePacks.length + profile.privateInstances.length;

  return (
    <div className="h-full flex flex-col gap-2.5 min-h-0">
      <ProfileFrame frame={profile.frame} color={profile.frameColor}>
        <div className="relative rounded-md border border-transparent overflow-hidden shrink-0">
          <div className="absolute inset-0">
            <BannerMedia src={profile.bannerUrl || DEFAULT_PROFILE_BANNER} className="w-full h-full object-cover" />
            <div className="absolute inset-0 bg-gradient-to-r from-background via-background/80 to-background/20" />
          </div>

          <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
            {friendState === "friends" ? (
              <HeaderButton onClick={onOpenChat} title={t("Abrir chat")}>
                <MessageSquare className="h-3.5 w-3.5" />
              </HeaderButton>
            ) : (
              <HeaderButton
                onClick={onAddFriend}
                disabled={friendState === "sent" || sending}
                title={friendState === "sent" ? t("Solicitud enviada") : t("Añadir amigo")}
              >
                {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
              </HeaderButton>
            )}
            <DropdownMenu modal={false}>
              <Hint label={t("Opciones del perfil")}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="flex h-7 w-7 items-center justify-center rounded-md bg-black/50 backdrop-blur-sm text-gray-200 hover:bg-black/70 hover:text-white transition-colors"
                    aria-label={t("Opciones del perfil")}
                  >
                    <MoreVertical className="h-3.5 w-3.5" />
                  </button>
                </DropdownMenuTrigger>
              </Hint>
              <DropdownMenuContent align="end" className="z-[60]">
                <DropdownMenuItem onClick={onOpenFullPage}>
                  <ExternalLink className="mr-2 h-4 w-4" />
                  {t("Ver perfil completo")}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onReport}>
                  <Flag className="mr-2 h-4 w-4" />
                  {t("Reportar")}
                </DropdownMenuItem>
                {friendState === "friends" && (
                  <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={onRemoveFriend}>
                    <UserMinus className="mr-2 h-4 w-4" />
                    {t("Eliminar amigo")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <div className="relative px-3.5 pt-3 pb-2.5">
            <div className="pr-16 min-w-0">
              <h2 className="text-lg font-bold leading-tight truncate">{profile.username}</h2>
              <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1 min-h-[1rem]">
                {profile.bio || (friendState === "sent" ? t("Solicitud de amistad enviada") : "")}
              </p>
            </div>
            <div className="mt-2 flex items-center gap-3.5 text-[11px] text-gray-300">
              <MiniStat icon={Clock} value={formatPlaytime(profile.totalPlaytimeMs)} title={t("Tiempo jugado")} />
              {!profile.hideInstances && <MiniStat icon={Gamepad2} value={String(totalInstances)} title={t("Instancias")} />}
              {!profile.hideFavorites && (
                <MiniStat icon={Heart} value={String(profile.favorites?.length ?? 0)} title={t("Favoritas")} />
              )}
            </div>
          </div>
        </div>
      </ProfileFrame>

      {!contentVisible ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 rounded-md border border-transparent bg-gray-500/10 text-center px-6">
          <Lock className="h-5 w-5 text-muted-foreground" />
          <p className="text-xs text-muted-foreground">
            {t("{username} solo comparte sus instancias y favoritos con sus amigos.", { username: profile.username })}
          </p>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-1 p-0.5 rounded-md bg-white/[0.07] border border-transparent shrink-0">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex-1 rounded-md py-1 text-xs font-semibold transition-colors ${
                  tab === t.id ? "bg-accent/20 text-accent" : "text-muted-foreground hover:text-gray-200"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-1">
            {tab !== "favorites" && profile.hideInstances ? (
              <Empty text={t("{username} ha ocultado sus instancias.", { username: profile.username })} />
            ) : tab === "favorites" && profile.hideFavorites ? (
              <Empty text={t("{username} ha ocultado sus favoritos.", { username: profile.username })} />
            ) : tab === "online" ? (
              onlinePacks.length === 0 ? (
                <Empty text={t("No tiene ninguna instancia online que puedas ver.")} />
              ) : (
                onlinePacks.map((pack) =>
                  pack.installed ? (
                    <OwnedOnlineRow key={pack.id} pack={pack} playerUuid={targetUuid} onOpen={() => onOpenOnline(pack.id)} />
                  ) : (
                    <UninstalledOnlineRow key={pack.id} pack={pack} playerUuid={targetUuid} />
                  )
                )
              )
            ) : tab === "private" ? (
              profile.privateInstances.length === 0 ? (
                <Empty text={t("No tiene ninguna instancia privada destacada.")} />
              ) : (
                profile.privateInstances.map((i) => <PrivateInstanceRow key={i.id} instance={i} />)
              )
            ) : !profile.favorites || profile.favorites.length === 0 ? (
              <Empty text={t("Aún no ha marcado ningún favorito.")} />
            ) : (
              profile.favorites.map((f) => (
                <RowShell key={f.projectId}>
                  <a
                    href={`https://modrinth.com/${FAV_PATH[f.category]}/${f.projectId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-2.5 flex-1 min-w-0 hover:opacity-80 transition-opacity"
                  >
                    <Thumb url={f.iconUrl} fallback={f.title} />
                    <span className="flex-1 min-w-0 truncate text-xs font-semibold text-gray-100">{f.title}</span>
                  </a>
                  <RowAction title={t("Instalar {title}", { title: f.title })} onClick={() => setInstallFavorite(f)} variant="outline">
                    <Download className="h-3.5 w-3.5" />
                  </RowAction>
                </RowShell>
              ))
            )}
          </div>
        </>
      )}

      <InstallFavoriteDialog favorite={installFavorite} onOpenChange={(open) => !open && setInstallFavorite(null)} />
    </div>
  );
}

function HeaderButton({
  onClick,
  disabled,
  title,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Hint label={title}>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={title}
        className="flex h-7 w-7 items-center justify-center rounded-md bg-black/50 backdrop-blur-sm text-gray-200 hover:bg-black/70 hover:text-white transition-colors disabled:opacity-60 disabled:hover:bg-black/50"
      >
        {children}
      </button>
    </Hint>
  );
}

function MiniStat({ icon: Icon, value, title }: { icon: typeof Clock; value: string; title: string }) {
  return (
    <span className="flex items-center gap-1" title={title}>
      <Icon className="h-3 w-3 text-accent" />
      <span className="font-semibold">{value}</span>
    </span>
  );
}

function Thumb({ url, fallback, icon }: { url?: string | null; fallback: string; icon?: React.ReactNode }) {
  return (
    <div className="h-7 w-7 rounded-md border border-white/10 bg-black/40 overflow-hidden flex items-center justify-center text-[10px] font-black text-accent/60 shrink-0">
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : icon ?? fallback.charAt(0)}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-xs text-muted-foreground text-center py-6">{text}</p>;
}

function RowShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 rounded-md border border-transparent bg-white/[0.07] px-2 py-1.5 hover:bg-white/[0.14] transition-colors">
      {children}
    </div>
  );
}

function RowAction({
  onClick,
  disabled,
  title,
  variant = "solid",
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  title: string;
  variant?: "solid" | "outline";
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      className={`h-7 w-7 shrink-0 flex items-center justify-center rounded-full transition-colors disabled:opacity-60 ${
        variant === "solid"
          ? "bg-accent text-accent-foreground hover:bg-accent/90"
          : "border border-transparent bg-white/[0.07] text-gray-300 hover:text-accent hover:bg-white/[0.14]"
      }`}
    >
      {children}
    </button>
  );
}

function PackInfo({ name, minecraftVersion, loaderType, extra }: { name: string; minecraftVersion: string; loaderType: string; extra?: string }) {
  return (
    <div className="flex-1 min-w-0">
      <div className="text-xs font-semibold text-gray-100 truncate">{name}</div>
      <div className="text-[10px] text-muted-foreground truncate">
        {minecraftVersion} · <span className="uppercase">{loaderType}</span>
        {extra && ` · ${extra}`}
      </div>
    </div>
  );
}

/** That player's hours on an online instance (presence/{id}/{uuid}). */
function usePlayerPlaytime(modpackId: string, uuid: string): number | undefined {
  const [ms, setMs] = useState<number | undefined>(undefined);
  useEffect(() => subscribePlayerPlaytime(modpackId, uuid, setMs), [modpackId, uuid]);
  return ms;
}

/** Name + how long the profile's owner has played it. */
function OnlinePackInfo({ name, playtimeMs, extra }: { name: string; playtimeMs: number | undefined; extra?: string }) {
  return (
    <div className="flex-1 min-w-0">
      <div className="text-xs font-semibold text-gray-100 truncate">{name}</div>
      <div className="flex items-center gap-1 text-[10px] text-muted-foreground truncate">
        <Clock className="h-2.5 w-2.5 shrink-0 text-accent" />
        {playtimeMs ? formatPlaytime(playtimeMs) : t("Sin partidas todavía")}
        {extra && ` · ${extra}`}
      </div>
    </div>
  );
}

/** A catalog modpack you ALSO have installed — opens it in the manager. */
function OwnedOnlineRow({ pack, playerUuid, onOpen }: { pack: Modpack; playerUuid: string; onOpen: () => void }) {
  const playtimeMs = usePlayerPlaytime(pack.id, playerUuid);
  return (
    <RowShell>
      <button type="button" onClick={onOpen} className="flex items-center gap-2.5 flex-1 min-w-0 text-left">
        <Thumb url={pack.imageUrl} fallback={pack.name} />
        <OnlinePackInfo name={pack.name} playtimeMs={playtimeMs} />
      </button>
    </RowShell>
  );
}

/** A catalog modpack you don't have yet — same install as the home carousel. */
function UninstalledOnlineRow({ pack, playerUuid }: { pack: Modpack; playerUuid: string }) {
  const playtimeMs = usePlayerPlaytime(pack.id, playerUuid);
  const [installing, setInstalling] = useState(false);
  const [done, setDone] = useState(false);

  const handleInstall = async () => {
    setInstalling(true);
    try {
      if (!(await installOnlineInstance(pack))) return; // cancelled in the groups picker
      setDone(true);
      notify.success(t("{name} instalado correctamente.", { name: pack.name }));
    } catch (e: any) {
      toast.error(e?.message || t("Error al instalar."));
    } finally {
      setInstalling(false);
    }
  };

  return (
    <RowShell>
      <Thumb url={pack.imageUrl} fallback={pack.name} />
      <OnlinePackInfo name={pack.name} playtimeMs={playtimeMs} extra={done ? t("Instalado") : undefined} />
      <RowAction title={t("Instalar")} onClick={handleInstall} disabled={installing || done} variant="outline">
        {installing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
      </RowAction>
    </RowShell>
  );
}

/** A starred private instance — rebuilt on your side from its Modrinth recipe. */
function PrivateInstanceRow({ instance }: { instance: PublicInstanceSummary }) {
  const [state, setState] = useState<"idle" | "installing" | "done">("idle");
  const contentCount = instance.recipe?.length ?? 0;

  const handleDownload = async () => {
    setState("installing");
    try {
      const r = await installFromRecipe(instance.name, instance);
      setState("done");
      notify.success(t("{name} creada — {installedCount} de {contentCount} elementos instalados.", { name: instance.name, installedCount: r.installedCount, contentCount }));
    } catch (e: any) {
      setState("idle");
      toast.error(e?.message || t("No se pudo crear la instancia."));
    }
  };

  return (
    <RowShell>
      <Thumb url={instance.imageUrl} fallback={instance.name} icon={<Boxes className="h-3.5 w-3.5 text-muted-foreground" />} />
      <PackInfo
        name={instance.name}
        minecraftVersion={instance.minecraftVersion}
        loaderType={instance.loaderType}
        extra={state === "done" ? t("Creada") : tn(contentCount, "{n} elemento", "{n} elementos")}
      />
      <RowAction title={t("Descargar")} onClick={handleDownload} disabled={state !== "idle"} variant="outline">
        {state === "installing" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
      </RowAction>
    </RowShell>
  );
}
