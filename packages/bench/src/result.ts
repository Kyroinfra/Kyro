import fs from 'node:fs';
import path from 'node:path';
import type { SearchMode } from 'kyro-api/bench';
import { BASELINES_DIR, RESULTS_DIR } from './paths';
import type { Summary } from './stats';

export const SCHEMA_VERSION = 1;

export interface StageLatency {
  embed: Summary | null;
  retrieve: Summary | null;
  rerank: Summary | null;
  total: Summary;
}

export interface PerfMetrics {
  latency_ms: StageLatency;
  memory: {
    rss_before_bytes: number;
    rss_after_bytes: number;
  };
  samples_per_stage: {
    embed: number;
    retrieve: number;
    rerank: number;
    total: number;
  };
}

export interface QualityBucket {
  n: number;
  'recall@1': number;
  'recall@5': number;
  'recall@10': number;
  mrr: number;
}

export interface QuestionResult {
  id: string;
  category: string;
  rank: number;
  hit: boolean;
  source_docs: string[];
}

export interface UnanswerableResult {
  id: string;
  top1_file: string | null;
  top1_score: number | null;
  trap_doc: string | null;
  trap_hit: boolean | null;
}

export interface QualityMetrics {
  overall: QualityBucket;
  by_category: Record<string, QualityBucket>;
  unanswerable: {
    count: number;
    trap_top1_rate: number | null;
    per_question: UnanswerableResult[];
  };
  per_question: QuestionResult[];
  elapsed_ms: number;
}

export interface Metrics {
  performance?: PerfMetrics;
  quality?: QualityMetrics;
}

export interface BenchResult {
  schema_version: number;
  kind: 'all' | 'perf' | 'quality';
  timestamp: string;
  label: string | null;
  git: {
    sha: string;
    dirty: boolean | null;
  };
  node_version: string;
  environment: Record<string, unknown>;
  mode: SearchMode;
  rerank_applied: boolean;
  run: {
    warmup: number;
    iterations: number;
    limit: number;
    queries: number;
  };
  config: Record<string, unknown>;
  config_hash: string;
  corpus: {
    hash: string;
    docs: number;
    chunks: number;
  };
  golden: {
    hash: string;
    files: Array<{ name: string; questions: number }>;
    total: number;
    answerable: number;
    unanswerable: number;
  };
  metrics: Metrics;
}

function assertResult(value: unknown, file: string): BenchResult {
  if (!value || typeof value !== 'object') {
    throw new Error(`${file}: not a JSON object`);
  }
  const result = value as Partial<BenchResult>;
  if (result.schema_version !== SCHEMA_VERSION) {
    throw new Error(
      `${file}: result schema_version ${String(result.schema_version)} ` +
      `is not supported (expected ${SCHEMA_VERSION})`,
    );
  }
  return result as BenchResult;
}

export function readResult(file: string): BenchResult {
  const raw = fs.readFileSync(file, 'utf8');
  return assertResult(JSON.parse(raw), file);
}

export function writeResult(result: BenchResult): string {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });

  const stamp = result.timestamp.replace(/[:.]/g, '-');
  const file = path.join(RESULTS_DIR, `${stamp}-${result.kind}.json`);
  fs.writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  return file;
}

export function latestResultFile(): string {
  if (!fs.existsSync(RESULTS_DIR)) {
    throw new Error(`No results yet: ${RESULTS_DIR} does not exist. Run "bench run" first.`);
  }

  const files = fs
    .readdirSync(RESULTS_DIR)
    .filter((name) => name.endsWith('.json'))
    .map((name) => {
      const file = path.join(RESULTS_DIR, name);
      return { file, mtime: fs.statSync(file).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);

  if (files.length === 0) {
    throw new Error('No results yet. Run "bench run" first.');
  }

  return files[0].file;
}

export function baselinePath(name: string): string {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name)) {
    throw new Error(`Invalid baseline name "${name}" (use letters, digits, - and _)`);
  }
  return path.join(BASELINES_DIR, `${name}.json`);
}

/** Explicit baseline writes keep the previous file as a timestamped sibling. */
export function writeBaseline(result: BenchResult, name = 'baseline'): string {
  fs.mkdirSync(BASELINES_DIR, { recursive: true });

  const file = baselinePath(name);
  if (fs.existsSync(file)) {
    const backup = file.replace(/\.json$/, `.bak.${Date.now()}.json`);
    fs.copyFileSync(file, backup);
  }

  fs.writeFileSync(file, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  return file;
}
