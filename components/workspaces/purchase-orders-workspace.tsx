"use client";

import RecordSide from "@/components/record-side";
import DataView, { money } from "@/components/data-view";

import { statusTone } from "@/lib/ui/status";

import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import HistoryList from "@/components/history-list";
import { formatDay, formatMoney, humanCode } from "@/lib/ui/format";

const ORDER_ACTIONS = { SUBMITTED: "Submit for approval", APPROVED: "Approve", REJECTED: "Reject", CANCELLED: "Cancel order" } as const;
import DownloadLink from "@/components/download-link";
import { usePageIntent } from "@/lib/ui/intents";
import { canTransitionOrder, isOrderStatus, type OrderStatus } from "@/lib/validation/purchase-orders";
import SupplierInvoicesPanel, { isInvoice, type Invoice } from "@/components/workspaces/supplier-invoices-panel";

type Ref = { id: string; departmentId: string; reference: string; title: string; status: string; amount: string | null; currency: string | null };
type Supplier = { id: string; departmentId: string; name: string; active: boolean };
type Department = { id: string; name: string };
type Line = { id: string; description: string; unit: string; quantity: number; unitPrice: string };
type Order = { id: string; reference: string; status: OrderStatus; currency: string; terms: string; varianceReason: string | null; departmentId: string; department: { name: string }; supplier: { name: string }; requisition: { reference: string; amount?: string | null; currency?: string | null }; lines: Line[] };
type Audit = { id: string; action: string; actorLabel: string | null; changes: unknown; createdAt: string };
type FormLine = { description: string; unit: string; quantity: string; unitPrice: string };
type Delivery = { id: string; reference: string; expectedDate: string; actualDate: string | null; status: "EXPECTED" | "ARRIVED" | "CANCELLED"; version: number };
type ReceiptLine = { orderLineId: string; accepted: number; rejected: number; discrepancy: string | null };
type Receipt = { id: string; reference: string; deliveryId: string; receivedDate: string; version: number; reversedAt: string | null; lines: ReceiptLine[] };
const emptyLine = (): FormLine => ({ description: "", unit: "", quantity: "1", unitPrice: "" });
function newRequestKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function object(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function isDelivery(value: unknown): value is Delivery {
  return object(value) && typeof value.id === "string" && typeof value.reference === "string" &&
    typeof value.expectedDate === "string" && (value.actualDate === null || typeof value.actualDate === "string") &&
    (value.status === "EXPECTED" || value.status === "ARRIVED" || value.status === "CANCELLED") && typeof value.version === "number";
}
function isReceipt(value: unknown): value is Receipt {
  return object(value) && typeof value.id === "string" && typeof value.reference === "string" &&
    typeof value.deliveryId === "string" && typeof value.receivedDate === "string" && typeof value.version === "number" && (value.reversedAt === null || typeof value.reversedAt === "string") && Array.isArray(value.lines) &&
    value.lines.every((line: unknown) => object(line) && typeof line.orderLineId === "string" &&
      typeof line.accepted === "number" && typeof line.rejected === "number" && (line.discrepancy === null || typeof line.discrepancy === "string"));
}
function isOrder(value: unknown): value is Order {
  return object(value) && typeof value.id === "string" && typeof value.reference === "string" && isOrderStatus(value.status) &&
    typeof value.currency === "string" && typeof value.terms === "string" && (value.varianceReason === null || typeof value.varianceReason === "string") && typeof value.departmentId === "string" &&
    object(value.department) && typeof value.department.name === "string" && object(value.supplier) && typeof value.supplier.name === "string" &&
    object(value.requisition) && typeof value.requisition.reference === "string" && Array.isArray(value.lines) &&
    value.lines.every((line: unknown) => object(line) && typeof line.id === "string" && typeof line.description === "string" &&
      typeof line.unit === "string" && typeof line.quantity === "number" && typeof line.unitPrice === "string");
}
async function json(response: Response): Promise<unknown> {
  const body: unknown = await response.json();
  if (!response.ok) throw new Error(object(body) && typeof body.error === "string" ? body.error : "Request failed.");
  return body;
}
export default function PurchaseOrdersWorkspace() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [requisitions, setRequisitions] = useState<Ref[]>([]);
  const [selected, setSelected] = useState<Order | null>(null);
  const [history, setHistory] = useState<Audit[]>([]);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [receiptCorrections, setReceiptCorrections] = useState<Record<string, boolean>>({});
  const [correctingReceipt, setCorrectingReceipt] = useState<string | null>(null);
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctionLines, setCorrectionLines] = useState<Record<string, { accepted: string; rejected: string; discrepancy: string }>>({});
  const [receiptKey, setReceiptKey] = useState("");
  const [receiptReference, setReceiptReference] = useState("");
  const [receiptDate, setReceiptDate] = useState("");
  const [receiptDelivery, setReceiptDelivery] = useState("");
  const [receiptLines, setReceiptLines] = useState<Record<string, { accepted: string; rejected: string; discrepancy: string }>>({});
  const [deliveryKey, setDeliveryKey] = useState("");
  const [deliveryReference, setDeliveryReference] = useState("");
  const [deliveryExpected, setDeliveryExpected] = useState("");
  const [deliveryDates, setDeliveryDates] = useState<Record<string, string>>({});
  const [canManage, setCanManage] = useState(false);
  const [canApprove, setCanApprove] = useState(false);
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [requisitionId, setRequisitionId] = useState("");
  const [currency, setCurrency] = useState("NGN");
  const [terms, setTerms] = useState("");
  const [varianceReason, setVarianceReason] = useState("");
  const [lines, setLines] = useState<FormLine[]>([emptyLine()]);
  const [requestKey, setRequestKey] = useState("");
  const [note, setNote] = useState("");
  const loadList = useCallback(async () => {
    const body = await json(await fetch("/api/purchase-orders", { cache: "no-store" }));
    if (!object(body) || !Array.isArray(body.orders) || !body.orders.every(isOrder) || typeof body.canManage !== "boolean") throw new Error("Invalid purchase order response.");
    setOrders(body.orders); setCanManage(body.canManage);
  }, []);
  const loadDetail = useCallback(async (id: string) => {
    const body = await json(await fetch(`/api/purchase-orders/${encodeURIComponent(id)}`, { cache: "no-store" }));
    if (!object(body) || !isOrder(body.order) || typeof body.canManage !== "boolean" || typeof body.canApprove !== "boolean" || !Array.isArray(body.auditEvents) ||
      !body.auditEvents.every((item: unknown) => object(item) && typeof item.id === "string" && typeof item.action === "string" && (item.actorLabel === null || typeof item.actorLabel === "string") && typeof item.createdAt === "string") ||
      !("deliveries" in body.order) || !Array.isArray(body.order.deliveries) || !body.order.deliveries.every(isDelivery) ||
      !("receipts" in body.order) || !Array.isArray(body.order.receipts) || !body.order.receipts.every(isReceipt) ||
      !("invoices" in body.order) || !Array.isArray(body.order.invoices) || !body.order.invoices.every(isInvoice) ||
      !object(body.receiptCorrections) || !Object.values(body.receiptCorrections).every((item) => typeof item === "boolean")) throw new Error("Invalid order detail response.");
    setSelected(body.order); setCanManage(body.canManage); setCanApprove(body.canApprove); setHistory(body.auditEvents); setDeliveries(body.order.deliveries); setReceipts(body.order.receipts); setInvoices(body.order.invoices); setReceiptCorrections(body.receiptCorrections as Record<string, boolean>);
  }, []);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        await loadList();
        const [d, s, r] = await Promise.all([
          fetch("/api/departments", { cache: "no-store" }).then(json),
          fetch("/api/suppliers", { cache: "no-store" }).then(json),
          fetch("/api/workflows?module=PROCUREMENT", { cache: "no-store" }).then(json),
        ]);
        if (!object(d) || !Array.isArray(d.departments) || !d.departments.every((x: unknown) => object(x) && typeof x.id === "string" && typeof x.name === "string") ||
          !object(s) || !Array.isArray(s.suppliers) || !s.suppliers.every((x: unknown) => object(x) && typeof x.id === "string" && typeof x.departmentId === "string" && typeof x.name === "string" && typeof x.active === "boolean") ||
          !object(r) || !Array.isArray(r.workflows) || !r.workflows.every((x: unknown) => object(x) && typeof x.id === "string" && typeof x.departmentId === "string" && typeof x.title === "string" && typeof x.reference === "string" && typeof x.status === "string" && (x.amount === null || typeof x.amount === "string") && (x.currency === null || typeof x.currency === "string"))) throw new Error("Invalid order options response.");
        if (!cancelled) { setDepartments(d.departments); setSuppliers(s.suppliers); setRequisitions(r.workflows); setDepartmentId(d.departments[0]?.id ?? ""); }
      } catch (error) { if (!cancelled) setMessage(error instanceof Error ? error.message : "Orders could not be loaded."); }
      finally { if (!cancelled) setLoading(false); }
    }
    void load(); return () => { cancelled = true; };
  }, [loadList]);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setMessage("");
    let savedId: string | null = null;
    try {
      const body = await json(await fetch("/api/purchase-orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestKey, departmentId, supplierId, requisitionId, currency, terms, varianceReason, lines: lines.map((line) => ({ ...line, quantity: Number(line.quantity) })) }) }));
      if (!object(body) || !isOrder(body.order)) throw new Error("Invalid saved order response.");
      savedId = body.order.id; setCreating(false); await Promise.all([loadList(), loadDetail(savedId)]); setMessage("Purchase order created.");
    } catch (error) { const reason = error instanceof Error ? error.message : "Order could not be saved."; setMessage(savedId ? `Order saved, but refresh failed: ${reason}` : reason); }
    finally { setSaving(false); }
  }
  async function transition(status: OrderStatus) {
    if (!selected) return;
    setSaving(true); setMessage("");
    try {
      await json(await fetch(`/api/purchase-orders/${encodeURIComponent(selected.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status, ...((status === "APPROVED" || status === "REJECTED") && note.trim() ? { decisionNote: note } : {}) }) }));
      await Promise.all([loadList(), loadDetail(selected.id)]); setNote(""); setMessage(`Order moved to ${status.toLowerCase()}.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Order transition failed."); }
    finally { setSaving(false); }
  }
  async function createDelivery(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setSaving(true); setMessage("");
    let saved = false;
    try {
      await json(await fetch(`/api/purchase-orders/${selected.id}/deliveries`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestKey: deliveryKey, reference: deliveryReference, expectedDate: deliveryExpected }) }));
      saved = true; setDeliveryKey(""); setDeliveryReference(""); setDeliveryExpected("");
      await loadDetail(selected.id); setMessage("Delivery scheduled.");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Delivery could not be saved.";
      setMessage(saved ? `Delivery saved, but refresh failed: ${reason}` : reason);
    } finally { setSaving(false); }
  }
  async function updateDelivery(delivery: Delivery, status: Delivery["status"]) {
    if (!selected) return;
    setSaving(true); setMessage("");
    let saved = false;
    try {
      const value = deliveryDates[delivery.id];
      await json(await fetch(`/api/purchase-orders/${selected.id}/deliveries/${delivery.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: delivery.version, status, ...(status === "EXPECTED" ? { expectedDate: value } : status === "ARRIVED" ? { actualDate: value } : {}) }) }));
      saved = true; await loadDetail(selected.id); setDeliveryDates((current) => ({ ...current, [delivery.id]: "" })); setMessage("Delivery updated.");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Delivery could not be updated.";
      setMessage(saved ? `Delivery updated, but refresh failed: ${reason}` : reason);
    } finally { setSaving(false); }
  }
  async function createReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    setSaving(true); setMessage("");
    let saved = false;
    try {
      const lines = selected.lines.map((line) => ({ orderLineId: line.id, accepted: Number(receiptLines[line.id]?.accepted || 0), rejected: Number(receiptLines[line.id]?.rejected || 0), discrepancy: receiptLines[line.id]?.discrepancy || "" })).filter((line) => line.accepted > 0 || line.rejected > 0);
      await json(await fetch(`/api/purchase-orders/${selected.id}/receipts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestKey: receiptKey, reference: receiptReference, deliveryId: receiptDelivery, receivedDate: receiptDate, lines }) }));
      saved = true; setReceiptKey(""); setReceiptReference(""); setReceiptDate(""); setReceiptDelivery(""); setReceiptLines({});
      await loadDetail(selected.id); setMessage("Goods receipt recorded.");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Goods receipt could not be saved.";
      setMessage(saved ? `Goods receipt saved, but refresh failed: ${reason}` : reason);
    } finally { setSaving(false); }
  }
  async function correctReceipt(receipt: Receipt, reverse: boolean) {
    if (!selected) return;
    setSaving(true); setMessage("");
    let saved = false;
    try {
      const lines = Object.entries(correctionLines).map(([orderLineId, line]) => ({ orderLineId, accepted: Number(line.accepted || 0), rejected: Number(line.rejected || 0), discrepancy: line.discrepancy })).filter((line) => line.accepted > 0 || line.rejected > 0);
      await json(await fetch(`/api/purchase-orders/${selected.id}/receipts/${receipt.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: receipt.version, reason: correctionReason, ...(reverse ? { reverse: true } : { lines }) }) }));
      saved = true; setCorrectingReceipt(null); setCorrectionReason(""); setCorrectionLines({});
      await loadDetail(selected.id); setMessage(reverse ? "Goods receipt reversed." : "Goods receipt corrected.");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Goods receipt could not be corrected.";
      setMessage(saved ? `Correction saved, but refresh failed: ${reason}` : reason);
    } finally { setSaving(false); }
  }
  usePageIntent("Purchase Orders", canManage && departments.length > 0, { create: () => { setSelected(null); setRequestKey(newRequestKey()); setVarianceReason(""); setCreating(true); setMessage(""); } });
  usePageIntent("Purchase Orders", !loading, { open: (id) => void loadDetail(id).catch(() => undefined) });
  return <div className="module-page">
    {selected && <button type="button" className="back-link" onClick={() => { setSelected(null); setNote(""); setDeliveryKey(""); setDeliveryDates({}); setReceiptKey(""); setReceiptLines({}); setCorrectingReceipt(null); }}><ArrowLeft /> Back to purchase orders</button>}
    {!selected && <section className="module-hero"><div><h1>Purchase orders</h1></div>
      {!creating && <DownloadLink format="xlsx" params={{ source: "purchase-orders" }} />}
      {!selected && !creating && canManage && departments.length > 0 && <button type="button" className="primary-button" onClick={() => { setRequestKey(newRequestKey()); setVarianceReason(""); setCreating(true); setMessage(""); }}>New purchase order</button>}
    </section>}
    {message && <p role="status" className="upload-message">{message}</p>}
    {creating && <form className="workflow-panel" onSubmit={(event) => void create(event)}><h2>New purchase order</h2><div className="form-grid">
      <label>Department<select value={departmentId} required onChange={(event) => { setDepartmentId(event.target.value); setSupplierId(""); setRequisitionId(""); }}>{departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>Approved requisition<select value={requisitionId} required onChange={(event) => setRequisitionId(event.target.value)}><option value="">Select requisition</option>{requisitions.filter((item) => item.departmentId === departmentId && item.status === "APPROVED").map((item) => <option key={item.id} value={item.id}>{item.reference}, {item.title}, {item.currency} {item.amount}</option>)}</select></label>
      <label>Active supplier<select value={supplierId} required onChange={(event) => setSupplierId(event.target.value)}><option value="">Select supplier</option>{suppliers.filter((item) => item.departmentId === departmentId && item.active).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>Currency<input required maxLength={3} value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} /></label>
      <label>Terms<textarea required maxLength={5000} value={terms} onChange={(event) => setTerms(event.target.value)} /></label>
      <label>Variance justification (required if active order totals exceed the estimate)<textarea maxLength={1000} value={varianceReason} onChange={(event) => setVarianceReason(event.target.value)} /></label>
    </div><h3>Order lines</h3>{lines.map((line, index) => <fieldset key={index}><legend>Line {index + 1}</legend><div className="form-grid">
      {(["description", "unit", "quantity", "unitPrice"] as const).map((field) => <label key={field}>{field === "unitPrice" ? "Unit price" : field[0].toUpperCase() + field.slice(1)}<input required type={field === "quantity" || field === "unitPrice" ? "number" : "text"} min={field === "quantity" ? "1" : field === "unitPrice" ? "0.01" : undefined} step={field === "quantity" ? "1" : field === "unitPrice" ? "0.01" : undefined} value={line[field]} onChange={(event) => setLines((current) => current.map((item, n) => n === index ? { ...item, [field]: event.target.value } : item))} /></label>)}
      </div>{lines.length > 1 && <button type="button" onClick={() => setLines((current) => current.filter((_, n) => n !== index))}>Remove line</button>}</fieldset>)}
      <div className="form-actions"><button type="button" className="secondary-button" disabled={lines.length >= 100} onClick={() => setLines((current) => [...current, emptyLine()])}>Add line</button><button type="button" className="secondary-button" disabled={saving} onClick={() => setCreating(false)}>Cancel</button><button type="submit" className="primary-button" disabled={saving}>{saving ? "Saving..." : "Create order"}</button></div>
    </form>}
    {loading ? <p role="status">Loading orders...</p> : selected ? <section className="detail-view with-side"><div className="detail-head"><div><h1>{selected.reference}</h1><p className="detail-summary">{selected.supplier.name}</p></div><div className="detail-head-actions"><DownloadLink format="docx" params={{ source: "purchase-order", id: selected.id }} /><span className={`badge ${statusTone(selected.status)}`}>{humanCode(selected.status)}</span></div></div><div className="detail-columns"><div><span>Department</span><strong>{selected.department.name}</strong></div><div><span>Supplier</span><strong>{selected.supplier.name}</strong></div><div><span>Requisition</span><strong>{selected.requisition.reference}</strong></div><div><span>Requisition estimate</span><strong>{formatMoney(selected.requisition.amount, selected.requisition.currency)}</strong></div><div><span>Variance justification</span><strong>{selected.varianceReason || "Not recorded"}</strong></div><div><span>Terms</span><strong>{selected.terms}</strong></div></div>
      <div className="table-wrap"><table className="data-table"><thead><tr><th>Item</th><th>Unit</th><th className="num">Ordered</th><th className="num">Accepted</th><th className="num">Outstanding</th><th className="num">Unit price</th><th className="num">Amount</th></tr></thead><tbody>{selected.lines.map((line) => { const accepted = receipts.filter((receipt) => !receipt.reversedAt).flatMap((receipt) => receipt.lines).filter((item) => item.orderLineId === line.id).reduce((sum, item) => sum + item.accepted, 0); return <tr key={line.id}><td>{line.description}</td><td>{line.unit}</td><td className="num">{line.quantity}</td><td className="num">{accepted}</td><td className="num">{line.quantity - accepted}</td><td className="num">{formatMoney(line.unitPrice)}</td><td className="num">{formatMoney(Number(line.unitPrice) * line.quantity)}</td></tr>; })}</tbody><tfoot><tr><td colSpan={6}>Total</td><td className="num">{formatMoney(selected.lines.reduce((sum, line) => sum + Number(line.unitPrice) * line.quantity, 0), selected.currency)}</td></tr></tfoot></table></div>
      <div className="workflow-panel"><h3>Supplier deliveries</h3>
        {deliveries.length === 0 && <p>No deliveries recorded.</p>}
        {deliveries.map((delivery) => <div key={delivery.id}><p><strong>{delivery.reference}</strong>, {humanCode(delivery.status).toLowerCase()}, expected {formatDay(delivery.expectedDate)}{delivery.actualDate && `, arrived ${formatDay(delivery.actualDate)}`}</p>
          {canManage && selected.status === "APPROVED" && delivery.status === "EXPECTED" && <div className="form-actions"><label>New expected or actual arrival date<input type="date" value={deliveryDates[delivery.id] ?? ""} onChange={(event) => setDeliveryDates((current) => ({ ...current, [delivery.id]: event.target.value }))} /></label>
            <button type="button" className="secondary-button" disabled={saving || !deliveryDates[delivery.id]} onClick={() => void updateDelivery(delivery, "EXPECTED")}>Reschedule</button>
            <button type="button" className="secondary-button" disabled={saving || !deliveryDates[delivery.id]} onClick={() => void updateDelivery(delivery, "ARRIVED")}>Mark arrived</button>
            <button type="button" className="secondary-button" disabled={saving} onClick={() => void updateDelivery(delivery, "CANCELLED")}>Cancel delivery</button></div>}</div>)}
        {canManage && selected.status === "APPROVED" && (deliveryKey ? <form onSubmit={(event) => void createDelivery(event)}><div className="form-grid"><label>Supplier delivery reference<input required maxLength={100} value={deliveryReference} onChange={(event) => setDeliveryReference(event.target.value)} /></label><label>Expected date<input required type="date" value={deliveryExpected} onChange={(event) => setDeliveryExpected(event.target.value)} /></label></div><div className="form-actions"><button type="button" disabled={saving} onClick={() => setDeliveryKey("")}>Cancel</button><button type="submit" disabled={saving}>Schedule delivery</button></div></form> : <button type="button" className="secondary-button" onClick={() => { setDeliveryReference(""); setDeliveryExpected(""); setDeliveryKey(newRequestKey()); }}>Add delivery</button>)}
      </div>
      <div className="workflow-panel"><h3>Goods receipts</h3>
        {receipts.length === 0 && <p>No goods receipts recorded.</p>}
        {receipts.map((receipt) => <div key={receipt.id}><strong>{receipt.reference}</strong>{receipt.reversedAt && ", reversed"}, received {formatDay(receipt.receivedDate)}, delivery {deliveries.find((delivery) => delivery.id === receipt.deliveryId)?.reference ?? receipt.deliveryId}<ul>{receipt.lines.map((line) => <li key={line.orderLineId}>{selected.lines.find((item) => item.id === line.orderLineId)?.description ?? line.orderLineId}, Accepted {line.accepted}, Rejected {line.rejected}{line.discrepancy && `, ${line.discrepancy}`}</li>)}</ul>
          {receiptCorrections[receipt.id] && selected.status === "APPROVED" && (correctingReceipt === receipt.id ? <form onSubmit={(event) => { event.preventDefault(); void correctReceipt(receipt, false); }}><label>Correction or reversal reason<textarea required maxLength={1000} value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} /></label><p>Set both quantities to zero to remove a line. To reverse the entire receipt, use Reverse receipt.</p>{selected.lines.map((line) => { const form = correctionLines[line.id]; return <fieldset key={line.id}><legend>{line.description}</legend>{(["accepted", "rejected", "discrepancy"] as const).map((field) => <label key={field}>{field[0].toUpperCase() + field.slice(1)}<input type={field === "discrepancy" ? "text" : "number"} min={field === "discrepancy" ? undefined : "0"} step={field === "discrepancy" ? undefined : "1"} maxLength={field === "discrepancy" ? 1000 : undefined} value={form[field]} onChange={(event) => setCorrectionLines((current) => ({ ...current, [line.id]: { ...form, [field]: event.target.value } }))} /></label>)}</fieldset>; })}<div className="form-actions"><button type="button" disabled={saving} onClick={() => setCorrectingReceipt(null)}>Cancel</button><button type="submit" disabled={saving}>Save correction</button><button type="button" disabled={saving || !correctionReason.trim()} onClick={() => void correctReceipt(receipt, true)}>Reverse receipt</button></div></form> : <button type="button" className="secondary-button" onClick={() => { setCorrectingReceipt(receipt.id); setCorrectionReason(""); setCorrectionLines(Object.fromEntries(selected.lines.map((line) => { const original = receipt.lines.find((item) => item.orderLineId === line.id); return [line.id, { accepted: original ? String(original.accepted) : "", rejected: original ? String(original.rejected) : "", discrepancy: original?.discrepancy ?? "" }]; }))); }}>Correct receipt</button>)}
        </div>)}
        {canManage && selected.status === "APPROVED" && deliveries.some((delivery) => delivery.status === "ARRIVED") && (receiptKey ? <form onSubmit={(event) => void createReceipt(event)}>
          <div className="form-grid"><label>Receipt reference<input required maxLength={100} value={receiptReference} onChange={(event) => setReceiptReference(event.target.value)} /></label><label>Arrived delivery<select required value={receiptDelivery} onChange={(event) => setReceiptDelivery(event.target.value)}><option value="">Select delivery</option>{deliveries.filter((delivery) => delivery.status === "ARRIVED").map((delivery) => <option key={delivery.id} value={delivery.id}>{delivery.reference}, {formatDay(delivery.actualDate)}</option>)}</select></label><label>Receipt date<input type="date" required value={receiptDate} onChange={(event) => setReceiptDate(event.target.value)} /></label></div>
          {selected.lines.map((line) => { const form = receiptLines[line.id] ?? { accepted: "", rejected: "", discrepancy: "" }; const setField = (field: "accepted" | "rejected" | "discrepancy", value: string) => setReceiptLines((current) => ({ ...current, [line.id]: { ...form, [field]: value } })); return <fieldset key={line.id}><legend>{line.description}</legend><div className="form-grid"><label>Accepted<input type="number" min="0" max={line.quantity} step="1" value={form.accepted} onChange={(event) => setField("accepted", event.target.value)} /></label><label>Rejected<input type="number" min="0" max={line.quantity} step="1" value={form.rejected} onChange={(event) => setField("rejected", event.target.value)} /></label><label>Discrepancy (required for rejected goods)<input maxLength={1000} value={form.discrepancy} onChange={(event) => setField("discrepancy", event.target.value)} /></label></div></fieldset>; })}
          <div className="form-actions"><button type="button" disabled={saving} onClick={() => setReceiptKey("")}>Cancel</button><button type="submit" disabled={saving}>Record goods receipt</button></div>
        </form> : <button type="button" className="secondary-button" onClick={() => { setReceiptReference(""); setReceiptDate(""); setReceiptDelivery(""); setReceiptLines({}); setReceiptKey(newRequestKey()); }}>Add goods receipt</button>)}
      </div>
      {selected.status === "SUBMITTED" && canApprove && <label>Decision note (optional)<textarea maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} /></label>}
      <div className="form-actions">{(["SUBMITTED", "APPROVED", "REJECTED", "CANCELLED"] as const).filter((status) => canTransitionOrder(selected.status, status) && ((status === "APPROVED" || status === "REJECTED") ? canApprove : canManage)).map((status) => <button type="button" className={status === "APPROVED" || status === "SUBMITTED" ? "primary-button" : "secondary-button"} disabled={saving} key={status} onClick={() => void transition(status)}>{ORDER_ACTIONS[status]}</button>)}</div>
      {selected.status === "APPROVED" && <SupplierInvoicesPanel key={selected.id} orderId={selected.id} currency={selected.currency} lines={selected.lines} invoices={invoices} canManage={canManage} canApprove={canApprove} newKey={newRequestKey} refresh={() => loadDetail(selected.id)} />}
      <RecordSide history={<HistoryList events={history} />} discussion={{ type: "PURCHASE_ORDER", id: selected.id }} />
    </section> : !creating && <DataView<Order>
      id="purchase-orders"
      rows={orders}
      rowKey={(order) => order.id}
      title={(order) => `Order to ${order.supplier.name}`}
      subtitle={(order) => order.reference}
      status={(order) => order.status}
      statusLabel={(status) => (status === "SUBMITTED" ? "Needs approval" : humanCode(status))}
      statusOrder={["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "CANCELLED"]}
      columns={[
        { key: "supplier", label: "Supplier", render: (order) => order.supplier.name },
        { key: "requisition", label: "Request", render: (order) => order.requisition.reference },
        { key: "department", label: "Department", render: (order) => order.department.name },
        { key: "amount", label: "Amount", num: true, render: (order) => money(order.lines.reduce((sum, line) => sum + Number(line.unitPrice) * line.quantity, 0), order.currency) },
      ]}
      onOpen={(order) => void loadDetail(order.id).catch((error: unknown) => setMessage(error instanceof Error ? error.message : "Order could not be loaded."))}
      searchText={(order) => `${order.reference} ${order.supplier.name} ${order.requisition.reference} ${order.department.name}`}
      noun="purchase orders"
      itemLabel="Order"
      amount={(order) => order.lines.reduce((sum, line) => sum + Number(line.unitPrice) * line.quantity, 0)}
      currency={orders[0]?.currency ?? "NGN"}
      cardMeta={(order) => [order.supplier.name, order.department.name]}
      views={[{ label: "Waiting for approval", filter: (order) => order.status === "SUBMITTED" }, { label: "Approved", filter: (order) => order.status === "APPROVED" }]}
      emptyText="Orders raised from approved purchase requests appear here."
    />}
  </div>;
}
