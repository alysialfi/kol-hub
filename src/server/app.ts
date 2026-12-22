import { timingSafeEqual } from "node:crypto";
import { Auth, readCookie, SESSION_COOKIE, SESSION_DAYS, type User } from "./auth";
import type { Config } from "./config";
import { openDb, type Db } from "./db";
import { JobRunner } from "./jobs";
import type { ApifyClient, Clock, SlackSender } from "./ports";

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

    if (route === "POST /api/jobs/tick") {
      if (!tickAuthorized(req)) return json({ error: "unauthorized" }, 401);
      return json({ runs: await jobs.tick() });
    }

    if (route === "GET /api/jobs/status") {
      if (!userFor(req)) return json({ error: "not_signed_in" }, 401);
      return json(jobs.status());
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
