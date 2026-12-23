import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { createApp, type App } from "@/server/app";
import type { Config } from "@/server/config";
import type { ApifyClient, Clock, SlackSender } from "@/server/ports";

export class FakeClock implements Clock {
  constructor(private current: Date) {}
  now() {
    return new Date(this.current);
  }
  set(date: Date | string) {
    this.current = new Date(date);
  }
  advanceMinutes(minutes: number) {
    this.current = new Date(this.current.getTime() + minutes * 60_000);
  }
}

export class FakeApify implements ApifyClient {
  calls: { actorId: string; input: unknown }[] = [];
  async runActor(actorId: string, input: unknown) {
    this.calls.push({ actorId, input });
    return { items: [], costUsd: 0 };
  }
}

export class FakeSlack implements SlackSender {
  sent: string[] = [];
  async send(text: string) {
    this.sent.push(text);
  }
}

export const ADMIN = { email: "admin@example.com", password: "correct horse battery" };
export const TICK_SECRET = "tick-secret-for-tests";

const dirs: string[] = [];
const apps: App[] = [];
afterEach(() => {
  for (const app of apps.splice(0)) app.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export function startApp(overrides: Partial<Config> = {}, startAt = "2026-01-05T00:00:00Z") {
  const root = mkdtempSync(join(tmpdir(), "kol-test-"));
  dirs.push(root);
  const config: Config = {
    sessionSecret: "session-secret-for-tests",
    initialAdminEmail: ADMIN.email,
    initialAdminPassword: ADMIN.password,
    jobTickSecret: TICK_SECRET,
    publicBaseUrl: "http://localhost:3000",
    dataDir: join(root, "data"),
    backupDir: join(root, "backup"),
    apifyToken: "apify-token-for-tests",
    ...overrides,
  };
  const clock = new FakeClock(new Date(startAt));
  const apify = new FakeApify();
  const slack = new FakeSlack();
  const app = createApp({ config, clock, apify, slack });
  apps.push(app);

  const call = (path: string, init: RequestInit & { cookie?: string } = {}) => {
    const { cookie, ...rest } = init;
    const headers = new Headers(rest.headers);
    if (cookie) headers.set("cookie", cookie);
    return app.handle(new Request(`http://localhost:3000${path}`, { ...rest, headers }));
  };

  const post = (path: string, body?: unknown, init: RequestInit & { cookie?: string } = {}) =>
    call(path, {
      ...init,
      method: "POST",
      headers: { "content-type": "application/json", ...(init.headers as object) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  /** Signs in and returns the cookie header to send on later calls. */
  const signIn = async (credentials = ADMIN) => {
    const res = await post("/api/auth/login", credentials);
    const setCookie = res.headers.get("set-cookie");
    return { res, cookie: setCookie ? setCookie.split(";")[0] : undefined };
  };

  const tick = (secret: string | null = TICK_SECRET) =>
    post("/api/jobs/tick", undefined, {
      headers: secret === null ? {} : { authorization: `Bearer ${secret}` },
    });

  return { app, config, clock, apify, slack, call, post, signIn, tick, root };
}
