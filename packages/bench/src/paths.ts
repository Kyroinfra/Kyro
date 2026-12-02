import path from 'node:path';

/** Absolute paths — every command works from any cwd. */
export const BENCH_DIR = path.resolve(__dirname, '..');
export const REPO_ROOT = path.resolve(BENCH_DIR, '../..');
export const CORPUS_DIR = path.join(BENCH_DIR, 'corpus');
export const CORPUS_FILE = path.join(CORPUS_DIR, 'docs.jsonl');
export const GOLDEN_DIR = path.join(BENCH_DIR, 'golden');
export const RESULTS_DIR = path.join(BENCH_DIR, 'results');
export const BASELINES_DIR = path.join(BENCH_DIR, 'baselines');
export const DRAFTS_DIR = path.join(BENCH_DIR, 'drafts');
export const CONFIG_PATH = path.join(BENCH_DIR, 'bench.config.json');
