// Tiny RAG benchmark: hybrid retrieval quality + embed/retrieve latency.
// Usage: tiny.ts <orgId> <questions.jsonl> [--save=file] [--compare=file]
import './envload';

import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { embed, pool, rrfSearch } from 'kyro-api/bench';

type Question = { question: string; doc: string };

async function main(): Promise<void> {
  // Positional args: org id and questions file; optional flags below.
  const positional: string[] = [];
  let saveFile: string | undefined;
  let compareFile: string | undefined;
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith('--save=')) saveFile = arg.slice(7);
    else if (arg.startsWith('--compare=')) compareFile = arg.slice(10);
    else positional.push(arg);
  }
  const [orgId, questionsFile] = positional;
  if (!orgId || !questionsFile) throw new Error('Usage: tiny.ts <orgId> <questions.jsonl> [--save=file] [--compare=file]');

  // Read JSONL: one {"question": "...", "doc": "..."} per line.
  const questions: Question[] = fs.readFileSync(questionsFile, 'utf8').split('\n').flatMap((line, i) => {
    if (!line.trim()) return [];
    const row = JSON.parse(line) as Partial<Question>;
    if (typeof row.question !== 'string' || typeof row.doc !== 'string') {
      throw new Error(`${questionsFile}:${i + 1}: expected {"question": string, "doc": string}`);
    }
    return [{ question: row.question, doc: row.doc }];
  });
  const n = questions.length; if (!n) throw new Error('No questions in file');

  // Untimed warm-up pass; ranks come from here (0 = miss).
  const ranks: number[] = [];
  for (const q of questions) {
    const vector = (await embed([q.question]))[0];
    const results = await rrfSearch({ orgId, query: q.question, queryVector: vector, limit: 10, mode: 'hybrid' });
    ranks.push(results.findIndex(result => result.fileName === q.doc) + 1);
  }

  // Five timed passes; each sample is one embed + rrfSearch pair.
  const latencies: number[] = [];
  for (let pass = 0; pass < 5; pass++) {
    for (const q of questions) {
      const start = performance.now();
      const vector = (await embed([q.question]))[0];
      await rrfSearch({ orgId, query: q.question, queryVector: vector, limit: 10, mode: 'hybrid' });
      latencies.push(performance.now() - start);
    }
  }

  // Recall at fixed cut-offs, MRR, then nearest-rank median/p95.
  const recall = (k: number): number => ranks.filter(rank => rank > 0 && rank <= k).length / n;
  const mrr = ranks.reduce((sum, rank) => sum + (rank > 0 ? 1 / rank : 0), 0) / n;
  const sorted = [...latencies].sort((a, b) => a - b);
  const percentile = (p: number): number => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
  const median = percentile(0.5), p95 = percentile(0.95);

  console.table([
    { metric: 'questions', value: n },
    { metric: 'recall@1', value: recall(1).toFixed(4) },
    { metric: 'recall@5', value: recall(5).toFixed(4) },
    { metric: 'recall@10', value: recall(10).toFixed(4) },
    { metric: 'mrr', value: mrr.toFixed(4) },
    { metric: 'median_ms', value: median.toFixed(2) },
    { metric: 'p95_ms', value: p95.toFixed(2) },
  ]);

  // Optional JSON summary; the same shape is the compare baseline.
  const summary = {
    org_id: orgId, questions_file: questionsFile, questions: n,
    recall_at_1: recall(1), recall_at_5: recall(5), recall_at_10: recall(10), mrr, median_ms: median, p95_ms: p95,
  };
  if (saveFile) {
    fs.writeFileSync(saveFile, `${JSON.stringify(summary, null, 2)}\n`);
    console.log(`saved: ${saveFile}`);
  }

  // Compare: exit 1 on >10% median latency or >2% MRR drop.
  if (compareFile) {
    const baseline = JSON.parse(fs.readFileSync(compareFile, 'utf8')) as typeof summary;
    const pct = (before: number, after: number): number => before === 0 ? 0 : ((after - before) / before) * 100;
    const latencyPct = pct(baseline.median_ms, median);
    const mrrPct = pct(baseline.mrr, mrr);
    const signed = (value: number): string => `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
    console.log(`baseline: ${compareFile}`);
    console.log(`median_ms ${baseline.median_ms.toFixed(2)} -> ${median.toFixed(2)} (${signed(latencyPct)})`);
    console.log(`mrr       ${baseline.mrr.toFixed(4)} -> ${mrr.toFixed(4)} (${signed(mrrPct)})`);
    const regression = latencyPct > 10 || mrrPct < -2;
    console.log(regression ? 'REGRESSION' : 'OK');
    if (regression) process.exitCode = 1;
  }
}

// Always close the shared Postgres pool.
main().catch(error => {
  console.error(`tiny: ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 2;
}).finally(() => pool.end().catch(() => undefined));
