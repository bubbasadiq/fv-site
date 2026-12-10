"use client";

import { useState, type FormEvent } from "react";
import { createAuthClient } from "better-auth/react";

const authClient = createAuthClient();

export default function SignInPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage("");
    setSubmitting(true);

    try {
      const result = await authClient.signIn.email({
        email: email.trim(),
        password,
        callbackURL: "/",
      });

      if (result.error) {
        setErrorMessage(
          result.error.status === 429
            ? "Too many sign-in attempts. Wait a minute, then try again."
            : "Sign-in failed. Check your email and password, or contact your administrator.",
        );
        return;
      }

      window.location.assign("/");
    } catch {
      setErrorMessage("Unable to sign in. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f5f7f4] px-5 py-10 text-[#1a211d]">
      <section className="w-full max-w-md rounded-xl border border-black/10 bg-white p-8 shadow-sm">
        <div className="mb-8">
          <img src="/brand/logo.svg" alt="Frontera Verde Nigeria" width={220} height={44} />
          <h1 className="mt-6 text-2xl font-semibold">Company operations</h1>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label htmlFor="email" className="mb-2 block text-sm font-medium">
              Work email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-[#001f9e] focus:ring-1 focus:ring-[#001f9e]"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-2 block text-sm font-medium">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-3 text-sm outline-none focus:border-[#001f9e] focus:ring-1 focus:ring-[#001f9e]"
            />
          </div>

          {errorMessage && (
            <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
              {errorMessage}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-[#001f9e] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#00187a] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? "Signing in..." : "Sign in"}
          </button>
        </form>

        <p className="mt-6 text-xs leading-5 text-slate-500">
          Access is restricted to accounts provisioned by your administrator.
          Self-service registration is not available.
        </p>
      </section>
    </main>
  );
}
