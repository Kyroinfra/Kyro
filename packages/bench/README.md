# Kyro RAG benchmark

A tiny benchmark that behaves like a unit test for search. It measures:

- **Retrieval quality**: recall@1/5/10 and MRR for hybrid search.
- **Query speed**: end-to-end latency (`embed` + `rrfSearch`), with a per-stage breakdown.
- **Ingest speed**: how long it takes to load the corpus (chunk, embed, persist).

Every run is stored with the git commit it ran on and compared with the
previous comparable run, so a change that hurts quality or speed shows up as a
regression.

## How it is set up

- **Own database.** The benchmark uses a separate database, `kyro_bench`, on
  the same Postgres server. It creates the database, enables `pgvector`, and
  applies the API's own migrations (`packages/api/drizzle`) on every run. Your
  app database is never touched.
- **Frozen fixtures.** The corpus and questions live in `fixtures/` and are
  committed to git, so every run measures exactly the same data.
- **Real code path.** The corpus is loaded through the API's real ingest path
  (`chunkText` -> `embed` -> `embedFile`) and queried with the real `rrfSearch`.
  The benchmark imports the API only through `kyro-api/bench`
  (`packages/api/src/bench-exports.ts`).
- **No arguments to pass.** No org id and no separate load step.

## Prerequisites

- Postgres with `pgvector` available, and a user allowed to `CREATE DATABASE`.
- Ollama running with the embedding model pulled (`EMBEDDING_MODEL`, default
  `nomic-embed-text`).
- A repo-root `.env` with at least `OLLAMA_URL` and `JWT_SECRET`, plus either
  `DATABASE_URL` or `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB`
  (the last three are combined into a `localhost:5432` URL for host-side runs).
  Inside the bench container, compose supplies these and the `.env` is not
  needed.
- The API built, because the benchmark imports it as `kyro-api/bench`.
  Rebuild it after changing anything under `packages/api/src`.

## 1. Create the fixtures (once)

```bash
cd packages/bench
pnpm tsx src/fetch-fixtures.ts
```

This downloads SQuAD v1.1, picks 200 articles and 2 questions per article
(seeded, so it is reproducible), and writes:

```
fixtures/corpus.jsonl      {"doc_id": "<article title>", "text": "<article text>"}
fixtures/questions.jsonl   {"question": "...", "doc": "<doc_id of the source article>"}
```

Commit both files. A question counts as found when a retrieved chunk's file
name equals its `doc`. Lines without a `doc` are skipped.

Changing the fixtures changes their hash, and runs are only compared with
earlier runs that have the same hash. Treat the files as frozen once committed.

## 2. Run it

The dev stack does not publish Postgres or Ollama to the host, so the usual way
is the bench container:

```bash
docker compose --profile bench run --rm bench pnpm bench:tiny run --label=anything
```

If Postgres and Ollama are reachable from your shell, run it directly:

```bash
pnpm --filter kyro-bench bench:tiny run
```

### Commands

```bash
pnpm bench:tiny run    [--label=text] [--against=<runId>]   # search quality + speed
pnpm bench:tiny ingest [--label=text] [--against=<runId>]   # time loading the corpus
pnpm bench:tiny list                                        # past query runs
pnpm bench:tiny list ingest                                 # past ingest runs
```

| Flag | Meaning |
| --- | --- |
| `--label=text` | A short note stored with the run (for example `--label=baseline`). |
| `--against=<runId>` | Compare with this run instead of the latest comparable one. |

### `run`

1. Creates the bench database and the `bench_runs` table if missing.
2. Makes sure the corpus is loaded. It reloads only when the chunker or the
   embedding model changed (see "Ingest hash" below); otherwise it reuses the
   data already in the bench database.
3. Runs one untimed warm-up pass, which also records each question's rank
   (0 = not in the top 10).
4. Runs five timed passes over all questions. For each question it times
   embedding the question, the hybrid search, and each retrieval arm on its own.
5. Stores the run with its git commit and prints the metrics and a comparison.

### `ingest`

Always wipes the bench data and reloads the whole corpus, timing each stage:
chunking, embedding, and persisting. Use it when you change the chunker, the
embedding step, or the insert path.

## Metrics

Query metrics (`run`):

| Metric | Meaning | Counts toward verdict |
| --- | --- | --- |
| `recall_at_1/5/10` | Share of questions whose document is in the top 1/5/10 results | yes |
| `mrr` | Mean reciprocal rank of the correct document | yes |
| `latency_median_ms`, `latency_p95_ms` | Embed + hybrid search, per question | yes |
| `embed_median_ms` | Stage 1: embedding the question (Ollama) | no |
| `search_median_ms` | Stage 2: hybrid search (Postgres) | no |
| `vector_arm_median_ms`, `text_arm_median_ms` | Search with only one arm | no |

Ingest metrics (`ingest`):

| Metric | Meaning | Counts toward verdict |
| --- | --- | --- |
| `ingest_total_ms` | Wall clock for loading the whole corpus | yes |
| `ingest_chunk_ms` | Splitting text into chunks | no |
| `ingest_embed_ms` | Embedding the chunks (Ollama) | no |
| `ingest_persist_ms` | Writing chunks and vectors (Postgres, HNSW) | no |

Percentiles are nearest-rank over all timed samples. Rank is measured on the
first matching **chunk** in the top 10, so it is a chunk-retrieval benchmark.

## Reading the comparison

Each run prints previous -> current for every metric with the percent change.
A change smaller than the tolerance counts as `same`: 0.5% for quality metrics,
10% for latency and ingest timings.

The overall verdict uses only the metrics marked "yes" above; the rest are a
breakdown to help narrow down where time went:

| Verdict | Meaning |
| --- | --- |
| `IMPROVEMENT` | At least one metric better, none worse |
| `REGRESSION` | At least one metric worse, none better. Exit code is `1`. |
| `MIXED` | Some better, some worse |
| `NO CHANGE` | Everything within tolerance |

Because `REGRESSION` sets a non-zero exit code, `run` can be used as a CI gate.

### When runs are comparable

- A run is only compared with a run of the same kind and the same fixtures hash.
- **Ingest hash** (shown in `list`): a fingerprint of the exact chunks the
  chunker produces plus the embedding model and dimension. If it differs from
  the earlier run, the comparison prints a note: quality changes then come from
  chunking or the model, and ingest timings may just reflect a different number
  of chunks.
- In `list`, a `*` after the commit means the working tree had uncommitted
  changes, so the numbers do not exactly match that commit.

## Notes

- Latency varies between runs, which is why its tolerance is wide. Run on an
  otherwise idle machine and compare like with like (same hardware, same
  Ollama setup).
- The ingest loop is sequential. The real pipeline runs two files in parallel
  and dispatches webhooks, so ingest numbers measure `embedFile` alone. They are
  meant for tracking changes, not for predicting production throughput.
- If you change `EMBEDDING_DIM`, drop the `kyro_bench` database so the vector
  column is recreated with the new size.
- Git info is read from the current directory. Set `BENCH_REPO_DIR` if the
  benchmark runs somewhere other than the repo (for example in a container).

## Files

| File | Purpose |
| --- | --- |
| `src/tiny.ts` | Entry point and commands |
| `src/benchdb.ts` | Points the API at the `kyro_bench` database |
| `src/envload.ts` | Loads the repo-root `.env` for host-side runs |
| `src/kyro.ts` | The only place the API is imported from |
| `src/database.ts` | Creates and migrates the bench database |
| `src/fixtures.ts` | Reads `fixtures/*.jsonl` |
| `src/corpus.ts` | Loads the corpus and times ingest |
| `src/measure.ts` | Runs the questions, computes quality and latency |
| `src/compare.ts` | Metric list and the comparison printout |
| `src/runs.ts` | The `bench_runs` table (history) |
| `src/git.ts` | Reads the commit being benchmarked |
| `src/fetch-fixtures.ts` | Builds the fixtures from SQuAD (run once) |

### Adding a metric

Add a line to `QUERY_METRICS` or `INGEST_METRICS` in `compare.ts`, and return
the value from `measure.ts` (query) or `corpus.ts` (ingest). The database
column is added automatically.
