"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  BarChart3,
  BriefcaseBusiness,
  Box,
  CircleDollarSign,
  FileText,
  FolderKanban,
  ShieldCheck,
  Truck,
  Users,
} from "lucide-react";

type DashboardCard = {
  key: string;
  label: string;
  total: number;
  attention: number;
  statuses: Record<string, number>;
  supportingTotal?: number;
  supportingLabel?: string;
};

type DashboardResponse = {
  cards: DashboardCard[];
};

type Destination = [module: string, page: string];

const DESTINATIONS: Record<string, Destination> = {
  records: ["Operations", "Operational Records"],
  "business-leads": ["Business Development", "Leads and Contacts"],
  projects: ["Projects & Construction", "Projects"],
  procurement: ["Procurement", "Purchase Requests"],
  finance: ["Finance & Approvals", "Payment Requests"],
  fleet: ["Logistics & Assets", "Vehicle Maintenance"],
  hr: ["HR", "Leave Requests"],
  hse: ["HSE & Incidents", "Incidents and Hazards"],
  documents: ["Logistics & Assets", "Vehicles"],
};

const MODULE_KEYS: Record<string, readonly string[]> = {
  Operations: ["records"],
  "Business Development": ["business-leads"],
  "Projects & Construction": ["projects"],
  Procurement: ["procurement"],
  "Finance & Approvals": ["finance"],
  "Inventory & Stores": [],
  HR: ["hr"],
  "Logistics & Assets": ["fleet", "documents"],
  "HSE & Incidents": ["hse"],
  "Documents & Forms": [],
};

const CARD_ICONS: Record<string, typeof BarChart3> = {
  records: BarChart3,
  "business-leads": BriefcaseBusiness,
  projects: FolderKanban,
  procurement: BriefcaseBusiness,
  finance: CircleDollarSign,
  fleet: Truck,
  hr: Users,
  hse: ShieldCheck,
  documents: FileText,
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDashboardResponse(value: unknown): DashboardResponse {
  if (!isObject(value) || !Array.isArray(value.cards)) {
    throw new Error("The dashboard response was invalid.");
  }
  const cards: DashboardCard[] = [];
  for (const card of value.cards) {
    if (
      !isObject(card) ||
      typeof card.key !== "string" ||
      typeof card.label !== "string" ||
      typeof card.total !== "number" ||
      typeof card.attention !== "number" ||
      !isObject(card.statuses) ||
      Object.values(card.statuses).some(
        (count) => typeof count !== "number",
      ) ||
      (card.supportingTotal !== undefined &&
        typeof card.supportingTotal !== "number") ||
      (card.supportingLabel !== undefined &&
        typeof card.supportingLabel !== "string")
    ) {
      throw new Error("The dashboard response was invalid.");
    }
    const statuses: Record<string, number> = {};
    for (const [status, count] of Object.entries(card.statuses)) {
      if (typeof count !== "number") {
        throw new Error("The dashboard response was invalid.");
      }
      statuses[status] = count;
    }
    cards.push({
      key: card.key,
      label: card.label,
      total: card.total,
      attention: card.attention,
      statuses,
      ...(card.supportingTotal !== undefined
        ? { supportingTotal: card.supportingTotal }
        : {}),
      ...(card.supportingLabel !== undefined
        ? { supportingLabel: card.supportingLabel }
        : {}),
    });
  }
  return { cards };
}

function displayStatus(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
}

export default function DashboardWorkspace({
  moduleLabel,
  navigate,
}: {
  moduleLabel?: string;
  navigate: (module: string, page?: string) => void;
}) {
  const [cards, setCards] = useState<DashboardCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/dashboard", { cache: "no-store" });
        const result: unknown = await response.json();
        if (!response.ok) {
          throw new Error(
            isObject(result) && typeof result.error === "string"
              ? result.error
              : "Dashboard data could not be loaded.",
          );
        }
        const parsed = parseDashboardResponse(result);
        if (!cancelled) setCards(parsed.cards);
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Dashboard data could not be loaded.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const shownCards = useMemo(() => {
    if (!moduleLabel) return cards;
    const allowedKeys = MODULE_KEYS[moduleLabel] ?? [];
    return cards.filter((card) => allowedKeys.includes(card.key));
  }, [cards, moduleLabel]);

  const hasReportingSurface =
    !moduleLabel || (MODULE_KEYS[moduleLabel]?.length ?? 0) > 0;

  return (
    <section className="dashboard-report" aria-label="Management reporting">
      <div className="module-toolbar">
        <div>
          <p className="eyebrow">
            {moduleLabel ? `${moduleLabel} / Dashboard` : "Management reporting"}
          </p>
          <h2>{moduleLabel ? `${moduleLabel} snapshot` : "Live operational snapshot"}</h2>
          <p>Counts include only records in your role-authorized department scope.</p>
        </div>
      </div>

      {error && (
        <p className="upload-message" role="alert">
          {error}
        </p>
      )}
      {loading ? (
        <p className="upload-message" role="status">
          Loading authorized reporting data...
        </p>
      ) : !hasReportingSurface ? (
        <div className="empty-state">
          <Box />
          <h3>Reporting is not available for this area yet</h3>
          <p>
            No sample figures are shown. Reporting for this area is still being
            implemented.
          </p>
        </div>
      ) : shownCards.length > 0 ? (
        <div className="dashboard-metrics">
          {shownCards.map((card) => {
            const Icon = CARD_ICONS[card.key] ?? BarChart3;
            const destination = DESTINATIONS[card.key];
            return (
              <article className="dashboard-metric" key={card.key}>
                <div className="dashboard-metric-top">
                  <Icon aria-hidden="true" />
                  <span>{card.label}</span>
                </div>
                <strong className="dashboard-metric-total">{card.total}</strong>
                <p>
                  {card.attention}{" "}
                  {card.key === "documents"
                    ? "expiring in 30 days"
                    : "items needing attention"}
                </p>
                {card.supportingTotal !== undefined &&
                  card.supportingLabel && (
                    <small>
                      {card.supportingTotal} {card.supportingLabel.toLowerCase()}
                    </small>
                  )}
                {Object.keys(card.statuses).length > 0 && (
                  <ul className="dashboard-statuses">
                    {Object.entries(card.statuses)
                      .sort(([left], [right]) => left.localeCompare(right))
                      .slice(0, 4)
                      .map(([status, count]) => (
                        <li key={status}>
                          <span>{displayStatus(status)}</span>
                          <strong>{count}</strong>
                        </li>
                      ))}
                  </ul>
                )}
                {destination && (
                  <button
                    className="dashboard-link"
                    type="button"
                    onClick={() =>
                      navigate(destination[0], destination[1])
                    }
                  >
                    Open records <ArrowUpRight aria-hidden="true" />
                  </button>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <div className="empty-state">
          <h3>No reporting data is available in this scope</h3>
          <p>
            Your account has no permitted records in this area, or the area has
            not yet been implemented as a database-backed workflow.
          </p>
        </div>
      )}
    </section>
  );
}
