"use client";

import { humanSentence } from "@/lib/ui/format";

/** One consistent, readable history panel for every record. */

export type HistoryEvent = {
  id: string;
  action: string;
  actorLabel?: string | null;
  summary?: string | null;
  createdAt: string;
  changes?: unknown;
};

const NOTE_KEYS = ["note", "decisionNote", "reason", "varianceReason", "correctionReason", "comment"];
const SKIP_KEYS = new Set(["id", "registerKey", "version", "attachmentId", "storageKey", "groupId", "requestKey", "sizeBytes", "contentType", "departmentId", "createdByUserId", "supplierId", "requisitionId", "purchaseOrderId", "itemId", "locationId"]);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export function humanAction(action: string): string {
  const text = action.replaceAll("_", " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function label(key: string): string {
  const text = key.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function value(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return "none";
  if (typeof raw === "boolean") return raw ? "Yes" : "No";
  if (typeof raw === "number") return raw.toLocaleString("en-NG");
  if (typeof raw === "string") {
    if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) return new Date(raw).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
    if (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$|^[A-Z]{3,}$/.test(raw) && !/^[A-Z]{3}$/.test(raw)) return humanAction(raw);
    if (/^[0-9a-f-]{36}$/i.test(raw)) return null;
    return raw.length > 140 ? `${raw.slice(0, 140)}...` : raw;
  }
  if (Array.isArray(raw)) return raw.length ? `${raw.length} item${raw.length === 1 ? "" : "s"}` : "none";
  return null;
}

/** Turns an audit event's change record into short readable lines. */
export function describeChanges(changes: unknown): { lines: string[]; note: string | null } {
  if (!isObject(changes)) return { lines: [], note: null };
  let note: string | null = null;
  for (const key of NOTE_KEYS) if (typeof changes[key] === "string" && changes[key]) { note = changes[key] as string; break; }
  const lines: string[] = [];
  const flatten = (record: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      if (key === "data" && isObject(entry)) Object.assign(out, entry);
      else out[key] = entry;
    }
    return out;
  };

  if (isObject(changes.before) && isObject(changes.after)) {
    const before = flatten(changes.before);
    const after = flatten(changes.after);
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (SKIP_KEYS.has(key) || JSON.stringify(before[key]) === JSON.stringify(after[key])) continue;
      const from = value(before[key]);
      const to = value(after[key]);
      if (from !== null && to !== null) lines.push(`${label(key)}: ${from} to ${to}`);
    }
  } else if (isObject(changes.values)) {
    for (const [key, change] of Object.entries(changes.values)) {
      if (!isObject(change) || SKIP_KEYS.has(key)) continue;
      const from = value("before" in change ? change.before : change.from);
      const to = value("after" in change ? change.after : change.to);
      if (from !== null && to !== null) lines.push(`${label(key)}: ${from} to ${to}`);
    }
  } else if (typeof changes.from === "string" && typeof changes.to === "string") {
    lines.push(`Status: ${humanAction(changes.from)} to ${humanAction(changes.to)}`);
  } else if (typeof changes.fromStatus === "string" && typeof changes.toStatus === "string") {
    lines.push(`Status: ${humanAction(changes.fromStatus)} to ${humanAction(changes.toStatus)}`);
  } else if (typeof changes.status === "string" && typeof changes.previousStatus === "string") {
    lines.push(`Status: ${humanAction(changes.previousStatus)} to ${humanAction(changes.status)}`);
  }
  return { lines: lines.slice(0, 8), note };
}

const when = (value: string) =>
  new Date(value).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default function HistoryList({ events, heading = "History" }: { events: HistoryEvent[]; heading?: string }) {
  // Downloads stay in the audit trail but are left out of the record's history panel.
  const visible = events.filter((event) => !event.action.startsWith("DOWNLOAD"));
  return (
    <div className="workflow-panel history-panel">
      <h3>{heading}</h3>
      {visible.length === 0 ? (
        <p className="history-empty">Nothing recorded yet.</p>
      ) : (
        <ol className="history-list">
          {visible.map((event) => {
            const { lines, note } = describeChanges(event.changes);
            return (
              <li key={event.id}>
                <strong>{event.summary ? humanSentence(event.summary) : humanAction(event.action)}</strong>
                <small>{event.actorLabel || "Former user"}, {when(event.createdAt)}</small>
                {lines.length > 0 && <ul className="history-changes">{lines.map((line) => <li key={line}>{line}</li>)}</ul>}
                {note && <p className="history-note">Note: {note}</p>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
