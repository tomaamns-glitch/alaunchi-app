import { Hint } from "@/components/hint";
import { useSideNav } from "@/lib/side-nav";
import { useEffect, useState } from "react";
import { useLocation, useParams } from "wouter";
import { Boxes, Clock, Download, Gamepad2, Heart, Home as HomeIcon, Loader2, Lock, MessageSquare, Play, Square, UserMinus, UserPlus } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useModpacks } from "@/hooks/use-modpacks";
import { useLaunchModpack } from "@/hooks/use-launch-modpack";
import { useInstanceProgress } from "@/hooks/use-instance-progress";
import { InstanceProgressChip } from "@/components/instance-progress-chip";
import { runStateBusyLabel } from "@/hooks/use-instance-run-state";
import { SkinViewerAnimated } from "@/components/skin-viewer-animated";
import { ProfileFrame } from "@/components/profile-frame";
import { toSkinEffect } from "@/lib/decoration-catalog";
import { useShowcaseSkin } from "@/hooks/use-showcase-skin";
import { subscribeProfile, visibleOnlineInstances, type PublicProfileSnapshot, type PublicInstanceSummary } from "@/services/public-profile";
import { DEFAULT_PROFILE_BANNER } from "@/services/banner";
import { removeFriend, sendFriendRequest, subscribeFriends, subscribeSentRequests } from "@/services/friends";
import { useChatHeads } from "@/hooks/use-chat-heads";
import { useBlocks } from "@/hooks/use-blocks";
import { InstallFavoriteDialog } from "@/components/install-favorite-dialog";
import { installOnlineInstance } from "@/lib/install-online-instance";
import { installFromRecipe, type RecipeInstallResult } from "@/lib/instance-recipe";
import { formatPlaytime } from "@/lib/format";
import { toast, notify } from "@/lib/toast";
import type { Modpack } from "@/services/github";
import type { FavoriteEntry } from "@/services/favorites";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BannerMedia } from "@/components/banner-media";

import { t, tn } from "@/i18n";
function Stat({ icon, value, label }: { icon: React.ReactNode; value: string; label: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="h-8 w-8 rounded-full bg-accent/10 border border-accent/20 flex items-center justify-center text-accent shrink-0">
        {icon}
      </div>
      <div className="leading-tight">
        <div className="text-sm font-bold text-white">{value}</div>
        <div className="text-[11px] text-muted-foreground">{label}</div>
      </div>
    </div>
  );
}

const tabTrigger =
  "rounded-none border-b-2 border-transparent bg-transparent px-1 pb-3 text-sm font-semibold text-muted-foreground shadow-none data-[state=active]:bg-transparent data-[state=active]:text-accent data-[state=active]:border-accent";

/** A catalog modpack the viewer ALSO has installed — reuses the viewer's own
 *  real Modpack object (and thus their own real launch flow) rather than
 *  needing any install-on-behalf-of logic here. If the viewer doesn't have it
 *  yet, that's the "instalar desde el perfil de otro" piece for later. */
function OwnedOnlineCard({ pack, onOpen }: { pack: Modpack; onOpen: () => void }) {
  const { busy, running, runState, toggle } = useLaunchModpack(pack);
  const progress = useInstanceProgress(pack.id);
  const cover = pack.bannerUrl || pack.imageUrl;
  return (
    <div className="rounded-md border border-transparent bg-gray-500/10 backdrop-blur-md overflow-hidden hover:border-accent/40 transition-colors">
      <button type="button" onClick={onOpen} className="block w-full text-left">
        <div className="relative h-20 bg-black/50">
          {cover && <img src={cover} alt="" className="w-full h-full object-cover opacity-50" />}
          <div className="absolute inset-0 bg-gradient-to-t from-card via-card/40 to-transparent" />
          <div className="absolute -bottom-5 left-4 h-12 w-12 rounded-lg border-2 border-background bg-black/60 overflow-hidden shadow-lg flex items-center justify-center text-lg font-black text-accent/70">
            {pack.imageUrl ? <img src={pack.imageUrl} alt="" className="w-full h-full object-cover" /> : pack.name.charAt(0)}
          </div>
        </div>
        <div className="pt-7 px-4 pb-3">
          <div className="font-semibold text-sm truncate">{pack.name}</div>
          <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
            <Badge variant="secondary" className="text-[10px]">{pack.minecraftVersion}</Badge>
            <Badge variant="secondary" className="text-[10px] uppercase">{pack.loaderType}</Badge>
          </div>
        </div>
      </button>
      <div className="px-4 pb-4">
        {progress.active ? (
          <InstanceProgressChip
            entry={progress.entry}
            runState={progress.runState}
            status={progress.status}
            installed={!!pack.installed}
            online={pack.source !== "custom"}
            size={32}
            className="rounded-full"
          />
        ) : (
        <Button
          size="sm"
          variant={running ? "destructive" : "default"}
          className="w-full rounded-full font-bold"
          onClick={toggle}
          disabled={busy}
        >
          {busy ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : running ? (
            <Square className="mr-1.5 h-3.5 w-3.5 fill-current" />
          ) : (
            <Play className="mr-1.5 h-3.5 w-3.5 fill-current" />
          )}
          {busy ? runStateBusyLabel(runState) : running ? t("CERRAR") : t("JUGAR")}
        </Button>
        )}
      </div>
    </div>
  );
}

/** A catalog modpack the viewer doesn't have yet — same install path as the
 *  home carousel's own "Instalar" button (installOnlineInstance). */
function UninstalledOnlineCard({ pack }: { pack: Modpack }) {
  const [installing, setInstalling] = useState(false);
  const [done, setDone] = useState(false);
  const cover = pack.bannerUrl || pack.imageUrl;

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
    <div className="rounded-md border border-transparent bg-gray-500/10 backdrop-blur-md overflow-hidden">
      <div className="relative h-20 bg-black/50">
        {cover && <img src={cover} alt="" className="w-full h-full object-cover opacity-40" />}
        <div className="absolute inset-0 bg-gradient-to-t from-card via-card/40 to-transparent" />
        <div className="absolute -bottom-5 left-4 h-12 w-12 rounded-lg border-2 border-background bg-black/60 overflow-hidden shadow-lg flex items-center justify-center text-lg font-black text-accent/70">
          {pack.imageUrl ? <img src={pack.imageUrl} alt="" className="w-full h-full object-cover" /> : pack.name.charAt(0)}
        </div>
      </div>
      <div className="pt-7 px-4 pb-3">
        <div className="font-semibold text-sm truncate">{pack.name}</div>
        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
          <Badge variant="secondary" className="text-[10px]">{pack.minecraftVersion}</Badge>
          <Badge variant="secondary" className="text-[10px] uppercase">{pack.loaderType}</Badge>
        </div>
      </div>
      <div className="px-4 pb-4">
        <Button
          size="sm"
          variant="outline"
          className="w-full rounded-full font-bold"
          onClick={handleInstall}
          disabled={installing || done}
        >
          {installing ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="mr-1.5 h-3.5 w-3.5" />
          )}
          {done ? t("Instalado") : t("Instalar")}
        </Button>
      </div>
    </div>
  );
}

function PrivateInstanceCard({ instance }: { instance: PublicInstanceSummary }) {
  const [state, setState] = useState<"idle" | "installing" | "done" | "error">("idle");
  const [result, setResult] = useState<RecipeInstallResult | null>(null);
  const contentCount = instance.recipe?.length ?? 0;

  const handleDownload = async () => {
    setState("installing");
    try {
      const r = await installFromRecipe(instance.name, instance);
      setResult(r);
      setState("done");
      notify.success(t("{name} creada — {installedCount} de {contentCount} elementos instalados.", { name: instance.name, installedCount: r.installedCount, contentCount }));
    } catch (e: any) {
      setState("error");
      toast.error(e?.message || t("No se pudo crear la instancia."));
    }
  };

  return (
    <div className="rounded-md border border-transparent bg-gray-500/10 backdrop-blur-md overflow-hidden">
      <div className="relative h-20 bg-black/50 flex items-center justify-center">
        {instance.imageUrl ? (
          <img src={instance.imageUrl} alt="" className="w-full h-full object-cover opacity-50" />
        ) : (
          <Boxes className="h-6 w-6 text-muted-foreground" />
        )}
      </div>
      <div className="px-4 pt-3 pb-4">
        <div className="font-semibold text-sm truncate">{instance.name}</div>
        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
          <Badge variant="secondary" className="text-[10px]">{instance.minecraftVersion}</Badge>
          <Badge variant="secondary" className="text-[10px] uppercase">{instance.loaderType}</Badge>
        </div>
        <p className="text-[10px] text-muted-foreground mt-2">
          {tn(contentCount, "{n} elemento para descargar", "{n} elementos para descargar")}
          {!!instance.unresolvedCount && tn(instance.unresolvedCount, " · {n} no incluible", " · {n} no incluibles")}
        </p>
        <Button
          size="sm"
          variant="outline"
          className="w-full rounded-full font-bold mt-2"
          onClick={handleDownload}
          disabled={state === "installing" || state === "done"}
        >
          {state === "installing" ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Download className="mr-1.5 h-3.5 w-3.5" />
          )}
          {state === "done" ? t("Creada ({installedCount}/{contentCount})", { installedCount: result?.installedCount, contentCount }) : t("Descargar")}
        </Button>
      </div>
    </div>
  );
}

export default function PublicProfile() {
  const params = useParams<{ uuid: string }>();
  const targetUuid = params.uuid;
  // Blocked by them (services/blocks.ts): no access to their profile.
  const blockedMe = useBlocks((s) => !!targetUuid && s.blockedBy.has(targetUuid));
  const { isAuthenticated, uuid: myUuid, username: myUsername } = useAuth();
  const [, setLocation] = useLocation();
  const { modpacks, loadModpacks } = useModpacks();

  const [profile, setProfile] = useState<PublicProfileSnapshot | null | undefined>(undefined);
  const [isFriend, setIsFriend] = useState(false);
  const [sentRequest, setSentRequest] = useState(false);
  const [sending, setSending] = useState(false);
  const openChat = useChatHeads((s) => s.openChat);

  useEffect(() => {
    if (!isAuthenticated) setLocation("/login");
  }, [isAuthenticated, setLocation]);

  useEffect(() => {
    if (targetUuid && myUuid && targetUuid === myUuid) setLocation("/profile");
  }, [targetUuid, myUuid, setLocation]);

  useEffect(() => {
    if (modpacks.length === 0) loadModpacks();
  }, [modpacks.length, loadModpacks]);

  useEffect(() => {
    if (!targetUuid) return;
    return subscribeProfile(targetUuid, setProfile);
  }, [targetUuid]);

  useEffect(() => {
    if (!myUuid || !targetUuid) return;
    return subscribeSentRequests(myUuid, (requests) => setSentRequest(!!requests[targetUuid]));
  }, [myUuid, targetUuid]);

  useEffect(() => {
    if (!myUuid || !targetUuid) return;
    return subscribeFriends(myUuid, (friends) => setIsFriend(!!friends[targetUuid]));
  }, [myUuid, targetUuid]);

  if (!isAuthenticated || !targetUuid || !myUuid || !myUsername) return null;

  if (blockedMe) {
    return (
      <div className="min-h-full flex items-center justify-center">
        <p className="text-sm text-muted-foreground">{t("Este jugador no está disponible.")}</p>
      </div>
    );
  }

  if (profile === undefined) {
    return (
      <div className="min-h-full flex items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-accent" />
      </div>
    );
  }

  if (profile === null) {
    return (
      <div className="min-h-full flex items-center justify-center">
        <p className="text-sm text-muted-foreground">{t("Este jugador todavía no tiene un perfil que mostrar.")}</p>
      </div>
    );
  }

  // The identity half (name, bio, decoration, frame, stats) is always visible.
  // The content tabs (instancias, favoritos) only when the owner shares them
  // with everyone, or with you as a friend.
  const contentVisible = profile.visibility !== "friends" || isFriend;
  const totalInstances = visibleOnlineInstances(profile, modpacks).length + profile.privateInstances.length;

  const handleAddFriend = async () => {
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

  const handleOpenChat = () => {
    openChat(targetUuid);
    // With the sidebar on, the chat opens right here.
    if (!useSideNav.getState().enabled) setLocation("/hub");
  };

  return (
    <ProfileContent
      profile={profile}
      modpacks={modpacks}
      totalInstances={totalInstances}
      contentVisible={contentVisible}
      friendState={isFriend ? "friends" : sentRequest ? "sent" : "none"}
      sending={sending}
      onAddFriend={handleAddFriend}
      onRemoveFriend={handleRemoveFriend}
      onOpenChat={handleOpenChat}
      onOpenOnline={(id) => setLocation(`/modpack/${id}`)}
    />
  );
}

function ProfileContent({
  profile,
  modpacks,
  totalInstances,
  contentVisible,
  friendState,
  sending,
  onAddFriend,
  onRemoveFriend,
  onOpenChat,
  onOpenOnline,
}: {
  profile: PublicProfileSnapshot;
  modpacks: Modpack[];
  totalInstances: number;
  contentVisible: boolean;
  friendState: "none" | "sent" | "friends";
  sending: boolean;
  onAddFriend: () => void;
  onRemoveFriend: () => void;
  onOpenChat: () => void;
  onOpenOnline: (id: string) => void;
}) {
  const skin = useShowcaseSkin(profile.username);
  const onlinePacks = visibleOnlineInstances(profile, modpacks);
  const [installFavorite, setInstallFavorite] = useState<FavoriteEntry | null>(null);

  return (
    <div className="min-h-full bg-background text-foreground flex flex-col">
      <main className="flex-1 overflow-y-auto px-6 py-6">
        <div className="max-w-5xl w-full mx-auto space-y-6">
          <ProfileFrame frame={profile.frame} color={profile.frameColor}>
          <div className="relative rounded-md border border-transparent bg-gray-500/10 backdrop-blur-md overflow-hidden">
            <div className="absolute inset-0">
              <BannerMedia src={profile.bannerUrl || DEFAULT_PROFILE_BANNER} className="w-full h-full object-cover" />
              <div className="absolute inset-0 bg-gradient-to-r from-background via-background/85 to-background/25" />
            </div>

            <div className="absolute top-3 right-3 z-10 flex items-center gap-2">
              {friendState === "friends" ? (
                <>
                  <button
                    type="button"
                    onClick={onOpenChat}
                    className="flex items-center gap-1.5 rounded-md bg-black/50 backdrop-blur-sm px-2.5 py-1.5 text-[11px] font-medium text-gray-200 hover:bg-black/70 hover:text-white transition-colors"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    {t("Abrir chat")}
                  </button>
                  <button
                    type="button"
                    onClick={onRemoveFriend}
                    className="flex items-center gap-1.5 rounded-md bg-black/50 backdrop-blur-sm px-2.5 py-1.5 text-[11px] font-medium text-gray-300 hover:bg-red-600/80 hover:text-white transition-colors"
                  >
                    <UserMinus className="h-3.5 w-3.5" />
                    {t("Eliminar")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onAddFriend}
                  disabled={friendState === "sent" || sending}
                  className="flex items-center gap-1.5 rounded-md bg-black/50 backdrop-blur-sm px-2.5 py-1.5 text-[11px] font-medium text-gray-200 hover:bg-black/70 hover:text-white transition-colors disabled:opacity-70 disabled:hover:bg-black/50"
                >
                  {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
                  {friendState === "sent" ? t("Solicitud enviada") : t("Añadir amigo")}
                </button>
              )}
            </div>

            <div className="relative p-5 flex items-stretch gap-5">
              <div className="shrink-0" style={{ width: 100, height: 145 }}>
                {skin.fullDataUrl && (
                  <SkinViewerAnimated
                    key={profile.avatarDecoration}
                    skinUrl={skin.fullDataUrl}
                    variant={skin.variant}
                    width={100}
                    height={145}
                    effect={toSkinEffect(profile.avatarDecoration)}
                  />
                )}
              </div>
              <div className="flex-1 min-w-0 flex flex-col">
                <div className="min-w-0 pr-28">
                  <h2 className="text-2xl font-bold truncate">{profile.username}</h2>
                  {profile.bio && <p className="text-sm text-muted-foreground mt-1 line-clamp-2">{profile.bio}</p>}
                </div>
                <div className="mt-auto flex flex-wrap items-center gap-x-8 gap-y-3 pt-3 border-t border-white/5">
                  <Stat icon={<Clock className="h-4 w-4" />} value={formatPlaytime(profile.totalPlaytimeMs)} label={t("Tiempo jugado")} />
                  {!profile.hideInstances && <Stat icon={<Gamepad2 className="h-4 w-4" />} value={String(totalInstances)} label={t("Instancias")} />}
                  {!profile.hideFavorites && (
                    <Stat icon={<Heart className="h-4 w-4" />} value={String(profile.favorites?.length ?? 0)} label={t("Favoritas")} />
                  )}
                </div>
              </div>
            </div>
          </div>
          </ProfileFrame>

          {!contentVisible ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-transparent bg-gray-500/10 backdrop-blur-md py-14 text-center">
              <Lock className="h-6 w-6 text-muted-foreground" />
              <p className="text-sm text-muted-foreground max-w-xs">
                {t("{username} solo comparte sus instancias y favoritos con sus amigos.", { username: profile.username })}
              </p>
            </div>
          ) : (
          <Tabs defaultValue="online">
            <TabsList className="h-auto w-full justify-start gap-6 rounded-none border-b border-white/10 bg-transparent p-0">
              <TabsTrigger value="online" className={tabTrigger}>
                <HomeIcon className="mr-1.5 h-3.5 w-3.5 inline" />
                {t("Instancias online")}
              </TabsTrigger>
              <TabsTrigger value="private" className={tabTrigger}>
                <Boxes className="mr-1.5 h-3.5 w-3.5 inline" />
                {t("Instancias privadas")}
              </TabsTrigger>
              <TabsTrigger value="favorites" className={tabTrigger}>
                <Heart className="mr-1.5 h-3.5 w-3.5 inline" />
                {t("Favoritas")}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="online">
              {profile.hideInstances ? (
                <p className="text-sm text-muted-foreground py-14 text-center">{t("{username} ha ocultado sus instancias.", { username: profile.username })}</p>
              ) : onlinePacks.length === 0 ? (
                <p className="text-sm text-muted-foreground py-14 text-center">{t("No tiene ninguna instancia online que puedas ver.")}</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 pt-5">
                  {onlinePacks.map((pack) =>
                    pack.installed ? (
                      <OwnedOnlineCard key={pack.id} pack={pack} onOpen={() => onOpenOnline(pack.id)} />
                    ) : (
                      <UninstalledOnlineCard key={pack.id} pack={pack} />
                    )
                  )}
                </div>
              )}
            </TabsContent>

            <TabsContent value="private">
              {profile.hideInstances ? (
                <p className="text-sm text-muted-foreground py-14 text-center">{t("{username} ha ocultado sus instancias.", { username: profile.username })}</p>
              ) : profile.privateInstances.length === 0 ? (
                <p className="text-sm text-muted-foreground py-14 text-center">{t("No tiene ninguna instancia privada destacada.")}</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 pt-5">
                  {profile.privateInstances.map((i) => (
                    <PrivateInstanceCard key={i.id} instance={i} />
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="favorites">
              {profile.hideFavorites ? (
                <p className="text-sm text-muted-foreground py-14 text-center">{t("{username} ha ocultado sus favoritos.", { username: profile.username })}</p>
              ) : !profile.favorites || profile.favorites.length === 0 ? (
                <p className="text-sm text-muted-foreground py-14 text-center">{t("Aún no ha marcado ningún favorito.")}</p>
              ) : (
                <div className="flex flex-wrap gap-2.5 pt-4">
                  {profile.favorites.map((f) => (
                    <div
                      key={f.projectId}
                      className="flex items-center gap-2.5 rounded-md border border-transparent bg-gray-500/10 backdrop-blur-md pl-1.5 pr-2 py-1.5"
                    >
                      <a
                        href={`https://modrinth.com/${f.category === "mods" ? "mod" : f.category === "shaderpacks" ? "shader" : "resourcepack"}/${f.projectId}`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-2.5 hover:opacity-80 transition-opacity"
                      >
                        <div className="h-9 w-9 rounded-md border border-white/10 bg-black/40 overflow-hidden flex items-center justify-center text-xs font-black text-accent/60 shrink-0">
                          {f.iconUrl ? <img src={f.iconUrl} alt="" className="h-full w-full object-cover" /> : f.title.charAt(0)}
                        </div>
                        <span className="text-xs font-semibold text-gray-100 truncate max-w-[140px]">{f.title}</span>
                      </a>
                      <Hint label={t("Instalar {title}", { title: f.title })}>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 shrink-0 text-gray-400 hover:text-accent"
                          aria-label={t("Instalar {title}", { title: f.title })}
                          onClick={() => setInstallFavorite(f)}
                        >
                          <Download className="h-3.5 w-3.5" />
                        </Button>
                      </Hint>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>
          </Tabs>
          )}
        </div>
      </main>

      <InstallFavoriteDialog favorite={installFavorite} onOpenChange={(open) => !open && setInstallFavorite(null)} />
    </div>
  );
}
