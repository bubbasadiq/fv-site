"use client";

import { FileSpreadsheet, FileText } from "lucide-react";

/** Link that downloads a list as Excel or a record as Word from /api/exports. */
export default function DownloadLink({ params, format }: { params: Record<string, string | undefined | null>; format: "xlsx" | "docx" }) {
  const query = new URLSearchParams({ format });
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value);
  const Icon = format === "xlsx" ? FileSpreadsheet : FileText;
  return (
    <a className="secondary-button download-link" href={`/api/exports?${query.toString()}`} download>
      <Icon aria-hidden="true" /> {format === "xlsx" ? "Excel" : "Word"}
    </a>
  );
}
