import { createHmac, randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import type { Db } from "./db";

export const SESSION_COOKIE = "kol_session";
export const SESSION_DAYS = 30;

export interface User {
  id: number;
  email: string;
  role: "admin" | "member";
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return Promise.resolve(false);
  const expected = Buffer.from(hashHex, "hex");
  return new Promise((resolve) =>
    scrypt(password, Buffer.from(saltHex, "hex"), expected.length, (err, derived) =>
      resolve(!err && timingSafeEqual(derived, expected)),
    ),
  );
}

// Verified against when the email is unknown, so both failures cost the same time.
const DUMMY_HASH = hashPassword("dummy-password-for-timing");

const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60_000;

export class Auth {
  /** Failed sign-ins per email in the current window. In memory: a restart forgives, which is fine. */
  private failures = new Map<string, { count: number; since: number }>();

  constructor(
    private db: Db,
    private secret: string,
    private now: () => Date,
  ) {}

  seedAdminIfNoUsers(email: string, password: string) {
    const { n } = this.db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number };
    if (n > 0 || !email || !password) return;
    this.db
      .prepare("INSERT INTO users (email, password_hash, role, created_at) VALUES (?, ?, 'admin', ?)")
      .run(email.trim(), hashPassword(password), this.now().toISOString());
  }

  /** A session token for valid credentials of an active user; null if wrong; "throttled" after too many failures. */
  async signIn(email: string, password: string): Promise<{ token: string; user: User } | null | "throttled"> {
    const key = email.trim().toLowerCase();
    if (this.throttled(key)) return "throttled";

    const row = this.db
      .prepare("SELECT id, email, role, active, password_hash FROM users WHERE email = ?")
      .get(email.trim()) as
      | { id: number; email: string; role: User["role"]; active: number; password_hash: string }
      | undefined;
    const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !ok || !row.active) {
      this.recordFailure(key);
      return null;
    }
    this.failures.delete(key);
    // Housekeeping: expired sessions are only ever dead rows.
    this.db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(this.now().toISOString());

    const token = randomBytes(32).toString("base64url");
    const now = this.now();
    const expires = new Date(now.getTime() + SESSION_DAYS * 86_400_000);
    this.db
      .prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
      .run(this.hash(token), row.id, expires.toISOString(), now.toISOString());
    return { token, user: { id: row.id, email: row.email, role: row.role } };
  }

  /**
   * Changes the signed-in user's own password. Wrong current passwords are throttled on their own counter,
   * so guessing here can't lock the owner out of signing in. Every other session of the user ends; the one
   * making the change stays.
   */
  async changePassword(
    token: string | undefined,
    currentPassword: string,
    newPassword: string,
  ): Promise<"ok" | "not_signed_in" | "wrong_current_password" | "throttled"> {
    const user = this.userForToken(token);
    if (!user) return "not_signed_in";
    const key = `change-password:${user.email.toLowerCase()}`;
    if (this.throttled(key)) return "throttled";

    const row = this.db.prepare("SELECT password_hash FROM users WHERE id = ?").get(user.id) as { password_hash: string };
    if (!(await verifyPassword(currentPassword, row.password_hash))) {
      this.recordFailure(key);
      return "wrong_current_password";
    }
    this.failures.delete(key);

    // The verify above was slow. If an Admin reset the password or deactivated the user meanwhile, the
    // session is gone and the stored hash differs: don't overwrite their change.
    if (!this.userForToken(token)) return "not_signed_in";
    const changed = this.db
      .prepare("UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?")
      .run(hashPassword(newPassword), user.id, row.password_hash).changes;
    if (!changed) return "not_signed_in";
    this.db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?").run(user.id, this.hash(token!));
    return "ok";
  }

  private throttled(key: string): boolean {
    const failed = this.failures.get(key);
    if (failed && this.now().getTime() - failed.since >= FAILURE_WINDOW_MS) this.failures.delete(key);
    return (this.failures.get(key)?.count ?? 0) >= MAX_FAILURES;
  }

  private recordFailure(key: string) {
    const f = this.failures.get(key) ?? { count: 0, since: this.now().getTime() };
    this.failures.set(key, { ...f, count: f.count + 1 });
  }

  userForToken(token: string | undefined): User | null {
    if (!token) return null;
    const row = this.db
      .prepare(
        `SELECT u.id, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
      )
      .get(this.hash(token), this.now().toISOString()) as unknown as User | undefined;
    return row ?? null;
  }

  signOut(token: string | undefined) {
    if (token) this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(this.hash(token));
  }

  private hash(token: string) {
    return createHmac("sha256", this.secret).update(token).digest("hex");
  }
}

export function readCookie(header: string | null, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return undefined;
}
