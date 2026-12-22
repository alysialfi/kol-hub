import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { startApp } from "./harness";

// Backup is due nightly at 02:00 Asia/Jakarta (UTC+7) = 19:00 UTC the evening before.
const BACKUP = "nightly-backup";

type Run = { job: string; status: string };
const ran = async (res: Response) => ((await res.json()) as { runs: Run[] }).runs;

describe("POST /api/jobs/tick", () => {
  it("rejects calls without the secret or with a wrong one, and runs nothing", async () => {
    const t = startApp();
    expect((await t.tick(null)).status).toBe(401);
    expect((await t.tick("wrong")).status).toBe(401);
    const { cookie } = await t.signIn();
    const status = await (await t.call("/api/jobs/status", { cookie })).json();
    expect(status.lastTickAt).toBeNull();
    expect(status.runs).toEqual([]);
  });

  it("rejects every call when no secret is configured", async () => {
    const t = startApp({ jobTickSecret: "" });
    expect((await t.tick("")).status).toBe(401);
  });

  it("runs a due job, records the run and stores the time of the tick", async () => {
    const t = startApp(); // 07:00 Jakarta: today's 02:00 backup is due
    const res = await t.tick();
    expect(res.status).toBe(200);
    expect(await ran(res)).toEqual([{ job: BACKUP, status: "succeeded" }]);

    const { cookie } = await t.signIn();
    const status = await (await t.call("/api/jobs/status", { cookie })).json();
    expect(status.lastTickAt).toBe("2026-01-05T00:00:00.000Z");
    expect(status.runs).toMatchObject([{ job: BACKUP, status: "succeeded" }]);
  });

  it("does not run a job again until its next due time, and updates the tick time every tick", async () => {
    const t = startApp();
    await t.tick();
    t.clock.advanceMinutes(15);
    expect(await ran(await t.tick())).toEqual([]);

    t.clock.set("2026-01-05T18:45:00Z"); // 01:45 Jakarta, next day's slot not reached
    expect(await ran(await t.tick())).toEqual([]);
    const { cookie } = await t.signIn();
    expect((await (await t.call("/api/jobs/status", { cookie })).json()).lastTickAt).toBe(
      "2026-01-05T18:45:00.000Z",
    );

    t.clock.set("2026-01-05T19:00:00Z"); // 02:00 Jakarta
    expect(await ran(await t.tick())).toEqual([{ job: BACKUP, status: "succeeded" }]);
  });

  it("runs a job missed while no ticks arrived once, on the next tick", async () => {
    const t = startApp();
    await t.tick();
    t.clock.set("2026-01-09T10:00:00Z"); // four days with no ticks
    expect(await ran(await t.tick())).toEqual([{ job: BACKUP, status: "succeeded" }]);
    expect(await ran(await t.tick())).toEqual([]);
  });

  it("never runs the same job twice at once", async () => {
    const t = startApp();
    const [a, b] = await Promise.all([t.tick(), t.tick()]);
    const all = [...(await ran(a)), ...(await ran(b))];
    expect(all).toEqual([{ job: BACKUP, status: "succeeded" }]);
  });

  it("gives up on a run left 'running' by a killed process so the job is not stuck", async () => {
    const t = startApp();
    t.app.db // fixture: a run abandoned two hours ago
      .prepare("INSERT INTO job_runs (job, status, started_at) VALUES (?, 'running', ?)")
      .run(BACKUP, "2026-01-04T22:00:00.000Z");
    expect(await ran(await t.tick())).toEqual([{ job: BACKUP, status: "succeeded" }]);
    const { cookie } = await t.signIn();
    const { runs } = await (await t.call("/api/jobs/status", { cookie })).json();
    expect(runs.map((r: Run) => r.status).sort()).toEqual(["failed", "succeeded"]);
  });

  it("records a failed run and retries on the next tick", async () => {
    const t = startApp();
    const blocker = join(t.root, "not-a-directory");
    writeFileSync(blocker, "x");
    // Point the backup at a path under a regular file so it cannot be created.
    const bad = startApp({ backupDir: join(blocker, "backup") });
    expect(await ran(await bad.tick())).toEqual([{ job: BACKUP, status: "failed" }]);
    bad.clock.advanceMinutes(15);
    expect(await ran(await bad.tick())).toEqual([{ job: BACKUP, status: "failed" }]);
  });
});

describe("GET /api/jobs/status", () => {
  it("requires sign-in", async () => {
    const t = startApp();
    expect((await t.call("/api/jobs/status")).status).toBe(401);
  });
});

describe("nightly backup", () => {
  it("copies the database to the backup directory as a usable SQLite file", async () => {
    const t = startApp();
    await t.tick();
    const file = join(t.config.backupDir, "db", "kol-2026-01-05.sqlite");
    expect(existsSync(file)).toBe(true);
    const copy = new DatabaseSync(file, { readOnly: true });
    expect(copy.prepare("SELECT email FROM users").all()).toEqual([{ email: "admin@example.com" }]);
    copy.close();
  });

  it("copies new uploads, including ones added between backups", async () => {
    const t = startApp();
    const uploads = join(t.config.dataDir, "uploads");
    mkdirSync(join(uploads, "kol-1"), { recursive: true });
    writeFileSync(join(uploads, "kol-1", "tnc.pdf"), "first");
    await t.tick();
    expect(existsSync(join(t.config.backupDir, "uploads", "kol-1", "tnc.pdf"))).toBe(true);

    writeFileSync(join(uploads, "kol-1", "rate.csv"), "second");
    t.clock.set("2026-01-06T10:00:00Z");
    await t.tick();
    expect(existsSync(join(t.config.backupDir, "uploads", "kol-1", "rate.csv"))).toBe(true);
  });

  it("keeps 14 days of database backups", async () => {
    const t = startApp();
    for (let day = 0; day < 20; day++) {
      t.clock.set(new Date(Date.UTC(2026, 0, 5 + day, 10)));
      await t.tick();
    }
    const kept = readdirSync(join(t.config.backupDir, "db")).sort();
    expect(kept).toHaveLength(14);
    expect(kept[0]).toBe("kol-2026-01-11.sqlite");
    expect(kept.at(-1)).toBe("kol-2026-01-24.sqlite");
  });
});
