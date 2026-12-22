import { describe, expect, it } from "vitest";
import { ADMIN, startApp } from "./harness";

describe("sign-in", () => {
  it("answers an unauthenticated API call with an explicit not-signed-in response", async () => {
    const { call } = startApp();
    const res = await call("/api/me");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "not_signed_in" });
  });

  it("seeds the configured Admin on start and lets them sign in with a long-lived session", async () => {
    const { signIn, call } = startApp();
    const { res, cookie } = await signIn();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ user: { email: ADMIN.email, role: "admin" } });

    const setCookie = res.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    const maxAge = Number(/Max-Age=(\d+)/i.exec(setCookie)?.[1]);
    expect(maxAge).toBeGreaterThanOrEqual(7 * 24 * 3600); // survives browser restarts

    const me = await call("/api/me", { cookie });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ user: { email: ADMIN.email } });
  });

  it("rejects a wrong password and an unknown email the same way", async () => {
    const { signIn } = startApp();
    const wrong = await signIn({ email: ADMIN.email, password: "nope" });
    const unknown = await signIn({ email: "who@example.com", password: ADMIN.password });
    for (const { res, cookie } of [wrong, unknown]) {
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "invalid_credentials" });
      expect(cookie).toBeUndefined();
    }
  });

  it("matches the email case-insensitively", async () => {
    const { signIn } = startApp();
    const { res } = await signIn({ email: "Admin@Example.com", password: ADMIN.password });
    expect(res.status).toBe(200);
  });

  it("rejects a deactivated user, including one who is already signed in", async () => {
    const t = startApp();
    const { cookie } = await t.signIn();
    t.app.db.prepare("UPDATE users SET active = 0").run(); // fixture until the user-admin ticket adds the API
    expect((await t.call("/api/me", { cookie })).status).toBe(401);
    const again = await t.signIn();
    expect(again.res.status).toBe(401);
  });

  it("seeds nothing when users already exist", async () => {
    const first = startApp();
    const second = startApp({
      dataDir: first.config.dataDir,
      initialAdminEmail: "other@example.com",
      initialAdminPassword: "another password",
    });
    const { res } = await second.signIn({ email: "other@example.com", password: "another password" });
    expect(res.status).toBe(401);
    expect((await second.signIn()).res.status).toBe(200);
  });

  it("ends the session on sign-out", async () => {
    const { signIn, post, call } = startApp();
    const { cookie } = await signIn();
    const out = await post("/api/auth/logout", undefined, { cookie });
    expect(out.status).toBe(200);
    expect((await call("/api/me", { cookie })).status).toBe(401);
  });
});

describe("repeated failed sign-ins", () => {
  it("block that email for a while, even with the right password, then allow it again", async () => {
    const { signIn, clock } = startApp();
    for (let i = 0; i < 10; i++) {
      expect((await signIn({ email: ADMIN.email, password: "wrong" })).res.status).toBe(401);
    }
    const blocked = await signIn();
    expect(blocked.res.status).toBe(429);
    expect(blocked.cookie).toBeUndefined();

    clock.advanceMinutes(16);
    expect((await signIn()).res.status).toBe(200);
  });

  it("do not block other emails, and a successful sign-in clears the count", async () => {
    const { signIn } = startApp();
    for (let i = 0; i < 9; i++) await signIn({ email: ADMIN.email, password: "wrong" });
    expect((await signIn({ email: "someone@example.com", password: "x" })).res.status).toBe(401);
    expect((await signIn()).res.status).toBe(200);
    for (let i = 0; i < 9; i++) await signIn({ email: ADMIN.email, password: "wrong" });
    expect((await signIn()).res.status).toBe(200);
  });
});
