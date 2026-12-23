"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useMe } from "@/components/me-context";

export type ConversationSummary = {
  id: string;
  kind: "CHANNEL" | "DIRECT" | "RECORD";
  name: string;
  isPrivate: boolean;
  joined: boolean;
  unread: number;
  mentions: number;
  lastMessageAt: string | null;
  recordType: string | null;
  recordId: string | null;
};

type MessagesState = {
  enabled: boolean;
  conversations: ConversationSummary[];
  unread: number;
  loaded: boolean;
  refresh: () => Promise<void>;
};

const Context = createContext<MessagesState>({ enabled: false, conversations: [], unread: 0, loaded: false, refresh: async () => undefined });

/** Polls the conversation list for unread counts. Only runs for people who use Messages. */
export function MessagesProvider({ children }: { children: React.ReactNode }) {
  const { me } = useMe();
  const enabled = Boolean(me?.permissions.includes("messages.use"));
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [unread, setUnread] = useState(0);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      const response = await fetch("/api/messages", { cache: "no-store" });
      if (!response.ok) return;
      const body = await response.json();
      setConversations(body.conversations);
      setUnread(body.unread);
      setLoaded(true);
    } catch {
      // Offline for a moment; the next poll catches up.
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 20000);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [enabled, refresh]);

  const value = useMemo(() => ({ enabled, conversations, unread, loaded, refresh }), [enabled, conversations, unread, loaded, refresh]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useMessages = () => useContext(Context);

// Lets other screens open a conversation (and optionally a thread) on the Messages page.
let pendingOpen: { id: string; thread?: string | null } | null = null;
export function requestConversation(id: string, thread?: string | null) {
  pendingOpen = { id, thread };
  window.dispatchEvent(new Event("fv:conversation"));
}
export function takeRequestedConversation() {
  const value = pendingOpen;
  pendingOpen = null;
  return value;
}
