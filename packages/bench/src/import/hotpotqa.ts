import fs from 'node:fs';
import path from 'node:path';
import type { CorpusDoc } from '../corpus';
import type { GoldenQuestion, SupportEvidence } from '../golden';
import { CORPUS_DIR, GOLDEN_DIR } from '../paths';

const DATASET = 'hotpotqa/hotpot_qa';
const CONFIG = 'distractor';
const SPLIT = 'validation';
const PAGE = 100;

interface HotpotRow {
  id: string;
  question: string;
  supporting_facts: {
    title: string[];
    sent_id: number[];
  };
  context: {
    title: string[];
    sentences: string[][];
  };
}

interface RowsResponse {
  rows: Array<{ row: HotpotRow }>;
  num_rows_total: number;
}

export interface ImportSummary {
  docs: number;
  questions: number;
  skipped: number;
  corpusFile: string;
  goldenFile: string;
}

function corpusFile(): string {
  return path.join(CORPUS_DIR, 'docs.jsonl');
}

function goldenFile(): string {
  return path.join(GOLDEN_DIR, 'hotpotqa.jsonl');
}

function readJsonl<T>(file: string): T[] {
  if (!fs.existsSync(file)) {return [];}
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      try {
        return JSON.parse(line) as T;
      } catch (err) {
        throw new Error(`${file}:${index + 1}: invalid JSON (${(err as Error).message})`);
      }
    });
}

function writeJsonl(file: string, rows: unknown[]): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    rows.length > 0 ? `${rows.map(row => JSON.stringify(row)).join('\n')}\n` : '',
    'utf8',
  );
}

async function fetchPage(offset: number, length: number): Promise<RowsResponse> {
  const url = new URL('https://datasets-server.huggingface.co/rows');
  url.searchParams.set('dataset', DATASET);
  url.searchParams.set('config', CONFIG);
  url.searchParams.set('split', SPLIT);
  url.searchParams.set('offset', String(offset));
  url.searchParams.set('length', String(length));

  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) {
    throw new Error(`HotpotQA import failed: HTTP ${response.status} ${await response.text()}`);
  }
  return await response.json() as RowsResponse;
}

function attribution(): string {
  return `# Corpus attribution

The documents in this directory and the HotpotQA questions in \`golden/\` are
derived from **HotpotQA** (distractor setting, validation split), distributed
under the **Creative Commons Attribution-ShareAlike 4.0 International
(CC BY-SA 4.0)** license.

- Paper: Yang, Qi, Zhang, Bengio, Cohen, Salakhutdinov, Manning.
  "HotpotQA: A Dataset for Diverse, Explainable Multi-hop Question Answering."
  EMNLP 2018.
- Dataset: https://hotpotqa.github.io/
- License: https://creativecommons.org/licenses/by-sa/4.0/

Modifications: paragraphs are stored one document per title; questions are
reduced to a retrieval label (source document + supporting sentence text).
Evidence labels never reference chunk IDs, so re-chunking does not invalidate
them.

Run \`bench corpus import hotpotqa\` to reproduce; commit the output to freeze it.
`;
}

/**
 * Imports a deterministic slice of HotpotQA and merges it into the frozen
 * corpus/golden files. Existing rows win, so hand edits survive a re-run.
 */
export async function importHotpotqa(options: {
  limit: number;
  offset: number;
  force: boolean;
}): Promise<ImportSummary> {
  if (!Number.isInteger(options.limit) || options.limit < 1) {
    throw new Error('--limit must be a positive integer');
  }
  if (!Number.isInteger(options.offset) || options.offset < 0) {
    throw new Error('--offset must be a non-negative integer');
  }

  const rows: HotpotRow[] = [];
  for (let fetched = 0; fetched < options.limit; fetched += PAGE) {
    const pageSize = Math.min(PAGE, options.limit - fetched);
    const page = await fetchPage(options.offset + fetched, pageSize);
    rows.push(...page.rows.map(entry => entry.row));
    if (page.rows.length === 0) {break;}
  }

  const docs = new Map<string, CorpusDoc>();
  const questions: GoldenQuestion[] = [];
  let skipped = 0;

  for (const row of rows) {
    const titles = row.context.title;
    const sentences = row.context.sentences;

    for (let i = 0; i < titles.length; i++) {
      const title = titles[i]?.trim();
      const text = (sentences[i] ?? []).join('').trim();
      if (!title || !text) {continue;}
      if (!docs.has(title)) {
        docs.set(title, { doc_id: title, title, text });
      }
    }

    const items: SupportEvidence[] = [];
    for (let i = 0; i < row.supporting_facts.title.length; i++) {
      const title = row.supporting_facts.title[i];
      const sentId = row.supporting_facts.sent_id[i];
      const index = titles.indexOf(title);
      const sentence = index >= 0 ? sentences[index]?.[sentId] : undefined;

      if (typeof sentence !== 'string' || !sentence.trim()) {continue;}
      items.push({ source_doc: title, evidence: sentence.trim() });
    }

    // A label needs at least one precise evidence span; anything less is not
    // a usable retrieval label.
    if (items.length === 0) {
      skipped++;
      continue;
    }

    const [primary, ...supports] = items;
    questions.push({
      id: row.id,
      question: row.question.trim(),
      category: items.length > 1 ? 'multi-chunk' : 'single-chunk',
      source_doc: primary.source_doc,
      evidence: primary.evidence,
      ...(supports.length > 0 ? { supports } : {}),
    });
  }

  const previousDocs = options.force ? [] : readJsonl<CorpusDoc>(corpusFile());
  const previousQuestions = options.force ? [] : readJsonl<GoldenQuestion>(goldenFile());

  const mergedDocs = new Map<string, CorpusDoc>();
  for (const doc of previousDocs) {mergedDocs.set(doc.doc_id, doc);}
  for (const doc of docs.values()) {
    if (!mergedDocs.has(doc.doc_id)) {mergedDocs.set(doc.doc_id, doc);}
  }

  const mergedQuestions = new Map<string, GoldenQuestion>();
  for (const question of previousQuestions) {mergedQuestions.set(question.id, question);}
  for (const question of questions) {
    if (!mergedQuestions.has(question.id)) {mergedQuestions.set(question.id, question);}
  }

  const sortedDocs = [...mergedDocs.values()].sort((a, b) => a.doc_id.localeCompare(b.doc_id));
  const sortedQuestions = [...mergedQuestions.values()].sort((a, b) => a.id.localeCompare(b.id));

  writeJsonl(corpusFile(), sortedDocs);
  writeJsonl(goldenFile(), sortedQuestions);

  fs.mkdirSync(CORPUS_DIR, { recursive: true });
  fs.writeFileSync(path.join(CORPUS_DIR, 'ATTRIBUTION.md'), attribution(), 'utf8');

  return {
    docs: sortedDocs.length,
    questions: sortedQuestions.length,
    skipped,
    corpusFile: corpusFile(),
    goldenFile: goldenFile(),
  };
}
