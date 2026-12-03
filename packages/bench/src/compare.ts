// The metrics we track, and the printout comparing a run with an earlier one.
//
// To track a new metric: add a line to one of the lists below and return it
// from measure.ts (query metrics) or corpus.ts (ingest metrics). The database
// column is added automatically (see runs.ts).

// [name, which direction is an improvement, change smaller than this = "same",
//  counts toward the overall verdict?]
export type Metric = readonly [
  name: string,
  good: 'higher' | 'lower',
  tolerance: number,
  counts: boolean,
];

// Query metrics. Quality is deterministic for a fixed corpus, so its margin is
// tiny. Latency wobbles between runs, so its margin is wide.
export const QUERY_METRICS = [
  ['recall_at_1', 'higher', 0.005, true],
  ['recall_at_5', 'higher', 0.005, true],
  ['recall_at_10', 'higher', 0.005, true],
  ['mrr', 'higher', 0.005, true],
  ['latency_median_ms', 'lower', 0.1, true], // embed + hybrid search, per question
  ['latency_p95_ms', 'lower', 0.1, true],
  // Per-stage timings: shown so you can see where time goes, but they don't
  // decide the verdict (one noisy stage shouldn't flag a regression on its own).
  ['embed_median_ms', 'lower', 0.1, false],       // stage 1: embed the question (Ollama)
  ['search_median_ms', 'lower', 0.1, false],      // stage 2: hybrid search (Postgres)
  ['vector_arm_median_ms', 'lower', 0.1, false],  // search with only the vector arm
  ['text_arm_median_ms', 'lower', 0.1, false],    // search with only the full-text arm
] as const;

// Ingest metrics: loading the whole corpus, summed over all documents.
export const INGEST_METRICS = [
  ['ingest_total_ms', 'lower', 0.1, true],       // wall clock for the whole load
  ['ingest_chunk_ms', 'lower', 0.1, false],      // splitting text into chunks (CPU)
  ['ingest_embed_ms', 'lower', 0.1, false],      // embedding the chunks (Ollama)
  ['ingest_persist_ms', 'lower', 0.1, false],    // writing chunks + vectors (Postgres, HNSW index)
] as const;

type Values<M extends readonly Metric[]> = Record<M[number][0], number>;
export type Summary = Values<typeof QUERY_METRICS>;
export type IngestSummary = Values<typeof INGEST_METRICS>;

// Print previous -> current for every metric, and one overall verdict.
export function printComparison(
  metrics: readonly Metric[],
  prev: Record<string, unknown>,
  cur: Record<string, number>,
  notes: string[] = [],
) {
  console.log(`\ncompared with run #${prev.id} (${String(prev.git_sha).slice(0, 7)} ${prev.git_title})`);
  for (const note of notes) console.log(`note: ${note}`);
  console.log('');

  let better = 0;
  let worse = 0;
  let breakdownHeaderShown = false;

  for (const [key, good, tolerance, counts] of metrics) {
    if (!counts && !breakdownHeaderShown) {
      console.log('\nbreakdown (to help narrow things down; not part of the verdict)');
      breakdownHeaderShown = true;
    }

    const a = prev[key] as number | null | undefined;
    const b = cur[key];
    if (a === null || a === undefined) {
      console.log(`${key.padEnd(22)} (not recorded in that run)`);
      continue;
    }

    const change = a === 0 ? Math.sign(b) : (b - a) / a;
    const improved = good === 'higher' ? change > tolerance : change < -tolerance;
    const regressed = good === 'higher' ? change < -tolerance : change > tolerance;
    if (counts && improved) better++;
    if (counts && regressed) worse++;

    const verdict = improved ? 'better' : regressed ? 'WORSE' : 'same';
    console.log(
      `${key.padEnd(22)} ${a.toFixed(3).padStart(11)} -> ${b.toFixed(3).padStart(11)}` +
      `  ${(change * 100).toFixed(1).padStart(7)}%  ${verdict}`,
    );
  }

  const overall =
    worse > 0 && better === 0 ? 'REGRESSION' :
    better > 0 && worse === 0 ? 'IMPROVEMENT' :
    better > 0 && worse > 0 ? 'MIXED' : 'NO CHANGE';
  console.log(`\n${overall}`);
  if (overall === 'REGRESSION') process.exitCode = 1;
}
