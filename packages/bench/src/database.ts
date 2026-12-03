// Creates and prepares the benchmark database.

import path from 'node:path';
import { ADMIN_URL, BENCH_DB, BENCH_URL } from './benchdb';
import { Client, runMigrations } from './kyro';

const MIGRATIONS = path.resolve(__dirname, '../../api/drizzle');

// Create the benchmark database if it's missing, enable pgvector, and apply
// the app's own migrations to it. Safe to run every time.
export async function ensureDatabase() {
  if (new URL(BENCH_URL).pathname !== `/${BENCH_DB}`) {
    throw new Error('refusing to run outside the bench database');
  }

  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  try {
    const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [BENCH_DB]);
    if (!exists.rowCount) await admin.query(`CREATE DATABASE ${BENCH_DB}`);
  } finally {
    await admin.end();
  }

  const bench = new Client({ connectionString: BENCH_URL });
  await bench.connect();
  try {
    await bench.query('CREATE EXTENSION IF NOT EXISTS vector');
  } finally {
    await bench.end();
  }

  await runMigrations(MIGRATIONS);
}
