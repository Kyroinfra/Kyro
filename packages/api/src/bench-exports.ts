/**
 * Public surface for packages/bench.
 *
 * The tiny benchmark is a separate workspace package, so it imports from here
 * instead of reaching into app internals by path.
 */
export { pool } from './db';
export { runMigrations } from './db/migrate';
export { default as config } from './config';
export { embed } from './rag/ollama';
export { chunkText } from './rag/chunk';
export { embedFile } from './rag/ingest';
export { rrfSearch } from './rag/retrieve';
// The benchmark creates its own database, which needs a connection to the
// server before that database exists (the shared pool can't do that).
export { Client } from 'pg';
