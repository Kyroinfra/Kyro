# Synthetic golden questions

These questions were drafted with `bench golden generate` (Ollama
`llama3.2`, `temperature: 0`) and then reviewed by hand before commit.

- Drafts: `drafts/generated-2026-12-02T22-16-39-602Z.jsonl` and
  `drafts/generated-2026-12-02T22-18-08-327Z.jsonl` (gitignored)
- Reviewed file: `core.jsonl`
- Counts: 12 `single-chunk`, 11 `paraphrase`, 9 `distractor`, 11 `unanswerable`

Review changes applied on top of the drafts:

- Evidence that the model truncated to a fragment was replaced with the full
  sentence from the source document.
- Answerable drafts whose evidence was not present in the source document were
  dropped (the generator now discards these automatically).
- Drafts labelled `unanswerable` that were actually answerable from the source
  document were dropped, as were ambiguous or false-premise questions.
- The target/trap pair guided distractor drafting, but only the target
  `source_doc` + `evidence` is stored. `trap_doc` is present only for
  `unanswerable` questions, where it feeds the separate trap-top-1 report.

Do not regenerate these during a run. New questions go through the same
generate → review → move-to-`core.jsonl` (or a new committed file) flow.

The text is derived from the HotpotQA corpus, so it carries the same
**CC BY-SA 4.0** terms as `corpus/ATTRIBUTION.md`.
