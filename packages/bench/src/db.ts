import { pool } from 'kyro-api/bench';
import type { BenchResult } from './result';

/**
 * Optional store. JSON files remain the source of truth; this exists so runs
 * can be queried over time. It lives in its own `bench` schema and is only
 * touched with `--db`.
 */
export async function storeResult(result: BenchResult, resultFile: string): Promise<void> {
  await pool.query('CREATE SCHEMA IF NOT EXISTS bench');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bench.runs (
      id              BIGSERIAL PRIMARY KEY,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
      schema_version  INTEGER NOT NULL,
      kind            TEXT NOT NULL,
      label           TEXT,
      git_sha         TEXT NOT NULL,
      git_dirty       BOOLEAN,
      node_version    TEXT NOT NULL,
      mode            TEXT NOT NULL,
      embedding_model TEXT NOT NULL,
      config_hash     TEXT NOT NULL,
      golden_hash     TEXT NOT NULL,
      corpus_hash     TEXT NOT NULL,
      iterations      INTEGER NOT NULL,
      metrics         JSONB NOT NULL,
      config          JSONB NOT NULL,
      environment     JSONB NOT NULL,
      result_file     TEXT
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_bench_runs_created
      ON bench.runs (created_at DESC)
  `);

  const embedding = (result.config as { embedding?: { model?: string } }).embedding;

  await pool.query(
    `INSERT INTO bench.runs
       (schema_version, kind, label, git_sha, git_dirty, node_version, mode,
        embedding_model, config_hash, golden_hash, corpus_hash, iterations,
        metrics, config, environment, result_file)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb,$16)`,
    [
      result.schema_version,
      result.kind,
      result.label,
      result.git.sha,
      result.git.dirty,
      result.node_version,
      result.mode,
      embedding?.model ?? 'unknown',
      result.config_hash,
      result.golden.hash,
      result.corpus.hash,
      result.run.iterations,
      JSON.stringify(result.metrics),
      JSON.stringify(result.config),
      JSON.stringify(result.environment),
      resultFile,
    ],
  );
}
