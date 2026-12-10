import "server-only";

import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;

export type VerifiedDocumentType = {
  contentType: "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
  extension: "pdf" | "jpg" | "png" | "webp";
};

export const OFFICE_TYPES = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
} as const;

export type VerifiedAttachmentType =
  | VerifiedDocumentType
  | { contentType: (typeof OFFICE_TYPES)[keyof typeof OFFICE_TYPES]; extension: keyof typeof OFFICE_TYPES };

/**
 * Register attachments also accept Word, Excel and PowerPoint files. They are
 * recognised from their package contents, and macro-enabled files are refused.
 */
export function verifyAttachmentSignature(bytes: Buffer): VerifiedAttachmentType | null {
  const basic = verifyDocumentSignature(bytes);
  if (basic) return basic;
  if (bytes.length < 30 || bytes.readUInt32LE(0) !== 0x04034b50) return null;
  const names = bytes.toString("latin1");
  if (!names.includes("[Content_Types].xml")) return null;
  if (/vbaProject\.bin|vbaData\.xml|activeX/i.test(names)) return null;
  if (names.includes("word/document.xml")) return { contentType: OFFICE_TYPES.docx, extension: "docx" };
  if (names.includes("xl/workbook.xml")) return { contentType: OFFICE_TYPES.xlsx, extension: "xlsx" };
  if (names.includes("ppt/presentation.xml")) return { contentType: OFFICE_TYPES.pptx, extension: "pptx" };
  return null;
}

export function verifyDocumentSignature(
  bytes: Buffer,
): VerifiedDocumentType | null {
  if (
    bytes.length >= 5 &&
    bytes.subarray(0, 5).toString("ascii") === "%PDF-"
  ) {
    return { contentType: "application/pdf", extension: "pdf" };
  }

  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return { contentType: "image/jpeg", extension: "jpg" };
  }

  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    )
  ) {
    return { contentType: "image/png", extension: "png" };
  }

  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { contentType: "image/webp", extension: "webp" };
  }

  return null;
}

function getStorageRoot(): string {
  const configuredPath = process.env.FV_DOCUMENT_STORAGE_PATH?.trim();

  if (!configuredPath) {
    throw new Error("FV_DOCUMENT_STORAGE_PATH is not configured.");
  }

  if (!path.isAbsolute(configuredPath)) {
    throw new Error("Document storage path must be absolute.");
  }

  return path.resolve(configuredPath);
}

export async function savePrivateDocument(
  bytes: Buffer,
  extension: VerifiedAttachmentType["extension"],
): Promise<string> {
  const root = getStorageRoot();
  await mkdir(root, { recursive: true });

  const storageKey = `${randomUUID()}.${extension}`;
  const destination = path.join(/*turbopackIgnore: true*/ root, storageKey);

  // "wx" refuses to overwrite an existing file.
  await writeFile(destination, bytes, { flag: "wx", mode: 0o600 });

  return storageKey;
}

export async function removePrivateDocument(
  storageKey: string,
): Promise<void> {
  if (!/^[0-9a-f-]{36}\.(pdf|jpg|png|webp|docx|xlsx|pptx)$/i.test(storageKey)) {
    throw new Error("Invalid document storage key.");
  }

  const root = getStorageRoot();
  const destination = path.join(root, storageKey);

  const relative = path.relative(root, destination);
  if (
    relative.startsWith("..") ||
    path.isAbsolute(relative)
  ) {
    throw new Error("Document path is outside the storage directory.");
  }

  const { unlink } = await import("node:fs/promises");
  await unlink(destination);
}

export async function readPrivateDocument(
  storageKey: string,
): Promise<Buffer> {
  if (!/^[0-9a-f-]{36}\.(pdf|jpg|png|webp|docx|xlsx|pptx)$/i.test(storageKey)) {
    throw new Error("Invalid document storage key.");
  }

  const root = getStorageRoot();
  const destination = path.join(root, storageKey);
  const relative = path.relative(root, destination);

  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Document path is outside the storage directory.");
  }

  const { readFile } = await import("node:fs/promises");
  return readFile(destination);
}