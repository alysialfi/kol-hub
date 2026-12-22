"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

export function LoginForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
      });
      if (res.ok) {
        router.replace("/");
        router.refresh();
      } else if (res.status === 401) {
        setError("Wrong email or password.");
      } else if (res.status === 429) {
        setError("Too many attempts. Wait a few minutes and try again.");
      } else {
        setError("Could not sign in. Try again.");
      }
    } catch {
      setError("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} style={{ display: "grid", gap: "0.75rem" }}>
      <label>
        Email
        <input name="email" type="email" autoComplete="username" required style={{ display: "block", width: "100%" }} />
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" required style={{ display: "block", width: "100%" }} />
      </label>
      {error && <p role="alert" style={{ color: "crimson", margin: 0 }}>{error}</p>}
      <button type="submit" disabled={busy}>Sign in</button>
    </form>
  );
}
