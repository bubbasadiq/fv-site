"use client";

import { useState, type FormEvent } from "react";
import { createAuthClient } from "better-auth/react";
import { Check } from "lucide-react";

const authClient = createAuthClient();

export default function AccountWorkspace({ name, email }: { name: string; email: string }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    if (next.length < 12) return setMessage("Your new password must be at least 12 characters.");
    if (next !== confirm) return setMessage("The new passwords do not match.");
    if (next === current) return setMessage("Choose a password different from your current one.");
    setSaving(true);
    const result = await authClient.changePassword({ currentPassword: current, newPassword: next, revokeOtherSessions: true });
    setSaving(false);
    if (result.error) {
      setMessage(result.error.message || "Your password could not be changed.");
      return;
    }
    setCurrent("");
    setNext("");
    setConfirm("");
    setMessage("Password changed. Other devices have been signed out.");
  }

  return (
    <div className="module-page">
      <section className="module-hero">
        <div>
          <h1>My account</h1>
          <p className="subheading">{name}, {email}</p>
        </div>
      </section>
      {message && <p className="upload-message" role="status">{message}</p>}
      <form className="workflow-panel" onSubmit={(event) => void submit(event)}>
        <h2>Change password</h2>
        <div className="form-grid">
          <label className="wide">Current password<input type="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} required /></label>
          <label>New password<input type="password" autoComplete="new-password" minLength={12} maxLength={128} value={next} onChange={(event) => setNext(event.target.value)} required /></label>
          <label>Confirm new password<input type="password" autoComplete="new-password" minLength={12} maxLength={128} value={confirm} onChange={(event) => setConfirm(event.target.value)} required /></label>
        </div>
        <div className="form-actions">
          <button className="primary-button" type="submit" disabled={saving}><Check /> {saving ? "Saving..." : "Change password"}</button>
        </div>
      </form>
    </div>
  );
}
