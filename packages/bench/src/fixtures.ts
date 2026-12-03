// Reads the frozen corpus and questions from packages/bench/fixtures/.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const CORPUS_FILE = path.resolve(__dirname, '../fixtures/corpus.jsonl');
const QUESTIONS_FILE = path.resolve(__dirname, '../fixtures/questions.jsonl');

export interface Doc { doc_id: string; text: string }
export interface Question { question: string; doc: string }

export const sha = (text: string) => crypto.createHash('sha256').update(text).digest('hex');

const readJsonl = (raw: string) => raw.split('\n').filter(l => l.trim()).map(l => JSON.parse(l));

function readFixture(file: string): string {
  if (!fs.existsSync(file)) {
    throw new Error(`${file} not found. Create the fixtures with: pnpm tsx src/fetch-fixtures.ts`);
  }
  return fs.readFileSync(file, 'utf8');
}

export function loadFixtures() {
  const corpusRaw = readFixture(CORPUS_FILE);
  const questionsRaw = readFixture(QUESTIONS_FILE);

  const docs = readJsonl(corpusRaw) as Doc[];

  // Accepts {question, doc} or the older golden format {question, source_doc}.
  // Lines without a doc (unanswerable questions) are skipped.
  const questions = (readJsonl(questionsRaw) as Array<{ question: string; doc?: string; source_doc?: string }>)
    .map(q => ({ question: q.question, doc: q.doc ?? q.source_doc }))
    .filter((q): q is Question => Boolean(q.doc));
  if (questions.length === 0) throw new Error(`no usable questions in ${QUESTIONS_FILE}`);

  // Identifies this exact corpus + question set. Runs are only compared when it matches.
  const fixturesHash = sha(corpusRaw + questionsRaw);

  return { docs, questions, fixturesHash };
}
