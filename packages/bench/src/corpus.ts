// Keeps the corpus in the bench database in sync with the current code, and
// times how long loading it takes.

import { performance } from 'node:perf_hooks';
import { BENCH_DB } from './benchdb';
import type { IngestSummary } from './compare';
import { sha, type Doc } from './fixtures';
import { chunkText, config, embed, embedFile, pool } from './kyro';

// The "ingest hash" fingerprints everything that decides what ends up in the
// database: the exact chunks the chunker produces for the corpus, plus the
// embedding model. Change the chunker or the model and the hash changes.
function fingerprint(docs: Doc[]) {
  const chunks = docs.flatMap(d => chunkText(d.text).map(c => c.content));
  const ingestHash = sha(JSON.stringify([chunks, config.embeddingModel, config.embeddingDim]));
  return { chunkCount: chunks.length, ingestHash };
}

// Wipes the bench data and loads every doc through the app's real ingest path
// (chunk -> embed -> store), adding up how long each stage takes.
async function loadCorpus(docs: Doc[], ingestHash: string, chunkCount: number) {
  console.log(`loading ${docs.length} docs into ${BENCH_DB} (${chunkCount} chunks)`);

  const stage = { chunk: 0, embed: 0, persist: 0 };
  const start = performance.now();

  // This database only holds benchmark data, so wipe and reload. bench_runs is untouched.
  await pool.query('TRUNCATE organisations CASCADE');
  const org = await pool.query(`INSERT INTO organisations (name, slug) VALUES ('loading', 'bench') RETURNING id`);
  const orgId = org.rows[0].id as string;
  const user = await pool.query(
    `INSERT INTO users (org_id, email, password_hash, role) VALUES ($1, 'bench@kyro.local', '!', 'admin') RETURNING id`,
    [orgId],
  );

  for (const [i, doc] of docs.entries()) {
    const file = await pool.query(
      `INSERT INTO files (org_id, uploaded_by, name, storage_key, mime_type, size_bytes, extracted_text, status)
       VALUES ($1, $2, $3, $4, 'text/plain', $5, $6, 'processing') RETURNING id`,
      [orgId, user.rows[0].id, doc.doc_id, `bench/${i}`, Buffer.byteLength(doc.text), doc.text],
    );
    await embedFile({
      fileId: file.rows[0].id,
      orgId,
      extractedText: doc.text,
      onStage: (name, ms) => { stage[name] += ms; },
    });
    if ((i + 1) % 25 === 0 || i + 1 === docs.length) console.log(`  ${i + 1}/${docs.length}`);
  }

  // Written last, so a crashed load is detected as incomplete and simply redone.
  // (The hash lives in the bench org's name column.)
  await pool.query('UPDATE organisations SET name = $1 WHERE id = $2', [ingestHash, orgId]);

  const metrics: IngestSummary = {
    ingest_total_ms: performance.now() - start,
    ingest_chunk_ms: stage.chunk,
    ingest_embed_ms: stage.embed,
    ingest_persist_ms: stage.persist,
  };
  return { orgId, metrics };
}

// Used by `run`: reload only when the chunker or embedding model changed.
// Returns the bench org's id.
export async function ensureCorpus(docs: Doc[]) {
  const { chunkCount, ingestHash } = fingerprint(docs);

  const existing = await pool.query(`SELECT id, name FROM organisations WHERE slug = 'bench'`);
  if (existing.rows[0]?.name === ingestHash) {
    return { orgId: existing.rows[0].id as string, ingestHash };
  }

  const { orgId } = await loadCorpus(docs, ingestHash, chunkCount);
  return { orgId, ingestHash };
}

// Used by `ingest`: always reload, and report how long it took.
export async function ingestCorpus(docs: Doc[]) {
  const { chunkCount, ingestHash } = fingerprint(docs);

  // Load the embedding model first, so a cold start doesn't skew the timing.
  await embed(['warm up']);

  const { metrics } = await loadCorpus(docs, ingestHash, chunkCount);
  return { ingestHash, chunks: chunkCount, metrics };
}
