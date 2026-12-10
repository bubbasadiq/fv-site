"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, FileText, Upload } from "lucide-react";
import { useMe } from "@/components/me-context";

type DocumentRow = {
  id: string;
  documentType: string;
  originalFilename: string | null;
  expiryDate: string | null;
  uploadedAt: string | null;
  uploadedBy: { name: string } | null;
};

const REQUIRED = [
  { type: "Vehicle registration and roadworthiness", category: "Statutory permit" },
  { type: "Third-party motor insurance", category: "Insurance" },
  { type: "Vehicle licence", category: "State permit" },
  { type: "Vehicle inspection certificate", category: "Inspection" },
];

const day = (value: string | null) =>
  value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : null;
const daysLeft = (value: string | null) =>
  value ? Math.ceil((new Date(`${value.slice(0, 10)}T00:00:00`).getTime() - Date.now()) / 86_400_000) : null;

/** Compliance documents for one vehicle, kept with that vehicle's record. */
export default function VehicleDocuments({ vehicleRef, departmentId }: { vehicleRef: string; departmentId: string }) {
  const { me } = useMe();
  const canUpload = Boolean(me?.permissions.includes("logistics.documents.manage") && me.departments.some((department) => department.id === departmentId));
  const canRead = Boolean(me?.permissions.some((code) => code === "logistics.documents.read" || code === "logistics.documents.read.all"));
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [expiry, setExpiry] = useState<Record<string, string>>({});
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    try {
      const response = await fetch(`/api/vehicle-documents?vehicleRef=${encodeURIComponent(vehicleRef)}&departmentId=${encodeURIComponent(departmentId)}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Documents could not be loaded.");
      if (id === request.current) setDocuments(body.documents as DocumentRow[]);
    } catch (error) {
      if (id === request.current) setMessage(error instanceof Error ? error.message : "Documents could not be loaded.");
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [vehicleRef, departmentId]);

  useEffect(() => {
    if (me && canRead) void load();
    else if (me) setLoading(false);
  }, [me, canRead, load]);

  async function upload(type: string, file: File) {
    setBusy(type);
    setMessage("");
    const current = documents.find((document) => document.documentType === type);
    const data = new FormData();
    data.append("file", file);
    data.append("departmentId", departmentId);
    data.append("vehicleRef", vehicleRef);
    data.append("documentType", type);
    data.append("expiryDate", expiry[type] ?? current?.expiryDate?.slice(0, 10) ?? "");
    try {
      const response = await fetch("/api/upload", { method: "POST", body: data });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Upload failed.");
      await load();
      setMessage(`${file.name} saved.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Upload failed.");
    } finally {
      setBusy(null);
    }
  }

  if (me && !canRead) return null;
  const missing = REQUIRED.filter((item) => !documents.find((document) => document.documentType === item.type)?.originalFilename).length;

  return (
    <div className="workflow-panel vehicle-docs">
      <div className="vehicle-docs-head">
        <h3>Compliance documents</h3>
        {!loading && <span className={`badge ${missing ? "orange" : "green"}`}>{missing ? `${missing} missing` : "All on file"}</span>}
      </div>
      {loading ? <p className="history-empty">Loading documents...</p> : (
        <ul className="vehicle-doc-list">
          {REQUIRED.map((item) => {
            const document = documents.find((entry) => entry.documentType === item.type);
            const has = Boolean(document?.originalFilename);
            const left = daysLeft(document?.expiryDate ?? null);
            return (
              <li key={item.type} className="vehicle-doc">
                <span className="vehicle-doc-icon"><FileText aria-hidden="true" /></span>
                <div className="vehicle-doc-copy">
                  <strong>{item.type}</strong>
                  <small>
                    {item.category}
                    {has ? `, ${document!.originalFilename}` : ", not uploaded"}
                  </small>
                  {has && (
                    <small className={left !== null && left <= 30 ? "vehicle-doc-warning" : undefined}>
                      {document!.expiryDate ? `Expires ${day(document!.expiryDate)}${left !== null && left < 0 ? ", expired" : left !== null && left <= 30 ? `, in ${left} days` : ""}` : "No expiry date recorded"}
                    </small>
                  )}
                </div>
                <span className={`badge ${has ? "green" : "orange"}`}>{has ? "On file" : "Missing"}</span>
                <div className="vehicle-doc-actions">
                  {has && (
                    <a className="secondary-button" href={`/api/vehicle-documents/${document!.id}/download`} download>
                      <Download aria-hidden="true" /> Download
                    </a>
                  )}
                  {canUpload && (
                    <>
                      <label className="vehicle-doc-expiry">
                        <span>Expiry date</span>
                        <input
                          type="date"
                          value={expiry[item.type] ?? document?.expiryDate?.slice(0, 10) ?? ""}
                          onChange={(event) => setExpiry((current) => ({ ...current, [item.type]: event.target.value }))}
                          disabled={busy !== null}
                        />
                      </label>
                      <label className="upload-button">
                        <Upload aria-hidden="true" /> {busy === item.type ? "Saving..." : has ? "Replace" : "Upload"}
                        <input
                          type="file"
                          accept=".pdf,.jpg,.jpeg,.png,.webp"
                          disabled={busy !== null}
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.currentTarget.value = "";
                            if (file) void upload(item.type, file);
                          }}
                        />
                      </label>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {message && <p className="upload-message" role="status">{message}</p>}
    </div>
  );
}
