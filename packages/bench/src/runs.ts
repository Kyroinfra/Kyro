// Run history: the bench_runs table. It holds two kinds of rows:
//   'query'  - a search benchmark run (quality + latency)
//   'ingest' - a timed load of the corpus

import { INGEST_METRICS, QUERY_METRICS } from './compare';
import type { GitInfo } from './git';
import { pool } from './kyro';

export type RunKind = 'query' | 'ingest';

export interface RunRow {
  id: number;
  kind: RunKind;
  created_at: Date;
  git_sha: string;
  git_dirty: boolean | null;
  git_title: string;
  label: string | null;
  fixtures_hash: string;
  ingest_hash: string;
  questions: number;
  [metric: string]: unknown; // the metric columns
}

// One database column per metric, named after it.
const METRIC_COLUMNS: string[] = [...QUERY_METRICS, ...INGEST_METRICS].map(([name]) => name);

export async function ensureRunsTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bench_runs (
      id             SERIAL PRIMARY KEY,
      created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
      git_sha        TEXT NOT NULL,
      git_title      TEXT NOT NULL,
      git_dirty      BOOLEAN,
      label          TEXT,
      fixtures_hash  TEXT NOT NULL,
      ingest_hash    TEXT NOT NULL,
      questions      INTEGER NOT NULL
    )`);

  // Columns added later. Existing rows get the default (kind) or NULL (metrics).
  await pool.query(`ALTER TABLE bench_runs ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'query'`);

  // Add any metric column that's missing, so adding a metric in compare.ts
  // needs no manual database change.
  // (Column names come from our own metric lists, never from user input.)
  for (const column of METRIC_COLUMNS) {
    await pool.query(`ALTER TABLE bench_runs ADD COLUMN IF NOT EXISTS ${column} DOUBLE PRECISION`);
  }
}

export interface NewRun {
  kind: RunKind;
  git: GitInfo;
  label: string | null;
  fixturesHash: string;
  ingestHash: string;
  questions: number;
  metrics: Record<string, number>;
}

/** Stores a run and returns its id. */
export async function saveRun(run: NewRun): Promise<number> {
  const metricNames = METRIC_COLUMNS.filter(name => name in run.metrics);
  const columns = [
    'kind', 'git_sha', 'git_title', 'git_dirty', 'label', 'fixtures_hash', 'ingest_hash', 'questions',
    ...metricNames,
  ];
  const values = [
    run.kind, run.git.sha, run.git.title, run.git.dirty, run.label, run.fixturesHash, run.ingestHash, run.questions,
    ...metricNames.map(name => run.metrics[name]),
  ];
  const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');

  const result = await pool.query(
    `INSERT INTO bench_runs (${columns.join(', ')}) VALUES (${placeholders}) RETURNING id`,
    values,
  );
  return result.rows[0].id;
}

// The run to compare with: the one given by `against`, otherwise the latest run
// of the same kind with the same corpus and questions (anything else isn't comparable).
export async function findPrevious(kind: RunKind, fixturesHash: string, against?: string) {
  const result = await pool.query(
    against
      ? 'SELECT * FROM bench_runs WHERE id = $1'
      : 'SELECT * FROM bench_runs WHERE kind = $1 AND fixtures_hash = $2 ORDER BY id DESC LIMIT 1',
    against ? [against] : [kind, fixturesHash],
  );
  return result.rows[0] as RunRow | undefined;
}

export async function listRuns(kind: RunKind, limit = 10) {
  const result = await pool.query(
    'SELECT * FROM bench_runs WHERE kind = $1 ORDER BY id DESC LIMIT $2',
    [kind, limit],
  );
  return result.rows as RunRow[];
}
