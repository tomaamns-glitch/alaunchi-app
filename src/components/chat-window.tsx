import { Hint } from "@/components/hint";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { format, formatDistanceToNow } from "date-fns";
import {
  Send,
  X,
  MessageCircle,
  ArrowDown,
  Paperclip,
  Download,
  RefreshCw,
  Loader2,
  Package,
  Sparkles,
  Image as ImageIcon,
  Smile,
  Box,
  Shirt,
  Camera,
  Server as ServerIcon,
  Check,
  ImagePlus,
  Bell,
  BellOff,
  Ban,
  MoreVertical,
  Flag,
} from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useBlocks } from "@/hooks/use-blocks";
import { BlockedChatError } from "@/services/blocks";
import { ReportDialog } from "@/components/report-dialog";
import { useLocation } from "wouter";
import { LoaderIcon } from "@/components/loader-icon";
import { installFromRecipe } from "@/lib/instance-recipe";
import { toast, notify } from "@/lib/toast";
import { installDependenciesOfFile } from "@/lib/mod-dependencies";
import type { ModrinthUpdate } from "@/services/modrinth";
import { Input } from "@/components/ui/input";
import {
  getConversationId,
  subscribeMessages,
  deleteChatMessage,
  sendMessage,
  type ChatMessage,
  type SharedInstance,
} from "@/services/chat";
import { subscribePlayingStatus, type UserActivity } from "@/services/user-activity";
import { listInstanceFiles, listEmotes, listSchematics, listScreenshots, downloadInstanceFile } from "@/services/electron";
import { listSkinLibrary, saveToSkinLibrary } from "@/services/skin";
import { fetchAsBase64 } from "@/services/content-share";
import { getNicknames } from "@/lib/nicknames";
import { getInstanceAccentColor } from "@/lib/instance-color";
import { findCompatibleInstances, type CompatibleInstance } from "@/lib/content-compat";
import { useChatHeads, useHeaderOverlay } from "@/hooks/use-chat-heads";
import { useDismissOnOutsideClick } from "@/hooks/use-dismiss-on-outside-click";
import { useKeepInViewport } from "@/hooks/use-keep-in-viewport";
import { useModpacks } from "@/hooks/use-modpacks";
import { useCustomInstances } from "@/hooks/use-custom-instances";
import { ChatContactRail } from "@/components/chat-contact-rail";
import { ChatContentPicker } from "@/components/lazy-heavy";
import { ChatServerPicker, SharedServerCard } from "@/components/chat-server-share";
import { useSavedServers } from "@/lib/saved-servers";
import type { ContentCategory, SharedContent } from "@/services/content-share";
import { addToGallery, usePersonalLibrary } from "@/services/personal-library";
import { cn } from "@/lib/utils";
import { ChatDaySeparator, startsNewDay } from "@/components/chat-day-separator";
import { ImageLightbox } from "@/components/image-lightbox";
import { ChatMessageMenu, DeletedMessageBubble, useMessageMenu } from "@/components/chat-message-menu";
import { hiddenKey, useHiddenMessages } from "@/lib/hidden-messages";
// Re-exported for existing imports (chat-content-picker.tsx) — the type now
// lives in a shared module since PresenceButton/ChatContactRail need it too.
export type { ChatMode } from "@/lib/instance-context";
import type { ChatMode } from "@/lib/instance-context";

import { t, tn, dateLocale } from "@/i18n";
interface ChatWindowProps {
  myUuid: string;
  myUsername: string;
  /** Mode this conversation starts in when newly opened (not when reopening
   *  an already-open/minimized one — see the mode-reset effect below). Pass
   *  the carousel instance you're currently viewing, or {type:"general"} from
   *  anywhere else (the Hub, Friends, a public profile). */
  defaultMode: ChatMode;
  /** "above" (default): over the footer button that opens it. "beside": its
   *  bottom-left corner on the anchor — the sidebar puts it next to the bar. */
  placement?: "above" | "beside";
}

const tapHover = { whileHover: { scale: 1.08 }, whileTap: { scale: 0.9 } };

const CONTENT_CATEGORY_ICON: Record<ContentCategory, typeof Package> = {
  mods: Package,
  shaderpacks: Sparkles,
  resourcepacks: ImageIcon,
  emotes: Smile,
  schematics: Box,
  skins: Shirt,
  screenshots: Camera,
};

const CONTENT_CATEGORY_LABEL: Record<ContentCategory, string> = {
  mods: "Mod",
  shaderpacks: "Shader",
  resourcepacks: "Textura",
  emotes: "Emote",
  schematics: "Esquema",
  skins: "Skin",
  screenshots: "Captura",
};

// Small threshold, not an exact 0 — lets a "smooth" scroll settle without
// flickering between at-bottom/not states while it's animating.
function isNearBottom(el: HTMLDivElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < 80;
}

/** Floating chat panel — the contact rail on the left and the selected
 *  conversation: head/alias/status/playtime up top, messages, an input. Not a
 *  modal dialog: a click outside it, on the chat button or on the X closes it. */
export function ChatWindow({ myUuid, myUsername, defaultMode, placement = "above" }: ChatWindowProps) {
  const panelOpen = useChatHeads((s) => s.panelOpen);
  const openUuid = useChatHeads((s) => s.openUuid);
  const chatIndex = useChatHeads((s) => s.chatIndex);
  const directory = useChatHeads((s) => s.directory);
  const minimizeChat = useChatHeads((s) => s.minimizeChat);
  const mutedUuids = useChatHeads((s) => s.mutedUuids);
  const toggleMute = useChatHeads((s) => s.toggleMute);
  // Blocks (hooks/use-blocks.ts): either way, nothing can be sent and what was
  // shared can't be installed; the history stays readable.
  const blockedList = useBlocks((s) => s.blocked);
  const blockedByList = useBlocks((s) => s.blockedBy);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [blockBusy, setBlockBusy] = useState(false);
  const modpacks = useModpacks((s) => s.modpacks);

  // Sticky "who we're looking at" — openUuid itself flips to null the instant
  // you close the panel, but it stays mounted for its exit animation, so content
  // has to keep reading from this instead or it'd flash blank mid-fade. With the
  // panel open, null really means nothing's selected.
  const [displayUuid, setDisplayUuid] = useState<string | null>(null);
  useEffect(() => {
    if (panelOpen) setDisplayUuid(openUuid);
  }, [panelOpen, openUuid]);

  // Custom instances only load reliably once the Hub has been visited this
  // session — general-mode content sharing (picker + received-content cards,
  // both reactively read useCustomInstances()) needs it regardless of which
  // page the chat panel happens to be open on.
  useEffect(() => {
    useCustomInstances.getState().loadInstances().catch(() => {});
  }, []);

  // Which mode (general / a specific carousel instance) the chat is in. There's
  // no picker and nothing on screen says it any more: it simply follows where
  // you are (the carousel's instance, or general elsewhere) and only travels
  // with each message (carouselInstanceId) so the other side knows which
  // instance to install shared content into.
  const mode: ChatMode = defaultMode;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // "Eliminar conversación" (chat-contact-rail.tsx's context menu) sets this
  // marker on our own chatIndex entry instead of touching the shared
  // chats/{conversationId}/messages node — everything at or before it just
  // gets filtered out of view here, for us only.
  const deletedBefore = displayUuid ? chatIndex[displayUuid]?.deletedBefore : undefined;
  const conversationId = displayUuid ? getConversationId(myUuid, displayUuid) : "";
  // Others' messages you deleted "para mí" (lib/hidden-messages.ts).
  const hiddenMessages = useHiddenMessages((s) => s.hidden);
  useEffect(() => {
    useHiddenMessages.getState().init(myUuid);
  }, [myUuid]);
  const visibleMessages = messages.filter(
    (m) =>
      (!deletedBefore || m.timestamp > deletedBefore) &&
      !(m.id && hiddenMessages.has(hiddenKey(conversationId, m.id)))
  );
  const messageMenu = useMessageMenu();
  const [draft, setDraft] = useState("");
  const [activity, setActivity] = useState<UserActivity | null>(null);
  const [activityColor, setActivityColor] = useState<string | null>(null);
  // Nicknames are read-only here now — editing lives on the player's profile
  // page instead (a fresh mount of this component, e.g. after navigating away
  // and back, is enough to pick up a change made there).
  const [nicknames] = useState(() => getNicknames());
  const [showContentPicker, setShowContentPicker] = useState(false);
  const [showServerPicker, setShowServerPicker] = useState(false);
  useEffect(() => {
    useSavedServers.getState().init(myUuid);
  }, [myUuid]);
  const [railExpanded, setRailExpanded] = useState(true);
  const [installedHashes, setInstalledHashes] = useState<Record<string, Set<string>>>({});
  // Screenshots shared in chat go to the gallery (Cuenta → Biblioteca), not to
  // an instance — "already saved" is checked against it.
  const gallery = usePersonalLibrary((st) => st.gallery);
  const galleryLoaded = usePersonalLibrary((st) => st.loaded);
  useEffect(() => {
    if (!galleryLoaded) usePersonalLibrary.getState().refresh().catch(() => {});
  }, [galleryLoaded]);
  const galleryHashes = useMemo(() => new Set(gallery.map((g) => g.sha1)), [gallery]);

  const [installedSkinHashes, setInstalledSkinHashes] = useState<Set<string>>(new Set());
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  // "Keep the view glued to the latest message." True on every open and on
  // every new message; only a real upward scroll by the user clears it. While
  // it's set, the ResizeObserver below re-pins to the bottom whenever the
  // content grows after the fact (Firebase delivering the history, shared
  // content cards loading, the per-message entrance animation) — scrolling
  // just once on open used to land above the real end, or at the very top.
  const stickToBottom = useRef(true);
  const lastScrollTop = useRef(0);
  const [atBottom, setAtBottom] = useState(true);

  // chatIndex only gets an entry once a message has actually been sent —
  // fall back to the global "everyone who's ever opened the app" directory
  // for a conversation just opened from a friend's profile/the friends list.
  // `||`, not `??`: opening a chat marks it read, which can create the chatIndex
  // entry before any message has given it an `otherUsername`.
  const otherUsername = displayUuid ? chatIndex[displayUuid]?.otherUsername || directory[displayUuid]?.username || "" : "";
  const alias = displayUuid ? nicknames[displayUuid] : undefined;

  useEffect(() => {
    if (!displayUuid) {
      setMessages([]);
      return;
    }
    // Don't keep showing the previous conversation's messages until the new
    // subscription's first snapshot lands.
    setMessages([]);
    return subscribeMessages(getConversationId(myUuid, displayUuid), setMessages);
  }, [displayUuid, myUuid]);

  useEffect(() => {
    if (!displayUuid) {
      setActivity(null);
      return;
    }
    return subscribePlayingStatus(displayUuid, setActivity);
  }, [displayUuid]);

  // Only "playing a catalog instance" needs a resolved color (custom instances
  // show plain text — see the render below) — extracted separately since it's
  // async and shouldn't block rendering the rest of the status line.
  useEffect(() => {
    if (activity?.status !== "playing" || activity.instanceSource !== "github" || !activity.instanceId) {
      setActivityColor(null);
      return;
    }
    const pack = modpacks.find((p) => p.id === activity.instanceId);
    let cancelled = false;
    getInstanceAccentColor({ id: activity.instanceId, imageUrl: pack?.imageUrl }).then((color) => {
      if (!cancelled) setActivityColor(color);
    });
    return () => {
      cancelled = true;
    };
  }, [activity, modpacks]);

  useEffect(() => {
    setShowContentPicker(false);
  }, [displayUuid]);

  const scrollToBottom = useCallback(() => {
    const el = messagesContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    lastScrollTop.current = el.scrollTop;
    setAtBottom(true);
  }, []);

  // Opening/reopening a conversation, or any new message in it (theirs or
  // ours, even if you'd scrolled up to read), always goes to the latest one.
  // Declared before the effect below so it runs first in the same commit.
  useEffect(() => {
    if (openUuid) stickToBottom.current = true;
  }, [openUuid]);

  const prevMessageCount = useRef(0);
  useEffect(() => {
    const grew = visibleMessages.length > prevMessageCount.current;
    prevMessageCount.current = visibleMessages.length;
    if (!openUuid) return;
    if (grew) stickToBottom.current = true;
    if (stickToBottom.current) scrollToBottom();
  }, [visibleMessages.length, openUuid, scrollToBottom]);

  // Watches both the message list and the scroll container itself (the panel
  // animating open changes its height) — callback ref since the container is
  // mounted/unmounted with the panel's open/close transition.
  const contentObserver = useRef<ResizeObserver | null>(null);
  const messagesContentRef = useCallback(
    (node: HTMLDivElement | null) => {
      contentObserver.current?.disconnect();
      contentObserver.current = null;
      if (!node) return;
      const ro = new ResizeObserver(() => {
        if (stickToBottom.current) scrollToBottom();
      });
      ro.observe(node);
      if (node.parentElement) ro.observe(node.parentElement);
      contentObserver.current = ro;
    },
    [scrollToBottom]
  );

  function handleMessagesScroll() {
    const el = messagesContainerRef.current;
    if (!el) return;
    const top = el.scrollTop;
    const near = isNearBottom(el);
    // Only an actual upward scroll unsticks — content growing (or our own
    // pinning) never moves scrollTop up, so it can't be mistaken for one.
    if (near) stickToBottom.current = true;
    else if (top < lastScrollTop.current - 1) stickToBottom.current = false;
    lastScrollTop.current = top;
    setAtBottom(near);
  }

  function jumpToLatest() {
    const el = messagesContainerRef.current;
    if (!el) return;
    stickToBottom.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }

  // Which shared-content hashes are already installed, per modpack referenced
  // by the visible messages — refreshed on load and after every install, so
  // deleting the file locally shows back up as "Descargar" next time you look.
  const refreshInstalledHashes = useCallback(async (modpackId: string) => {
    const [files, emotes, schematicFiles, shots] = await Promise.all([
      listInstanceFiles(modpackId),
      listEmotes(modpackId),
      listSchematics(modpackId),
      listScreenshots(modpackId),
    ]);
    const hashes = new Set<string>();
    for (const f of files) if (f.sha1) hashes.add(f.sha1);
    for (const e of emotes) if (e.sha1) hashes.add(e.sha1);
    for (const s of schematicFiles) if (s.sha1) hashes.add(s.sha1);
    for (const s of shots) if (s.sha1) hashes.add(s.sha1);
    setInstalledHashes((prev) => ({ ...prev, [modpackId]: hashes }));
  }, []);

  // Skins are account-scoped, not per-modpack — separate from installedHashes'
  // Record<modpackId, Set<sha1>> shape above.
  const refreshInstalledSkinHashes = useCallback(async () => {
    const skins = await listSkinLibrary();
    setInstalledSkinHashes(new Set(skins.map((s) => s.sha1).filter((h): h is string => !!h)));
  }, []);

  useEffect(() => {
    refreshInstalledSkinHashes().catch(() => {});
  }, [refreshInstalledSkinHashes]);

  // Keyed by the set of instances, NOT by visibleMessages: that array is new on every
  // render, and refreshing sets state (another render) — it used to re-list every
  // instance's files, emotes, schematics and screenshots in a loop for as long as the
  // chat was open, which kept main busy and made installing from the chat crawl.
  const sharedModpackKey = Array.from(
    new Set(visibleMessages.filter((m) => m.content?.modpackId).map((m) => m.content!.modpackId as string))
  )
    .sort()
    .join("\n");
  useEffect(() => {
    if (!sharedModpackKey) return;
    for (const id of sharedModpackKey.split("\n")) refreshInstalledHashes(id).catch(() => {});
  }, [sharedModpackKey, refreshInstalledHashes]);

  const handleSend = () => {
    if (!draft.trim() || !displayUuid) return;
    const carouselInstanceId = mode.type === "carousel" ? mode.pack.id : undefined;
    sendMessage(myUuid, myUsername, displayUuid, otherUsername, draft, carouselInstanceId).catch((e) => {
      if (e instanceof BlockedChatError) toast.error(e.message);
    });
    setDraft("");
  };

  const iBlocked = !!displayUuid && blockedList.has(displayUuid);
  const theyBlocked = !!displayUuid && blockedByList.has(displayUuid);
  const chatBlocked = iBlocked || theyBlocked;
  const setBlocked = async (block: boolean) => {
    if (!displayUuid) return;
    setBlockBusy(true);
    try {
      if (block) await useBlocks.getState().block(displayUuid);
      else await useBlocks.getState().unblock(displayUuid);
      toast.success(block ? t("Has bloqueado a {value}.", { value: alias || otherUsername }) : t("Has desbloqueado a {value}.", { value: alias || otherUsername }));
    } catch {
      toast.error(block ? t("No se pudo bloquear. Inténtalo de nuevo.") : t("No se pudo desbloquear. Inténtalo de nuevo."));
    } finally {
      setBlockBusy(false);
      setConfirmBlock(false);
    }
  };

  const panelRef = useRef<HTMLDivElement | null>(null);
  useDismissOnOutsideClick([panelRef], minimizeChat, panelOpen);
  // In a narrow window the 52rem panel would run past the right edge — it
  // shifts left to open towards that side.
  const panelShift = useKeepInViewport(panelRef, panelOpen);

  return (
    <AnimatePresence>
      {panelOpen && (
        <motion.button
          key="chat-backdrop"
          type="button"
          aria-label={t("Minimizar chat")}
          onClick={minimizeChat}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-30 cursor-default"
        />
      )}
      {panelOpen && (
        <motion.div
          ref={panelRef}
          key="chat-panel"
          initial={{ opacity: 0, y: 8, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.96 }}
          transition={{ duration: 0.15, ease: "easeOut" }}
          style={{ left: panelShift }}
          className={`absolute left-0 ${placement === "beside" ? "bottom-0" : "bottom-full mb-2"} z-40 flex w-[52rem] max-w-[calc(100vw-24px)] h-[30rem] rounded-md bg-background/60 backdrop-blur-xl border border-transparent shadow-[0_8px_24px_rgba(0,0,0,0.35)] overflow-hidden`}
        >
          <ChatContactRail
            myUuid={myUuid}
            mode={mode}
            selectedUuid={displayUuid ?? ""}
            expanded={railExpanded}
            onToggleExpanded={() => setRailExpanded((v) => !v)}
          />

          {displayUuid ? (
          <div className="flex-1 min-w-0 flex flex-col min-h-0">
            <div className="px-4 py-3 border-b border-white/5 flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <motion.button
                  {...tapHover}
                  type="button"
                  onClick={() => displayUuid && useHeaderOverlay.getState().openUserProfile(displayUuid)}
                  title={t("Ver perfil")}
                  className="block text-sm font-semibold text-white hover:text-accent transition-colors truncate text-left"
                >
                  {alias || otherUsername}
                </motion.button>
                <p className="text-[11px] text-muted-foreground truncate">
                  {activity?.away && activity.status !== "offline" ? (
                    <span className="text-amber-300">
                      {(activity.status === "playing" && activity.instanceName ? t("● Ausente · Jugando a {instanceName}", { instanceName: activity.instanceName }) : t("● Ausente"))}
                    </span>
                  ) : activity?.status === "playing" ? (
                    activity.instanceSource === "custom" ? (
                      <span>{t("Jugando a {instanceName} (Local)", { instanceName: activity.instanceName })}</span>
                    ) : (
                      <span style={activityColor ? { color: activityColor } : undefined} className="font-medium">
                        {t("Jugando a {instanceName}", { instanceName: activity.instanceName })}
                      </span>
                    )
                  ) : activity?.status === "online" ? (
                    <span className="text-green-400">{t("● En línea")}</span>
                  ) : activity?.lastSeen ? (
                    t("Última conexión: hace {distanceToNow}", { distanceToNow: formatDistanceToNow(activity.lastSeen, { locale: dateLocale() }) })
                  ) : (
                    t("Última conexión: sin registrar")
                  )}
                </p>
              </div>

              {/* Mute this person: no sound or notice for their messages, their
                  invitations or them opening a shared online instance (their
                  messages in a group chat still ping — mute the group there). */}
              {displayUuid && (
                <Hint
                  label={
                    mutedUuids.has(displayUuid)
                      ? t("Silenciado: pulsa para volver a recibir sus avisos")
                      : t("Silenciar (sin avisos de sus mensajes ni de cuando entra en una instancia)")
                  }
                >
                  <motion.button
                    {...tapHover}
                    type="button"
                    onClick={() => toggleMute(displayUuid)}
                    aria-pressed={mutedUuids.has(displayUuid)}
                    aria-label={mutedUuids.has(displayUuid) ? t("Activar avisos") : t("Silenciar")}
                    className={`h-6 w-6 shrink-0 flex items-center justify-center rounded hover:bg-white/10 transition-colors ${
                      mutedUuids.has(displayUuid) ? "text-amber-300 hover:text-amber-200" : "text-gray-400 hover:text-gray-200"
                    }`}
                  >
                    {mutedUuids.has(displayUuid) ? <BellOff className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
                  </motion.button>
                </Hint>
              )}

              {displayUuid && (
                <DropdownMenu>
                  <Hint label={t("Más opciones")}>
                    <DropdownMenuTrigger asChild>
                      <motion.button
                        {...tapHover}
                        type="button"
                        aria-label={t("Más opciones")}
                        className="h-6 w-6 shrink-0 flex items-center justify-center rounded hover:bg-white/10 text-gray-400 hover:text-gray-200 transition-colors data-[state=open]:bg-white/10"
                      >
                        <MoreVertical className="h-3.5 w-3.5" />
                      </motion.button>
                    </DropdownMenuTrigger>
                  </Hint>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => setReportOpen(true)}>
                      <Flag className="mr-2 h-3.5 w-3.5" />
                      {t("Reportar")}
                    </DropdownMenuItem>
                    {iBlocked ? (
                      <DropdownMenuItem disabled={blockBusy} onClick={() => void setBlocked(false)}>
                        <Ban className="mr-2 h-3.5 w-3.5" />
                        {t("Desbloquear")}
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem
                        disabled={blockBusy}
                        className="text-destructive focus:text-destructive"
                        onClick={() => setConfirmBlock(true)}
                      >
                        <Ban className="mr-2 h-3.5 w-3.5" />
                        {t("Bloquear")}
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}

              <Hint label={t("Cerrar")}>
                <motion.button
                  {...tapHover}
                  type="button"
                  onClick={minimizeChat}
                  className="h-6 w-6 shrink-0 flex items-center justify-center rounded hover:bg-white/10 text-gray-400 hover:text-gray-200 transition-colors"
                >
                  <X className="h-3.5 w-3.5" />
                </motion.button>
              </Hint>
            </div>

            <div className="relative flex-1 min-h-0">
            <div
              ref={messagesContainerRef}
              onScroll={handleMessagesScroll}
              className="h-full overflow-y-auto p-4"
            >
              <div ref={messagesContentRef} className="space-y-2">
              {visibleMessages.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-6">
                  {t("Todavía no hay mensajes con {value}.", { value: alias || otherUsername })}
                </p>
              ) : (
                visibleMessages
                  .sort((a, b) => a.timestamp - b.timestamp)
                  .map((m, i, sorted) => {
                    const isMe = m.senderUuid === myUuid;
                    return (
                      <Fragment key={m.id ?? i}>
                      {startsNewDay(m.timestamp, sorted[i - 1]?.timestamp) && <ChatDaySeparator timestamp={m.timestamp} />}
                      <motion.div
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.15 }}
                        className={cn("flex flex-col", isMe ? "items-end" : "items-start")}
                        // Right-click: your own message → deleted for both;
                        // theirs (or an already-deleted one) → hidden for you.
                        onContextMenu={(e) => {
                          const id = m.id;
                          if (!id || !displayUuid) return;
                          const forEveryone = isMe && !m.deleted;
                          messageMenu.open(e, forEveryone, () =>
                            forEveryone
                              ? deleteChatMessage(myUuid, displayUuid, id, i === sorted.length - 1)
                              : useHiddenMessages.getState().hide(myUuid, conversationId, id)
                          );
                        }}
                      >
                        {m.deleted ? (
                          <DeletedMessageBubble mine={isMe} />
                        ) : m.instance ? (
                          <LockedContent locked={chatBlocked}>
                            <SharedInstanceCard instance={m.instance} fromMe={isMe} />
                          </LockedContent>
                        ) : m.server ? (
                          <LockedContent locked={chatBlocked}>
                            <SharedServerCard server={m.server} />
                          </LockedContent>
                        ) : m.content ? (
                          <LockedContent locked={chatBlocked}>
                          <SharedContentCard
                            content={m.content}
                            carouselInstanceId={m.carouselInstanceId}
                            senderUsername={m.senderUsername}
                            installed={
                              m.content.category === "screenshots"
                                ? galleryHashes.has(m.content.sha1)
                                : m.content.category === "skins"
                                ? installedSkinHashes.has(m.content.sha1)
                                : (m.content.modpackId ? installedHashes[m.content.modpackId]?.has(m.content.sha1) : false) ?? false
                            }
                            onInstalled={() =>
                              m.content!.category === "skins"
                                ? refreshInstalledSkinHashes()
                                : m.content!.modpackId && refreshInstalledHashes(m.content!.modpackId)
                            }
                          />
                          </LockedContent>
                        ) : (
                          <div
                            className={cn(
                              "max-w-[75%] rounded-2xl px-3.5 py-2 text-sm shadow-sm",
                              isMe
                                ? "bg-accent text-accent-foreground rounded-br-sm"
                                : "bg-white/10 text-gray-100 rounded-bl-sm"
                            )}
                          >
                            <p className="whitespace-pre-wrap break-words select-text">{m.text}</p>
                            {m.timestamp && (
                              <div className="text-[10px] mt-1 opacity-60 text-right">
                                {format(m.timestamp, "HH:mm")}
                              </div>
                            )}
                          </div>
                        )}
                      </motion.div>
                      </Fragment>
                    );
                  })
              )}
              </div>
            </div>

            <ChatMessageMenu menu={messageMenu.menu} onClose={messageMenu.close} />
            <AnimatePresence>
              {!atBottom && (
                <Hint label={t("Ir a los mensajes más recientes")}>
                  <motion.button
                    type="button"
                    initial={{ opacity: 0, scale: 0.8 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.8 }}
                    whileHover={{ scale: 1.08 }}
                    whileTap={{ scale: 0.92 }}
                    onClick={jumpToLatest}
                    className="absolute bottom-3 right-3 h-8 w-8 flex items-center justify-center rounded-md bg-white/[0.14] backdrop-blur-md shadow-lg text-gray-200 hover:text-accent transition-colors"
                  >
                    <ArrowDown className="h-4 w-4" />
                  </motion.button>
                </Hint>
              )}
            </AnimatePresence>
            </div>

            {chatBlocked ? (
              <div className="p-3 border-t border-white/5 flex items-center gap-2 text-xs text-muted-foreground">
                <Ban className="h-4 w-4 shrink-0 text-destructive/80" />
                <span className="flex-1 min-w-0">
                  {iBlocked
                    ? t("Has bloqueado a {value}: no podéis enviaros mensajes ni archivos.", { value: alias || otherUsername })
                    : t("No puedes enviar mensajes ni archivos a este jugador.")}
                </span>
                {iBlocked && (
                  <button
                    type="button"
                    disabled={blockBusy}
                    onClick={() => void setBlocked(false)}
                    className="shrink-0 rounded-md px-2.5 py-1.5 bg-white/[0.07] hover:bg-white/[0.14] text-gray-200 font-medium transition-colors disabled:opacity-50"
                  >
                    {t("Desbloquear")}
                  </button>
                )}
              </div>
            ) : (
            <div className="p-3 border-t border-white/5 flex items-center gap-2">
              <div className="relative">
                <Hint label={t("Enviar contenido")}>
                  <motion.button
                    {...tapHover}
                    type="button"
                    onClick={() => {
                      setShowContentPicker((v) => !v);
                      setShowServerPicker(false);
                    }}
                    className={cn(
                      "h-9 w-9 flex items-center justify-center rounded-md transition-colors shrink-0",
                      showContentPicker ? "bg-accent/20 text-accent" : "bg-white/[0.07] hover:bg-white/[0.14] text-gray-300"
                    )}
                  >
                    <Paperclip className="h-4 w-4" />
                  </motion.button>
                </Hint>
                <AnimatePresence>
                  {showContentPicker && displayUuid && (
                    <ChatContentPicker
                      myUuid={myUuid}
                      myUsername={myUsername}
                      otherUuid={displayUuid}
                      otherUsername={otherUsername}
                      mode={mode}
                      onClose={() => setShowContentPicker(false)}
                    />
                  )}
                </AnimatePresence>
              </div>
              <div className="relative">
                <Hint label={t("Compartir server")}>
                  <motion.button
                    {...tapHover}
                    type="button"
                    onClick={() => {
                      setShowServerPicker((v) => !v);
                      setShowContentPicker(false);
                    }}
                    className={cn(
                      "h-9 w-9 flex items-center justify-center rounded-md transition-colors shrink-0",
                      showServerPicker ? "bg-accent/20 text-accent" : "bg-white/[0.07] hover:bg-white/[0.14] text-gray-300"
                    )}
                  >
                    <ServerIcon className="h-4 w-4" />
                  </motion.button>
                </Hint>
                <AnimatePresence>
                  {showServerPicker && displayUuid && (
                    <ChatServerPicker
                      myUuid={myUuid}
                      myUsername={myUsername}
                      otherUuid={displayUuid}
                      otherUsername={otherUsername}
                      carouselInstanceId={mode.type === "carousel" ? mode.pack.id : undefined}
                      onClose={() => setShowServerPicker(false)}
                    />
                  )}
                </AnimatePresence>
              </div>
              <Input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSend();
                }}
                placeholder={t("Escribe un mensaje...")}
                className="flex-1 bg-white/[0.07] border-transparent"
              />
              <Hint label={t("Enviar")}>
                <motion.button
                  whileHover={draft.trim() ? { scale: 1.08 } : undefined}
                  whileTap={draft.trim() ? { scale: 0.9 } : undefined}
                  type="button"
                  onClick={handleSend}
                  disabled={!draft.trim()}
                  className="h-9 w-9 flex items-center justify-center rounded-md bg-accent hover:bg-accent/90 text-accent-foreground disabled:opacity-50 transition-colors shrink-0"
                >
                  <Send className="h-4 w-4" />
                </motion.button>
              </Hint>
            </div>
            )}

            {displayUuid && (
              <ReportDialog
                open={reportOpen}
                onOpenChange={setReportOpen}
                targetUuid={displayUuid}
                targetName={otherUsername}
                source="chat"
              />
            )}

            <AlertDialog open={confirmBlock} onOpenChange={(o) => !blockBusy && setConfirmBlock(o)}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("¿Bloquear a {value}?", { value: alias || otherUsername })}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t("No podréis enviaros mensajes ni archivos, lo que os habéis compartido ya no se podrá instalar ni guardar, y no podrá ver tu perfil. La conversación se conserva. Puedes desbloquearlo cuando quieras.")}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={blockBusy}>{t("Cancelar")}</AlertDialogCancel>
                  <AlertDialogAction
                    disabled={blockBusy}
                    className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    onClick={(e) => {
                      e.preventDefault();
                      void setBlocked(true);
                    }}
                  >
                    {t("Bloquear")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
          ) : (
            <div className="relative flex-1 min-w-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
              <Hint label={t("Cerrar")}>
                <motion.button
                  {...tapHover}
                  type="button"
                  onClick={minimizeChat}
                  className="absolute top-3 right-4 h-6 w-6 flex items-center justify-center rounded hover:bg-white/10 text-gray-400 hover:text-gray-200 transition-colors"
                >
                  <X className="h-3.5 w-3.5" />
                </motion.button>
              </Hint>
              <MessageCircle className="h-6 w-6" />
              <p className="text-sm">{t("Elige una conversación o busca a alguien para empezar una.")}</p>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Shared content in a conversation with a block (either way): still shown,
 *  but nothing in it can be clicked — no installing, saving or opening. */
function LockedContent({ locked, children }: { locked: boolean; children: React.ReactNode }) {
  if (!locked) return <>{children}</>;
  return (
    <div className="flex max-w-full flex-col gap-1">
      <div inert aria-disabled className="pointer-events-none select-none opacity-40 grayscale">
        {children}
      </div>
      <span className="flex items-center gap-1 px-1 text-[10px] text-muted-foreground">
        <Ban className="h-3 w-3" /> {t("Bloqueado")}
      </span>
    </div>
  );
}

/** A private instance someone shared: one click recreates it here from its
 *  recipe (same as installing it from their public profile). */
function SharedInstanceCard({ instance, fromMe }: { instance: SharedInstance; fromMe: boolean }) {
  const [, setLocation] = useLocation();
  const [state, setState] = useState<"idle" | "installing" | "done">("idle");
  const recipe = instance.recipe ? Object.values(instance.recipe) : [];

  const install = async () => {
    setState("installing");
    try {
      const r = await installFromRecipe(instance.name, {
        minecraftVersion: instance.minecraftVersion,
        loaderType: instance.loaderType,
        recipe,
      });
      await useCustomInstances.getState().loadInstances();
      setState("done");
      toast.success(
        tn(recipe.length, "{name} creada — {installedCount} de {n} elemento instalados.", "{name} creada — {installedCount} de {n} elementos instalados.", { name: instance.name, installedCount: r.installedCount }),
        { action: { label: t("Abrir"), onClick: () => setLocation(`/modpack/${r.instanceId}`) } }
      );
    } catch (e: any) {
      setState("idle");
      toast.error(e?.message || t("No se pudo crear la instancia."));
    }
  };

  return (
    <div className="max-w-[85%] flex items-center gap-2.5 rounded-2xl px-3 py-2.5 bg-white/10 shadow-sm">
      {instance.iconDataUrl ? (
        <img src={instance.iconDataUrl} alt="" className="h-10 w-10 rounded-md shrink-0 object-cover bg-black/30" />
      ) : (
        <div className="h-10 w-10 rounded-md shrink-0 bg-accent/20 text-accent font-bold flex items-center justify-center">
          {instance.name.charAt(0).toUpperCase()}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-sm text-gray-100 truncate font-medium">{instance.name}</p>
        <p className="text-[10px] text-muted-foreground flex items-center gap-1">
          {t("Instancia · {minecraftVersion} ·", { minecraftVersion: instance.minecraftVersion })} <LoaderIcon loader={instance.loaderType} className="h-3 w-3" />
          <span className="capitalize">{instance.loaderType}</span>
        </p>
        <p className="text-[10px] text-muted-foreground">
          {tn(recipe.length, "{n} elemento", "{n} elementos")}
          {instance.unresolvedCount > 0 && t(" · {unresolvedCount} no incluidos", { unresolvedCount: instance.unresolvedCount })}
        </p>
      </div>
      {!fromMe && (
        <motion.button
          whileHover={state === "idle" ? { scale: 1.05 } : undefined}
          whileTap={state === "idle" ? { scale: 0.95 } : undefined}
          type="button"
          onClick={install}
          disabled={state !== "idle"}
          className="shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-bold bg-accent hover:bg-accent/90 text-accent-foreground disabled:opacity-60 transition-colors"
        >
          {state === "installing" ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : state === "done" ? (
            <Check className="h-3 w-3" />
          ) : (
            <Download className="h-3 w-3" />
          )}
          {state === "installing" ? t("Instalando…") : state === "done" ? t("Instalada") : t("Instalar")}
        </motion.button>
      )}
    </div>
  );
}

export function SharedContentCard({
  content,
  carouselInstanceId,
  senderUsername,
  installed,
  onInstalled,
}: {
  content: SharedContent;
  senderUsername: string;
  /** The message's mode tag (chat.ts' ChatMessage.carouselInstanceId), not
   *  content.modpackId — the message's *mode* decides whether this is a
   *  direct install or needs compatibility detection, not just whichever id
   *  the sender happened to record. */
  carouselInstanceId?: string;
  installed: boolean;
  onInstalled: () => void;
}) {
  const catalogModpacks = useModpacks((s) => s.modpacks);
  const customInstances = useCustomInstances((s) => s.instances);
  const [installing, setInstalling] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [checkingCompat, setCheckingCompat] = useState(false);
  const [compatible, setCompatible] = useState<CompatibleInstance[] | null>(null);
  const Icon = CONTENT_CATEGORY_ICON[content.category];

  // Direct match: sent in a carousel instance's mode AND the viewer actually
  // has that instance — install exactly what was shared, no picker. Anything
  // else (general mode, or carousel mode for an instance the viewer doesn't
  // have — the agreed degradation rule) falls through to compatibility
  // detection below instead of a modpackId-only guess.
  const directPack =
    content.category !== "skins" && content.category !== "screenshots" && carouselInstanceId
      ? catalogModpacks.find((p) => p.id === carouselInstanceId && p.installed) ??
        customInstances.find((p) => p.id === carouselInstanceId)
      : undefined;

  const allMyInstances = [...catalogModpacks.filter((p) => p.installed), ...customInstances];

  const installInto = async (
    targetId: string,
    targetName: string,
    url: string,
    sha1: string,
    fileName: string,
    /** The Modrinth version resolved for this instance (compatibility picker), if any. */
    resolved?: ModrinthUpdate
  ) => {
    setInstalling(true);
    try {
      if (content.category === "schematics") {
        const folder = content.schematicSource === "worldedit" ? "config/worldedit/schematics" : "schematics";
        await downloadInstanceFile(targetId, `${folder}/${fileName}`, url, sha1);
      } else {
        const path = `${content.category}/${fileName}`;
        const isContent = content.category === "mods" || content.category === "shaderpacks" || content.category === "resourcepacks";
        // Same mod/pack already there under another name (the other site's copy…): not twice.
        const r = await downloadInstanceFile(targetId, path, url, sha1, { dedupe: isContent });
        if (r.skipped) {
          notify.info(t("{title} ya está instalado en {name}.", { title: content.displayName, name: targetName }));
          onInstalled();
          setShowPicker(false);
          return;
        }
        // Its required dependencies follow in the background (with their own notice).
        const target = allMyInstances.find((p) => p.id === targetId);
        if (content.category === "mods" && target) {
          void installDependenciesOfFile(
            target,
            { path, sha1 },
            resolved ? { projectId: content.modrinthProjectId ?? null, version: resolved } : null
          );
        }
      }
      notify.success(t("{displayName} instalado en {targetName}.", { displayName: content.displayName, targetName }));
      onInstalled();
      setShowPicker(false);
    } catch (e: any) {
      toast.error(e?.message || t("Error al instalar."));
    } finally {
      setInstalling(false);
    }
  };

  const handleClick = async () => {
    if (content.category === "screenshots") {
      setInstalling(true);
      try {
        const { alreadySaved } = await addToGallery(
          { kind: "url", url: content.downloadUrl, sha1: content.sha1 },
          content.fileName,
          { kind: "chat", username: senderUsername }
        );
        toast.success(alreadySaved ? t("Ya estaba en tu galería.") : t("Guardada en tu galería."));
      } catch (e: any) {
        toast.error(e?.message || t("No se pudo guardar la imagen."));
      } finally {
        setInstalling(false);
      }
      return;
    }
    if (content.category === "skins") {
      setInstalling(true);
      try {
        const base64 = await fetchAsBase64(content.downloadUrl);
        await saveToSkinLibrary(content.displayName, content.skinVariant ?? "classic", base64);
        notify.success(t("{displayName} instalado.", { displayName: content.displayName }));
        onInstalled();
      } catch (e: any) {
        toast.error(e?.message || t("Error al instalar."));
      } finally {
        setInstalling(false);
      }
      return;
    }

    if (directPack) {
      await installInto(directPack.id, directPack.name, content.downloadUrl, content.sha1, content.fileName);
      return;
    }

    const opening = !showPicker;
    setShowPicker(opening);
    if (opening && compatible === null && content.modrinthProjectId) {
      setCheckingCompat(true);
      const found = await findCompatibleInstances(content.modrinthProjectId, content.category);
      setCheckingCompat(false);
      setCompatible(found);
    }
  };

  const isScreenshot = content.category === "screenshots";
  const isOneClick = content.category === "skins" || isScreenshot || !!directPack;

  if (isScreenshot) {
    return (
      <ScreenshotCard
        content={content}
        saved={installed}
        saving={installing}
        onSave={handleClick}
      />
    );
  }

  return (
    <div className="max-w-[85%] flex items-center gap-2.5 rounded-2xl px-3 py-2.5 bg-white/10 shadow-sm">
      {content.iconUrl ? (
        <img
          src={content.iconUrl}
          alt=""
          className="h-9 w-9 rounded shrink-0 object-cover bg-black/30"
          style={{ imageRendering: "pixelated" }}
        />
      ) : (
        <div className="h-9 w-9 rounded shrink-0 bg-white/10 flex items-center justify-center">
          <Icon className="h-4 w-4 text-muted-foreground" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-sm text-gray-100 truncate font-medium">{content.displayName}</p>
        <p className="text-[10px] text-muted-foreground">{CONTENT_CATEGORY_LABEL[content.category]}</p>
      </div>
      <div className="relative shrink-0">
        <motion.button
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
          type="button"
          onClick={handleClick}
          disabled={installing}
          className={cn(
            "flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-bold disabled:opacity-60 transition-colors",
            showPicker ? "bg-accent/20 text-accent" : "bg-accent hover:bg-accent/90 text-accent-foreground"
          )}
        >
          {installing ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : isOneClick && installed ? (
            <RefreshCw className="h-3 w-3" />
          ) : (
            <Download className="h-3 w-3" />
          )}
          {isScreenshot
            ? installed
              ? t("En tu galería")
              : t("Guardar en galería")
            : isOneClick
            ? installed
              ? t("Volver a descargar")
              : t("Descargar")
            : t("Instalar")}
        </motion.button>
        <AnimatePresence>
          {showPicker && (
            <motion.div
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 4 }}
              transition={{ duration: 0.12 }}
              className="absolute bottom-full right-0 mb-1 z-50 w-52 max-h-56 overflow-y-auto rounded-md bg-card border border-transparent shadow-xl py-1"
            >
              {checkingCompat ? (
                <div className="flex items-center justify-center py-4">
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                </div>
              ) : compatible !== null ? (
                compatible.length === 0 ? (
                  <p className="text-[10px] text-muted-foreground px-2.5 py-2 text-left">
                    {t("No se encontró ninguna instancia compatible (versión de Minecraft / loader).")}
                  </p>
                ) : (
                  compatible.map((c) => (
                    <button
                      key={c.pack.id}
                      type="button"
                      onClick={() =>
                        installInto(c.pack.id, c.pack.name, c.resolvedVersion.url, c.resolvedVersion.sha1, c.resolvedVersion.filename, c.resolvedVersion)
                      }
                      className="w-full flex items-center gap-2 text-left px-2.5 py-1.5 text-xs text-gray-200 hover:bg-white/5 transition-colors"
                    >
                      {c.pack.imageUrl ? (
                        <img src={c.pack.imageUrl} alt="" className="h-4 w-4 rounded-sm object-cover shrink-0" />
                      ) : (
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span className="truncate">{c.pack.name}</span>
                    </button>
                  ))
                )
              ) : (
                <>
                  <p className="text-[9px] text-muted-foreground px-2.5 pt-1.5 pb-1 text-left">
                    {t("No se detectó compatibilidad — elige dónde instalarlo:")}
                  </p>
                  {allMyInstances.length === 0 ? (
                    <p className="text-[10px] text-muted-foreground px-2.5 py-2 text-left">{t("No tienes ninguna instancia.")}</p>
                  ) : (
                    allMyInstances.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => installInto(p.id, p.name, content.downloadUrl, content.sha1, content.fileName)}
                        className="w-full flex items-center gap-2 text-left px-2.5 py-1.5 text-xs text-gray-200 hover:bg-white/5 transition-colors"
                      >
                        {p.imageUrl ? (
                          <img src={p.imageUrl} alt="" className="h-4 w-4 rounded-sm object-cover shrink-0" />
                        ) : (
                          <Icon className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="truncate">{p.name}</span>
                      </button>
                    ))
                  )}
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

/** A shared screenshot: the image itself (click → full size), and "Agregar a
 *  la galería" underneath. The thumbnail sent with it shows while the full
 *  image loads (or if it can't be fetched). */
function ScreenshotCard({
  content,
  saved,
  saving,
  onSave,
}: {
  content: SharedContent;
  saved: boolean;
  saving: boolean;
  onSave: () => void;
}) {
  // The group chat doesn't pass `saved`, so check the gallery here as well.
  const inGallery = usePersonalLibrary((st) => st.gallery.some((g) => g.sha1 === content.sha1));
  const galleryLoaded = usePersonalLibrary((st) => st.loaded);
  useEffect(() => {
    if (!galleryLoaded) usePersonalLibrary.getState().refresh().catch(() => {});
  }, [galleryLoaded]);
  saved = saved || inGallery;
  const [fullLoaded, setFullLoaded] = useState(false);
  const [fullFailed, setFullFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const preview = fullFailed || !fullLoaded ? content.iconUrl : content.downloadUrl;

  return (
    <div className="w-64 max-w-[85%] rounded-2xl bg-white/10 p-1.5 shadow-sm">
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={t("Ver a tamaño completo")}
        className="relative block w-full overflow-hidden rounded-xl bg-black/30 aspect-video"
      >
        {preview ? (
          <img src={preview} alt={content.displayName} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          </div>
        )}
        {/* Full image loads off-screen first so the thumbnail never flashes away. */}
        {!fullLoaded && !fullFailed && (
          <img
            src={content.downloadUrl}
            alt=""
            className="hidden"
            onLoad={() => setFullLoaded(true)}
            onError={() => setFullFailed(true)}
          />
        )}
      </button>
      <motion.button
        whileHover={saving ? undefined : { scale: 1.02 }}
        whileTap={saving ? undefined : { scale: 0.97 }}
        type="button"
        onClick={onSave}
        disabled={saving || saved}
        className={cn(
          "mt-1.5 w-full flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-bold transition-colors disabled:opacity-70",
          saved ? "bg-white/10 text-gray-300" : "bg-accent hover:bg-accent/90 text-accent-foreground"
        )}
      >
        {saving ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : saved ? (
          <Check className="h-3 w-3" />
        ) : (
          <ImagePlus className="h-3 w-3" />
        )}
        {saved ? t("En tu galería") : t("Agregar a galería")}
      </motion.button>
      <ImageLightbox
        image={open ? { src: fullFailed ? content.iconUrl || content.downloadUrl : content.downloadUrl, title: content.displayName } : null}
        onClose={() => setOpen(false)}
      />
    </div>
  );
}
