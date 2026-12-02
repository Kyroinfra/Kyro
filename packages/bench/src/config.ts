import crypto from 'node:crypto';
import {
  config,
  CHUNK_MAX_CHARS,
  CHUNK_OVERLAP_CHARS,
  RRF_K,
  CANDIDATE_LIMIT,
  RERANK_INPUT_LIMIT,
  RERANK_CONCURRENCY,
  RERANK_CONTEXT_CHARS,
  RERANK_TEMPERATURE,
  RERANK_NUM_PREDICT,
  ASK_TEMPERATURE,
  DEFAULT_TOP_K,
  EMBED_BATCH_SIZE,
} from 'kyro-api/bench';

export interface RagConfigSnapshot {
  embedding: {
    model: string;
    dim: number;
    batchSize: number;
  };
  chunking: {
    maxChars: number;
    overlapChars: number;
  };
  retrieval: {
    rrfK: number;
    candidateLimit: number;
    vectorDistanceThreshold: number;
  };
  rerank: {
    model: string;
    inputLimit: number;
    concurrency: number;
    contextChars: number;
    temperature: number;
    numPredict: number;
  };
  llm: {
    model: string;
    temperature: number;
    defaultTopK: number;
  };
  rerankEnabledInEnv: boolean;
  ragEnabled: boolean;
  nodeEnv: string;
}

/**
 * Reads the constants straight from the app modules. Nothing is copied here,
 * so the snapshot cannot drift from the code under test.
 */
export function loadConfigSnapshot(): RagConfigSnapshot {
  return {
    embedding: {
      model: config.embeddingModel,
      dim: config.embeddingDim,
      batchSize: EMBED_BATCH_SIZE,
    },
    chunking: {
      maxChars: CHUNK_MAX_CHARS,
      overlapChars: CHUNK_OVERLAP_CHARS,
    },
    retrieval: {
      rrfK: RRF_K,
      candidateLimit: CANDIDATE_LIMIT,
      vectorDistanceThreshold: config.vectorDistanceThreshold,
    },
    rerank: {
      model: config.rerankModel,
      inputLimit: RERANK_INPUT_LIMIT,
      concurrency: RERANK_CONCURRENCY,
      contextChars: RERANK_CONTEXT_CHARS,
      temperature: RERANK_TEMPERATURE,
      numPredict: RERANK_NUM_PREDICT,
    },
    llm: {
      model: config.chatModel,
      temperature: ASK_TEMPERATURE,
      defaultTopK: DEFAULT_TOP_K,
    },
    rerankEnabledInEnv: config.rerankEnabled,
    ragEnabled: config.ragEnabled,
    nodeEnv: config.nodeEnv,
  };
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortValue);
  }
  if (value !== null && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        acc[key] = sortValue((value as Record<string, unknown>)[key]);
        return acc;
      }, {});
  }
  return value;
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

export function hashConfig(snapshot: RagConfigSnapshot): string {
  return crypto.createHash('sha256').update(stableStringify(snapshot)).digest('hex');
}
