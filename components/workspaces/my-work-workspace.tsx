"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { requestOpen } from "@/lib/ui/intents";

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
};

const SECTIONS: { kind: WorkItem["kind"]; title: string; empty: string }[] = [
  { kind: "action", title: "Actions assigned to you", empty: "No open actions are assigned to you." },
  { kind: "approval", title: "Waiting for your approval", empty: "Nothing is waiting for your approval." },
  { kind: "issue", title: "Approved requests to issue from stores", empty: "No approved material requests are waiting to be issued." },
  { kind: "draft", title: "Your drafts and returned items", empty: "You have no drafts or returned items." },
];

const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = (value: string) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

export default function MyWorkWorkspace({ go }: { go: (module: string, page?: string) => void }) {
  const [items, setItems] = useState<WorkItem[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/my-work", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Your work could not be loaded.");
      setItems(body.items as WorkItem[]);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Your work could not be loaded.");
    }
  }, []);
  useEffect(() => void load(), [load]);

  const grouped = useMemo(() => {
    const map = new Map<WorkItem["kind"], WorkItem[]>();
    for (const item of items ?? []) map.set(item.kind, [...(map.get(item.kind) ?? []), item]);
    for (const list of map.values()) list.sort((left, right) => (left.due ?? "9999").localeCompare(right.due ?? "9999"));
    return map;
  }, [items]);

  function open(item: WorkItem) {
    if (item.recordId) requestOpen(item.page, item.recordId);
    go(item.module, item.page);
  }

  const total = items?.length ?? 0;
  return (
    <div className="module-page">
      <section className="module-hero">
        <div>
          <h1>My work</h1>
        </div>
      </section>
      {error && <p className="upload-message" role="alert">{error}</p>}
      {!items && !error && <p className="upload-message">Loading your work...</p>}
      {items && (
        <section className="metric-grid my-work-summary">
          {SECTIONS.map((section) => (
            <div className="metric-card" key={section.kind}>
              <span><small>{section.title}</small><strong>{grouped.get(section.kind)?.length ?? 0}</strong></span>
            </div>
          ))}
        </section>
      )}
      {items && total === 0 && (
        <div className="empty-state"><h3>You are all caught up</h3><p>Nothing is waiting on you right now.</p></div>
      )}
      {items && SECTIONS.filter((section) => grouped.get(section.kind)?.length).map((section) => (
        <section key={section.kind} className="my-work-section">
          <div className="module-toolbar"><div><h2>{section.title}</h2></div></div>
          <div className="record-grid">
            {(grouped.get(section.kind) ?? []).map((item) => {
              const overdue = item.due !== null && item.due < today() && section.kind !== "draft";
              return (
                <button className="record-card" key={`${item.kind}-${item.reference}-${item.title}`} onClick={() => open(item)}>
                  <span className={`badge ${overdue ? "orange" : section.kind === "approval" ? "blue" : "purple"}`}>{overdue ? "Overdue" : item.status}</span>
                  <h3>{item.title}</h3>
                  <p>{item.page}, {item.department}</p>
                  {item.due && <small>Due {fmtDate(item.due)}</small>}
                  <span className="record-id">{item.reference}</span>
                  <ArrowUpRight />
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
