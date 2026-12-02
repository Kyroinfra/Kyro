import crypto from 'node:crypto';
import fs from 'node:fs';
import { pool, embedFile } from 'kyro-api/bench';
import { CORPUS_FILE } from './paths';

export const BENCH_ORG_SLUG = 'bench-corpus';
export const BENCH_ORG_NAME = 'Kyro Bench';
export const BENCH_COLLECTION = 'bench-corpus';
export const BENCH_USER_EMAIL = 'bench@kyro.local';

export interface CorpusDoc {
  doc_id: string;
  title?: string;
  text: string;
}

export interface Corpus {
  docs: CorpusDoc[];
  hash: string;
  file: string;
}

export interface BenchCorpusState {
  orgId: string;
  collectionId: string;
  storedHash: string | null;
  files: number;
  chunks: number;
}

export interface LoadSummary extends BenchCorpusState {
  skipped: boolean;
}

export function loadCorpus(file = CORPUS_FILE): Corpus {
  if (!fs.existsSync(file)) {
    throw new Error(
      `Corpus not found: ${file}. Run "bench corpus import hotpotqa" first.`,
    );
  }

  const raw = fs.readFileSync(file, 'utf8');
  const docs: CorpusDoc[] = [];
  const seen = new Set<string>();

  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {continue;}

    let parsed: Partial<CorpusDoc>;
    try {
      parsed = JSON.parse(line) as Partial<CorpusDoc>;
    } catch (err) {
      throw new Error(`${file}:${i + 1}: invalid JSON (${(err as Error).message})`);
    }

    if (typeof parsed.doc_id !== 'string' || !parsed.doc_id.trim()) {
      throw new Error(`${file}:${i + 1}: "doc_id" must be a non-empty string`);
    }
    if (typeof parsed.text !== 'string' || !parsed.text.trim()) {
      throw new Error(`${file}:${i + 1}: "text" must be a non-empty string`);
    }
    if (parsed.doc_id.length > 500) {
      throw new Error(`${file}:${i + 1}: "doc_id" exceeds 500 characters`);
    }
    if (seen.has(parsed.doc_id)) {
      throw new Error(`${file}:${i + 1}: duplicate doc_id "${parsed.doc_id}"`);
    }

    seen.add(parsed.doc_id);
    docs.push({
      doc_id: parsed.doc_id,
      ...(parsed.title ? { title: parsed.title } : {}),
      text: parsed.text,
    });
  }

  if (docs.length === 0) {
    throw new Error(`${file}: no documents`);
  }

  return {
    docs,
    hash: crypto.createHash('sha256').update(raw).digest('hex'),
    file,
  };
}

export async function findBenchCorpus(): Promise<BenchCorpusState> {
  const org = await pool.query<{ id: string }>(
    'SELECT id FROM organisations WHERE slug = $1',
    [BENCH_ORG_SLUG],
  );
  if (!org.rowCount) {
    throw new Error(
      'Bench corpus is not loaded. Run "bench corpus load" first.',
    );
  }
  const orgId = org.rows[0].id;

  const collection = await pool.query<{ id: string; description: string | null }>(
    'SELECT id, description FROM collections WHERE org_id = $1 AND name = $2 ORDER BY created_at ASC LIMIT 1',
    [orgId, BENCH_COLLECTION],
  );
  if (!collection.rowCount) {
    throw new Error(
      'Bench corpus collection is missing. Run "bench corpus load" first.',
    );
  }

  const counts = await pool.query<{ files: number; chunks: number }>(
    `SELECT count(DISTINCT f.id)::int AS files,
            count(fc.id)::int        AS chunks
       FROM files f
       LEFT JOIN file_chunks fc ON fc.file_id = f.id
      WHERE f.org_id = $1`,
    [orgId],
  );

  return {
    orgId,
    collectionId: collection.rows[0].id,
    storedHash: collection.rows[0].description,
    files: counts.rows[0]?.files ?? 0,
    chunks: counts.rows[0]?.chunks ?? 0,
  };
}

async function ensureOrgAndCollection(corpusHash: string): Promise<BenchCorpusState> {
  const org = await pool.query<{ id: string }>(
    `INSERT INTO organisations (name, slug)
          VALUES ($1, $2)
     ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
    [BENCH_ORG_NAME, BENCH_ORG_SLUG],
  );
  const orgId = org.rows[0].id;

  const user = await pool.query<{ id: string }>(
    `INSERT INTO users (org_id, email, password_hash, role)
          VALUES ($1, $2, '!', 'admin')
     ON CONFLICT (email) DO UPDATE SET org_id = EXCLUDED.org_id
       RETURNING id`,
    [orgId, BENCH_USER_EMAIL],
  );
  const userId = user.rows[0].id;

  const existing = await pool.query<{ id: string; description: string | null }>(
    'SELECT id, description FROM collections WHERE org_id = $1 AND name = $2 ORDER BY created_at ASC LIMIT 1',
    [orgId, BENCH_COLLECTION],
  );

  let collectionId: string;
  let storedHash: string | null;

  if ((existing.rowCount ?? 0) > 0) {
    collectionId = existing.rows[0].id;
    storedHash = existing.rows[0].description;
  } else {
    const created = await pool.query<{ id: string }>(
      `INSERT INTO collections (org_id, created_by, name, description)
            VALUES ($1, $2, $3, $4)
         RETURNING id`,
      [orgId, userId, BENCH_COLLECTION, corpusHash],
    );
    collectionId = created.rows[0].id;
    storedHash = corpusHash;
  }

  return {
    orgId,
    collectionId,
    storedHash,
    files: 0,
    chunks: 0,
  };
}

async function currentCounts(orgId: string): Promise<{ files: number; chunks: number }> {
  const counts = await pool.query<{ files: number; chunks: number }>(
    `SELECT count(DISTINCT f.id)::int AS files,
            count(fc.id)::int        AS chunks
       FROM files f
       LEFT JOIN file_chunks fc ON fc.file_id = f.id
      WHERE f.org_id = $1`,
    [orgId],
  );
  return counts.rows[0] ?? { files: 0, chunks: 0 };
}

/**
 * Idempotent: a matching corpus hash plus a matching file count is a no-op.
 * Otherwise the dedicated org's files are deleted (chunks and collection
 * links cascade) and re-ingested through the real chunk -> embed path.
 */
export async function loadCorpusIntoDb(
  corpus: Corpus,
  options: { force?: boolean } = {},
): Promise<LoadSummary> {
  const state = await ensureOrgAndCollection(corpus.hash);
  const counts = await currentCounts(state.orgId);

  if (
    !options.force &&
    state.storedHash === corpus.hash &&
    counts.files === corpus.docs.length &&
    counts.chunks > 0
  ) {
    return { ...state, ...counts, skipped: true };
  }

  await pool.query('DELETE FROM files WHERE org_id = $1', [state.orgId]);

  const userId = await benchUserId();

  let done = 0;
  for (const doc of corpus.docs) {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO files
         (org_id, uploaded_by, name, storage_key, mime_type, size_bytes, extracted_text, status)
       VALUES ($1, $2, $3, $4, 'text/plain', $5, $6, 'processing')
       RETURNING id`,
      [
        state.orgId,
        userId,
        doc.doc_id,
        `bench/${doc.doc_id}`,
        Buffer.byteLength(doc.text, 'utf8'),
        doc.text,
      ],
    );
    const fileId = inserted.rows[0].id;

    await pool.query(
      'INSERT INTO collection_files (collection_id, file_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [state.collectionId, fileId],
    );

    await embedFile({ fileId, orgId: state.orgId, extractedText: doc.text });

    done++;
    if (done % 10 === 0 || done === corpus.docs.length) {
      process.stdout.write(`  ingested ${done}/${corpus.docs.length}\n`);
    }
  }

  await pool.query(
    'UPDATE collections SET description = $1, updated_at = now() WHERE id = $2',
    [corpus.hash, state.collectionId],
  );

  const after = await currentCounts(state.orgId);
  return { ...state, ...after, storedHash: corpus.hash, skipped: false };
}

async function benchUserId(): Promise<string> {
  const user = await pool.query<{ id: string }>(
    'SELECT id FROM users WHERE email = $1',
    [BENCH_USER_EMAIL],
  );
  if (!user.rowCount) {
    throw new Error('Bench user missing after org setup');
  }
  return user.rows[0].id;
}
