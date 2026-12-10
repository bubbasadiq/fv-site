import "server-only";

import { constants } from "node:fs";
import { access, mkdir } from "node:fs/promises";
import path from "node:path";

export type EnvProblem = { variable: string; problem: string };

/** Origins allowed to call the app: the canonical URL plus any extras. */
export function allowedOrigins(): string[] {
  const origins = new Set<string>();
  const add = (value: string | undefined) => {
    if (!value) return;
    try {
      origins.add(new URL(value.trim()).origin);
    } catch {
      // Reported by checkEnvironment.
    }
  };
  add(process.env.BETTER_AUTH_URL);
  for (const value of (process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? "").split(",")) add(value || undefined);
  return [...origins];
}

/** Checks configuration that would otherwise fail later, at the first request. */
export async function checkEnvironment(): Promise<EnvProblem[]> {
  const problems: EnvProblem[] = [];
  const production = process.env.NODE_ENV === "production";

  const database = process.env.DATABASE_URL;
  if (!database) problems.push({ variable: "DATABASE_URL", problem: "is not set." });
  else if (!/^postgres(ql)?:\/\//.test(database)) problems.push({ variable: "DATABASE_URL", problem: "must be a postgresql:// connection string." });

  const url = process.env.BETTER_AUTH_URL;
  if (!url) problems.push({ variable: "BETTER_AUTH_URL", problem: "is not set. Use the exact public address people open, for example https://ops.fronteraverde.ng." });
  else {
    try {
      const parsed = new URL(url);
      if (production && parsed.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(parsed.hostname)) {
        problems.push({ variable: "BETTER_AUTH_URL", problem: "must use https in production." });
      }
    } catch {
      problems.push({ variable: "BETTER_AUTH_URL", problem: "is not a valid URL." });
    }
  }
  for (const value of (process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? "").split(",").map((item) => item.trim()).filter(Boolean)) {
    try {
      new URL(value);
    } catch {
      problems.push({ variable: "BETTER_AUTH_TRUSTED_ORIGINS", problem: `contains an invalid URL: ${value}` });
    }
  }

  const secret = process.env.BETTER_AUTH_SECRET ?? "";
  if (secret.length < 32) problems.push({ variable: "BETTER_AUTH_SECRET", problem: "must be at least 32 random characters. Generate one with: openssl rand -base64 32" });

  const storage = process.env.FV_DOCUMENT_STORAGE_PATH?.trim();
  if (!storage) problems.push({ variable: "FV_DOCUMENT_STORAGE_PATH", problem: "is not set." });
  else if (!path.isAbsolute(storage)) problems.push({ variable: "FV_DOCUMENT_STORAGE_PATH", problem: "must be an absolute path." });
  else {
    try {
      await mkdir(storage, { recursive: true });
      await access(storage, constants.R_OK | constants.W_OK);
    } catch {
      problems.push({ variable: "FV_DOCUMENT_STORAGE_PATH", problem: `is not writable by the app: ${storage}` });
    }
  }
  return problems;
}
