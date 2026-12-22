import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { backup } from "node:sqlite";
import { uploadsDir } from "./db";
import type { JobContext } from "./jobs";

const KEEP_DAYS = 14;
const DAY_MS = 86_400_000;
const JAKARTA_OFFSET_MS = 7 * 3_600_000;

/** Nightly: SQLite online backup of the database, a mirror of new uploads, and 14-day retention. */
export async function backupJob({ db, config, slot }: JobContext): Promise<void> {
  const dbDir = join(config.backupDir, "db");
  mkdirSync(dbDir, { recursive: true });

  const day = new Date(slot.getTime() + JAKARTA_OFFSET_MS).toISOString().slice(0, 10);
  const target = join(dbDir, `kol-${day}.sqlite`);
  const partial = `${target}.partial`;
  rmSync(partial, { force: true }); // left behind if an earlier run was killed
  await backup(db, partial);
  renameSync(partial, target); // a half-written backup never carries the final name

  copyNewFiles(uploadsDir(config.dataDir), join(config.backupDir, "uploads"));
  pruneOldBackups(dbDir, day);
}

/** Copies files that are missing from `to` or changed since; never removes anything from `to`. */
function copyNewFiles(from: string, to: string) {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const src = join(from, entry.name);
    const dest = join(to, entry.name);
    if (entry.isDirectory()) {
      copyNewFiles(src, dest);
    } else if (entry.isFile()) {
      const s = statSync(src);
      const d = existsSync(dest) ? statSync(dest) : null;
      if (!d || d.size !== s.size || d.mtimeMs < s.mtimeMs) cpSync(src, dest, { preserveTimestamps: true });
    }
  }
}

function pruneOldBackups(dbDir: string, today: string) {
  const oldest = new Date(Date.parse(today) - (KEEP_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
  for (const name of readdirSync(dbDir)) {
    const date = /^kol-(\d{4}-\d{2}-\d{2})\.sqlite$/.exec(name)?.[1];
    if (date && date < oldest) rmSync(join(dbDir, name));
    else if (name.endsWith(".partial") && !name.startsWith(`kol-${today}`)) rmSync(join(dbDir, name), { force: true });
  }
}
