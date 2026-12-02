import {
  embed,
  rerank,
  rrfSearch,
  RERANK_INPUT_LIMIT,
  type SearchMode,
} from 'kyro-api/bench';
import type { GoldenQuestion } from '../golden';
import type { PerfMetrics } from '../result';
import { now, summarize } from '../stats';

export interface PerfOptions {
  iterations: number;
  warmup: number;
  limit: number;
  mode: SearchMode;
  rerank: boolean;
}

function rerankInput(candidates: Array<{ fileId: string; chunkIndex: number; content: string }>) {
  return candidates.map(candidate => ({
    id: `${candidate.fileId}:${candidate.chunkIndex}`,
    content: candidate.content,
  }));
}

/**
 * Timed query path: embed -> rrfSearch -> optional rerank, per question.
 * One pass produces per-stage samples AND a total sample, so the total is the
 * real sum of the stages, not a separate measurement with its own bias.
 */
export async function runPerf(
  orgId: string,
  questions: GoldenQuestion[],
  options: PerfOptions,
): Promise<PerfMetrics> {
  const queries = questions.filter(question => question.category !== 'unanswerable');
  if (queries.length === 0) {
    throw new Error('No answerable questions in the golden set');
  }

  const fetchLimit = options.rerank ? RERANK_INPUT_LIMIT : options.limit;

  // Warm-up: load the embedding model and the Postgres plan. Rerank is warmed
  // once only — it is the expensive, opt-in stage.
  for (let round = 0; round < options.warmup; round++) {
    for (const question of queries) {
      const vector = options.mode === 'text'
        ? undefined
        : (await embed([question.question]))[0];

      const candidates = await rrfSearch({
        orgId,
        query: question.question,
        queryVector: vector,
        limit: fetchLimit,
        mode: options.mode,
      });

      if (options.rerank && round === 0 && question === queries[0]) {
        await rerank(question.question, rerankInput(candidates), { tolerateErrors: true });
      }
    }
  }

  const embedSamples: number[] = [];
  const retrieveSamples: number[] = [];
  const rerankSamples: number[] = [];
  const totalSamples: number[] = [];
  const rssBefore = process.memoryUsage().rss;

  for (let iteration = 0; iteration < options.iterations; iteration++) {
    for (const question of queries) {
      const start = now();

      const vector = options.mode === 'text'
        ? undefined
        : (await embed([question.question]))[0];
      const afterEmbed = now();

      const candidates = await rrfSearch({
        orgId,
        query: question.question,
        queryVector: vector,
        limit: fetchLimit,
        mode: options.mode,
      });
      const afterRetrieve = now();

      let afterRerank = afterRetrieve;
      if (options.rerank) {
        await rerank(question.question, rerankInput(candidates), { tolerateErrors: true });
        afterRerank = now();
      }

      if (options.mode !== 'text') {
        embedSamples.push(afterEmbed - start);
      }
      retrieveSamples.push(afterRetrieve - afterEmbed);
      if (options.rerank) {
        rerankSamples.push(afterRerank - afterRetrieve);
      }
      totalSamples.push(afterRerank - start);
    }
  }

  const rssAfter = process.memoryUsage().rss;

  return {
    latency_ms: {
      embed: embedSamples.length > 0 ? summarize(embedSamples) : null,
      retrieve: retrieveSamples.length > 0 ? summarize(retrieveSamples) : null,
      rerank: rerankSamples.length > 0 ? summarize(rerankSamples) : null,
      total: summarize(totalSamples),
    },
    memory: {
      rss_before_bytes: rssBefore,
      rss_after_bytes: rssAfter,
    },
    samples_per_stage: {
      embed: embedSamples.length,
      retrieve: retrieveSamples.length,
      rerank: rerankSamples.length,
      total: totalSamples.length,
    },
  };
}
