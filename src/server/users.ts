import { hashPassword, type User } from "./auth";
import type { Db } from "./db";

export interface ManagedUser extends User {
  active: boolean;
  createdAt: string;
}

interface Row {
  id: number;
  email: string;
  role: User["role"];
  active: number;
  created_at: string;
}

const toUser = (r: Row): ManagedUser => ({
  id: r.id,
  email: r.email,
  role: r.role,
  active: r.active === 1,
  createdAt: r.created_at,
});

export const MIN_PASSWORD_LENGTH = 8;
/** Bounds the work of hashing: scrypt on a huge string would stall the server. */
export const MAX_PASSWORD_LENGTH = 256;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const isEmail = (v: unknown): v is string => typeof v === "string" && EMAIL.test(v.trim());
export const isPassword = (v: unknown): v is string => typeof v === "string" && v.length >= MIN_PASSWORD_LENGTH && v.length <= MAX_PASSWORD_LENGTH;
export const isRole = (v: unknown): v is User["role"] => v === "admin" || v === "member";

export class Users {
  constructor(
    private db: Db,
    private now: () => Date,
  ) {}

  create(email: string, password: string, role: User["role"]): ManagedUser | "email_taken" {
    if (this.db.prepare("SELECT 1 FROM users WHERE email = ?").get(email.trim())) return "email_taken";
    const result = this.db
      .prepare("INSERT INTO users (email, password_hash, role, created_at) VALUES (?, ?, ?, ?)")
      .run(email.trim(), hashPassword(password), role, this.now().toISOString());
    return this.get(Number(result.lastInsertRowid))!;
  }

  /**
   * Sets a new password and ends every session of that user. Admins reset their own password on the
   * account page instead, where the current password is checked.
   */
  resetPassword(actingUserId: number, id: number, password: string): true | "not_found" | "own_account" {
    if (id === actingUserId) return "own_account";
    const changed = this.db
      .prepare("UPDATE users SET password_hash = ? WHERE id = ?")
      .run(hashPassword(password), id).changes;
    if (!changed) return "not_found";
    this.endSessions(id);
    return true;
  }

  /**
   * Changes a user's role and/or active flag. The last active Admin can't be demoted or deactivated.
   * Deactivating ends the user's sessions on the spot. Nobody changes their own role or active flag here:
   * demoting or deactivating yourself would just lock you out of the page you're using.
   */
  update(
    actingUserId: number,
    id: number,
    change: { role?: User["role"]; active?: boolean },
  ): ManagedUser | "not_found" | "last_admin" | "own_account" {
    const current = this.get(id);
    if (!current) return "not_found";
    const role = change.role ?? current.role;
    const active = change.active ?? current.active;

    const staysActiveAdmin = role === "admin" && active;
    if (current.role === "admin" && current.active && !staysActiveAdmin) {
      const { n } = this.db
        .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1")
        .get() as { n: number };
      if (n <= 1) return "last_admin";
    }

    if (id === actingUserId && (role !== current.role || active !== current.active)) return "own_account";

    this.db.prepare("UPDATE users SET role = ?, active = ? WHERE id = ?").run(role, active ? 1 : 0, id);
    if (!active) this.endSessions(id);
    return this.get(id)!;
  }

  endSessions(id: number) {
    this.db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
  }

  list(): ManagedUser[] {
    const rows = this.db
      .prepare("SELECT id, email, role, active, created_at FROM users ORDER BY email")
      .all() as unknown as Row[];
    return rows.map(toUser);
  }

  get(id: number): ManagedUser | null {
    const row = this.db
      .prepare("SELECT id, email, role, active, created_at FROM users WHERE id = ?")
      .get(id) as Row | undefined;
    return row ? toUser(row) : null;
  }
}
