"use client";

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { requestOpen } from "@/lib/ui/intents";

type Hit = { module: string; page: string; id: string; reference: string; title: string; status: string };

/** Top-bar search across every record the user can open. */
export default function GlobalSearch({ go }: { go: (module: string, page?: string) => void }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  // "/" focuses search from anywhere outside a text field.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
      if ((event.key === "/" && !typing) || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k")) {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) {
      setHits([]);
      setState("idle");
      return;
    }
    setState("loading");
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(text)}`, { cache: "no-store", signal: controller.signal });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error);
        setHits(body.results as Hit[]);
        setActive(0);
        setState("done");
      } catch (error) {
        if ((error as Error).name !== "AbortError") setState("error");
      }
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    if (open) window.setTimeout(() => input.current?.focus(), 0);
  }, [open]);

  function choose(hit: Hit) {
    setOpen(false);
    setQuery("");
    requestOpen(hit.page, hit.id);
    go(hit.module, hit.page);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setOpen(false);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(index + 1, hits.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter" && hits[active]) {
      event.preventDefault();
      choose(hits[active]);
    }
  }

  const typed = query.trim().length >= 2;
  return (
    <>
      <button type="button" className="search-trigger" onClick={() => setOpen(true)} aria-label="Search records" title="Search records (Ctrl K)">
        <Search aria-hidden="true" />
        <span>Search</span>
        <kbd>Ctrl K</kbd>
      </button>
      {open && (
        <div className="palette-backdrop" ref={box} onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
          <div className="palette" role="dialog" aria-modal="true" aria-label="Search records">
            <label className="palette-input">
              <Search aria-hidden="true" />
              <input
                ref={input}
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={onKeyDown}
                placeholder="Search orders, requests, suppliers, people, projects"
                aria-label="Search records"
                role="combobox"
                aria-expanded={typed}
                aria-controls="global-search-results"
                autoComplete="off"
              />
            </label>
            {typed && (
              <div className="palette-results" id="global-search-results" role="listbox">
                {state === "loading" && hits.length === 0 && <p className="search-note">Searching...</p>}
                {state === "error" && <p className="search-note">Search is not working right now. Try again.</p>}
                {state === "done" && hits.length === 0 && <p className="search-note">No records match "{query.trim()}".</p>}
                {hits.map((hit, index) => (
                  <button
                    key={`${hit.page}-${hit.id}`}
                    type="button"
                    role="option"
                    aria-selected={index === active}
                    className={index === active ? "search-hit active" : "search-hit"}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(hit)}
                  >
                    <strong>{hit.title}</strong>
                    <small>{hit.reference}, {hit.page}, {hit.status}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
