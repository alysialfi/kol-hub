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

export class Auth {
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

  /** Returns a session token for valid credentials of an active user, else null. */
  async signIn(email: string, password: string): Promise<{ token: string; user: User } | null> {
    const row = this.db
      .prepare("SELECT id, email, role, active, password_hash FROM users WHERE email = ?")
      .get(email.trim()) as
      | { id: number; email: string; role: User["role"]; active: number; password_hash: string }
      | undefined;
    const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !ok || !row.active) return null;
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
