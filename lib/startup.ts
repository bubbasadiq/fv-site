import "server-only";

import { checkEnvironment } from "./env";

/** Reports misconfiguration at startup and stops a production server that has any. */
export async function runStartupChecks(): Promise<void> {
  const problems = await checkEnvironment();
  if (problems.length === 0) return;
  const report = problems.map((item) => `  ${item.variable} ${item.problem}`).join("\n");
  console.error(`\nFrontera Verde Operations cannot start safely:\n${report}\n`);
  if (process.env.NODE_ENV === "production" && process.env.FV_ALLOW_INVALID_ENV !== "1") {
    process.exit(1);
  }
}
