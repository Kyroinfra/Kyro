// Tiny RAG benchmark, meant to behave like a unit test for search:
//
//   - own database (kyro_bench), so your app data is never touched
//   - own frozen corpus + questions, committed in packages/bench/fixtures/
//   - nothing to pass in: no org, no load step
//
//   pnpm bench:tiny run    [--label=text] [--against=<runId>]   search quality + speed
//   pnpm bench:tiny ingest [--label=text] [--against=<runId>]   time loading the corpus
//   pnpm bench:tiny list [ingest]                               past runs
//
// Every run is stored in the bench_runs table with the git commit it ran on,
// and is compared to the previous run. This file is just the entry point;
// the work lives in the files it imports.

import { INGEST_METRICS, printComparison, QUERY_METRICS } from './compare';
import { ensureCorpus, ingestCorpus } from './corpus';
import { ensureDatabase } from './database';
import { loadFixtures } from './fixtures';
import { gitInfo } from './git';
import { pool } from './kyro';
import { measure, RUNS } from './measure';
import { ensureRunsTable, findPrevious, listRuns, saveRun } from './runs';

const args = process.argv.slice(2);
const flag = (name: string) => args.find(a => a.startsWith(`--${name}=`))?.split('=')[1];
const [command, subcommand] = args.filter(a => !a.startsWith('--'));

async function setup() {
  await ensureDatabase();
  await ensureRunsTable();
}

const hashNote = (previousHash: string | undefined, hash: string, consequence: string) =>
  previousHash && previousHash !== hash
    ? [`chunking or embedding model differs from that run, so ${consequence}`]
    : [];

async function run() {
  const { docs, questions, fixturesHash } = loadFixtures();

  await setup();
  const { orgId, ingestHash } = await ensureCorpus(docs);
  const summary = await measure(orgId, questions);

  const previous = await findPrevious('query', fixturesHash, flag('against'));
  const git = gitInfo();
  const id = await saveRun({
    kind: 'query',
    git,
    label: flag('label') ?? null,
    fixturesHash,
    ingestHash,
    questions: questions.length,
    metrics: summary,
  });

  console.log(`\nrun #${id}  ${git.sha.slice(0, 7)}${git.dirty ? '*' : ''}  ${git.title}`);
  console.log(`${questions.length} questions, ${questions.length * RUNS} timed queries`);
  console.table(summary);

  if (previous) {
    printComparison(QUERY_METRICS, previous, summary,
      hashNote(previous.ingest_hash, ingestHash, 'quality changes come from that'));
  } else {
    console.log('\nno earlier run with the same corpus and questions to compare with');
  }
}

async function ingest() {
  const { docs, questions, fixturesHash } = loadFixtures();

  await setup();
  const { ingestHash, chunks, metrics } = await ingestCorpus(docs);

  const previous = await findPrevious('ingest', fixturesHash, flag('against'));
  const git = gitInfo();
  const id = await saveRun({
    kind: 'ingest',
    git,
    label: flag('label') ?? null,
    fixturesHash,
    ingestHash,
    questions: questions.length,
    metrics,
  });

  console.log(`\ningest #${id}  ${git.sha.slice(0, 7)}${git.dirty ? '*' : ''}  ${git.title}`);
  console.log(`${docs.length} docs, ${chunks} chunks`);
  console.table(metrics);
  const perChunk = (ms: number) => `${(ms / chunks).toFixed(2)} ms/chunk`;
  console.log(
    `per chunk: embed ${perChunk(metrics.ingest_embed_ms)}, ` +
    `persist ${perChunk(metrics.ingest_persist_ms)}, chunk ${perChunk(metrics.ingest_chunk_ms)}`,
  );

  if (previous) {
    printComparison(INGEST_METRICS, previous, metrics,
      hashNote(previous.ingest_hash, ingestHash, 'timings may just reflect a different number of chunks'));
  } else {
    console.log('\nno earlier ingest run to compare with');
  }
}

// Blank for runs that didn't record that metric.
const fmt = (value: unknown, digits: number) => (value == null ? '' : Number(value).toFixed(digits));

async function list() {
  await setup();
  const kind = subcommand === 'ingest' ? 'ingest' : 'query';

  console.table((await listRuns(kind)).map(r => ({
    id: r.id,
    when: r.created_at.toISOString().slice(0, 16).replace('T', ' '),
    commit: r.git_sha.slice(0, 7) + (r.git_dirty ? '*' : ''), // * = uncommitted changes
    title: r.git_title.slice(0, 40),
    label: r.label ?? '',
    ingest: r.ingest_hash.slice(0, 6), // same value = same chunking + embedding model
    ...(kind === 'query'
      ? {
          mrr: fmt(r.mrr, 3),
          recall_at_5: fmt(r.recall_at_5, 3),
          total_ms: fmt(r.latency_median_ms, 1),
          embed_ms: fmt(r.embed_median_ms, 1),
          search_ms: fmt(r.search_median_ms, 1),
        }
      : {
          total_s: fmt(Number(r.ingest_total_ms) / 1000, 1),
          chunk_s: fmt(Number(r.ingest_chunk_ms) / 1000, 1),
          embed_s: fmt(Number(r.ingest_embed_ms) / 1000, 1),
          persist_s: fmt(Number(r.ingest_persist_ms) / 1000, 1),
        }),
  })));
}

async function main() {
  if (command === 'run') await run();
  else if (command === 'ingest') await ingest();
  else if (command === 'list') await list();
  else throw new Error('usage: tiny.ts run | ingest [--label=text] [--against=<runId>] | list [ingest]');
}

main()
  .catch(err => { console.error(err.message); process.exitCode = 2; })
  .finally(() => pool.end());
