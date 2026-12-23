"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useMe } from "@/components/me-context";
import { requestCreate } from "@/lib/ui/intents";

const MODULE_ORDER = [
  "Operations", "Business Development", "Projects & Construction", "Procurement", "Finance & Approvals",
  "Inventory & Stores", "HR", "Logistics & Assets", "Security", "HSE & Incidents", "Documents & Forms",
];
const rank = (module: string) => {
  const index = MODULE_ORDER.indexOf(module);
  return index === -1 ? MODULE_ORDER.length : index;
};

/** Top-bar menu that opens the create form for any record the user may create. */
export default function QuickCreate({ go }: { go: (module: string, page?: string) => void }) {
  const { me } = useMe();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const groups = useMemo(() => {
    const map = new Map<string, { page: string; label: string; module: string }[]>();
    for (const kind of me?.creatable ?? []) {
      if (!kind.allowed) continue;
      map.set(kind.module, [...(map.get(kind.module) ?? []), kind]);
    }
    return [...map.entries()].sort(([left], [right]) => rank(left) - rank(right));
  }, [me]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  if (!me) return null;
  const reason = me.departments.length === 0
    ? "You are not in a department yet. Ask an administrator to add you to one."
    : "Your role does not create records.";

  return (
    <div className="quick-create" ref={ref}>
      <button
        type="button"
        className="primary-button quick-create-button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={groups.length === 0}
        title={groups.length === 0 ? reason : "Create a record"}
        onClick={() => setOpen((value) => !value)}
      >
        <Plus /> <span>New</span>
      </button>
      {open && (
        <div className="quick-create-menu" role="menu">
          {groups.map(([module, kinds]) => (
            <div key={module} className="quick-create-group">
              <p>{module}</p>
              {kinds.map((kind) => (
                <button
                  key={kind.page}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    requestCreate(kind.page);
                    go(kind.module, kind.page);
                  }}
                >
                  {kind.label}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
