import type { Config } from "./config";
import type { Db } from "./db";
import { backupJob } from "./backup";
import type { ApifyClient, Clock, SlackSender } from "./ports";

const JAKARTA_OFFSET_MS = 7 * 3_600_000; // Asia/Jakarta is UTC+7 all year (no DST)
const DAY_MS = 86_400_000;
/** A run still 'running' after this long was killed with its process (Passenger stops idle apps). */
const STALE_RUN_MS = 3_600_000;

export interface JobContext {
  db: Db;
  config: Config;
  clock: Clock;
  apify: ApifyClient;
  slack: SlackSender;
  /** The scheduled time this run is for. */
  slot: Date;
}

export interface Job {
  name: string;
  /** The most recent scheduled time at or before `now`. A job is due when it has not run since. */
  lastSlot(now: Date): Date;
  run(ctx: JobContext): Promise<void>;
}

/** The latest time at or before `now` that is `hour`:00 in Asia/Jakarta. */
export function dailyAtJakarta(hour: number, now: Date): Date {
  const local = now.getTime() + JAKARTA_OFFSET_MS;
  let slot = Math.floor(local / DAY_MS) * DAY_MS + hour * 3_600_000;
  if (slot > local) slot -= DAY_MS;
  return new Date(slot - JAKARTA_OFFSET_MS);
}

export const JOBS: Job[] = [
  {
    name: "nightly-backup",
    lastSlot: (now) => dailyAtJakarta(2, now),
    run: backupJob,
  },
];

export interface RunResult {
  job: string;
  status: "succeeded" | "failed";
}

export class JobRunner {
  constructor(
    private deps: { db: Db; config: Config; clock: Clock; apify: ApifyClient; slack: SlackSender },
    private jobs: Job[] = JOBS,
  ) {}

  /** Records the tick, then runs each due job in turn. */
  async tick(): Promise<RunResult[]> {
    const { db, clock } = this.deps;
    const now = clock.now();
    db.prepare(
      "INSERT INTO meta (key, value) VALUES ('last_tick_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ).run(now.toISOString());

    const results: RunResult[] = [];
    for (const job of this.jobs) {
      const slot = job.lastSlot(now);
      const runId = this.claim(job, slot, now);
      if (runId === null) continue;
      try {
        await job.run({ ...this.deps, slot });
        this.finish(runId, "succeeded", null);
        results.push({ job: job.name, status: "succeeded" });
      } catch (e) {
        this.finish(runId, "failed", e instanceof Error ? e.message : String(e));
        results.push({ job: job.name, status: "failed" });
      }
    }
    return results;
  }

  status() {
    const { db } = this.deps;
    const last = db.prepare("SELECT value FROM meta WHERE key = 'last_tick_at'").get() as
      | { value: string }
      | undefined;
    const runs = db
      .prepare(
        "SELECT job, status, started_at AS startedAt, finished_at AS finishedAt, error FROM job_runs ORDER BY id DESC LIMIT 50",
      )
      .all();
    return { lastTickAt: last?.value ?? null, runs };
  }

  /**
   * Starts a run if the job is due and not already running. Synchronous, so two ticks in
   * one process cannot both claim it; the unique index covers separate processes.
   */
  private claim(job: Job, slot: Date, now: Date): number | null {
    const { db } = this.deps;
    db.prepare(
      "UPDATE job_runs SET status = 'failed', finished_at = ?, error = 'abandoned' WHERE job = ? AND status = 'running' AND started_at < ?",
    ).run(now.toISOString(), job.name, new Date(now.getTime() - STALE_RUN_MS).toISOString());

    const done = db
      .prepare(
        "SELECT 1 FROM job_runs WHERE job = ? AND status IN ('running', 'succeeded') AND started_at >= ?",
      )
      .get(job.name, slot.toISOString());
    if (done) return null;

    try {
      const info = db
        .prepare("INSERT INTO job_runs (job, status, started_at) VALUES (?, 'running', ?)")
        .run(job.name, now.toISOString());
      return Number(info.lastInsertRowid);
    } catch (e) {
      if (String(e).includes("UNIQUE")) return null;
      throw e;
    }
  }

  private finish(runId: number, status: "succeeded" | "failed", error: string | null) {
    this.deps.db
      .prepare("UPDATE job_runs SET status = ?, finished_at = ?, error = ? WHERE id = ?")
      .run(status, this.deps.clock.now().toISOString(), error, runId);
  }
}
