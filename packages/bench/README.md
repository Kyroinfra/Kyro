# Kyro RAG benchmark

One file: `src/tiny.ts`. It measures hybrid retrieval quality and
`embed` + `rrfSearch` latency for a JSONL question file. There is no corpus
loading, question generation, rerank, or Postgres result storage.

## Run

The dev stack does not publish Postgres or Ollama to the host, so run inside
the bench container:

```bash
docker compose --profile bench run --rm bench \
  pnpm bench:tiny <orgId> <questions.jsonl> [--save=out.json] [--compare=baseline.json]
```

If Postgres and Ollama are reachable from your shell, you can run it directly:

```bash
pnpm --filter kyro-bench bench:tiny \
  <orgId> <questions.jsonl> [--save=out.json] [--compare=baseline.json]
```

`orgId` is the organisation whose indexed corpus should be searched.

## Questions file

One JSON object per line:

```jsonl
{"question":"Who directed Doctor Strange?","doc":"Scott Derrickson"}
{"question":"Which city hosted the 1992 Summer Olympics?","doc":"Barcelona"}
```

`doc` is the file name that should appear in the top 10.

## What it does

- one untimed warm-up pass, recording each question's rank (0 = miss)
- five timed passes of `embed()` + `rrfSearch()` (hybrid, limit 10)
- prints recall@1/5/10, MRR, median latency, and p95 latency
- `--save` writes the summary JSON
- `--compare` reads a saved summary and prints baseline -> current, exiting 1
  when median latency rises more than 10% or MRR falls more than 2%

Percentiles are nearest-rank over all timed samples.
