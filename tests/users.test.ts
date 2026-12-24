import { describe, expect, it } from "vitest";
import { ADMIN, startApp } from "./harness";

const MEMBER = { email: "member@example.com", password: "temporary-pass-1" };

async function adminWith(t: ReturnType<typeof startApp>) {
  const { cookie } = await t.signIn();
  const createMember = (overrides: object = {}) =>
    t.post("/api/users", { ...MEMBER, role: "member", ...overrides }, { cookie });
  return { cookie: cookie!, createMember };
}

describe("creating users", () => {
  it("lets an Admin create a user who can then sign in", async () => {
    const t = startApp();
    const { createMember } = await adminWith(t);

    const res = await createMember();
    expect(res.status).toBe(201);
    expect((await res.json()).user).toMatchObject({ email: MEMBER.email, role: "member", active: true });

    const signedIn = await t.signIn(MEMBER);
    expect(signedIn.res.status).toBe(200);
  });

  it("rejects a duplicate email, ignoring case, and leaves the existing user untouched", async () => {
    const t = startApp();
    const { createMember } = await adminWith(t);
    await createMember();

    const dup = await createMember({ email: "MEMBER@example.com", password: "another-pass-9" });
    expect(dup.status).toBe(409);
    expect((await dup.json()).error).toBe("email_taken");
    expect((await t.signIn(MEMBER)).res.status).toBe(200);
  });

  it("rejects a malformed email, a short password and an unknown role", async () => {
    const t = startApp();
    const { createMember } = await adminWith(t);

    for (const bad of [
      { email: "not-an-email" },
      { password: "short" },
      { password: "x".repeat(257) },
      { role: "owner" },
      { email: 5 },
    ]) {
      const res = await createMember(bad);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("invalid_request");
    }
  });
});

describe("who may manage users", () => {
  it("rejects signed-out callers with 401 and Members with 403 on every user-admin endpoint", async () => {
    const t = startApp();
    const admin = await adminWith(t);
    await admin.createMember();
    const member = (await t.signIn(MEMBER)).cookie!;

    const calls = (cookie?: string) => [
      t.call("/api/users", { cookie }),
      t.post("/api/users", { email: "x@example.com", password: "long-enough-1", role: "member" }, { cookie }),
      t.post("/api/users/1/password", { password: "long-enough-2" }, { cookie }),
      t.call("/api/users/1", { method: "PATCH", cookie, body: JSON.stringify({ role: "member" }) }),
    ];

    for (const res of await Promise.all(calls())) expect(res.status).toBe(401);
    for (const res of await Promise.all(calls(member))) expect(res.status).toBe(403);
  });
});

describe("resetting a password", () => {
  it("replaces the password, so the old one stops working and the user's open sessions end", async () => {
    const t = startApp();
    const admin = await adminWith(t);
    const created = (await (await admin.createMember()).json()).user;
    const openSession = (await t.signIn(MEMBER)).cookie!;

    const res = await t.post(`/api/users/${created.id}/password`, { password: "brand-new-pass-2" }, { cookie: admin.cookie });
    expect(res.status).toBe(200);

    expect((await t.signIn(MEMBER)).res.status).toBe(401);
    expect((await t.signIn({ ...MEMBER, password: "brand-new-pass-2" })).res.status).toBe(200);
    expect((await t.call("/api/me", { cookie: openSession })).status).toBe(401);
  });

  it("answers 404 for an unknown user and 400 for a short password", async () => {
    const t = startApp();
    const admin = await adminWith(t);
    const created = (await (await admin.createMember()).json()).user;

    const missing = await t.post("/api/users/999/password", { password: "long-enough-1" }, { cookie: admin.cookie });
    expect(missing.status).toBe(404);
    const short = await t.post(`/api/users/${created.id}/password`, { password: "short" }, { cookie: admin.cookie });
    expect(short.status).toBe(400);
    expect((await t.signIn(MEMBER)).res.status).toBe(200);
  });
});

describe("roles and deactivation", () => {
  const patch = (t: ReturnType<typeof startApp>, id: number, body: unknown, cookie: string) =>
    t.call(`/api/users/${id}`, { method: "PATCH", cookie, body: JSON.stringify(body) });

  it("sets roles, and refuses to demote or deactivate the last active Admin", async () => {
    const t = startApp();
    const admin = await adminWith(t);
    const adminId = (await (await t.call("/api/me", { cookie: admin.cookie })).json()).user.id;
    const memberId = (await (await admin.createMember()).json()).user.id;

    // The only Admin can't step down or be switched off.
    for (const body of [{ role: "member" }, { active: false }]) {
      const res = await patch(t, adminId, body, admin.cookie);
      expect(res.status).toBe(409);
      expect((await res.json()).error).toBe("last_admin");
    }

    // Promote the member, who then demotes the original Admin: the member is now the only Admin.
    const promoted = await patch(t, memberId, { role: "admin" }, admin.cookie);
    expect(promoted.status).toBe(200);
    expect((await promoted.json()).user.role).toBe("admin");
    const second = (await t.signIn(MEMBER)).cookie!;
    expect((await patch(t, adminId, { role: "member" }, second)).status).toBe(200);

    // Now the original is a plain Member: the last Admin can't be touched, by anyone.
    const original = (await t.signIn()).cookie!;
    expect((await patch(t, memberId, { active: false }, second)).status).toBe(409);
    expect((await patch(t, memberId, { role: "member" }, original)).status).toBe(403);
  });

  it("doesn't let an Admin change their own role or active flag, or reset their own password here", async () => {
    const t = startApp();
    const admin = await adminWith(t);
    const adminId = (await (await t.call("/api/me", { cookie: admin.cookie })).json()).user.id;
    await admin.createMember({ role: "admin" });

    for (const body of [{ role: "member" }, { active: false }]) {
      const res = await patch(t, adminId, body, admin.cookie);
      expect(res.status).toBe(409);
      expect((await res.json()).error).toBe("own_account");
    }
    const reset = await t.post(`/api/users/${adminId}/password`, { password: "long-enough-9" }, { cookie: admin.cookie });
    expect(reset.status).toBe(409);
    expect((await reset.json()).error).toBe("own_account");

    // Nothing changed: still an active Admin, same password, same session.
    expect((await t.call("/api/me", { cookie: admin.cookie })).status).toBe(200);
    expect((await t.signIn()).res.status).toBe(200);
  });

  it("does not count a deactivated Admin as an active one", async () => {
    const t = startApp();
    const admin = await adminWith(t);
    const adminId = (await (await t.call("/api/me", { cookie: admin.cookie })).json()).user.id;
    const second = (await (await admin.createMember({ role: "admin" })).json()).user.id;
    expect((await patch(t, second, { active: false }, admin.cookie)).status).toBe(200);

    expect((await patch(t, adminId, { role: "member" }, admin.cookie)).status).toBe(409);
  });

  it("ends a deactivated user's sessions immediately and blocks sign-in until reactivated", async () => {
    const t = startApp();
    const admin = await adminWith(t);
    const memberId = (await (await admin.createMember()).json()).user.id;
    const memberCookie = (await t.signIn(MEMBER)).cookie!;
    expect((await t.call("/api/me", { cookie: memberCookie })).status).toBe(200);

    expect((await patch(t, memberId, { active: false }, admin.cookie)).status).toBe(200);
    expect((await t.call("/api/me", { cookie: memberCookie })).status).toBe(401);
    expect((await t.signIn(MEMBER)).res.status).toBe(401);

    expect((await patch(t, memberId, { active: true }, admin.cookie)).status).toBe(200);
    expect((await t.signIn(MEMBER)).res.status).toBe(200);
    // The old session stays dead: reactivating doesn't resurrect it.
    expect((await t.call("/api/me", { cookie: memberCookie })).status).toBe(401);
  });

  it("answers 404 for an unknown user and 400 for an invalid change", async () => {
    const t = startApp();
    const admin = await adminWith(t);
    const memberId = (await (await admin.createMember()).json()).user.id;

    expect((await patch(t, 999, { role: "member" }, admin.cookie)).status).toBe(404);
    for (const bad of [{}, { role: "owner" }, { active: "no" }]) {
      expect((await patch(t, memberId, bad, admin.cookie)).status).toBe(400);
    }
  });
});

describe("changing your own password", () => {
  const change = (t: ReturnType<typeof startApp>, body: unknown, cookie?: string) =>
    t.post("/api/me/password", body, { cookie });

  it("works for any signed-in user who gives the current password, and ends their other sessions", async () => {
    const t = startApp();
    const admin = await adminWith(t);
    await admin.createMember();
    const here = (await t.signIn(MEMBER)).cookie!;
    const elsewhere = (await t.signIn(MEMBER)).cookie!;

    const res = await change(t, { currentPassword: MEMBER.password, newPassword: "my-own-new-pass-3" }, here);
    expect(res.status).toBe(200);

    expect((await t.signIn(MEMBER)).res.status).toBe(401);
    expect((await t.signIn({ ...MEMBER, password: "my-own-new-pass-3" })).res.status).toBe(200);
    expect((await t.call("/api/me", { cookie: here })).status).toBe(200);
    expect((await t.call("/api/me", { cookie: elsewhere })).status).toBe(401);
  });

  it("refuses a wrong current password, a short new one, and signed-out callers", async () => {
    const t = startApp();
    const admin = await adminWith(t);
    await admin.createMember();
    const here = (await t.signIn(MEMBER)).cookie!;

    const wrong = await change(t, { currentPassword: "not-my-password", newPassword: "my-own-new-pass-3" }, here);
    expect(wrong.status).toBe(403);
    expect((await wrong.json()).error).toBe("wrong_current_password");
    expect((await change(t, { currentPassword: MEMBER.password, newPassword: "short" }, here)).status).toBe(400);
    expect((await change(t, { currentPassword: MEMBER.password, newPassword: "my-own-new-pass-3" })).status).toBe(401);
    expect((await t.signIn(MEMBER)).res.status).toBe(200);
  });

  it("throttles repeated wrong current passwords without locking the owner out of sign-in", async () => {
    const t = startApp();
    const admin = await adminWith(t);
    await admin.createMember();
    const here = (await t.signIn(MEMBER)).cookie!;

    for (let i = 0; i < 10; i++) {
      await change(t, { currentPassword: "guess", newPassword: "my-own-new-pass-3" }, here);
    }
    const res = await change(t, { currentPassword: MEMBER.password, newPassword: "my-own-new-pass-3" }, here);
    expect(res.status).toBe(429);
    // Someone with a stolen session can't use this to block the real owner from signing in.
    expect((await t.signIn(MEMBER)).res.status).toBe(200);
  });

  it("rejects oversized passwords instead of hashing them", async () => {
    const t = startApp();
    const admin = await adminWith(t);
    await admin.createMember();
    const here = (await t.signIn(MEMBER)).cookie!;

    const big = "x".repeat(257);
    expect((await change(t, { currentPassword: big, newPassword: "my-own-new-pass-3" }, here)).status).toBe(400);
    expect((await change(t, { currentPassword: MEMBER.password, newPassword: big }, here)).status).toBe(400);
  });
});
