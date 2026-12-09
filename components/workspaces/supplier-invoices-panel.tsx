"use client";

import { useState, type FormEvent } from "react";

type Line = { id: string; description: string; unitPrice: string };
type InvoiceStatus = "ON_HOLD" | "AWAITING_REVIEW" | "VERIFIED" | "REJECTED";
export type Invoice = {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  currency: string;
  amount: string;
  status: InvoiceStatus;
  discrepancies: string[];
  lines: { orderLineId: string; quantity: number; unitPrice: string }[];
  createdBy?: { name: string } | null;
  decidedBy?: { name: string } | null;
  decidedAt?: string | null;
  decisionNote?: string | null;
  paymentWorkflow?: { reference: string; status: string } | null;
};
type Props = { orderId: string; currency: string; lines: Line[]; invoices: Invoice[]; canManage: boolean; canApprove?: boolean; newKey: () => string; refresh: () => Promise<void> };

const STATUS_LABELS: Record<InvoiceStatus, string> = {
  ON_HOLD: "On hold",
  AWAITING_REVIEW: "Awaiting verification",
  VERIFIED: "Verified, sent to Finance",
  REJECTED: "Rejected",
};
const STATUS_TONES: Record<InvoiceStatus, string> = { ON_HOLD: "orange", AWAITING_REVIEW: "blue", VERIFIED: "green", REJECTED: "orange" };

export function isInvoice(value: unknown): value is Invoice {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const invoice = value as Record<string, unknown>;
  return typeof invoice.id === "string" && typeof invoice.invoiceNumber === "string" && typeof invoice.invoiceDate === "string" &&
    typeof invoice.currency === "string" && typeof invoice.amount === "string" &&
    typeof invoice.status === "string" && invoice.status in STATUS_LABELS && Array.isArray(invoice.discrepancies) &&
    invoice.discrepancies.every((item: unknown) => typeof item === "string") && Array.isArray(invoice.lines) &&
    invoice.lines.every((item: unknown) => typeof item === "object" && item !== null && "orderLineId" in item && typeof item.orderLineId === "string" && "quantity" in item && typeof item.quantity === "number" && "unitPrice" in item && typeof item.unitPrice === "string");
}

export default function SupplierInvoicesPanel({ orderId, currency, lines, invoices, canManage, canApprove = false, newKey, refresh }: Props) {
  const [key, setKey] = useState("");
  const [number, setNumber] = useState("");
  const [date, setDate] = useState("");
  const [invoiceCurrency, setInvoiceCurrency] = useState(currency);
  const [amount, setAmount] = useState("");
  const [values, setValues] = useState<Record<string, { quantity: string; unitPrice: string }>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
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
      saved = true; setKey(""); await refresh(); setMessage("Invoice registered. A different approver must verify it before it goes to Finance.");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Invoice could not be saved.";
      setMessage(saved ? `Invoice saved, but refresh failed: ${reason}` : reason);
    } finally { setSaving(false); }
  }

  async function decide(invoice: Invoice, action: "verify" | "reject") {
    setSaving(true); setMessage("");
    try {
      const response = await fetch(`/api/purchase-orders/${orderId}/invoices/${invoice.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, note: notes[invoice.id] || null }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error((result as { error?: string }).error || "The decision could not be saved.");
      await refresh();
      setMessage(action === "verify" ? `Invoice ${invoice.invoiceNumber} verified and sent to Finance as ${(result as { paymentReference?: string }).paymentReference}.` : `Invoice ${invoice.invoiceNumber} rejected.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The decision could not be saved.");
    } finally { setSaving(false); }
  }

  return <section className="workflow-panel"><h3>Supplier invoices</h3>
    <p>Invoices are matched against the order price and accepted quantities whenever invoices or receipts change. A different approver verifies an invoice, which raises a payment request in Finance.</p>
    {message && <p className="upload-message" role="status">{message}</p>}
    {invoices.length === 0 && <p>No supplier invoices registered.</p>}
    {invoices.map((invoice) => (
      <div className="invoice-card" key={invoice.id}>
        <div className="invoice-head">
          <div><strong>{invoice.invoiceNumber}</strong><small>{invoice.invoiceDate.slice(0, 10)}, {invoice.currency} {invoice.amount}{invoice.createdBy ? `, registered by ${invoice.createdBy.name}` : ""}</small></div>
          <span className={`badge ${STATUS_TONES[invoice.status]}`}>{STATUS_LABELS[invoice.status]}</span>
        </div>
        <ul>{invoice.lines.map((line) => <li key={line.orderLineId}>{lines.find((item) => item.id === line.orderLineId)?.description ?? line.orderLineId}: {line.quantity} at {line.unitPrice}</li>)}</ul>
        {invoice.status === "ON_HOLD" && invoice.discrepancies.map((item, index) => <p className="invoice-discrepancy" key={index}>{item}</p>)}
        {invoice.paymentWorkflow && <p>Payment request {invoice.paymentWorkflow.reference} in Finance, status {invoice.paymentWorkflow.status.toLowerCase().replaceAll("_", " ")}.</p>}
        {invoice.decidedBy && <p>{invoice.status === "REJECTED" ? "Rejected" : "Verified"} by {invoice.decidedBy.name}{invoice.decisionNote ? `: ${invoice.decisionNote}` : "."}</p>}
        {canApprove && (invoice.status === "ON_HOLD" || invoice.status === "AWAITING_REVIEW") && (
          <div className="invoice-actions">
            <input placeholder={invoice.status === "ON_HOLD" ? "Reason for rejecting" : "Note (required to reject)"} maxLength={1000} value={notes[invoice.id] ?? ""} onChange={(event) => setNotes((current) => ({ ...current, [invoice.id]: event.target.value }))} />
            {invoice.status === "AWAITING_REVIEW" && <button type="button" className="primary-button" disabled={saving} onClick={() => void decide(invoice, "verify")}>Verify and send to Finance</button>}
            <button type="button" className="secondary-button" disabled={saving} onClick={() => void decide(invoice, "reject")}>Reject invoice</button>
          </div>
        )}
      </div>
    ))}
    {canManage && (key ? <form onSubmit={(event) => void submit(event)}><div className="form-grid">
      <label>Supplier invoice number<input required maxLength={100} value={number} onChange={(event) => setNumber(event.target.value)} /></label>
      <label>Invoice date<input type="date" required value={date} onChange={(event) => setDate(event.target.value)} /></label>
      <label>Invoice currency<input required maxLength={3} value={invoiceCurrency} onChange={(event) => setInvoiceCurrency(event.target.value.toUpperCase())} /></label>
      <label>Invoice total<input type="number" min="0.01" step="0.01" required value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
    </div>{lines.map((line) => { const value = values[line.id] ?? { quantity: "", unitPrice: line.unitPrice }; return <fieldset key={line.id}><legend>{line.description}</legend><div className="form-grid">
      <label>Invoice quantity<input type="number" min="0" step="1" value={value.quantity} onChange={(event) => setValues((current) => ({ ...current, [line.id]: { ...value, quantity: event.target.value } }))} /></label>
      <label>Invoice unit price<input type="number" min="0.01" step="0.01" value={value.unitPrice} onChange={(event) => setValues((current) => ({ ...current, [line.id]: { ...value, unitPrice: event.target.value } }))} /></label>
    </div></fieldset>; })}<div className="form-actions"><button type="button" className="secondary-button" disabled={saving} onClick={() => setKey("")}>Cancel</button><button type="submit" className="primary-button" disabled={saving}>Register invoice</button></div></form> : <button type="button" className="secondary-button" onClick={() => { setNumber(""); setDate(""); setInvoiceCurrency(currency); setAmount(""); setValues({}); setMessage(""); setKey(newKey()); }}>Add invoice</button>)}
  </section>;
}
