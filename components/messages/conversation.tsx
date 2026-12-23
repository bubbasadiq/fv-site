"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Lock, Trash2 } from "lucide-react";
import { requestOpen } from "@/lib/ui/intents";
import { statusTone } from "@/lib/ui/status";
import { humanCode } from "@/lib/ui/format";
import { useMessages } from "./messages-context";

export type Person = { id: string; name: string; email?: string; member?: "ACTIVE" | "REQUESTED" | null; eligible?: boolean };
type RecordRef = { type: string; id: string; reference: string; title: string; status: string };
export type ChatMessage = {
  id: string;
  body: string;
  deleted: boolean;
  system: boolean;
  author: { id: string; name: string } | null;
  mine: boolean;
  parentId: string | null;
  mentions: { id: string; name: string }[];
  recordRef: RecordRef | null;
  createdAt: string;
  replyCount: number;
  lastReply: { at: string; by: string } | null;
};
export type ConversationDetail = {
  conversation: { id: string; kind: "CHANNEL" | "DIRECT" | "RECORD"; name: string | null; isPrivate: boolean; record: { type: string; id: string; reference: string; title: string; module: string; page: string } | null };
  access: { canRead: boolean; isMember: boolean; requested: boolean; canRequest: boolean; canJoin: boolean };
  members: { id: string; name: string }[];
  memberCount: number;
  requests: { id: string; name: string }[];
};

const RECORD_PAGES: Record<string, [string, string]> = {
  PURCHASE_ORDER: ["Procurement", "Purchase Orders"],
  PURCHASE_REQUEST: ["Procurement", "Purchase Requests"],
  SUBCONTRACT_CLAIM: ["Projects & Construction", "Subcontractor Claims"],
  INCIDENT: ["HSE & Incidents", "Incidents and Hazards"],
  PROJECT: ["Projects & Construction", "Projects"],
};

export const initials = (name: string) => name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
export const avatarTone = (name: string) => `t${[...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 5}`;
export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  return <span className={`avatar ${size === "lg" ? "" : size} ${avatarTone(name)}`} aria-hidden="true">{initials(name)}</span>;
}

export function timeOf(iso: string) {
  const date = new Date(iso);
  const now = new Date();
  const time = date.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true }).replace(" ", "\u202f");
  if (date.toDateString() === now.toDateString()) return time;
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  return `${date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${time}`;
}
function dayLabel(iso: string) {
  const date = new Date(iso);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return "Today";
  if (date.toDateString() === new Date(now.getTime() - 86_400_000).toDateString()) return "Yesterday";
  return date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}
function ago(iso: string) {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  return timeOf(iso).toLowerCase();
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init, headers: init?.body ? { "Content-Type": "application/json" } : undefined });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Something went wrong. Try again.");
  return body as T;
}
export const messagesApi = api;

/** Shows mentions as highlighted names and keeps the rest as plain text. */
function MessageText({ message }: { message: ChatMessage }) {
  if (!message.mentions.length) return <span className="msg-text">{message.body}</span>;
  const names = message.mentions.map((mention) => `@${mention.name}`).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(${names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
  const parts = message.body.split(pattern);
  return <span className="msg-text">{parts.map((part, index) => (names.includes(part) ? <span className="mention" key={index}>{part}</span> : <Fragment key={index}>{part}</Fragment>))}</span>;
}

export function MessageItem({ message, onThread, onDelete, go }: { message: ChatMessage; onThread?: (message: ChatMessage) => void; onDelete?: (message: ChatMessage) => void; go?: (module: string, page?: string) => void }) {
  if (message.system) return <div className="msg-system">{message.body}, {timeOf(message.createdAt).toLowerCase()}</div>;
  const author = message.author?.name ?? "Former member";
  const ref = message.recordRef;
  return (
    <div className="msg">
      <Avatar name={author} />
      <div className="msg-body">
        <span className="msg-meta"><b>{author}</b><small>{timeOf(message.createdAt)}</small>
          {message.mine && !message.deleted && onDelete && <button type="button" className="icon-button msg-delete" onClick={() => onDelete(message)} aria-label="Delete message" title="Delete message"><Trash2 /></button>}
        </span>
        {message.deleted ? <span className="msg-text muted">This message was deleted.</span> : <MessageText message={message} />}
        {ref && (
          <button type="button" className="record-card-link" onClick={() => { const page = RECORD_PAGES[ref.type]; if (page && go) { requestOpen(page[1], ref.id); go(page[0], page[1]); } }}>
            <span><b>{ref.title}</b><small>{ref.reference}</small></span>
            <span className={`chip ${statusTone(ref.status)}`} style={{ flex: "none" }}>{humanCode(ref.status)}</span>
          </button>
        )}
        {onThread && message.replyCount > 0 && (
          <button type="button" className="msg-thread" onClick={() => onThread(message)}>
            {message.lastReply && <Avatar name={message.lastReply.by} size="sm" />}
            {message.replyCount} {message.replyCount === 1 ? "reply" : "replies"}
            {message.lastReply && <small>last reply {ago(message.lastReply.at)}</small>}
          </button>
        )}
        {onThread && message.replyCount === 0 && !message.deleted && <button type="button" className="msg-reply" onClick={() => onThread(message)}>Reply</button>}
      </div>
    </div>
  );
}

/** Message box with @mentions. Mentions are sent as ids so names never have to be parsed on the server. */
export function Composer({ conversationId, parentId, people, placeholder, onSent, autoFocus }: { conversationId: string; parentId?: string | null; people: Person[]; placeholder: string; onSent: () => void; autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<Person[]>([]);
  const [query, setQuery] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);

  const matches = useMemo(() => {
    if (query === null) return [];
    const lower = query.toLowerCase();
    return people.filter((person) => person.name.toLowerCase().includes(lower) && person.eligible !== false).slice(0, 6);
  }, [people, query]);

  const onChange = (value: string) => {
    setText(value);
    setError("");
    const caret = box.current?.selectionStart ?? value.length;
    const before = value.slice(0, caret);
    const match = /(^|\s)@([\p{L}' -]{0,30})$/u.exec(before);
    setQuery(match ? match[2] : null);
    setHighlight(0);
    if (box.current) {
      box.current.style.height = "auto";
      box.current.style.height = `${Math.min(160, box.current.scrollHeight)}px`;
    }
  };

  const choose = (person: Person) => {
    const caret = box.current?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@([\p{L}' -]{0,30})$/u, `@${person.name} `);
    const next = before + text.slice(caret);
    setText(next);
    setPicked((list) => (list.some((item) => item.id === person.id) ? list : [...list, person]));
    setQuery(null);
    window.setTimeout(() => {
      box.current?.focus();
      box.current?.setSelectionRange(before.length, before.length);
    }, 0);
  };

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      const mentions = picked.filter((person) => body.includes(`@${person.name}`)).map((person) => person.id);
      await api(`/api/messages/${conversationId}/messages`, { method: "POST", body: JSON.stringify({ body, parentId: parentId ?? undefined, mentions }) });
      setText("");
      setPicked([]);
      if (box.current) box.current.style.height = "auto";
      onSent();
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "Message not sent.");
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (matches.length && query !== null) {
      if (event.key === "ArrowDown") { event.preventDefault(); setHighlight((index) => (index + 1) % matches.length); return; }
      if (event.key === "ArrowUp") { event.preventDefault(); setHighlight((index) => (index - 1 + matches.length) % matches.length); return; }
      if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); choose(matches[highlight]); return; }
      if (event.key === "Escape") { setQuery(null); return; }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  };

  return (
    <div className="composer">
      {matches.length > 0 && query !== null && (
        <ul className="mention-menu" role="listbox" aria-label="People">
          {matches.map((person, index) => (
            <li key={person.id}><button type="button" role="option" aria-selected={index === highlight} onMouseDown={(event) => { event.preventDefault(); choose(person); }}><Avatar name={person.name} size="sm" />{person.name}</button></li>
          ))}
        </ul>
      )}
      <div className="composer-box">
        <textarea ref={box} rows={1} value={text} onChange={(event) => onChange(event.target.value)} onKeyDown={onKeyDown} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus} maxLength={4000} />
        <div className="composer-row">
          <small>{error || "Enter to send, Shift and Enter for a new line"}</small>
          <span className="spacer" />
          <button type="button" className="primary-button" onClick={() => void send()} disabled={!text.trim() || sending}>{sending ? "Sending" : "Send"}</button>
        </div>
      </div>
      {error && <p className="sr-only" role="alert">{error}</p>}
    </div>
  );
}

/** Loads and polls one conversation's messages. */
export function useConversation(conversationId: string | null, thread?: string | null) {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [error, setError] = useState("");
  const { refresh } = useMessages();
  const load = useCallback(async () => {
    if (!conversationId) return;
    try {
      const body = await api<{ messages: ChatMessage[] }>(`/api/messages/${conversationId}/messages${thread ? `?thread=${thread}` : ""}`);
      setMessages(body.messages);
      setError("");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Messages could not be loaded.");
    }
  }, [conversationId, thread]);

  useEffect(() => {
    setMessages(null);
    if (!conversationId) return;
    void load();
    if (!thread) void api(`/api/messages/${conversationId}/read`, { method: "POST" }).then(() => refresh()).catch(() => undefined);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [conversationId, thread, load, refresh]);

  // Reading while open keeps the unread count at zero.
  const count = messages?.length ?? 0;
  useEffect(() => {
    if (!conversationId || thread || count === 0) return;
    void api(`/api/messages/${conversationId}/read`, { method: "POST" }).catch(() => undefined);
  }, [conversationId, thread, count]);

  return { messages, error, reload: load };
}

/** The scrolling list of messages, grouped by day, kept at the bottom as new ones arrive. */
export function MessageStream({ messages, onThread, onDelete, go, empty }: { messages: ChatMessage[] | null; onThread?: (message: ChatMessage) => void; onDelete?: (message: ChatMessage) => void; go?: (module: string, page?: string) => void; empty?: ReactNode }) {
  const end = useRef<HTMLDivElement>(null);
  const last = messages?.[messages.length - 1]?.id;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [last]);
  if (!messages) return <div className="conv-stream"><p className="empty-line">Loading...</p></div>;
  return (
    <div className="conv-stream" aria-live="polite">
      {messages.length === 0 && (empty ?? <p className="empty-line">No messages yet.</p>)}
      {messages.map((message, index) => {
        const showDay = index === 0 || dayLabel(messages[index - 1].createdAt) !== dayLabel(message.createdAt);
        return (
          <Fragment key={message.id}>
            {showDay && <div className="msg-system day">{dayLabel(message.createdAt)}</div>}
            <MessageItem message={message} onThread={onThread} onDelete={onDelete} go={go} />
          </Fragment>
        );
      })}
      <div ref={end} />
    </div>
  );
}

export function PrivateNote({ detail }: { detail: ConversationDetail }) {
  const { conversation, memberCount } = detail;
  if (conversation.kind === "CHANNEL" && !conversation.isPrivate) return null;
  const who = memberCount === 1 ? "you" : `the ${memberCount} people in it`;
  return <div className="conv-note"><Lock aria-hidden="true" style={{ width: 12, height: 12, verticalAlign: "-1px", marginRight: 6 }} />Only {who} can read this{conversation.kind === "RECORD" ? ". Others who can open the record can ask to join." : "."}</div>;
}
