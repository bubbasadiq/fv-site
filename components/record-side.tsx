"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useMe } from "@/components/me-context";
import { Avatar, Composer, MessageStream, messagesApi as api, useConversation, type ChatMessage, type Person } from "@/components/messages/conversation";
import { Members } from "@/components/messages/messages-workspace";
import { useMessages } from "@/components/messages/messages-context";

export type DiscussionTarget = { type: "PURCHASE_ORDER" | "PURCHASE_REQUEST" | "SUBCONTRACT_CLAIM" | "INCIDENT" | "PROJECT"; id: string };

/** The right-hand panel on every record: its discussion (for record types that have one) and its history. */
export default function RecordSide({ history, discussion }: { history: ReactNode; discussion?: DiscussionTarget | null }) {
  const { enabled } = useMessages();
  const hasDiscussion = Boolean(discussion && enabled);
  const [tab, setTab] = useState<"discussion" | "history">(hasDiscussion ? "discussion" : "history");
  useEffect(() => setTab(hasDiscussion ? "discussion" : "history"), [hasDiscussion, discussion?.id]);
  return (
    <aside className="record-side" aria-label="Discussion and history">
      <div className="record-side-tabs" role="tablist">
        {hasDiscussion && <button type="button" role="tab" aria-selected={tab === "discussion"} onClick={() => setTab("discussion")}>Discussion</button>}
        <button type="button" role="tab" aria-selected={tab === "history"} onClick={() => setTab("history")}>History</button>
      </div>
      <div className="record-side-body" role="tabpanel">
        {tab === "discussion" && discussion ? <RecordDiscussion key={discussion.id} target={discussion} /> : <div className="side-history">{history}</div>}
      </div>
    </aside>
  );
}

type State = {
  record: { reference: string; title: string };
  conversation: { id: string; isMember: boolean; requested: boolean; canRequest: boolean } | null;
  members?: { id: string; name: string }[];
};

function RecordDiscussion({ target }: { target: DiscussionTarget }) {
  const { me } = useMe();
  const { refresh } = useMessages();
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [showMembers, setShowMembers] = useState(false);
  const url = `/api/messages/records/${target.type}/${target.id}`;
  const load = useCallback(() => api<State>(url).then(setState).catch((loadError: Error) => setError(loadError.message)), [url]);
  useEffect(() => { void load(); }, [load]);
  const conversationId = state?.conversation?.isMember ? state.conversation.id : null;
  const { messages, reload } = useConversation(conversationId);
  useEffect(() => {
    if (!conversationId) return;
    api<{ people: Person[] }>(`/api/messages/people?conversation=${conversationId}`).then((body) => setPeople(body.people)).catch(() => undefined);
  }, [conversationId, state?.members?.length]);

  const start = async () => {
    try {
      setState(await api<State>(url, { method: "POST" }));
      void refresh();
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : "The discussion could not be started.");
    }
  };
  const ask = async () => {
    try {
      await api(`/api/messages/${state!.conversation!.id}/members`, { method: "POST", body: JSON.stringify({ action: "request" }) });
      await load();
    } catch (askError) {
      setError(askError instanceof Error ? askError.message : "Your request was not sent.");
    }
  };
  const remove = async (message: ChatMessage) => {
    if (!window.confirm("Delete this message?")) return;
    await api(`/api/messages/message/${message.id}`, { method: "DELETE" }).catch(() => undefined);
    void reload();
  };

  if (error) return <div className="discussion-gate"><p>{error}</p></div>;
  if (!state) return <div className="discussion-gate"><p>Loading...</p></div>;
  if (!state.conversation) {
    return (
      <div className="discussion-gate">
        <p>No discussion on this record yet. Starting one includes you and the person who raised it. Add others by mentioning them.</p>
        <button type="button" className="primary-button" style={{ alignSelf: "flex-start" }} onClick={() => void start()}>Start discussion</button>
      </div>
    );
  }
  const members = state.members ?? [];
  const facepile = (
    <span style={{ display: "flex", marginLeft: "auto" }} title={members.map((member) => member.name).join(", ")}>
      {members.slice(0, 4).map((member) => <Avatar key={member.id} name={member.name} size="sm" />)}
    </span>
  );
  if (!state.conversation.isMember) {
    return (
      <div className="discussion-gate">
        <p>{members.length} {members.length === 1 ? "person is" : "people are"} discussing this record. Only they can read it.</p>
        <ul className="member-list">{members.map((member) => <li key={member.id}><Avatar name={member.name} size="sm" />{member.name}</li>)}</ul>
        {state.conversation.requested ? <p>You have asked to join. Anyone in the discussion can let you in.</p> : <button type="button" className="secondary-button" style={{ alignSelf: "flex-start" }} onClick={() => void ask()}>Ask to join</button>}
      </div>
    );
  }
  return (
    <div className="discussion">
      <div className="conv-note" style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <button type="button" className="text-button" onClick={() => setShowMembers(true)}>Visible to {members.length === 1 ? "you only" : `the ${members.length} people here`}</button>
        {facepile}
      </div>
      <MessageStream messages={messages} onDelete={remove} empty={<p className="empty-line">No messages yet.</p>} />
      <Composer conversationId={state.conversation.id} people={people.filter((person) => person.id !== me?.user.id)} placeholder="Write a reply, type @ to mention someone" onSent={() => { void reload(); void load(); void refresh(); }} />
      {showMembers && <Members id={state.conversation.id} onClose={() => setShowMembers(false)} onChanged={() => void load()} />}
    </div>
  );
}
