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
      if (event.key === "/" && !typing) {
        event.preventDefault();
        input.current?.focus();
      }
    };
    const onClick = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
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

  function choose(hit: Hit) {
    setOpen(false);
    setQuery("");
    input.current?.blur();
    requestOpen(hit.page, hit.id);
    go(hit.module, hit.page);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setOpen(false);
      input.current?.blur();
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

  const showPanel = open && query.trim().length >= 2;
  return (
    <div className="global-search" ref={box}>
      <label className="search-box">
        <Search aria-hidden="true" />
        <input
          ref={input}
          value={query}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="Search records"
          aria-label="Search records"
          role="combobox"
          aria-expanded={showPanel}
          aria-controls="global-search-results"
          autoComplete="off"
        />
        <kbd>/</kbd>
      </label>
      {showPanel && (
        <div className="search-panel" id="global-search-results" role="listbox">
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
  );
}
