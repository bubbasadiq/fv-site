"use client";

import { useEffect, useRef } from "react";

// Lets the shell ask a page to open its create form or a specific record
// after navigating to it. Pages are keyed by their navigation page name.
type Intent = { page: string; kind: "create" } | { page: string; kind: "open"; id: string };

let pending: Intent | null = null;
const EVENT = "fv:intent";

export function requestCreate(page: string) {
  pending = { page, kind: "create" };
  window.dispatchEvent(new Event(EVENT));
}

export function requestOpen(page: string, id: string) {
  pending = { page, kind: "open", id };
  window.dispatchEvent(new Event(EVENT));
}

/**
 * Runs the handler for a pending intent on this page once the page is ready
 * (for example after its permissions have loaded).
 */
export function usePageIntent(
  page: string,
  ready: boolean,
  handlers: { create?: () => void; open?: (id: string) => void },
) {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const run = () => {
      if (!ready || !pending || pending.page !== page) return;
      const intent = pending;
      if (intent.kind === "create" && latest.current.create) {
        pending = null;
        latest.current.create();
      } else if (intent.kind === "open" && latest.current.open) {
        pending = null;
        latest.current.open(intent.id);
      }
    };
    run();
    window.addEventListener(EVENT, run);
    return () => window.removeEventListener(EVENT, run);
  }, [page, ready]);
}
