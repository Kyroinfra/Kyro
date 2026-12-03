// Builds the frozen benchmark fixtures from SQuAD v1.1 (Wikipedia articles with
// human-written questions). Run once, then commit the output:
//
//   pnpm tsx src/fetch-fixtures.ts
//
// Writes packages/bench/fixtures/:
//   corpus.jsonl     {"doc_id": "<article title>", "text": "<article text>"}
//   questions.jsonl  {"question": "...", "doc": "<doc_id of the source article>"}
//
// Sampling is seeded, so re-running gives the same files. Once committed, the
// fixtures stay frozen: the bench hashes them and only compares runs that
// share the same hash.

import fs from 'node:fs';
import path from 'node:path';

const SOURCE_URL = 'https://rajpurkar.github.io/SQuAD-explorer/dataset/train-v1.1.json';
const OUT_DIR = path.resolve(__dirname, '../fixtures');

const DOC_COUNT = 200;        // articles in the corpus
const QUESTIONS_PER_DOC = 2;  // questions sampled per article
const SEED = 42;

interface SquadQA { question: string }
interface SquadParagraph { context: string; qas: SquadQA[] }
interface SquadArticle { title: string; paragraphs: SquadParagraph[] }

// Small deterministic PRNG (mulberry32) so sampling is reproducible.
function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

async function main() {
  console.log(`downloading ${SOURCE_URL}`);
  const res = await fetch(SOURCE_URL);
  if (!res.ok) throw new Error(`download failed: ${res.status} ${res.statusText}`);
  const squad = (await res.json()) as { data: SquadArticle[] };

  const random = rng(SEED);
  const articles = shuffle(squad.data, random).slice(0, DOC_COUNT);

  const corpus: string[] = [];
  const questions: string[] = [];
  const seenQuestions = new Set<string>();

  for (const article of articles) {
    const docId = article.title.replace(/_/g, ' ');

    // Paragraphs separated by blank lines, which is what the chunker splits on.
    const text = article.paragraphs.map(p => p.context.trim()).join('\n\n');
    corpus.push(JSON.stringify({ doc_id: docId, text }));

    const candidates = shuffle(
      article.paragraphs.flatMap(p => p.qas.map(qa => qa.question.trim())),
      random,
    );

    let taken = 0;
    for (const question of candidates) {
      if (taken >= QUESTIONS_PER_DOC) break;
      if (seenQuestions.has(question)) continue;
      seenQuestions.add(question);
      questions.push(JSON.stringify({ question, doc: docId }));
      taken++;
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'corpus.jsonl'), corpus.join('\n') + '\n');
  fs.writeFileSync(path.join(OUT_DIR, 'questions.jsonl'), questions.join('\n') + '\n');

  console.log(`wrote ${corpus.length} docs and ${questions.length} questions to ${OUT_DIR}`);
}

main().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
