import type { RetrievalResult } from 'kyro-api/bench';
import type { GoldenQuestion } from './golden';
import type { QualityBucket } from './result';
import { round } from './stats';

/** Lowercase, strip punctuation, collapse whitespace — eval.py's normalize. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const TOKEN_COVERAGE = 0.8;

/**
 * A chunk covers an evidence span when it contains the span verbatim after
 * normalisation, or holds at least 80% of its tokens. The fallback keeps a
 * hit alive when chunking splits the span across a boundary.
 */
export function covers(chunkText: string, evidence: string): boolean {
  const chunk = normalize(chunkText);
  const span = normalize(evidence);
  if (!span) {return false;}
  if (chunk.includes(span)) {return true;}

  const spanTokens = span.split(' ').filter(Boolean);
  if (spanTokens.length === 0) {return false;}

  const chunkTokens = new Set(chunk.split(' ').filter(Boolean));
  const present = spanTokens.filter(token => chunkTokens.has(token)).length;
  return present / spanTokens.length >= TOKEN_COVERAGE;
}

export interface EvidenceItem {
  source_doc: string;
  evidence: string;
}

export function evidenceItems(question: GoldenQuestion): EvidenceItem[] {
  const items: EvidenceItem[] = [];
  if (question.source_doc && question.evidence) {
    items.push({ source_doc: question.source_doc, evidence: question.evidence });
  }
  for (const support of question.supports ?? []) {
    items.push(support);
  }
  return items;
}

/**
 * 1-based rank at which ALL required evidence is first covered. A single-span
 * question gets the normal first-hit rank; a multi-chunk question only counts
 * once every required doc+span has appeared. 0 = miss.
 */
export function fullEvidenceRank(
  results: RetrievalResult[],
  items: EvidenceItem[],
): number {
  if (items.length === 0) {return 0;}

  let rank = 0;
  for (const item of items) {
    let hitRank = 0;
    for (let i = 0; i < results.length; i++) {
      const result = results[i];
      if (result.fileName === item.source_doc && covers(result.content, item.evidence)) {
        hitRank = i + 1;
        break;
      }
    }
    if (hitRank === 0) {return 0;}
    rank = Math.max(rank, hitRank);
  }
  return rank;
}

export function bucket(ranks: number[]): QualityBucket {
  const n = ranks.length;
  if (n === 0) {
    return { n: 0, 'recall@1': 0, 'recall@5': 0, 'recall@10': 0, mrr: 0 };
  }

  const recall = (k: number): number =>
    ranks.filter(rank => rank > 0 && rank <= k).length / n;

  const mrr =
    ranks.reduce((sum, rank) => sum + (rank > 0 ? 1 / rank : 0), 0) / n;

  return {
    n,
    'recall@1': round(recall(1), 4),
    'recall@5': round(recall(5), 4),
    'recall@10': round(recall(10), 4),
    mrr: round(mrr, 4),
  };
}
