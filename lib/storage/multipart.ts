import "server-only";

import path from "node:path";
import { MAX_DOCUMENT_SIZE } from "./vehicle-documents";

export const MAX_MULTIPART_SIZE = MAX_DOCUMENT_SIZE + 64 * 1024;

type Result = { ok: true; formData: FormData } | { ok: false; status: number; error: string };

/** Same-origin check against the canonical BETTER_AUTH_URL, for multipart writes. */
export function sameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin");
  const expectedOrigin = process.env.BETTER_AUTH_URL;
  if (!origin || !expectedOrigin) return false;
  try {
    return new URL(origin).origin === new URL(expectedOrigin).origin;
  } catch {
    return false;
  }
}

/** Reads a multipart body with a hard size cap enforced while streaming. */
export async function readBoundedFormData(request: Request): Promise<Result> {
  const contentType = request.headers.get("content-type");
  if (!contentType?.toLowerCase().startsWith("multipart/form-data;")) {
    return { ok: false, status: 400, error: "A valid multipart form is required." };
  }
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null && (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_MULTIPART_SIZE)) {
    return { ok: false, status: 413, error: "The upload request is too large." };
  }
  const reader = request.body?.getReader();
  if (!reader) return { ok: false, status: 400, error: "A multipart request body is required." };

  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_MULTIPART_SIZE) {
        await reader.cancel();
        return { ok: false, status: 413, error: "The upload request is too large." };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "The multipart request body could not be read." };
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const formData = await new Response(body, { headers: { "Content-Type": contentType } }).formData();
    return { ok: true, formData };
  } catch {
    return { ok: false, status: 400, error: "A valid multipart form is required." };
  }
}

export function safeOriginalFilename(value: string): string {
  const base = path.basename(value.replace(/\\/g, "/"));
  const cleaned = base
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[<>:"|?*]/g, "_")
    .trim()
    .slice(0, 255);
  return cleaned || "document";
}

export function contentDisposition(filename: string): string {
  const safe = filename.replace(/[\r\n"]/g, "_");
  return `attachment; filename="${safe.replace(/[^\x20-\x7E]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}
