"use client";

import { useState, type FormEvent } from "react";

type Line = { id: string; description: string; unitPrice: string };
export type Invoice = { id: string; invoiceNumber: string; invoiceDate: string; currency: string; amount: string; status: "ON_HOLD" | "AWAITING_REVIEW"; discrepancies: string[]; lines: { orderLineId: string; quantity: number; unitPrice: string }[] };
type Props = { orderId: string; currency: string; lines: Line[]; invoices: Invoice[]; canManage: boolean; newKey: () => string; refresh: () => Promise<void> };

export function isInvoice(value: unknown): value is Invoice {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const invoice = value as Record<string, unknown>;
  return typeof invoice.id === "string" && typeof invoice.invoiceNumber === "string" && typeof invoice.invoiceDate === "string" &&
    typeof invoice.currency === "string" && typeof invoice.amount === "string" &&
    (invoice.status === "ON_HOLD" || invoice.status === "AWAITING_REVIEW") && Array.isArray(invoice.discrepancies) &&
    invoice.discrepancies.every((item: unknown) => typeof item === "string") && Array.isArray(invoice.lines) &&
    invoice.lines.every((item: unknown) => typeof item === "object" && item !== null && "orderLineId" in item && typeof item.orderLineId === "string" && "quantity" in item && typeof item.quantity === "number" && "unitPrice" in item && typeof item.unitPrice === "string");
}

export default function SupplierInvoicesPanel({ orderId, currency, lines, invoices, canManage, newKey, refresh }: Props) {
  const [key, setKey] = useState("");
  const [number, setNumber] = useState("");
  const [date, setDate] = useState("");
  const [invoiceCurrency, setInvoiceCurrency] = useState(currency);
  const [amount, setAmount] = useState("");
  const [values, setValues] = useState<Record<string, { quantity: string; unitPrice: string }>>({});
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setMessage("");
    let saved = false;
    try {
      const invoiceLines = lines.map((line) => ({ orderLineId: line.id, quantity: Number(values[line.id]?.quantity || 0), unitPrice: values[line.id]?.unitPrice || "" })).filter((line) => line.quantity > 0);
      const response = await fetch(`/api/purchase-orders/${orderId}/invoices`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestKey: key, invoiceNumber: number, invoiceDate: date, currency: invoiceCurrency, amount, lines: invoiceLines }) });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(typeof result === "object" && result !== null && "error" in result && typeof result.error === "string" ? result.error : "Invoice could not be saved.");
      saved = true; setKey(""); await refresh(); setMessage("Invoice registered. It is not yet verified or handed over to Finance.");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Invoice could not be saved.";
      setMessage(saved ? `Invoice saved, but refresh failed: ${reason}` : reason);
    } finally { setSaving(false); }
  }
  return <section className="workflow-panel"><h3>Supplier invoices</h3>
    <p>Discrepancies are recalculated when invoices or receipts change. Awaiting review does not mean matched or approved. Supporting documents, verification, hold resolution and Finance handover are not yet available.</p>
    {message && <p role="status">{message}</p>}
    {invoices.length === 0 && <p>No supplier invoices registered.</p>}
    {invoices.map((invoice) => <div key={invoice.id}><strong>{invoice.invoiceNumber}</strong> · {invoice.invoiceDate.slice(0, 10)} · {invoice.currency} {invoice.amount} · {invoice.status}<ul>{invoice.lines.map((line) => <li key={line.orderLineId}>{lines.find((item) => item.id === line.orderLineId)?.description ?? line.orderLineId} · {line.quantity} × {line.unitPrice}</li>)}</ul>{invoice.discrepancies.map((item, index) => <p key={index}>{item}</p>)}</div>)}
    {canManage && (key ? <form onSubmit={(event) => void submit(event)}><div className="form-grid">
      <label>Supplier invoice number<input required maxLength={100} value={number} onChange={(event) => setNumber(event.target.value)} /></label>
      <label>Invoice date<input type="date" required value={date} onChange={(event) => setDate(event.target.value)} /></label>
      <label>Invoice currency<input required maxLength={3} value={invoiceCurrency} onChange={(event) => setInvoiceCurrency(event.target.value.toUpperCase())} /></label>
      <label>Invoice total<input type="number" min="0.01" step="0.01" required value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
    </div>{lines.map((line) => { const value = values[line.id] ?? { quantity: "", unitPrice: line.unitPrice }; return <fieldset key={line.id}><legend>{line.description}</legend><div className="form-grid">
      <label>Invoice quantity<input type="number" min="0" step="1" value={value.quantity} onChange={(event) => setValues((current) => ({ ...current, [line.id]: { ...value, quantity: event.target.value } }))} /></label>
      <label>Invoice unit price<input type="number" min="0.01" step="0.01" value={value.unitPrice} onChange={(event) => setValues((current) => ({ ...current, [line.id]: { ...value, unitPrice: event.target.value } }))} /></label>
    </div></fieldset>; })}<div className="form-actions"><button type="button" disabled={saving} onClick={() => setKey("")}>Cancel</button><button type="submit" disabled={saving}>Register invoice</button></div></form> : <button type="button" className="secondary-button" onClick={() => { setNumber(""); setDate(""); setInvoiceCurrency(currency); setAmount(""); setValues({}); setMessage(""); setKey(newKey()); }}>Add invoice</button>)}
  </section>;
}
