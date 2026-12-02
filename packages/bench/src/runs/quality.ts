import { embed, rrfSearch, type SearchMode } from 'kyro-api/bench';
import type { GoldenQuestion } from '../golden';
import { bucket, evidenceItems, fullEvidenceRank } from '../metrics';
import type {
  QualityBucket,
  QualityMetrics,
  QuestionResult,
  UnanswerableResult,
} from '../result';
import { now, round } from '../stats';

export interface QualityOptions {
  mode: SearchMode;
}

/** Fixed report cut-offs; keeping them out of config stops the labels drifting. */
const RECALL_KS = [1, 5, 10] as const;

function sourceDocs(question: GoldenQuestion): string[] {
  return [...new Set(evidenceItems(question).map(item => item.source_doc))];
}

/**
 * No generation calls: retrieval quality is measured on the retrieval path
 * only (embedding + RRF), so it is fast and unaffected by rerank settings.
 * Unanswerable questions are reported separately and never enter recall/MRR.
 */
export async function runQuality(
  orgId: string,
  questions: GoldenQuestion[],
  options: QualityOptions,
): Promise<QualityMetrics> {
  const answerable = questions.filter(question => question.category !== 'unanswerable');
  const unanswerable = questions.filter(question => question.category === 'unanswerable');
  const limit = Math.max(...RECALL_KS);

  const started = now();
  const perQuestion: QuestionResult[] = [];
  const ranks: number[] = [];
  const ranksByCategory = new Map<string, number[]>();

  for (const question of answerable) {
    const vector = options.mode === 'text'
      ? undefined
      : (await embed([question.question]))[0];

    const results = await rrfSearch({
      orgId,
      query: question.question,
      queryVector: vector,
      limit,
      mode: options.mode,
    });

    const rank = fullEvidenceRank(results, evidenceItems(question));
    ranks.push(rank);
    perQuestion.push({
      id: question.id,
      category: question.category,
      rank,
      hit: rank > 0,
      source_docs: sourceDocs(question),
    });

    const categoryRanks = ranksByCategory.get(question.category) ?? [];
    categoryRanks.push(rank);
    ranksByCategory.set(question.category, categoryRanks);
  }

  const unanswerableResults: UnanswerableResult[] = [];
  for (const question of unanswerable) {
    const vector = options.mode === 'text'
      ? undefined
      : (await embed([question.question]))[0];

    const results = await rrfSearch({
      orgId,
      query: question.question,
      queryVector: vector,
      limit,
      mode: options.mode,
    });

    const top = results[0];
    const trapHit = question.trap_doc && top
      ? top.fileName === question.trap_doc
      : null;

    unanswerableResults.push({
      id: question.id,
      top1_file: top?.fileName ?? null,
      top1_score: top ? round(top.rrfScore, 6) : null,
      trap_doc: question.trap_doc ?? null,
      trap_hit: trapHit,
    });
  }

  const byCategory: Record<string, QualityBucket> = {};
  for (const [category, categoryRanks] of ranksByCategory) {
    byCategory[category] = bucket(categoryRanks);
  }

  const withTrap = unanswerableResults.filter(result => result.trap_doc !== null);
  const trapTop1Rate = withTrap.length > 0
    ? round(
        withTrap.filter(result => result.trap_hit === true).length / withTrap.length,
        4,
      )
    : null;

  return {
    overall: bucket(ranks),
    by_category: byCategory,
    unanswerable: {
      count: unanswerableResults.length,
      trap_top1_rate: trapTop1Rate,
      per_question: unanswerableResults,
    },
    per_question: perQuestion,
    elapsed_ms: round(now() - started),
  };
}
