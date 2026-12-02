import './envload';

import fs from 'node:fs';
import path from 'node:path';
import { pool, SEARCH_MODES, type SearchMode } from 'kyro-api/bench';
import { flagBool, flagNumber, flagString, parseFlags, type Flags } from './args';
import { loadBenchConfig } from './benchConfig';
import { compareResults } from './compare';
import { loadConfigSnapshot, hashConfig } from './config';
import { environmentInfo } from './env';
import { gitInfo } from './git';
import { loadGolden } from './golden';
import { findBenchCorpus, loadCorpus, loadCorpusIntoDb } from './corpus';
import { storeResult } from './db';
import { generateQuestions, type DraftCategory } from './generate';
import { importHotpotqa } from './import/hotpotqa';
import { BASELINES_DIR, RESULTS_DIR } from './paths';
import {
  baselinePath,
  latestResultFile,
  readResult,
  SCHEMA_VERSION,
  writeBaseline,
  writeResult,
  type BenchResult,
  type PerfMetrics,
  type QualityMetrics,
} from './result';
import { runPerf } from './runs/perf';
import { runQuality } from './runs/quality';

const USAGE = `Kyro RAG bench

  bench run [options]            perf + retrieval quality, one result file
    --iterations <n>             timed iterations per question (default 10)
    --warmup <n>                 warmup passes (default 1)
    --limit <n>                  retrieval limit for the perf stage (default 10)
    --mode hybrid|vector|text    retrieval mode (default hybrid; text = no Ollama)
    --rerank                     include the opt-in rerank stage
    --queries <n>                answerable questions to run (default: all;
                                 use a small number for smoke tests)
    --perf-only | --quality-only
    --label <text>               free-form label stored in the result
    --set-baseline [name]        also write baselines/<name>.json (default baseline)
    --db                         also insert into the bench.runs table

  bench compare [options]        latest result vs a baseline
    --latest <file>              result file (default: newest in results/)
    --baseline <name|file>       baseline name or path (default baseline)
    --max-latency-increase <pct> override the 10% default
    --max-quality-drop <pct>     override the 2% default
    --force                      compare even when config/dataset hashes differ

  bench corpus import hotpotqa [--limit 100] [--offset 0] [--force]
  bench corpus load [--force]    idempotent ingest into the bench org
  bench golden generate [--categories single-chunk,paraphrase,distractor,unanswerable]
                        [--count 5] [--seed 42]
  bench list
`;

function parseMode(value: string | undefined, fallback: string): SearchMode {
  const mode = value ?? fallback;
  if (!(SEARCH_MODES as readonly string[]).includes(mode)) {
    throw new Error(`--mode must be one of ${SEARCH_MODES.join(', ')}`);
  }
  return mode as SearchMode;
}

function printPerf(metrics: PerfMetrics): void {
  console.log('\nlatency (ms)');
  const stages = [
    ['embed', metrics.latency_ms.embed],
    ['retrieve', metrics.latency_ms.retrieve],
    ['rerank', metrics.latency_ms.rerank],
    ['total', metrics.latency_ms.total],
  ] as const;

  for (const [name, summary] of stages) {
    if (!summary) {
      console.log(`  ${name.padEnd(9)} skipped`);
      continue;
    }
    console.log(
      `  ${name.padEnd(9)} n=${String(summary.n).padEnd(4)}` +
      ` median=${summary.median.toFixed(2).padStart(8)}` +
      ` p95=${summary.p95.toFixed(2).padStart(8)}` +
      ` mean=${summary.mean.toFixed(2).padStart(8)}`,
    );
  }
}

function printBucket(label: string, bucket: QualityMetrics['overall']): void {
  console.log(
    `  ${label.padEnd(18)} n=${String(bucket.n).padEnd(4)}` +
    ` recall@1=${bucket['recall@1'].toFixed(3)}` +
    ` recall@5=${bucket['recall@5'].toFixed(3)}` +
    ` recall@10=${bucket['recall@10'].toFixed(3)}` +
    ` mrr=${bucket.mrr.toFixed(3)}`,
  );
}

function printQuality(metrics: QualityMetrics): void {
  console.log('\nretrieval quality (no generation calls)');
  printBucket('overall', metrics.overall);

  for (const category of Object.keys(metrics.by_category).sort()) {
    printBucket(category, metrics.by_category[category]);
  }

  if (metrics.unanswerable.count > 0) {
    console.log(
      `  unanswerable       n=${metrics.unanswerable.count}` +
      (metrics.unanswerable.trap_top1_rate === null
        ? ''
        : ` trap-top1=${metrics.unanswerable.trap_top1_rate.toFixed(3)}`),
    );
  }
}

function fmt(value: number): string {
  return value.toFixed(2);
}

function printCompare(
  baselineFile: string,
  currentFile: string,
  outcome: ReturnType<typeof compareResults>,
): void {
  console.log(`baseline: ${baselineFile}`);
  console.log(`current:  ${currentFile}`);

  if (outcome.warnings.length > 0) {
    console.log('\nwarnings');
    for (const warning of outcome.warnings) {console.log(`  ! ${warning}`);}
  }

  if (outcome.incompatible.length > 0) {
    console.log('\nincompatible');
    for (const issue of outcome.incompatible) {console.log(`  ! ${issue}`);}
    if (outcome.rows.length === 0) {
      console.log('\nRefusing to compare. Re-run with --force to override.');
      return;
    }
  }

  console.log('\nmetric                          baseline     current      delta        %');
  for (const row of outcome.rows) {
    const pct = row.pct === null
      ? 'n/a'
      : `${row.pct >= 0 ? '+' : ''}${row.pct.toFixed(2)}%`;
    const delta = `${row.delta >= 0 ? '+' : ''}${fmt(row.delta)}`;
    const marker = row.regressed ? '  REGRESSION' : row.gated ? '' : '  (info)';
    console.log(
      `${row.metric.padEnd(31)}` +
      `${fmt(row.baseline).padStart(10)}` +
      `${fmt(row.current).padStart(12)}` +
      `${delta.padStart(12)}` +
      `${pct.padStart(12)}${marker}`,
    );
  }

  console.log(outcome.ok ? '\nOK: no threshold exceeded' : '\nREGRESSION: threshold exceeded');
}

async function executeRun(flags: Flags): Promise<void> {
  const config = loadBenchConfig();
  const iterations = flagNumber(flags, 'iterations', config.defaults.iterations);
  const warmup = flagNumber(flags, 'warmup', config.defaults.warmup);
  const limit = flagNumber(flags, 'limit', config.defaults.limit);
  const mode = parseMode(flagString(flags, 'mode'), config.defaults.mode);
  const rerank = flagBool(flags, 'rerank');
  const perfOnly = flagBool(flags, 'perf-only');
  const qualityOnly = flagBool(flags, 'quality-only');

  if (perfOnly && qualityOnly) {
    throw new Error('--perf-only and --quality-only are mutually exclusive');
  }
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new Error('--iterations must be a positive integer');
  }
  if (!Number.isInteger(warmup) || warmup < 0) {
    throw new Error('--warmup must be a non-negative integer');
  }
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error('--limit must be a positive integer');
  }
  if (rerank && mode === 'text') {
    throw new Error('--rerank needs a retrieval mode that returns vector candidates');
  }

  const corpus = loadCorpus();
  const golden = loadGolden();
  const state = await findBenchCorpus();

  if (state.storedHash !== corpus.hash) {
    throw new Error(
      'Corpus on disk does not match the loaded corpus. Run "bench corpus load".',
    );
  }
  if (state.files !== corpus.docs.length || state.chunks === 0) {
    throw new Error(
      `Loaded corpus is incomplete (${state.files}/${corpus.docs.length} files, ` +
      `${state.chunks} chunks). Run "bench corpus load --force".`,
    );
  }
  if (golden.answerable === 0) {
    throw new Error('Golden set has no answerable questions');
  }

  const requestedQueries = flagNumber(flags, 'queries', golden.answerable);
  if (!Number.isInteger(requestedQueries) || requestedQueries < 1) {
    throw new Error('--queries must be a positive integer');
  }
  const queriesToRun = Math.min(requestedQueries, golden.answerable);
  const selectedQuestions = queriesToRun < golden.answerable
    ? [
        ...golden.questions
          .filter(question => question.category !== 'unanswerable')
          .slice(0, queriesToRun),
        ...golden.questions.filter(question => question.category === 'unanswerable'),
      ]
    : golden.questions;

  const performance = qualityOnly
    ? undefined
    : await runPerf(state.orgId, selectedQuestions, {
        iterations,
        warmup,
        limit,
        mode,
        rerank,
      });

  const quality = perfOnly
    ? undefined
    : await runQuality(state.orgId, selectedQuestions, { mode });

  const snapshot = loadConfigSnapshot();
  const kind: BenchResult['kind'] = perfOnly ? 'perf' : qualityOnly ? 'quality' : 'all';

  const result: BenchResult = {
    schema_version: SCHEMA_VERSION,
    kind,
    timestamp: new Date().toISOString(),
    label: flagString(flags, 'label') ?? null,
    git: gitInfo(),
    node_version: process.version,
    environment: { ...environmentInfo() },
    mode,
    rerank_applied: rerank,
    run: {
      warmup,
      iterations,
      limit,
      queries: queriesToRun,
    },
    config: { ...snapshot },
    config_hash: hashConfig(snapshot),
    corpus: {
      hash: corpus.hash,
      docs: corpus.docs.length,
      chunks: state.chunks,
    },
    golden: {
      hash: golden.hash,
      files: golden.files,
      total: golden.total,
      answerable: golden.answerable,
      unanswerable: golden.unanswerable,
    },
    metrics: {
      ...(performance ? { performance } : {}),
      ...(quality ? { quality } : {}),
    },
  };

  const file = writeResult(result);
  console.log(`\nrun: ${result.timestamp}  mode=${mode}  rerank=${rerank}  kind=${kind}`);
  console.log(`git: ${result.git.sha}${result.git.dirty === null ? '' : result.git.dirty ? ' (dirty)' : ''}`);
  console.log(`node: ${result.node_version}  corpus: ${result.corpus.docs} docs / ${result.corpus.chunks} chunks`);
  console.log(`golden: ${result.golden.answerable} answerable + ${result.golden.unanswerable} unanswerable`);

  if (performance) {printPerf(performance);}
  if (quality) {printQuality(quality);}

  console.log(`\nresult file: ${file}`);

  if (flagBool(flags, 'db')) {
    try {
      await storeResult(result, file);
      console.log('stored: bench.runs');
    } catch (err) {
      console.warn(
        `warning: could not store in Postgres (${(err as Error).message}); ` +
        'the JSON result is authoritative',
      );
    }
  }

  const baselineFlag = flags['set-baseline'];
  if (baselineFlag) {
    const name = typeof baselineFlag === 'string' ? baselineFlag : 'baseline';
    console.log(`baseline: ${writeBaseline(result, name)}`);
  }

  printSummaryHint(file);
}

function printSummaryHint(file: string): void {
  const relative = path.relative(process.cwd(), file);
  console.log(`\ncompare later with: bench compare --latest ${relative}`);
}

async function executeCompare(flags: Flags): Promise<void> {
  const config = loadBenchConfig();
  const currentFile = flagString(flags, 'latest') ?? latestResultFile();
  const baselineArg = flagString(flags, 'baseline', 'baseline') as string;
  const baselineFile = fs.existsSync(baselineArg) ? baselineArg : baselinePath(baselineArg);

  if (!fs.existsSync(baselineFile)) {
    throw new Error(
      `Baseline not found: ${baselineFile}. Run "bench run --set-baseline" first.`,
    );
  }

  const baseline = readResult(baselineFile);
  const current = readResult(currentFile);
  const outcome = compareResults(baseline, current, {
    thresholds: {
      maxLatencyIncreasePct: flagNumber(
        flags, 'max-latency-increase', config.thresholds.maxLatencyIncreasePct,
      ),
      maxQualityDropPct: flagNumber(
        flags, 'max-quality-drop', config.thresholds.maxQualityDropPct,
      ),
    },
    force: flagBool(flags, 'force'),
  });

  printCompare(baselineFile, currentFile, outcome);

  if (outcome.incompatible.length > 0 && outcome.rows.length === 0) {
    process.exitCode = 2;
  } else if (!outcome.ok) {
    process.exitCode = 1;
  }
}

async function executeCorpus(flags: Flags, positional: string[]): Promise<void> {
  const action = positional[0];

  if (action === 'load') {
    const corpus = loadCorpus();
    const summary = await loadCorpusIntoDb(corpus, { force: flagBool(flags, 'force') });

    if (summary.skipped) {
      console.log(`Corpus already loaded: ${corpus.docs.length} docs, ${summary.chunks} chunks`);
    } else {
      console.log(
        `Loaded corpus: ${corpus.docs.length} docs, ${summary.chunks} chunks ` +
        `(hash ${corpus.hash.slice(0, 12)})`,
      );
    }
    return;
  }

  if (action === 'import') {
    const dataset = positional[1];
    if (dataset !== 'hotpotqa') {
      throw new Error('bench corpus import currently supports only "hotpotqa"');
    }

    const summary = await importHotpotqa({
      limit: flagNumber(flags, 'limit', 100),
      offset: flagNumber(flags, 'offset', 0),
      force: flagBool(flags, 'force'),
    });

    console.log(
      `Imported HotpotQA: ${summary.questions} questions, ${summary.docs} docs` +
      (summary.skipped > 0 ? ` (${summary.skipped} rows without a usable label skipped)` : ''),
    );
    console.log(`  corpus: ${summary.corpusFile}`);
    console.log(`  golden: ${summary.goldenFile}`);
    console.log('\nNext: inspect the files, commit them to freeze the dataset, then run "bench corpus load".');
    return;
  }

  throw new Error('Usage: bench corpus load | bench corpus import hotpotqa');
}

async function executeGolden(flags: Flags, positional: string[]): Promise<void> {
  if (positional[0] !== 'generate') {
    throw new Error('Usage: bench golden generate [--categories ...] [--count n]');
  }

  const raw = flagString(
    flags,
    'categories',
    'single-chunk,paraphrase,distractor,unanswerable',
  ) as string;
  const allowed: DraftCategory[] = [
    'single-chunk',
    'paraphrase',
    'distractor',
    'unanswerable',
  ];
  const categories = raw
    .split(',')
    .map(value => value.trim())
    .filter(Boolean) as DraftCategory[];

  for (const category of categories) {
    if (!allowed.includes(category)) {
      throw new Error(`Unknown category "${category}" (use ${allowed.join(', ')})`);
    }
  }

  const corpus = loadCorpus();
  const summary = await generateQuestions(corpus, {
    categories,
    count: flagNumber(flags, 'count', 5),
    seed: flagNumber(flags, 'seed', 42),
  });

  console.log(`\nDraft questions: ${summary.file}`);
  console.log(
    `  written: ${summary.written}   discarded as invalid: ${summary.invalid}   ` +
    `failed to parse: ${summary.failed}`,
  );
  for (const [category, count] of Object.entries(summary.by_category)) {
    console.log(`    ${category}: ${count}`);
  }
  console.log('\nThese are NOT used by bench run. Review each line, then move approved');
  console.log('questions into golden/synthetic/<name>.jsonl and commit them.');
}

function executeList(): void {
  try {
    const corpus = loadCorpus();
    console.log(`corpus:  ${corpus.docs.length} docs  hash=${corpus.hash.slice(0, 12)}`);
  } catch {
    console.log('corpus:  not imported');
  }

  try {
    const golden = loadGolden();
    console.log(
      `golden:  ${golden.total} questions ` +
      `(${golden.answerable} answerable, ${golden.unanswerable} unanswerable)  ` +
      `hash=${golden.hash.slice(0, 12)}`,
    );
    for (const file of golden.files) {
      console.log(`         ${file.name} (${file.questions})`);
    }
  } catch {
    console.log('golden:  missing');
  }

  const results = fs.existsSync(RESULTS_DIR)
    ? fs.readdirSync(RESULTS_DIR).filter(name => name.endsWith('.json'))
    : [];
  console.log(`results: ${results.length} file(s)`);
  if (results.length > 0) {
    console.log(`         latest: ${latestResultFile()}`);
  }

  const baselines = fs.existsSync(BASELINES_DIR)
    ? fs.readdirSync(BASELINES_DIR).filter(name => name.endsWith('.json'))
    : [];
  console.log(`baselines: ${baselines.length ? baselines.join(', ') : 'none'}`);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const { flags, positional } = parseFlags(rest);

  switch (command) {
    case 'run':
      await executeRun(flags);
      break;
    case 'compare':
      await executeCompare(flags);
      break;
    case 'corpus':
      await executeCorpus(flags, positional);
      break;
    case 'golden':
      await executeGolden(flags, positional);
      break;
    case 'list':
      executeList();
      break;
    case 'help':
    case undefined:
      console.log(USAGE);
      break;
    default:
      console.log(USAGE);
      throw new Error(`Unknown command "${command}"`);
  }
}

main()
  .catch((err: unknown) => {
    console.error(`\nbench: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 2;
  })
  .finally(async () => {
    await pool.end().catch(() => undefined);
  });
