"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Lock, Plus, X } from "lucide-react";
import { useMe } from "@/components/me-context";
import { Avatar, Composer, MessageStream, PrivateNote, messagesApi as api, useConversation, type ChatMessage, type ConversationDetail, type Person } from "./conversation";
import { takeRequestedConversation, useMessages, type ConversationSummary } from "./messages-context";

const RECORD_DOT: Record<string, string> = { PURCHASE_ORDER: "#3d62e0", PURCHASE_REQUEST: "#3d62e0", SUBCONTRACT_CLAIM: "#2e9e5f", INCIDENT: "#d9473a", PROJECT: "#2e9e5f" };

export default function MessagesWorkspace({ go }: { go: (module: string, page?: string) => void }) {
  const { me } = useMe();
  const { enabled, conversations, loaded, refresh } = useMessages();
  const [selected, setSelected] = useState<string | null>(null);
  const [thread, setThread] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "channel" | "direct" | "members">(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [listOpen, setListOpen] = useState(true);

  useEffect(() => {
    const take = () => {
      const wanted = takeRequestedConversation();
      if (wanted) {
        setSelected(wanted.id);
        setThread(wanted.thread ?? null);
        setListOpen(false);
      }
    };
    take();
    window.addEventListener("fv:conversation", take);
    return () => window.removeEventListener("fv:conversation", take);
  }, []);

  useEffect(() => {
    if (!selected && loaded && conversations.length) {
      const first = conversations.find((item) => item.joined) ?? conversations[0];
      setSelected(first.id);
    }
  }, [selected, loaded, conversations]);

  useEffect(() => {
    if (!enabled) return;
    api<{ people: Person[] }>("/api/messages/people").then((body) => setPeople(body.people)).catch(() => undefined);
  }, [enabled]);

  const sections = useMemo(() => {
    const channels = conversations.filter((item) => item.kind === "CHANNEL" && (item.joined || !item.isPrivate));
    return {
      channels: [...channels.filter((item) => item.joined), ...channels.filter((item) => !item.joined)],
      records: conversations.filter((item) => item.kind === "RECORD"),
      direct: conversations.filter((item) => item.kind === "DIRECT"),
    };
  }, [conversations]);

  if (me && !enabled) {
    return <div className="page-content"><div className="empty-state"><h3>Messages is for office staff</h3><p>Ask an administrator if you need it for your work.</p></div></div>;
  }

  const pick = (id: string) => {
    setSelected(id);
    setThread(null);
    setListOpen(false);
  };

  const link = (item: ConversationSummary) => {
    const count = item.kind === "CHANNEL" && !item.isPrivate ? item.mentions : item.unread;
    const glyph = item.kind === "CHANNEL"
      ? (item.isPrivate ? <Lock aria-hidden="true" /> : <span className="glyph" aria-hidden="true">#</span>)
      : item.kind === "RECORD"
        ? <span className="nav-dot" style={{ background: RECORD_DOT[item.recordType ?? ""] ?? "#6b7079", margin: "0 3px" }} aria-hidden="true" />
        : <Avatar name={item.name} size="sm" />;
    return (
      <li key={item.id}>
        <button type="button" className={`conv-link ${count ? "unread" : ""}`} aria-current={selected === item.id} onClick={() => pick(item.id)}>
          {glyph}<span className="name">{item.name}</span>{count ? <span className="nav-count">{count}</span> : null}
        </button>
      </li>
    );
  };

  return (
    <div className={`messages-layout ${listOpen ? "list-open" : ""}`}>
      <nav className="conv-list" aria-label="Conversations">
        <div className="conv-list-head"><h1>Messages</h1></div>
        <section className="conv-section">
          <h2 style={{ display: "flex", alignItems: "center" }}>Channels<button type="button" className="icon-button" style={{ marginLeft: "auto", width: 24, height: 24, border: 0 }} onClick={() => setDialog("channel")} aria-label="New channel" title="New channel"><Plus style={{ width: 14 }} /></button></h2>
          <ul>{sections.channels.map(link)}</ul>
          {loaded && sections.channels.length === 0 && <p className="empty-line" style={{ padding: "0 8px" }}>No channels yet.</p>}
        </section>
        {sections.records.length > 0 && <section className="conv-section"><h2>Records</h2><ul>{sections.records.map(link)}</ul></section>}
        <section className="conv-section">
          <h2 style={{ display: "flex", alignItems: "center" }}>Direct messages<button type="button" className="icon-button" style={{ marginLeft: "auto", width: 24, height: 24, border: 0 }} onClick={() => setDialog("direct")} aria-label="New direct message" title="New direct message"><Plus style={{ width: 14 }} /></button></h2>
          <ul>{sections.direct.map(link)}</ul>
        </section>
      </nav>
      {selected ? (
        <ConversationPane key={selected} id={selected} people={people} go={go} thread={thread} setThread={setThread} onBack={() => setListOpen(true)} onMembers={() => setDialog("members")} onChanged={refresh} />
      ) : (
        <section className="conv-main"><div className="discussion-gate"><p>{loaded ? "Start a channel or a direct message." : "Loading..."}</p></div></section>
      )}
      {dialog === "channel" && <NewChannel people={people} onClose={() => setDialog(null)} onCreated={(id) => { setDialog(null); void refresh(); pick(id); }} />}
      {dialog === "direct" && <NewDirect people={people.filter((person) => person.id !== me?.user.id)} onClose={() => setDialog(null)} onCreated={(id) => { setDialog(null); void refresh(); pick(id); }} />}
      {dialog === "members" && selected && <Members id={selected} onClose={() => setDialog(null)} />}
    </div>
  );
}

function ConversationPane({ id, people, go, thread, setThread, onBack, onMembers, onChanged }: {
  id: string; people: Person[]; go: (module: string, page?: string) => void; thread: string | null; setThread: (id: string | null) => void; onBack: () => void; onMembers: () => void; onChanged: () => Promise<void>;
}) {
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [error, setError] = useState("");
  const loadDetail = useCallback(() => api<ConversationDetail>(`/api/messages/${id}`).then(setDetail).catch((loadError: Error) => setError(loadError.message)), [id]);
  useEffect(() => { void loadDetail(); }, [loadDetail]);
  const canRead = detail?.access.canRead ?? false;
  const { messages, reload } = useConversation(canRead ? id : null);
  const mentionable = useMemo(() => {
    if (!detail) return [];
    if (detail.conversation.kind === "CHANNEL" && !detail.conversation.isPrivate) return people;
    if (detail.conversation.kind === "RECORD") return people;
    return detail.members;
  }, [detail, people]);

  const remove = async (message: ChatMessage) => {
    if (!window.confirm("Delete this message?")) return;
    await api(`/api/messages/message/${message.id}`, { method: "DELETE" }).catch(() => undefined);
    void reload();
  };
  const join = async () => {
    await api(`/api/messages/${id}/members`, { method: "POST", body: JSON.stringify({ action: "join" }) });
    await loadDetail();
    await onChanged();
  };

  if (error) return <section className="conv-main"><div className="discussion-gate"><p>{error}</p></div></section>;
  if (!detail) return <section className="conv-main"><div className="discussion-gate"><p>Loading...</p></div></section>;
  const { conversation } = detail;
  const title = conversation.kind === "CHANNEL" ? `# ${conversation.name}` : conversation.name ?? "Conversation";
  const placeholder = conversation.kind === "CHANNEL" ? `Message #${conversation.name}, type @ to mention someone` : `Write a message, type @ to mention someone`;

  return (
    <>
      <section className="conv-main" aria-label={title}>
        <header className="conv-head">
          <button type="button" className="icon-button conv-back" onClick={onBack} aria-label="All conversations"><ArrowLeft /></button>
          <h1>{conversation.kind === "CHANNEL" && conversation.isPrivate ? <Lock aria-hidden="true" style={{ width: 14, marginRight: 6, verticalAlign: "-1px" }} /> : null}{title}</h1>
          {conversation.kind !== "DIRECT" && <small>{detail.memberCount} {detail.memberCount === 1 ? "member" : "members"}</small>}
          <span className="spacer" />
          {conversation.record && <button type="button" className="secondary-button" onClick={() => go(conversation.record!.module, conversation.record!.page)}>Open record</button>}
          {conversation.kind !== "DIRECT" && <button type="button" className="secondary-button" onClick={onMembers}>Members{detail.requests.length ? ` (${detail.requests.length} asking)` : ""}</button>}
        </header>
        <PrivateNote detail={detail} />
        <MessageStream messages={messages} onThread={(message) => setThread(message.id)} onDelete={remove} go={go} empty={<p className="empty-line">Nothing here yet. Say hello.</p>} />
        {detail.access.canJoin && !detail.access.isMember ? (
          <div className="composer"><div className="composer-box" style={{ flexDirection: "row", alignItems: "center" }}><span style={{ flex: 1, color: "var(--muted)" }}>You are reading #{conversation.name}. Join to get its messages in your count.</span><button type="button" className="primary-button" onClick={() => void join()}>Join channel</button></div></div>
        ) : null}
        <Composer conversationId={id} people={mentionable} placeholder={placeholder} onSent={() => { void reload(); void onChanged(); }} />
      </section>
      {thread && <ThreadPanel conversationId={id} parentId={thread} people={mentionable} go={go} onClose={() => setThread(null)} onReplied={() => void reload()} />}
    </>
  );
}

function ThreadPanel({ conversationId, parentId, people, go, onClose, onReplied }: { conversationId: string; parentId: string; people: Person[]; go: (module: string, page?: string) => void; onClose: () => void; onReplied: () => void }) {
  const { messages, reload } = useConversation(conversationId, parentId);
  const parent = messages?.[0] ?? null;
  const replies = messages?.slice(1) ?? null;
  return (
    <aside className="thread-panel open" aria-label="Thread">
      <header className="conv-head"><h1 style={{ fontSize: 15 }}>Thread</h1><span className="spacer" /><button type="button" className="icon-button" style={{ border: 0 }} onClick={onClose} aria-label="Close thread"><X /></button></header>
      {parent && <div style={{ padding: "8px 20px 0" }}><MessageStream messages={[parent]} go={go} /></div>}
      {replies && <div style={{ padding: "0 20px" }}><div className="thread-divider">{replies.length} {replies.length === 1 ? "reply" : "replies"}</div></div>}
      <MessageStream messages={replies} go={go} empty={<p className="empty-line">No replies yet.</p>} />
      <Composer conversationId={conversationId} parentId={parentId} people={people} placeholder="Reply in thread" onSent={() => { void reload(); onReplied(); }} autoFocus />
    </aside>
  );
}

function PeoplePicker({ people, chosen, setChosen, disabled }: { people: Person[]; chosen: string[]; setChosen: (ids: string[]) => void; disabled?: (person: Person) => string | null }) {
  const [filter, setFilter] = useState("");
  const shown = people.filter((person) => person.name.toLowerCase().includes(filter.toLowerCase()));
  return (
    <>
      <div className="form-grid" style={{ gridTemplateColumns: "1fr" }}><label>Find people<input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Type a name" autoFocus /></label></div>
      <ul className="pick-list">
        {shown.map((person) => {
          const reason = disabled?.(person) ?? null;
          return (
            <li key={person.id}>
              <label style={{ opacity: reason ? 0.55 : 1 }}>
                <input type="checkbox" disabled={Boolean(reason)} checked={chosen.includes(person.id)} onChange={(event) => setChosen(event.target.checked ? [...chosen, person.id] : chosen.filter((id) => id !== person.id))} />
                <Avatar name={person.name} size="sm" /><span style={{ flex: 1 }}>{person.name}</span>{reason && <small>{reason}</small>}
              </label>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function NewChannel({ people, onClose, onCreated }: { people: Person[]; onClose: () => void; onCreated: (id: string) => void }) {
  const { me } = useMe();
  const [name, setName] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState("");
  const save = async () => {
    try {
      const body = await api<{ id: string }>("/api/messages", { method: "POST", body: JSON.stringify({ kind: "CHANNEL", name, isPrivate, memberIds: chosen }) });
      onCreated(body.id);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The channel was not created.");
    }
  };
  return (
    <Dialog title="New channel" onClose={onClose}>
      <div className="form-grid" style={{ gridTemplateColumns: "1fr" }}>
        <label>Name<input value={name} onChange={(event) => setName(event.target.value)} placeholder="procurement" autoFocus /></label>
        <label className="check-option"><input type="checkbox" checked={isPrivate} onChange={(event) => setIsPrivate(event.target.checked)} />Private, only the people you add can read it</label>
      </div>
      {isPrivate && <PeoplePicker people={people.filter((person) => person.id !== me?.user.id)} chosen={chosen} setChosen={setChosen} />}
      {error && <p className="access-note" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button type="button" className="primary-button" onClick={() => void save()} disabled={!name.trim()}>Create channel</button></div>
    </Dialog>
  );
}

function NewDirect({ people, onClose, onCreated }: { people: Person[]; onClose: () => void; onCreated: (id: string) => void }) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState("");
  const save = async () => {
    try {
      const body = await api<{ id: string }>("/api/messages", { method: "POST", body: JSON.stringify({ kind: "DIRECT", memberIds: chosen }) });
      onCreated(body.id);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "The conversation was not opened.");
    }
  };
  return (
    <Dialog title="New direct message" onClose={onClose}>
      <PeoplePicker people={people} chosen={chosen} setChosen={setChosen} disabled={(person) => (chosen.length >= 8 && !chosen.includes(person.id) ? "Up to 8 people" : null)} />
      {error && <p className="access-note" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button type="button" className="primary-button" onClick={() => void save()} disabled={chosen.length === 0}>Open conversation</button></div>
    </Dialog>
  );
}

/** Members, join requests and adding people. Only people in the conversation see requests or can add. */
export function Members({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged?: () => void }) {
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const body = await api<ConversationDetail>(`/api/messages/${id}`);
    setDetail(body);
    if (body.access.isMember && (body.conversation.isPrivate || body.conversation.kind !== "CHANNEL")) {
      const list = await api<{ people: Person[] }>(`/api/messages/people?conversation=${id}`);
      setPeople(list.people);
    }
  }, [id]);
  useEffect(() => { void load().catch((loadError: Error) => setError(loadError.message)); }, [load]);
  const act = async (action: string, userIds?: string[]) => {
    try {
      setError("");
      await api(`/api/messages/${id}/members`, { method: "POST", body: JSON.stringify({ action, userIds }) });
      setAdding(false);
      setChosen([]);
      await load();
      onChanged?.();
    } catch (actError) {
      setError(actError instanceof Error ? actError.message : "That did not work.");
    }
  };
  const canAdd = detail?.access.isMember && detail.conversation.kind !== "DIRECT" && (detail.conversation.isPrivate || detail.conversation.kind === "RECORD");
  return (
    <Dialog title="Members" onClose={onClose}>
      {!detail ? <p className="empty-line">Loading...</p> : (
        <>
          {detail.requests.length > 0 && (
            <section>
              <h3 style={{ margin: "0 0 8px" }}>Asking to join</h3>
              <ul className="member-list">
                {detail.requests.map((person) => (
                  <li key={person.id}><Avatar name={person.name} size="sm" />{person.name}<span style={{ marginLeft: "auto", display: "flex", gap: 6 }}><button type="button" className="secondary-button" onClick={() => void act("decline", [person.id])}>Decline</button><button type="button" className="primary-button" onClick={() => void act("approve", [person.id])}>Let in</button></span></li>
                ))}
              </ul>
            </section>
          )}
          <ul className="member-list">{detail.members.map((person) => <li key={person.id}><Avatar name={person.name} size="sm" />{person.name}</li>)}</ul>
          {adding ? (
            <PeoplePicker people={people.filter((person) => person.member !== "ACTIVE")} chosen={chosen} setChosen={setChosen} disabled={(person) => (person.eligible === false ? "Cannot open this record" : null)} />
          ) : null}
          {error && <p className="access-note" role="alert">{error}</p>}
          <div className="form-actions">
            {detail.access.isMember && detail.conversation.kind !== "DIRECT" && <button type="button" className="secondary-button danger-button" style={{ marginRight: "auto" }} onClick={() => { if (window.confirm("Leave this conversation?")) void act("leave").then(onClose); }}>Leave</button>}
            {canAdd && !adding && <button type="button" className="secondary-button" onClick={() => setAdding(true)}>Add people</button>}
            {adding && <button type="button" className="primary-button" disabled={chosen.length === 0} onClick={() => void act("add", chosen)}>Add {chosen.length || ""}</button>}
            <button type="button" className="secondary-button" onClick={onClose}>Done</button>
          </div>
        </>
      )}
    </Dialog>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div style={{ display: "flex", alignItems: "center" }}><h2 style={{ flex: 1 }}>{title}</h2><button type="button" className="icon-button" style={{ border: 0 }} onClick={onClose} aria-label="Close"><X /></button></div>
        {children}
      </div>
    </div>
  );
}

