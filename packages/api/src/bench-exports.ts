/**
 * Public surface for packages/bench.
 *
 * The benchmark package is a separate workspace package, so it must not reach
 * into app internals by path. Everything it is allowed to use is re-exported
 * here — one import site to review, and no behaviour of its own.
 *
 * Note: `pool` is exported for the optional bench result store and for clean
 * shutdown. The db/index.ts "only retrieve may import this" rule is about app
 * modules; external tooling goes through this barrel.
 */
export { default as config } from './config';
export { pool, db } from './db';

export { embed, generate } from './rag/ollama';
export {
  rrfSearch,
  hybridSearch,
  SEARCH_MODES,
  RRF_K,
  CANDIDATE_LIMIT,
  RERANK_INPUT_LIMIT,
} from './rag/retrieve';
export type { RetrievalResult, SearchMode } from './rag/retrieve';

export {
  rerank,
  RERANK_CONCURRENCY,
  RERANK_CONTEXT_CHARS,
  RERANK_TEMPERATURE,
  RERANK_NUM_PREDICT,
} from './rag/rerank';

export {
  chunkText,
  CHUNK_MAX_CHARS,
  CHUNK_OVERLAP_CHARS,
} from './rag/chunk';

export { embedFile } from './rag/ingest';
export { EMBED_BATCH_SIZE } from './rag/ingest';

export { ASK_TEMPERATURE, DEFAULT_TOP_K } from './rag/ask';
