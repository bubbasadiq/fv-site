"use client";

import { useEffect, useState } from "react";
import { formatMoney } from "@/lib/ui/format";

type Entry = { id: string; status: string; data: Record<string, unknown> };

const average = (values: number[]) => (values.length ? (values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(1) : null);

/** Ratings and certified claims for one subcontractor, from records the viewer can see. */
export default function SubcontractorSummary({ subcontractorId }: { subcontractorId: string }) {
  const [ratings, setRatings] = useState<Entry[] | null>(null);
  const [claims, setClaims] = useState<Entry[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async (key: string) => {
      const response = await fetch(`/api/registers/${key}`, { cache: "no-store" });
      if (!response.ok) return [];
      const body = await response.json();
      return (body.entries as Entry[]).filter((entry) => entry.data.subcontractor === subcontractorId);
    };
    void Promise.all([load("subcontract.ratings"), load("subcontract.claims")]).then(([ratingRows, claimRows]) => {
      if (cancelled) return;
      setRatings(ratingRows.filter((entry) => entry.status === "FINAL"));
      setClaims(claimRows);
    });
    return () => { cancelled = true; };
  }, [subcontractorId]);

  if (!ratings || !claims) return null;
  const score = (key: string) => average(ratings.map((entry) => Number(entry.data[key])).filter((value) => value > 0));
  const again = ratings.filter((entry) => entry.data.useAgain === "YES").length;
  const certified = claims.filter((entry) => entry.status === "CERTIFIED");
  const byCurrency = new Map<string, number>();
  for (const entry of certified) {
    const currency = typeof entry.data.currency === "string" ? entry.data.currency : "NGN";
    byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + Number(entry.data.amountCertified ?? 0));
  }
  const waiting = claims.filter((entry) => entry.status === "SUBMITTED").length;

  return (
    <div className="workflow-panel">
      <h3>Performance and payments</h3>
      <div className="detail-columns">
        <div><span>Jobs rated</span><strong>{ratings.length || "None yet"}</strong></div>
        <div><span>Quality, safety, timeliness</span><strong>{ratings.length ? `${score("quality")}, ${score("safety")}, ${score("timeliness")} out of 5` : "Not rated"}</strong></div>
        <div><span>Would use again</span><strong>{ratings.length ? `${again} of ${ratings.length} jobs` : "Not rated"}</strong></div>
        <div><span>Certified to date</span><strong>{certified.length ? [...byCurrency.entries()].map(([currency, total]) => formatMoney(total, currency)).join(", ") : "Nothing certified"}</strong></div>
        <div><span>Claims waiting for certification</span><strong>{waiting}</strong></div>
      </div>
    </div>
  );
}
