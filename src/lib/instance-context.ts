import { useEffect, useRef } from "react";
import { create } from "zustand";
import type { Modpack } from "@/services/github";

/** Which context a floating panel (chat, presence) is currently framed in —
 *  "general" covers everything not tied to one specific published modpack
 *  (the Hub/local instances, friends, profiles); "carousel" is a specific
 *  catalog instance (the home carousel's current selection). Shared by
 *  ChatWindow/ChatContactRail and PresenceButton so a page only has to build
 *  this value once and hand it to both. */
export type ChatMode = { type: "general" } | { type: "carousel"; pack: Modpack };

/**
 * The chat's context while it lives in the sidebar (components/app-sidebar.tsx),
 * outside any page: Inicio / an online instance publish theirs with
 * usePublishChatMode, everything else is "general". Each publisher clears only
 * what it set — during a page transition the new page mounts before the old
 * one unmounts, and the old one mustn't wipe the new one's context.
 */
interface ChatContextState {
  owner: symbol | null;
  mode: ChatMode;
}

const GENERAL: ChatMode = { type: "general" };

export const useChatContext = create<ChatContextState>(() => ({ owner: null, mode: GENERAL }));

export function usePublishChatMode(mode: ChatMode) {
  const owner = useRef<symbol>(Symbol("chat-context")).current;
  // The pack object, not the mode: pages build a new mode object every render.
  const pack = mode.type === "carousel" ? mode.pack : null;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  useEffect(() => {
    useChatContext.setState({ owner, mode: modeRef.current });
  }, [owner, mode.type, pack]);
  useEffect(
    () => () => {
      if (useChatContext.getState().owner === owner) useChatContext.setState({ owner: null, mode: GENERAL });
    },
    [owner]
  );
}
