# Corpus attribution

The documents in this directory and the HotpotQA questions in `golden/` are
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

Run `bench corpus import hotpotqa` to reproduce; commit the output to freeze it.
