// Runs every question through the search path and measures quality and speed,
// including how long each stage takes.

import { performance } from 'node:perf_hooks';
import type { Summary } from './compare';
import type { Question } from './fixtures';
import { embed, rrfSearch } from './kyro';

export const RUNS = 5; // timed passes over all questions (plus 1 untimed warm-up)

type Mode = 'hybrid' | 'vector' | 'text';

const percentile = (xs: number[], p: number) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
};

// Runs fn and returns its result plus how many ms it took.
async function timed<T>(fn: () => Promise<T>) {
  const start = performance.now();
  const value = await fn();
  return { value, ms: performance.now() - start };
}

export async function measure(orgId: string, questions: Question[]): Promise<Summary> {
  const ranks: number[] = []; // 1 = best, 0 = not found in top 10
  const ms: Record<'embed' | 'search' | 'vectorArm' | 'textArm' | 'total', number[]> = {
    embed: [], search: [], vectorArm: [], textArm: [], total: [],
  };

  // Pass 0 is the warm-up: not timed, but we use it to compute quality.
  for (let pass = 0; pass <= RUNS; pass++) {
    for (const q of questions) {
      // Stage 1: embed the question (Ollama).
      const embedded = await timed(() => embed([q.question]));
      const queryVector = embedded.value[0];

      const search = (mode: Mode) =>
        rrfSearch({ orgId, query: q.question, queryVector, limit: 10, mode });

      // Stage 2: search (Postgres). 'hybrid' is the real path: both arms plus
      // the rank fusion, in one query.
      const hybrid = await timed(() => search('hybrid'));

      // Diagnostics: each arm on its own. These don't add up to the hybrid
      // time (hybrid also does the fusion), but they show which arm is slow.
      const vectorArm = await timed(() => search('vector'));
      const textArm = await timed(() => search('text'));

      if (pass === 0) {
        ranks.push(hybrid.value.findIndex(r => r.fileName === q.doc) + 1);
        continue;
      }

      ms.embed.push(embedded.ms);
      ms.search.push(hybrid.ms);
      ms.vectorArm.push(vectorArm.ms);
      ms.textArm.push(textArm.ms);
      ms.total.push(embedded.ms + hybrid.ms);
    }
  }

  const recall = (k: number) => ranks.filter(r => r > 0 && r <= k).length / ranks.length;
  const median = (xs: number[]) => percentile(xs, 0.5);

  return {
    recall_at_1: recall(1),
    recall_at_5: recall(5),
    recall_at_10: recall(10),
    mrr: ranks.reduce((sum, r) => sum + (r > 0 ? 1 / r : 0), 0) / ranks.length,
    latency_median_ms: median(ms.total),
    latency_p95_ms: percentile(ms.total, 0.95),
    embed_median_ms: median(ms.embed),
    search_median_ms: median(ms.search),
    vector_arm_median_ms: median(ms.vectorArm),
    text_arm_median_ms: median(ms.textArm),
  };
}
