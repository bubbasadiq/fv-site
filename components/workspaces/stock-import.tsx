"use client";

import { useMemo, useState } from "react";
import { Check, Download, FileUp, Trash2, X } from "lucide-react";

type Field = "code" | "name" | "unit" | "category" | "quantity" | "reorderLevel" | "unitCost";
type Store = { id: string; code: string; name: string; departmentId: string };
type PreviewRow = {
  row: number;
  input: Partial<Record<Field, string>>;
  code: string;
  name: string;
  unit: string;
  category: string;
  quantity: number | null;
  itemId: string | null;
  onHand: number;
  change: number;
  updates: string[];
  status: "ready" | "warning" | "error" | "skip";
  issues: string[];
};
type Summary = { rows: number; newItems: number; changes: number; unchanged: number; warnings: number; errors: number; skipped: number };
type Preview = { fileName: string; columns?: { heading: string; field: string | null }[]; rows: PreviewRow[]; summary: Summary };

const FIELD_LABELS: Record<Field, string> = {
  code: "Item code", name: "Item name", unit: "Unit", category: "Category", quantity: "Quantity", reorderLevel: "Reorder level", unitCost: "Unit cost",
};
const NUMBER = new Intl.NumberFormat("en-GB");
const signed = (value: number) => (value > 0 ? `+${NUMBER.format(value)}` : NUMBER.format(value));

async function readJson(response: Response) {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Something went wrong. Try again.");
  return body;
}

export default function StockImport({ stores, onCancel, onDone }: {
  stores: Store[];
  onCancel: () => void;
  onDone: (message: string) => Promise<void>;
}) {
  const [storeId, setStoreId] = useState(stores[0]?.id ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [edits, setEdits] = useState<Record<number, Partial<Record<Field, string>>>>({});
  const [removed, setRemoved] = useState<Set<number>>(new Set());

  const store = stores.find((entry) => entry.id === storeId);
  const rows = useMemo(() => (preview?.rows ?? []).filter((row) => !removed.has(row.row)), [preview, removed]);
  const dirty = Object.keys(edits).length > 0;
  const errors = rows.filter((row) => row.status === "error").length;
  const toApply = rows.filter((row) => row.status !== "skip" && row.status !== "error");
  const changing = toApply.filter((row) => row.change !== 0 || !row.itemId || row.updates.length).length;
  const shown = problemsOnly ? rows.filter((row) => row.status === "error" || row.status === "warning") : rows;

  const submittedRows = () => rows.map((row) => ({ row: row.row, ...row.input, ...(edits[row.row] ?? {}) }));

  async function check(event?: React.FormEvent) {
    event?.preventDefault();
    if (!file || !storeId) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("locationId", storeId);
      form.set("file", file);
      const body = await readJson(await fetch("/api/inventory/import/preview", { method: "POST", body: form }));
      setPreview({ fileName: body.fileName, columns: body.columns, rows: body.rows, summary: body.summary });
      setEdits({});
      setRemoved(new Set());
      setProblemsOnly(body.summary.errors > 0);
    } catch (checkError) {
      setError(checkError instanceof Error ? checkError.message : "The sheet could not be checked.");
    } finally {
      setBusy(false);
    }
  }

  async function recheck() {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      const body = await readJson(await fetch("/api/inventory/import/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locationId: storeId, rows: submittedRows() }),
      }));
      setPreview({ ...preview, rows: body.rows, summary: body.summary });
      setEdits({});
      setRemoved(new Set());
    } catch (checkError) {
      setError(checkError instanceof Error ? checkError.message : "The rows could not be checked.");
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      const body = await readJson(await fetch("/api/inventory/import/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locationId: storeId, fileName: preview.fileName, rows: submittedRows() }),
      }));
      const parts = [
        body.created ? `${body.created} new item${body.created === 1 ? "" : "s"}` : "",
        body.adjusted ? `${body.adjusted} stock change${body.adjusted === 1 ? "" : "s"}` : "",
        body.updated ? `${body.updated} item${body.updated === 1 ? "" : "s"} updated` : "",
      ].filter(Boolean);
      await onDone(parts.length ? `Imported into ${store?.name}: ${parts.join(", ")}${body.reference ? `, ${body.reference}` : ""}.` : "The store already matches the sheet. Nothing changed.");
    } catch (applyError) {
      setError(applyError instanceof Error ? applyError.message : "The import could not be applied.");
    } finally {
      setBusy(false);
    }
  }

  const edit = (row: number, field: Field, value: string) => setEdits((current) => ({ ...current, [row]: { ...current[row], [field]: value } }));
  const value = (row: PreviewRow, field: Field) => edits[row.row]?.[field] ?? row.input[field] ?? "";

  return (
    <section className="workflow-panel stock-import">
      <div className="workflow-head">
        <h2>Import stock from Excel</h2>
        <button className="icon-button" onClick={onCancel} aria-label="Close import"><X /></button>
      </div>

      {!preview ? (
        <form className="import-start" onSubmit={check}>
          <ol className="import-steps">
            <li>
              <strong>Choose the store</strong>
              <select value={storeId} onChange={(event) => setStoreId(event.target.value)}>
                {stores.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} ({entry.code})</option>)}
              </select>
            </li>
            <li>
              <strong>Download its stock sheet, or use your own</strong>
              <a className="secondary-button import-download" href={storeId ? `/api/inventory/import/template?locationId=${storeId}` : undefined}>
                <Download /> Download stock sheet
              </a>
              <small>The sheet lists every item with what the system holds in this store. Enter what is physically on the shelf and add new items at the bottom. Your own sheet also works if it has a column for the item and one for the quantity.</small>
            </li>
            <li>
              <strong>Upload the filled sheet</strong>
              <input type="file" accept=".xlsx,.csv" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
              <small>Excel (.xlsx) or CSV, up to 5 MB and 2,000 rows.</small>
            </li>
          </ol>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" className="secondary-button" onClick={onCancel}>Cancel</button>
            <button className="primary-button" disabled={!file || !storeId || busy}><FileUp /> {busy ? "Checking..." : "Check sheet"}</button>
          </div>
        </form>
      ) : (
        <>
          <div className="import-summary">
            <span><strong>{preview.fileName}</strong> into {store?.name}</span>
            <span className="import-chips">
              <span className="badge blue">{NUMBER.format(preview.summary.changes)} stock changes</span>
              <span className="badge green">{NUMBER.format(preview.summary.newItems)} new items</span>
              <span className="badge purple">{NUMBER.format(preview.summary.unchanged)} unchanged</span>
              {preview.summary.warnings > 0 && <span className="badge orange">{NUMBER.format(preview.summary.warnings)} to review</span>}
              {errors > 0 && <span className="badge red">{NUMBER.format(errors)} to fix</span>}
              {preview.summary.skipped > 0 && <span className="badge">{NUMBER.format(preview.summary.skipped)} skipped</span>}
            </span>
          </div>
          {preview.columns && (
            <p className="import-columns">
              Columns read: {preview.columns.map((column) => column.field ? `${column.heading} as ${FIELD_LABELS[column.field as Field].toLowerCase()}` : `${column.heading} ignored`).join(", ")}.
            </p>
          )}
          <div className="filter-row import-filter">
            <button className={!problemsOnly ? "filter active" : "filter"} onClick={() => setProblemsOnly(false)}>All rows</button>
            <button className={problemsOnly ? "filter active" : "filter"} onClick={() => setProblemsOnly(true)}>Needs attention</button>
          </div>

          <div className="admin-table import-table" role="table">
            <div className="admin-row admin-head import-row" role="row"><span>Row</span><span>Item</span><span>Sheet quantity</span><span>Change</span><span>Notes</span><span /></div>
            {shown.map((row) => {
              const editable = row.status === "error" || edits[row.row] !== undefined;
              return (
                <div key={row.row} className={`admin-row import-row import-${row.status}`} role="row">
                  <span className="import-rownum">{row.row}</span>
                  <span>
                    {editable && !row.itemId ? (
                      <input aria-label={`Item name, row ${row.row}`} value={value(row, "name")} onChange={(event) => edit(row.row, "name", event.target.value)} placeholder="Item name" />
                    ) : (
                      <><strong>{row.name || "No name"}</strong><small>{row.code || "New code"}{row.itemId ? "" : ", new item"}{row.unit ? `, ${row.unit}` : ""}</small></>
                    )}
                  </span>
                  <span>
                    {editable ? (
                      <input aria-label={`Quantity, row ${row.row}`} inputMode="numeric" value={value(row, "quantity")} onChange={(event) => edit(row.row, "quantity", event.target.value)} placeholder="Quantity" />
                    ) : row.quantity === null ? "Skipped" : (
                      <><strong>{NUMBER.format(row.quantity)}</strong><small>now {NUMBER.format(row.onHand)}</small></>
                    )}
                  </span>
                  <span className={row.change > 0 ? "import-up" : row.change < 0 ? "import-down" : ""}>
                    {row.status === "skip" || row.status === "error" ? "" : row.change === 0 ? "No change" : signed(row.change)}
                  </span>
                  <span className="import-notes">
                    {[...row.issues, ...row.updates].map((note) => <small key={note}>{note}</small>)}
                  </span>
                  <span>
                    <button className="icon-button" aria-label={`Remove row ${row.row}`} title="Leave this row out" onClick={() => setRemoved((current) => new Set(current).add(row.row))}><Trash2 /></button>
                  </span>
                </div>
              );
            })}
            {shown.length === 0 && <div className="empty-state"><h3>Nothing needs attention</h3><p>Every row is ready to import.</p></div>}
          </div>

          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" className="secondary-button" onClick={() => { setPreview(null); setError(""); }}>Upload another file</button>
            {(dirty || removed.size > 0) && <button type="button" className="secondary-button" disabled={busy} onClick={recheck}>Check again</button>}
            <button
              type="button"
              className="primary-button"
              disabled={busy || errors > 0 || dirty || toApply.length === 0}
              title={errors > 0 ? "Fix or remove the rows marked to fix first." : dirty ? "Check your edits first." : undefined}
              onClick={apply}
            >
              <Check /> {busy ? "Applying..." : changing ? `Apply ${NUMBER.format(changing)} change${changing === 1 ? "" : "s"}` : "Apply"}
            </button>
          </div>
          {errors > 0 && <small className="action-reason import-reason">Fix or remove the {errors === 1 ? "row" : `${errors} rows`} marked to fix, then check again.</small>}
        </>
      )}
    </section>
  );
}
