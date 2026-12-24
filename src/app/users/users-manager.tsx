"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

interface ManagedUser {
  id: number;
  email: string;
  role: "admin" | "member";
  active: boolean;
}

type Message = { kind: "error" | "ok"; text: string };

const ERRORS: Record<string, string> = {
  email_taken: "That email already has an account.",
  last_admin: "At least one active Admin is required.",
  own_account: "You can't change your own access or reset your own password here. Use Your account.",
  invalid_request: "Check the details: a valid email and a password of at least 8 characters.",
  forbidden: "Only Admins can manage users.",
  not_signed_in: "You were signed out. Reload and sign in again.",
};

export function UsersManager({ currentUserId }: { currentUserId: number }) {
  const [users, setUsers] = useState<ManagedUser[] | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [resetting, setResetting] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/users");
      if (!res.ok) throw new Error();
      setUsers((await res.json()).users);
    } catch {
      setMessage({ kind: "error", text: "Could not load users. Reload the page." });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Sends one change, shows the outcome, and refreshes the list. */
  async function send(path: string, method: string, body: unknown, success: string): Promise<boolean> {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(path, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const error = ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "";
        setMessage({ kind: "error", text: ERRORS[error] ?? "Something went wrong. Try again." });
        await load(); // so the table never shows a change the server refused
        return false;
      }
      setMessage({ kind: "ok", text: success });
      await load();
      return true;
    } catch {
      setMessage({ kind: "error", text: "Could not reach the server. Try again." });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email"));
    const ok = await send(
      "/api/users",
      "POST",
      { email, password: data.get("password"), role: data.get("role") },
      `Created ${email}.`,
    );
    if (ok) form.reset();
  }

  async function onReset(event: FormEvent<HTMLFormElement>, user: ManagedUser) {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get("password");
    const ok = await send(
      `/api/users/${user.id}/password`,
      "POST",
      { password },
      `Password reset for ${user.email}. They were signed out everywhere.`,
    );
    if (ok) setResetting(null);
  }

  return (
    <>
      <section className="panel">
        <h2>Add a user</h2>
        <form className="form-row" onSubmit={onCreate}>
          <label className="field">
            Email
            <input name="email" type="email" autoComplete="off" required />
          </label>
          <label className="field">
            Temporary password
            <input name="password" type="text" autoComplete="off" minLength={8} required />
          </label>
          <label className="field">
            Role
            <select name="role" defaultValue="member">
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </select>
          </label>
          <button type="submit" className="button" disabled={busy}>
            Add user
          </button>
        </form>
      </section>

      <section className="panel">
        <h2>All users</h2>
        {message && (
          <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "error" : "notice"}>
            {message.text}
          </p>
        )}
        {users === null ? (
          <p className="subtitle">Loading…</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <UserRows
                    key={user.id}
                    user={user}
                    isYou={user.id === currentUserId}
                    busy={busy}
                    resetting={resetting === user.id}
                    onRole={(role) =>
                      send(`/api/users/${user.id}`, "PATCH", { role }, `${user.email} is now ${role === "admin" ? "an Admin" : "a Member"}.`)
                    }
                    onActive={(active) =>
                      send(`/api/users/${user.id}`, "PATCH", { active }, `${user.email} was ${active ? "reactivated" : "deactivated"}.`)
                    }
                    onToggleReset={() => setResetting(resetting === user.id ? null : user.id)}
                    onReset={(event) => onReset(event, user)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function UserRows(props: {
  user: ManagedUser;
  isYou: boolean;
  busy: boolean;
  resetting: boolean;
  onRole: (role: ManagedUser["role"]) => void;
  onActive: (active: boolean) => void;
  onToggleReset: () => void;
  onReset: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const { user } = props;
  return (
    <>
      <tr>
        <td>
          {user.email}
          {props.isYou && <span className="user-role"> (you)</span>}
        </td>
        <td>
          <select
            aria-label={`Role for ${user.email}`}
            value={user.role}
            disabled={props.busy || props.isYou}
            onChange={(e) => props.onRole(e.target.value as ManagedUser["role"])}
          >
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </select>
        </td>
        <td>
          <span className={user.active ? "badge badge-active" : "badge badge-inactive"}>
            {user.active ? "Active" : "Deactivated"}
          </span>
        </td>
        <td>
          {props.isYou ? (
            <a className="link-button" href="/account">
              Change your password
            </a>
          ) : (
            <div className="row-actions">
              <button className="link-button" disabled={props.busy} onClick={props.onToggleReset}>
                Reset password
              </button>
              <button className="link-button" disabled={props.busy} onClick={() => props.onActive(!user.active)}>
                {user.active ? "Deactivate" : "Reactivate"}
              </button>
            </div>
          )}
        </td>
      </tr>
      {props.resetting && (
        <tr className="reset-row">
          <td colSpan={4}>
            <form className="form-row" onSubmit={props.onReset}>
              <label className="field">
                New password for {user.email}
                <input name="password" type="text" autoComplete="off" minLength={8} required />
              </label>
              <button type="submit" className="button" disabled={props.busy}>
                Set password
              </button>
            </form>
          </td>
        </tr>
      )}
    </>
  );
}
