import { timingSafeEqual } from "node:crypto";
import { Auth, readCookie, SESSION_COOKIE, SESSION_DAYS, type User } from "./auth";
import type { Config } from "./config";
import { openDb, type Db } from "./db";
import { JobRunner } from "./jobs";
import type { ApifyClient, Clock, SlackSender } from "./ports";
import { isEmail, isPassword, isRole, MAX_PASSWORD_LENGTH, Users } from "./users";

export interface AppDeps {
  config: Config;
  clock: Clock;
  apify: ApifyClient;
  slack: SlackSender;
}

export interface App {
  /** The whole server API: a Request in, a Response out. */
  handle(request: Request): Promise<Response>;
  /** The signed-in user for a Cookie header, for server-rendered pages. */
  userForCookie(cookieHeader: string | null): User | null;
  /** Exposed for test fixtures only. */
  db: Db;
  close(): void;
}

const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  Response.json(body, { status, headers });

export function createApp(deps: AppDeps): App {
  const { config, clock } = deps;
  const db = openDb(config.dataDir);
  const auth = new Auth(db, config.sessionSecret, () => clock.now());
  auth.seedAdminIfNoUsers(config.initialAdminEmail, config.initialAdminPassword);

  const users = new Users(db, () => clock.now());
  const jobs = new JobRunner({ db, config, clock, apify: deps.apify, slack: deps.slack });

  const secure = config.publicBaseUrl.startsWith("https://") ? "; Secure" : "";
  const sessionCookie = (value: string, maxAge: number) =>
    `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;

  const userFor = (req: Request) => auth.userForToken(readCookie(req.headers.get("cookie"), SESSION_COOKIE));

  function tickAuthorized(req: Request) {
    const given = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
    if (!config.jobTickSecret || !given) return false;
    const a = Buffer.from(given);
    const b = Buffer.from(config.jobTickSecret);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async function handle(req: Request): Promise<Response> {
    const { pathname } = new URL(req.url);
    const route = `${req.method} ${pathname}`;

    if (route === "POST /api/auth/login") {
      const body = (await req.json().catch(() => null)) as { email?: unknown; password?: unknown } | null;
      if (typeof body?.email !== "string" || typeof body.password !== "string") {
        return json({ error: "invalid_request" }, 400);
      }
      const result = await auth.signIn(body.email, body.password);
      if (result === "throttled") return json({ error: "too_many_attempts" }, 429);
      if (!result) return json({ error: "invalid_credentials" }, 401);
      return json({ user: result.user }, 200, {
        "set-cookie": sessionCookie(result.token, SESSION_DAYS * 86_400),
      });
    }

    if (route === "POST /api/auth/logout") {
      auth.signOut(readCookie(req.headers.get("cookie"), SESSION_COOKIE));
      return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) });
    }

    if (route === "GET /api/me") {
      const user = userFor(req);
      return user ? json({ user }) : json({ error: "not_signed_in" }, 401);
    }

    if (route === "POST /api/me/password") {
      if (!userFor(req)) return json({ error: "not_signed_in" }, 401);
      const body = (await req.json().catch(() => null)) as { currentPassword?: unknown; newPassword?: unknown } | null;
      if (
        typeof body?.currentPassword !== "string" ||
        body.currentPassword.length > MAX_PASSWORD_LENGTH ||
        !isPassword(body.newPassword)
      ) {
        return json({ error: "invalid_request" }, 400);
      }
      const result = await auth.changePassword(
        readCookie(req.headers.get("cookie"), SESSION_COOKIE),
        body.currentPassword,
        body.newPassword,
      );
      if (result === "throttled") return json({ error: "too_many_attempts" }, 429);
      if (result !== "ok") return json({ error: result }, result === "wrong_current_password" ? 403 : 401);
      return json({ ok: true });
    }

    if (route === "POST /api/jobs/tick") {
      if (!tickAuthorized(req)) return json({ error: "unauthorized" }, 401);
      return json({ runs: await jobs.tick() });
    }

    if (route === "GET /api/jobs/status") {
      if (!userFor(req)) return json({ error: "not_signed_in" }, 401);
      return json(jobs.status());
    }

    if (/^\/api\/users(\/|$)/.test(pathname)) {
      const user = userFor(req);
      if (!user) return json({ error: "not_signed_in" }, 401);
      if (user.role !== "admin") return json({ error: "forbidden" }, 403);

      if (route === "GET /api/users") return json({ users: users.list() });

      if (route === "POST /api/users") {
        const body = (await req.json().catch(() => null)) as { email?: unknown; password?: unknown; role?: unknown } | null;
        if (!isEmail(body?.email) || !isPassword(body.password) || !isRole(body.role)) {
          return json({ error: "invalid_request" }, 400);
        }
        const created = users.create(body.email, body.password, body.role);
        if (created === "email_taken") return json({ error: "email_taken" }, 409);
        return json({ user: created }, 201);
      }

      const reset = /^POST \/api\/users\/(\d+)\/password$/.exec(route);
      if (reset) {
        const body = (await req.json().catch(() => null)) as { password?: unknown } | null;
        if (!isPassword(body?.password)) return json({ error: "invalid_request" }, 400);
        const done = users.resetPassword(user.id, Number(reset[1]), body.password);
        if (done === "not_found") return json({ error: "not_found" }, 404);
        if (done === "own_account") return json({ error: "own_account" }, 409);
        return json({ ok: true });
      }

      const edit = /^PATCH \/api\/users\/(\d+)$/.exec(route);
      if (edit) {
        const body = (await req.json().catch(() => null)) as { role?: unknown; active?: unknown } | null;
        const hasRole = body?.role !== undefined;
        const hasActive = body?.active !== undefined;
        if (!body || (!hasRole && !hasActive) || (hasRole && !isRole(body.role)) || (hasActive && typeof body.active !== "boolean")) {
          return json({ error: "invalid_request" }, 400);
        }
        const updated = users.update(user.id, Number(edit[1]), {
          role: hasRole ? (body.role as "admin" | "member") : undefined,
          active: hasActive ? (body.active as boolean) : undefined,
        });
        if (updated === "not_found") return json({ error: "not_found" }, 404);
        if (updated === "last_admin" || updated === "own_account") return json({ error: updated }, 409);
        return json({ user: updated });
      }
    }

    return json({ error: "not_found" }, 404);
  }

  return {
    handle,
    userForCookie: (header) => auth.userForToken(readCookie(header, SESSION_COOKIE)),
    db,
    close: () => db.close(),
  };
}
