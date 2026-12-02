/**
 * Must be the FIRST import of cli.ts.
 *
 * packages/api's config module calls dotenv.config() at import time and reads
 * `.env` from the current working directory. In the bench container the vars
 * are supplied by compose; outside it, load the repo-root .env before anything
 * imports config so the app config validates.
 */
import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './paths';

const envFile = path.join(REPO_ROOT, '.env');

if (fs.existsSync(envFile)) {
  // Node >= 20.12 built-in: KEY=VALUE parsing, never overwrites vars that are
  // already set (compose-supplied values win, as they should).
  process.loadEnvFile(envFile);
  process.chdir(REPO_ROOT);
}

// compose.yml assembles DATABASE_URL from POSTGRES_* for the api service.
// Mirror that for host-side commands (e.g. `bench list`), which only need the
// config to validate; they never open a connection unless they ask for one.
if (!process.env.DATABASE_URL) {
  const { POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB } = process.env;
  if (POSTGRES_USER && POSTGRES_PASSWORD && POSTGRES_DB) {
    process.env.DATABASE_URL =
      `postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}` +
      `@localhost:5432/${POSTGRES_DB}`;
  }
}
