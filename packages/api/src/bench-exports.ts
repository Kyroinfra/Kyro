/**
 * Public surface for packages/bench.
 *
 * The tiny benchmark is a separate workspace package, so it imports from here
 * instead of reaching into app internals by path.
 */
export { pool } from './db';
export { embed } from './rag/ollama';
export { rrfSearch } from './rag/retrieve';
