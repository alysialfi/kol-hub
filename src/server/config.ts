export interface Config {
  sessionSecret: string;
  initialAdminEmail: string;
  initialAdminPassword: string;
  jobTickSecret: string;
  publicBaseUrl: string;
  /** Private directory outside the web root: holds the SQLite file and uploads. */
  dataDir: string;
  backupDir: string;
  apifyToken: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const required = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`Missing required environment variable ${name}`);
    return value;
  };
  return {
    sessionSecret: required("SESSION_SECRET"),
    initialAdminEmail: env.INITIAL_ADMIN_EMAIL ?? "",
    initialAdminPassword: env.INITIAL_ADMIN_PASSWORD ?? "",
    jobTickSecret: env.JOB_TICK_SECRET ?? "", // empty: the tick endpoint rejects every call
    publicBaseUrl: env.PUBLIC_BASE_URL || "http://localhost:3000",
    dataDir: env.DATA_DIR || "./data",
    backupDir: env.BACKUP_DIR || "./backups",
    apifyToken: required("APIFY_TOKEN"),
  };
}
