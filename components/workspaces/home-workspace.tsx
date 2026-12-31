"use client";

import { useEffect, useMemo, useState } from "react";
import { useMe } from "@/components/me-context";
import { requestConversation, useMessages } from "@/components/messages/messages-context";
import QuickCreate from "@/components/quick-create";
import { requestOpen } from "@/lib/ui/intents";
import { statusTone } from "@/lib/ui/status";

type WorkItem = {
  kind: "action" | "approval" | "issue" | "draft";
  module: string;
  page: string;
  reference: string;
  title: string;
  status: string;
  department: string;
  due: string | null;
  recordId: string | null;
  since?: string | null;
  amount?: string | null;
  currency?: string | null;
};
type HomeFigures = {
  committed: { amount: number; parts: string[] } | null;
  requests: Record<string, number> | null;
  lowStock: { count: number; names: string[] } | null;
};
type FeedItem = { id: string; conversationId: string; parentId: string | null; where: string; kind: "mention" | "reply"; author: string; body: string; createdAt: string };

const DAY = 86_400_000;
const today = () => new Date().toISOString().slice(0, 10);
const daysSince = (iso?: string | null) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / DAY)) : null);
const waitingLabel = (days: number | null) => (days === null ? "" : days === 0 ? "Today" : days === 1 ? "1 day" : `${days} days`);
const naira = (value: number) => `₦${Math.round(value).toLocaleString("en-NG")}`;
function shortNaira(value: number) {
  if (value >= 1_000_000_000) return `₦${(value / 1_000_000_000).toFixed(1)}bn`;
  if (value >= 1_000_000) return `₦${(value / 1_000_000).toFixed(1)}m`;
  if (value >= 1_000) return `₦${Math.round(value / 1_000)}k`;
  return naira(value);
}
function ago(iso: string) {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "Yesterday" : `${days} days ago`;
}
const initials = (name: string) => name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
const avatarTone = (name: string) => `t${[...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 5}`;

const REQUEST_ORDER: [string, string, string][] = [
  ["DRAFT", "Draft", "grey"], ["SUBMITTED", "Submitted", "blue"], ["APPROVED", "Approved", "green"],
  ["ORDERED", "Ordered", "green"], ["RECEIVED", "Received", "green"], ["REJECTED", "Rejected", "red"],
];
const DOT: Record<string, string> = { grey: "#9aa0aa", blue: "#3d62e0", green: "#2e9e5f", amber: "#d99a1e", red: "#d9473a" };
const SHADE: Record<string, string> = { ORDERED: "#1f7a49", RECEIVED: "#17603a" };

export default function HomeWorkspace({ userName, go }: { userName: string; go: (module: string, page?: string) => void }) {
  const { me } = useMe();
  const messages = useMessages();
  const [work, setWork] = useState<WorkItem[] | null>(null);
  const [figures, setFigures] = useState<HomeFigures | null>(null);
  const [feed, setFeed] = useState<FeedItem[] | null>(null);
  const [error, setError] = useState("");

  const [tick, setTick] = useState(0);
  // Keeps the home screen current while it is open: every two minutes and whenever the window regains focus.
  useEffect(() => {
    const again = () => document.visibilityState === "visible" && setTick((value) => value + 1);
    const timer = window.setInterval(again, 120000);
    window.addEventListener("focus", again);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", again);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/my-work", { cache: "no-store" }).then((response) => (response.ok ? response.json() : Promise.reject(new Error()))),
      fetch("/api/home", { cache: "no-store" }).then((response) => (response.ok ? response.json() : Promise.reject(new Error()))),
    ])
      .then(([workBody, homeBody]) => {
        if (cancelled) return;
        setWork(workBody.items);
        setFigures(homeBody);
      })
      .catch(() => !cancelled && setError("Your home screen could not be loaded. Refresh to try again."));
    return () => {
      cancelled = true;
    };
  }, [tick]);

  useEffect(() => {
    if (!messages.enabled) return;
    let cancelled = false;
    fetch("/api/messages/mentions", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => !cancelled && body && setFeed(body.items))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [messages.enabled, messages.unread]);

  const decisions = useMemo(() => (work ?? []).filter((item) => item.kind === "approval").sort((a, b) => (a.since ?? "").localeCompare(b.since ?? "")), [work]);
  const overdue = useMemo(() => (work ?? []).filter((item) => item.due && item.due < today()), [work]);
  const oldest = decisions.length ? daysSince(decisions[0].since) : null;
  const breakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of decisions) counts.set(item.page, (counts.get(item.page) ?? 0) + 1);
    const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    const named = sorted.slice(0, 2).map(([page, count]) => `${count} ${page.toLowerCase().replace(/s$/, count === 1 ? "" : "s")}`);
    const rest = sorted.slice(2).reduce((sum, [, count]) => sum + count, 0);
    return rest ? `${named.join(", ")} and ${rest} more` : named.join(" and ");
  }, [decisions]);

  const open = (item: WorkItem) => {
    if (item.recordId) requestOpen(item.page, item.recordId);
    go(item.module, item.page);
  };

  const firstName = userName.split(/\s+/)[0];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const date = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const requestTotal = figures?.requests ? Object.values(figures.requests).reduce((sum, value) => sum + value, 0) : 0;

  return (
    <div className="page-content">
      <div className="page-head">
        <h1>{greeting}, {firstName}</h1>
        <div className="page-head-actions">
          <span className="page-date">{date}</span>
          <QuickCreate go={go} />
        </div>
      </div>
      {error && <p className="access-note" role="alert">{error}</p>}

      <section className="metric-grid" aria-label="Today">
        <button type="button" className="metric-card blue" onClick={() => go("My Work", "My Work")}>
          <small>Waiting for your decision</small>
          <strong>{work ? decisions.length : "..."}</strong>
          <em>{work ? (decisions.length ? breakdown : "Nothing waiting") : " "}</em>
        </button>
        <button type="button" className={`metric-card ${overdue.length ? "red" : ""}`} onClick={() => go("My Work", "My Work")}>
          <small>Overdue</small>
          <strong>{work ? overdue.length : "..."}</strong>
          <em>{work ? (decisions.length && oldest ? `Oldest decision has waited ${waitingLabel(oldest)}` : overdue.length ? "Past their due date" : "Nothing past its date") : " "}</em>
        </button>
        {figures?.committed && (
          <button type="button" className="metric-card" onClick={() => go("Procurement", "Purchase Orders")}>
            <small>Committed this month</small>
            <strong>{shortNaira(figures.committed.amount)}</strong>
            <em>{figures.committed.parts.join(" and ").replace(/^./, (char) => char.toUpperCase())}</em>
          </button>
        )}
        {figures?.lowStock && (
          <button type="button" className={`metric-card ${figures.lowStock.count ? "amber" : ""}`} onClick={() => go("Inventory & Stores", "Stock Overview")}>
            <small>Stock below reorder level</small>
            <strong>{figures.lowStock.count}</strong>
            <em>{figures.lowStock.count ? figures.lowStock.names.join(", ") : "All items above reorder level"}</em>
          </button>
        )}
      </section>

      <div className="home-grid">
        <div>
          <section className="card" aria-labelledby="decisions-heading">
            <div className="card-head">
              <h2 id="decisions-heading">Waiting for your decision</h2>
              <button type="button" onClick={() => go("My Work", "My Work")}>Open My work</button>
            </div>
            {!work ? (
              <div className="card-body"><p className="empty-line">Loading...</p></div>
            ) : decisions.length === 0 ? (
              <div className="card-body"><p className="empty-line">Nothing is waiting for you.</p></div>
            ) : (
              <div className="table-wrap stack-on-phone">
                <table className="data-table clickable">
                  <thead>
                    <tr>
                      <th scope="col" style={{ width: "38%" }}>Item</th>
                      <th scope="col">Department</th>
                      <th scope="col" className="num">Amount</th>
                      <th scope="col">Waiting</th>
                      <th scope="col" style={{ width: "18%" }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {decisions.slice(0, 8).map((item) => {
                      const days = daysSince(item.since);
                      return (
                        <tr key={`${item.page}-${item.reference}`} onClick={() => open(item)} onKeyDown={(event) => event.key === "Enter" && open(item)} tabIndex={0}>
                          <th scope="row"><span className="primary-cell"><strong>{item.title}</strong><small>{item.page.replace(/s$/, "")} {item.reference}</small></span></th>
                          <td>{item.department}</td>
                          <td className="num">{item.amount ? naira(Number(item.amount)) : <span className="muted">None</span>}</td>
                          <td className={days !== null && days >= 3 ? "late" : ""}>{waitingLabel(days)}</td>
                          <td><span className={`chip block ${statusTone(item.status)}`}>{item.status === "Submitted" ? "Needs approval" : item.status}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {decisions.length > 8 && (
                  <p className="card-foot">The 8 that have waited longest, of {decisions.length}. <button type="button" className="text-button" onClick={() => go("My Work", "My Work")}>See all in My work</button></p>
                )}
              </div>
            )}
          </section>
        </div>
        <div>
          {figures?.requests && (
            <section className="card" aria-labelledby="requests-heading">
              <div className="card-head">
                <h2 id="requests-heading">Purchase requests this month</h2>
                <button type="button" onClick={() => go("Procurement", "Purchase Requests")}>Open</button>
              </div>
              <div className="card-body">
                {requestTotal === 0 ? <p className="empty-line">No purchase requests raised this month.</p> : (
                  <>
                    <div className="stack-bar" role="img" aria-label={REQUEST_ORDER.filter(([code]) => figures.requests![code]).map(([code, label]) => `${label} ${figures.requests![code]}`).join(", ")}>
                      {REQUEST_ORDER.filter(([code]) => figures.requests![code]).map(([code, , tone]) => (
                        <span key={code} style={{ width: `${(figures.requests![code] / requestTotal) * 100}%`, background: SHADE[code] ?? DOT[tone] }} />
                      ))}
                    </div>
                    <ul className="stack-legend">
                      {REQUEST_ORDER.filter(([code]) => figures.requests![code]).map(([code, label, tone]) => (
                        <li key={code}><span className="tone-dot" style={{ background: SHADE[code] ?? DOT[tone] }} />{label}<b>{figures.requests![code]}</b></li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </section>
          )}
          {messages.enabled && (
            <section className="card" aria-labelledby="mentions-heading">
              <div className="card-head">
                <h2 id="mentions-heading">Mentions and replies</h2>
                <button type="button" onClick={() => go("Messages", "Messages")}>Messages</button>
              </div>
              <div className="card-body">
                {!feed ? <p className="empty-line">Loading...</p> : feed.length === 0 ? <p className="empty-line">No mentions or replies yet.</p> : (
                  <ul className="feed">
                    {feed.slice(0, 5).map((item) => (
                      <li key={item.id}>
                        <span className={`avatar md ${avatarTone(item.author)}`} aria-hidden="true">{initials(item.author)}</span>
                        <button type="button" onClick={() => { requestConversation(item.conversationId, item.parentId); go("Messages", "Messages"); }}>
                          <span><strong>{item.author}</strong> {item.kind === "reply" ? "replied in" : "in"} {item.where}</span>
                          <span>{item.body}</span>
                          <small>{ago(item.createdAt)}</small>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}
          {!figures?.requests && !messages.enabled && me && (
            <section className="card"><div className="card-body"><p className="empty-line">Open a module from the sidebar to get started.</p></div></section>
          )}
        </div>
      </div>
    </div>
  );
}
