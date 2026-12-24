"use client";

import { useState, type FormEvent } from "react";

export function PasswordForm() {
  const [message, setMessage] = useState<{ kind: "error" | "ok"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/me/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword: data.get("current"), newPassword: data.get("next") }),
      });
      if (res.ok) {
        form.reset();
        setMessage({ kind: "ok", text: "Password changed. Your other sessions were signed out." });
      } else if (res.status === 403) {
        setMessage({ kind: "error", text: "The current password is wrong." });
      } else if (res.status === 400) {
        setMessage({ kind: "error", text: "The new password needs at least 8 characters." });
      } else if (res.status === 429) {
        setMessage({ kind: "error", text: "Too many attempts. Wait a few minutes and try again." });
      } else {
        setMessage({ kind: "error", text: "Could not change the password. Try again." });
      }
    } catch {
      setMessage({ kind: "error", text: "Could not reach the server. Try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit}>
      <label className="field">
        Current password
        <input name="current" type="password" autoComplete="current-password" required />
      </label>
      <label className="field">
        New password
        <input name="next" type="password" autoComplete="new-password" minLength={8} required />
      </label>
      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "error" : "notice"}>
          {message.text}
        </p>
      )}
      <button type="submit" className="button" disabled={busy}>
        Change password
      </button>
    </form>
  );
}
