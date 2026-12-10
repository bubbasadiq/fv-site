// Runs once when the server starts. Misconfiguration is reported here, naming
// the variable to fix, instead of surfacing later as a failed sign-in or upload.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { runStartupChecks } = await import("./lib/startup");
    await runStartupChecks();
  }
}
