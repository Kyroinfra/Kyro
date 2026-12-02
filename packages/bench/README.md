# Kyro RAG benchmarks

Performance and retrieval-quality measurements for the RAG pipeline, kept out
of the app so a normal `pnpm test` / `docker compose up` never runs them.

- **Performance** — latency of each query-time stage (`embed`, `retrieve`,
  optional `rerank`) plus the total, with warm-up and N iterations.
- **Quality** — `recall@1/5/10` and MRR against a frozen golden set, overall
  and per category. No generation calls: retrieval is measured on the
  embedding + RRF path only.
- **Unanswerable** questions are reported separately and never enter recall.

JSON result files are the source of truth. Postgres storage is optional
(`--db`, schema `bench`).

## Layout

```
packages/bench/
  src/             CLI and harness
  corpus/          frozen documents (docs.jsonl) + attribution
  golden/          frozen questions (*.jsonl; reviewed synthetic in synthetic/)
  results/         run outputs (gitignored)
  baselines/       committed baselines
  drafts/          LLM-generated question drafts awaiting review (gitignored)
```

## Run it

The dev stack does not publish Postgres or Ollama to the host, so benchmarks
run in their own Node 24 container (same major as the production image):

```bash
# one-off commands
docker compose --profile bench run --rm bench pnpm bench list
docker compose --profile bench run --rm bench pnpm bench corpus import hotpotqa --limit 100
docker compose --profile bench run --rm bench pnpm bench corpus load
docker compose --profile bench run --rm bench pnpm bench run
docker compose --profile bench run --rm bench pnpm bench compare
```

The bench image is `packages/bench/Dockerfile`. `packages/bench` is bind
mounted for live edits, with a named volume for its `node_modules`. The service
runs as `${BENCH_UID:-1000}:${BENCH_GID:-1000}` so files written through the
mount stay editable; set `BENCH_UID`/`BENCH_GID` if your UID differs. If you
change the bench's dependencies, rebuild:

```bash
docker compose --profile bench build bench
docker volume rm kyro_bench_node_modules
```

### Commands

| Command | Purpose |
|---|---|
| `bench run` | perf + quality in one result file |
| `bench run --set-baseline` | same, and write `baselines/baseline.json` |
| `bench compare` | newest result vs baseline, threshold verdict |
| `bench corpus load` | idempotent ingest into the dedicated bench org |
| `bench corpus import hotpotqa` | fetch and freeze a dataset slice |
| `bench golden generate` | LLM drafts for human review (never auto-used) |
| `bench list` | corpus/golden/results/baselines at a glance |

`bench run` options: `--iterations` (10), `--warmup` (1), `--limit` (10),
`--mode hybrid|vector|text`, `--rerank`, `--queries <n>` (smoke tests; default
all answerable questions), `--perf-only`, `--quality-only`, `--label`,
`--set-baseline [name]`, `--db`.

Defaults and thresholds live in `bench.config.json`.

## Dataset

The corpus is **HotpotQA** (distractor, validation split), CC BY-SA 4.0 — see
`corpus/ATTRIBUTION.md`. The import script selects a deterministic slice and
writes:

- `corpus/docs.jsonl` — one document per Wikipedia title.
- `golden/hotpotqa.jsonl` — one HotpotQA question per line.

Synthetic questions are generated from that same corpus, then reviewed by
hand.

Evidence labels are supporting **sentence text**, never chunk IDs, so changing
the chunker does not invalidate the labels. A hit requires the right document
and an evidence match (normalized substring, or at least 80% of the evidence
tokens); multi-chunk questions carry `supports` and only count once every
required doc+span is covered.

The committed set has 100 HotpotQA questions (all `multi-chunk`, since HotpotQA
is cross-document) plus 43 curated synthetic questions: 12 `single-chunk`, 11
`paraphrase`, 9 `distractor`, and 11 `unanswerable`. Synthetic questions live in
`golden/synthetic/core.jsonl` and are hand-reviewed before commit; see
`golden/synthetic/README.md` for provenance.

Both files are committed and frozen. `corpus import` merges and keeps existing
rows; commit the result. `bench run` refuses to run if the corpus on disk does
not match the corpus loaded in Postgres.

### Golden question schema

```json
{"id":"hp-1","question":"...","category":"single-chunk",
 "source_doc":"Scott Derrickson","evidence":"Scott Derrickson ... is an American director"}

{"id":"hp-2","question":"...","category":"multi-chunk",
 "source_doc":"Scott Derrickson","evidence":"...",
 "supports":[{"source_doc":"Ed Wood","evidence":"..."}]}

{"id":"syn-1","question":"...","category":"unanswerable","trap_doc":"..."}
```

Categories: `single-chunk`, `multi-chunk`, `paraphrase`, `distractor`,
`unanswerable`.

### Synthetic questions

```bash
docker compose --profile bench run --rm bench \
  pnpm bench golden generate \
  --categories single-chunk,paraphrase,distractor,unanswerable --count 5
```

Writes `drafts/generated-*.jsonl` (gitignored) with `temperature: 0`. Every
answerable draft is checked against the source document; drafts whose evidence
is not actually present are discarded. Review the rest by hand, move approved
lines into `golden/synthetic/<name>.jsonl`, and commit. Runs never regenerate
questions.

## Result file

Every result records:

- `schema_version`, timestamp, label
- git SHA + dirty flag, Node version, OS/CPU/GPU/container
- full RAG config (embedding model/dim/batch, chunk size/overlap, RRF k,
  candidate limits, distance threshold, rerank model/limits/settings, chat
  model/temperature/top-k) and a SHA-256 `config_hash`
- `corpus.hash` + doc/chunk counts
- `golden.hash` + file/question counts
- run parameters (warmup, iterations, limit, queries)
- stage summaries (`n`, `min`, `max`, `mean`, `median`, `p95`, `sd`) and
  per-question ranks

Percentiles use nearest-rank; with 10 iterations p95 is effectively the max,
so treat small differences as noise (see below).

## Baselines and comparison

```bash
# record a baseline
docker compose --profile bench run --rm bench pnpm bench run --set-baseline

# later, after a change
docker compose --profile bench run --rm bench pnpm bench run
docker compose --profile bench run --rm bench pnpm bench compare
```

`compare` refuses (exit 2) when `schema_version`, `mode`, embedding model,
`config_hash`, `golden.hash`, `corpus.hash`, `rerank_applied`, `limit`, or
`queries` differ — the comparison would be meaningless. `--force` overrides.
Environment differences (Node, CPU, OS, iteration count) are warnings only.

Thresholds (configurable, defaults in `bench.config.json`):

- total latency median or p95 up more than **10%** → regression
- overall recall@k or MRR down more than **2%** relative → regression

Exit code `1` on a threshold breach, `2` when the results are incompatible
(or on a usage error), `0` otherwise. Per-stage and per-category rows are
printed as information but not gated.

## Optional Postgres store

`bench run --db` inserts the result into `bench.runs` (schema `bench`,
created idempotently). A failure warns and never fails the run. Read it with
any SQL client; JSON files stay authoritative.

## Known noise and limits

- **Ollama on CPU.** Embedding latency depends on whether the model is loaded;
  the warm-up pass absorbs cold start. Do not compare runs across model
  digests — `config_hash` does not include digests, so check `ollama ps` /
  `ollama list` if you switch models.
- **Rerank is very expensive on CPU.** Scoring 50 candidates took ~76s per
  query on the reference machine; `--rerank` is for correctness checks, not
  routine timing runs.
- **Multi-chunk recall@1 is expected to be 0** when the required evidence sits
  in two documents: one rank cannot cover both docs. Judge multi-chunk by
  recall@5/@10 and MRR.
- **p95 with 10 samples** is the maximum. Use `--iterations 30+` before
  trusting p95 deltas.
- **Tiny golden sets make 2% coarse.** With ~130 answerable questions, 2% is
  roughly two to three questions. Below that, raise the threshold or grow the
  set.
- **Unanswerable questions are reported separately.** They contribute count,
  top-1 document/score, and a trap-top-1 rate, but never recall or MRR. A high
  trap-top-1 rate is expected — there is no correct chunk to rank first.
- **Quality numbers are not end-to-end answer quality.** They measure the
  retrieval path only; `/ask` answer quality is out of scope here.
- **Docker shares the host CPU.** Run comparisons back-to-back on the same
  machine and avoid other heavy containers.
- **First run after a model pull** is slower; always let the warm-up finish.
