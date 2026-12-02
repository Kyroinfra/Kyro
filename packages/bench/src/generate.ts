import fs from 'node:fs';
import path from 'node:path';
import { config, generate } from 'kyro-api/bench';
import type { Corpus, CorpusDoc } from './corpus';
import { DRAFTS_DIR } from './paths';

export type DraftCategory =
  | 'single-chunk'
  | 'paraphrase'
  | 'distractor'
  | 'unanswerable';

export interface DraftQuestion {
  id: string;
  question: string;
  category: DraftCategory;
  source_doc?: string;
  evidence?: string;
  trap_doc?: string;
  reviewed: false;
}

export interface GenerateSummary {
  file: string;
  written: number;
  invalid: number;
  failed: number;
  by_category: Record<string, number>;
}

function seededShuffle<T>(items: T[], seed: number): T[] {
  const array = [...items];
  let state = seed >>> 0 || 1;
  const random = (): number => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };

  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

function excerpt(doc: CorpusDoc, chars = 1800): string {
  const text = doc.text.length > chars ? `${doc.text.slice(0, chars)}…` : doc.text;
  return `Document id: ${doc.doc_id}\n"""\n${text}\n"""`;
}

function extractJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) {return null;}

  try {
    return JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'doc';
}

/** Case/punctuation/whitespace-insensitive containment, matching bench labels. */
function normalizedContained(haystack: string, needle: string): boolean {
  const normalize = (value: string): string =>
    value
      .toLowerCase()
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const hay = normalize(haystack);
  const span = normalize(needle);
  return span.length > 0 && hay.includes(span);
}

async function ask(prompt: string): Promise<Record<string, unknown> | null> {
  const response = await generate(prompt, config.chatModel, {
    temperature: 0,
    num_predict: 320,
  });
  return extractJson(response.response);
}

function singleChunkPrompt(doc: CorpusDoc): string {
  return [
    'You are writing a retrieval benchmark question.',
    'Write ONE natural question that is answered by a single sentence in this document.',
    'The answer must be a specific fact (a person, place, date, number, or title), not a summary.',
    'Return strict JSON only:',
    '{"question": "...", "evidence": "<the exact sentence from the document that answers it>"}',
    '',
    excerpt(doc),
  ].join('\n');
}

function paraphrasePrompt(doc: CorpusDoc): string {
  return [
    'You are writing a retrieval benchmark question.',
    'Write ONE natural question whose answer is stated in the document.',
    'Paraphrase the wording: do not copy more than three consecutive words from the answering sentence.',
    'Return strict JSON only:',
    '{"question": "...", "evidence": "<the exact sentence from the document that answers it>"}',
    '',
    excerpt(doc),
  ].join('\n');
}

function distractorPrompt(target: CorpusDoc, trap: CorpusDoc): string {
  return [
    'You are writing a retrieval benchmark question with a hard distractor.',
    'Write ONE question answerable from Document A.',
    'Document B is topically similar and is the distractor: the question should sound like B might answer it, but B must not contain the answer.',
    'Return strict JSON only:',
    '{"question": "...", "evidence": "<the exact sentence in Document A that answers it>"}',
    '',
    'Document A:',
    excerpt(target),
    '',
    'Document B (distractor):',
    excerpt(trap),
  ].join('\n');
}

function unanswerablePrompt(doc: CorpusDoc): string {
  return [
    'You are writing an unanswerable retrieval benchmark question.',
    "Write ONE question that sounds like it belongs to this document's topic but asks for a specific fact the document does NOT provide.",
    'Good forms: a date, a number, a name, a cause, or a comparison that the text never states.',
    "Do NOT refer to 'the document' or 'the text'. Do NOT ask about anything the passage states.",
    'Return strict JSON only:',
    '{"question": "..."}',
    '',
    excerpt(doc),
  ].join('\n');
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'were', 'was', 'has',
  'have', 'had', 'been', 'which', 'what', 'when', 'where', 'who', 'whom',
  'whose', 'why', 'how', 'into', 'over', 'under', 'after', 'before', 'their',
  'there', 'they', 'them', 'his', 'her', 'its', 'are', 'but', 'not', 'you',
  'all', 'any', 'can', 'may', 'also', 'such', 'than', 'then', 'these', 'those',
  'about', 'during', 'between', 'through', 'would', 'could', 'should', 'does',
  'did', 'one', 'two', 'more', 'most', 'other', 'some', 'only', 'very',
]);

function contentTokens(text: string): Set<string> {
  return new Set(
    (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
      .filter(token => token.length > 3 && !STOPWORDS.has(token)),
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) {return 0;}
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) {intersection++;}
  }
  return intersection / (a.size + b.size - intersection);
}

/**
 * Picks the corpus document most lexically similar to the target. Random
 * negatives are trivially easy; a nearest neighbour makes the distractor
 * category test real discrimination.
 */
function pickTrap(
  docs: CorpusDoc[],
  target: CorpusDoc,
  targetTokens: Map<string, Set<string>>,
): CorpusDoc {
  const targetSet = targetTokens.get(target.doc_id) as Set<string>;
  let best: CorpusDoc | null = null;
  let bestScore = -1;

  for (const candidate of docs) {
    if (candidate.doc_id === target.doc_id) {continue;}
    const score = jaccard(targetSet, targetTokens.get(candidate.doc_id) as Set<string>);
    if (
      score > bestScore ||
      (score === bestScore && best && candidate.doc_id < best.doc_id)
    ) {
      best = candidate;
      bestScore = score;
    }
  }

  if (!best) {
    throw new Error('Could not pick a distractor document');
  }
  return best;
}

/**
 * Cheap answerability guard for unanswerable drafts: a question whose content
 * words almost all appear in a single sentence of the doc is probably asking
 * about something the doc states, so it is not unanswerable.
 */
function looksAnswerable(question: string, docText: string): boolean {
  const questionTokens = contentTokens(question);
  if (questionTokens.size < 4) {return false;}

  const sentences = docText
    .split(/(?<=[.!?])\s+/)
    .map(sentence => contentTokens(sentence))
    .filter(tokens => tokens.size > 0);

  for (const sentence of sentences) {
    let present = 0;
    for (const token of questionTokens) {
      if (sentence.has(token)) {present++;}
    }
    if (present / questionTokens.size >= 0.9) {return true;}
  }
  return false;
}

interface Parsed {
  question: string;
  evidence?: string;
}

/**
 * Generates REVIEW-ONLY draft questions into bench/drafts (gitignored).
 * Nothing here is ever read by `bench run`; approved lines must be moved into
 * golden/synthetic/*.jsonl and committed, so runs stay reproducible.
 *
 * Every answerable draft is checked against the source document: if the
 * claimed evidence is not actually in the document, the draft is discarded
 * rather than committed with a broken label.
 */
export async function generateQuestions(
  corpus: Corpus,
  options: { categories: DraftCategory[]; count: number; seed: number },
): Promise<GenerateSummary> {
  const docs = seededShuffle(corpus.docs, options.seed);
  if (docs.length < 2) {
    throw new Error('Need at least two corpus documents to generate questions');
  }

  const targetTokens = new Map<string, Set<string>>(
    docs.map(doc => [doc.doc_id, contentTokens(doc.text)]),
  );

  const drafts: DraftQuestion[] = [];
  const byCategory: Record<string, number> = {};
  let invalid = 0;
  let failed = 0;
  let cursor = 0;

  const nextDoc = (): CorpusDoc => docs[cursor++ % docs.length];

  for (const category of options.categories) {
    byCategory[category] = 0;

    for (let i = 0; i < options.count; i++) {
      const doc = nextDoc();
      const trap = pickTrap(docs, doc, targetTokens);

      const prompt = category === 'single-chunk'
        ? singleChunkPrompt(doc)
        : category === 'paraphrase'
          ? paraphrasePrompt(doc)
          : category === 'distractor'
            ? distractorPrompt(doc, trap)
            : unanswerablePrompt(doc);

      // Two attempts per item; the first invalid output is usually a chatty
      // model, the second is usually fine at temperature 0.
      let parsed: Parsed | null = null;
      let lastError = 'no usable output';
      for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
        let json: Record<string, unknown> | null = null;
        try {
          json = await ask(prompt);
        } catch (err) {
          lastError = `generate failed: ${(err as Error).message}`;
          break;
        }
        if (!json) {lastError = 'no JSON in response'; continue;}

        const question = typeof json.question === 'string' ? json.question.trim() : '';
        if (!question) {lastError = 'empty question'; continue;}

        if (category === 'unanswerable') {
          if (looksAnswerable(question, doc.text)) {
            lastError = 'looks answerable from the source doc';
            continue;
          }
          parsed = { question };
          break;
        }

        const evidence = typeof json.evidence === 'string' ? json.evidence.trim() : '';
        if (!evidence) {lastError = 'empty evidence'; continue;}

        if (!normalizedContained(doc.text, evidence)) {
          lastError = 'evidence not found in source doc';
          continue;
        }
        if (category === 'distractor' && normalizedContained(trap.text, evidence)) {
          lastError = 'evidence also appears in trap doc';
          continue;
        }

        parsed = { question, evidence };
      }

      if (!parsed) {
        if (lastError.startsWith('generate failed')) {failed++;} else {invalid++;}
        process.stdout.write(`  ${category}: discarded (${lastError})\n`);
        continue;
      }

      const draft: DraftQuestion = {
        id: `gen-${category}-${slug(doc.doc_id)}-${i}`,
        question: parsed.question,
        category,
        ...(category === 'unanswerable'
          ? { trap_doc: doc.doc_id }
          : {
              source_doc: doc.doc_id,
              evidence: parsed.evidence as string,
              ...(category === 'distractor' ? { trap_doc: trap.doc_id } : {}),
            }),
        reviewed: false,
      };

      // IDs are deterministic per category/doc/index; a duplicate would mean
      // the seeded shuffle wrapped around.
      if (drafts.some(existing => existing.id === draft.id)) {
        invalid++;
        continue;
      }

      drafts.push(draft);
      byCategory[category]++;
      process.stdout.write(`  ${category}: ${byCategory[category]}/${options.count}\n`);
    }
  }

  fs.mkdirSync(DRAFTS_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(DRAFTS_DIR, `generated-${stamp}.jsonl`);
  fs.writeFileSync(file, `${drafts.map(draft => JSON.stringify(draft)).join('\n')}\n`, 'utf8');

  return { file, written: drafts.length, invalid, failed, by_category: byCategory };
}
