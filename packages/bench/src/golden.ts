import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GOLDEN_DIR } from './paths';

export const CATEGORIES = [
  'single-chunk',
  'multi-chunk',
  'paraphrase',
  'distractor',
  'unanswerable',
] as const;

export type Category = (typeof CATEGORIES)[number];

export interface SupportEvidence {
  source_doc: string;
  evidence: string;
}

export interface GoldenQuestion {
  id: string;
  question: string;
  category: Category;
  /** Required for every answerable category. */
  source_doc?: string;
  /** Required for every answerable category: the text span that answers it. */
  evidence?: string;
  /** Additional required evidence for multi-chunk questions. */
  supports?: SupportEvidence[];
  /** Optional plausible-but-wrong doc, used only for unanswerable reporting. */
  trap_doc?: string;
}

export interface GoldenSet {
  questions: GoldenQuestion[];
  hash: string;
  files: Array<{ name: string; questions: number }>;
  total: number;
  answerable: number;
  unanswerable: number;
}

function walkJsonl(dir: string): string[] {
  if (!fs.existsSync(dir)) {return [];}

  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkJsonl(full));
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      files.push(full);
    }
  }
  return files.sort();
}

function requireString(value: unknown, field: string, where: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${where}: "${field}" must be a non-empty string`);
  }
  return value.trim();
}

function validate(question: unknown, where: string): GoldenQuestion {
  if (!question || typeof question !== 'object') {
    throw new Error(`${where}: question must be a JSON object`);
  }

  const q = question as Partial<GoldenQuestion> & { reviewed?: unknown };
  if (q.reviewed === false) {
    throw new Error(
      `${where}: unreviewed draft (reviewed: false); approve it and remove the flag`,
    );
  }
  const id = requireString(q.id, 'id', where);
  const text = requireString(q.question, 'question', where);

  if (!CATEGORIES.includes(q.category as Category)) {
    throw new Error(
      `${where} (${id}): "category" must be one of ${CATEGORIES.join(', ')}`,
    );
  }
  const category = q.category as Category;

  if (category === 'unanswerable') {
    if (q.source_doc !== undefined || q.evidence !== undefined) {
      throw new Error(
        `${where} (${id}): unanswerable questions must not carry source_doc/evidence`,
      );
    }
    return {
      id,
      question: text,
      category,
      ...(q.trap_doc === undefined
        ? {}
        : { trap_doc: requireString(q.trap_doc, 'trap_doc', where) }),
    };
  }

  const sourceDoc = requireString(q.source_doc, 'source_doc', where);
  const evidence = requireString(q.evidence, 'evidence', where);

  let supports: SupportEvidence[] | undefined;
  if (q.supports !== undefined) {
    if (!Array.isArray(q.supports) || q.supports.length === 0) {
      throw new Error(`${where} (${id}): "supports" must be a non-empty array`);
    }
    supports = q.supports.map((support, index) => {
      if (!support || typeof support !== 'object') {
        throw new Error(`${where} (${id}): supports[${index}] must be an object`);
      }
      return {
        source_doc: requireString(support.source_doc, `supports[${index}].source_doc`, where),
        evidence: requireString(support.evidence, `supports[${index}].evidence`, where),
      };
    });
  }

  if (category === 'multi-chunk' && !supports) {
    throw new Error(
      `${where} (${id}): multi-chunk questions need "supports" with the extra evidence`,
    );
  }

  return {
    id,
    question: text,
    category,
    source_doc: sourceDoc,
    evidence,
    ...(supports ? { supports } : {}),
  };
}

/**
 * Loads every golden/**\/*.jsonl file (reviewed synthetic files live under
 * golden/synthetic). Drafts are written to bench/drafts and never loaded.
 */
export function loadGolden(dir = GOLDEN_DIR): GoldenSet {
  const files = walkJsonl(dir);
  if (files.length === 0) {
    throw new Error(
      `No golden questions found under ${dir}. ` +
      'Import HotpotQA or add a reviewed golden/*.jsonl file.',
    );
  }

  const hash = crypto.createHash('sha256');
  const questions: GoldenQuestion[] = [];
  const seen = new Set<string>();
  const fileStats: Array<{ name: string; questions: number }> = [];

  for (const file of files) {
    const relative = path.relative(dir, file);
    const content = fs.readFileSync(file, 'utf8');
    hash.update(`${relative}\n`);
    hash.update(content);
    hash.update('\n');

    const lines = content.split('\n');
    let count = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) {continue;}

      const where = `${relative}:${i + 1}`;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch (err) {
        throw new Error(`${where}: invalid JSON (${(err as Error).message})`);
      }

      const question = validate(parsed, where);
      if (seen.has(question.id)) {
        throw new Error(`${where}: duplicate question id "${question.id}"`);
      }
      seen.add(question.id);
      questions.push(question);
      count++;
    }

    fileStats.push({ name: relative, questions: count });
  }

  const unanswerable = questions.filter(q => q.category === 'unanswerable').length;

  return {
    questions,
    hash: hash.digest('hex'),
    files: fileStats,
    total: questions.length,
    answerable: questions.length - unanswerable,
    unanswerable,
  };
}
