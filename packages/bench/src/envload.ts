/**
 * Must be the FIRST import of tiny.ts.
 *
 * packages/api's config module calls dotenv.config() at import time and reads
 * `.env` from the current working directory. In the bench container the vars
 * are supplied by compose; outside it, load the repo-root .env before anything
 * imports config so the app config validates.
 */
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '../..');

const envFile = path.join(REPO_ROOT, '.env');

if (fs.existsSync(envFile)) {
  // Node >= 20.12 built-in: KEY=VALUE parsing, never overwrites vars that are
  // already set (compose-supplied values win, as they should).
  process.loadEnvFile(envFile);
  process.chdir(REPO_ROOT);
}

// compose.yml assembles DATABASE_URL from POSTGRES_* for the api service.
// Mirror that for host-side runs, where the config must validate before the
// benchmark connects.
if (!process.env.DATABASE_URL) {
  const { POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB } = process.env;
  if (POSTGRES_USER && POSTGRES_PASSWORD && POSTGRES_DB) {
    process.env.DATABASE_URL =
      `postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}` +
      `@localhost:5432/${POSTGRES_DB}`;
  }
}
