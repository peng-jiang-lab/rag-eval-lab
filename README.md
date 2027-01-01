# RAG Eval Lab

A reproducible baseline for the retrieval stage of a retrieval-augmented generation (RAG) system. The benchmark compares two lexical rankers on 16 hand-labeled queries over eight synthetic documentation snippets.

## Run the benchmark

Use Node.js 24. The benchmark uses the standard library and runs offline without API keys.

```sh
node retrieval-pilot.mjs
```

Run `node retrieval-pilot.mjs --help` to see all options and their requirements.

For a machine-readable report, run `node retrieval-pilot.mjs --json`. It includes numeric overall and group metrics, each query’s relevant document, and both methods’ ranks and top document IDs. A rank of zero means the relevant document was missed. A `null` top document means the method returned no candidates. Run `node --test` to check the JSON output.

The JSON `dataset` field records the document and query counts and a SHA-256 fingerprint of the evaluated document ID/text pairs and ordered query/label/group triples. The fingerprint identifies inputs across ranker configurations and ignores JSON file formatting and filenames. Changes to content, labels, or evaluation order produce a different fingerprint, so reports can be compared on matching inputs.

Add `--rankings` to `--json` to inspect every positively scored candidate in retrieval order, with its document ID and raw score under each query's `rankedDocuments` field. Empty arrays indicate no matching candidates. Scores are method-specific and need not be comparable across rankers. This is useful for investigating misses and rank ties on your own corpus.

Successful [GitHub Actions runs](https://github.com/peng-jiang-lab/rag-eval-lab/actions) also publish a `retrieval-reports` artifact with `baseline.json` and `paraphrase-challenge.json`, plus a `-trigrams.json` version of each that includes the third ranker. The `baseline-all-rankers.json` and `paraphrase-challenge-all-rankers.json` reports include all four rankers, all six paired comparisons, and complete scored candidate rankings for each query. Reports are retained for 14 days.

### Evaluate your own queries

Save a UTF-8 JSON array of labeled queries, then run `node retrieval-pilot.mjs --queries queries.json --json`. The `--queries=queries.json` form also works. Each row needs a query, a group, and a relevant document ID from the built-in corpus: `restore`, `export`, `share`, `alert`, `rotate`, `billing`, `members`, or `timezone`.

```json
[
  { "query": "download an invoice", "relevantDocument": "billing", "group": "Direct" }
]
```

The custom queries replace the built-in query set for that run and can be used with `--trigrams` and `--compare`. Select the built-in paraphrase fixture with `--challenge` instead of `--queries`.

To evaluate another corpus, supply `--documents documents.json` together with `--queries queries.json`. The document file is a UTF-8 JSON object mapping unique document IDs to text, and all query labels must match IDs in that file.

```json
{
  "telescope": "Calibrate a telescope.",
  "camera": "Clean a camera lens."
}
```

For this corpus, a matching query file could contain:

```json
[
  { "query": "calibrate telescope", "relevantDocument": "telescope", "group": "Direct" }
]
```

The rankers currently tokenize ASCII letters and digits. The benchmark reads local files and runs offline.

## Method and results

Both rankers tokenize text, remove a small set of common words, and score unique query terms shared with each document. Token overlap gives each match equal weight. The weighted ranker gives rare terms a larger weight using smoothed inverse document frequency. Score ties are ordered by document ID using English collation, with UTF-16 code unit order as a fallback for distinct IDs that collate equally. Documents with no matching terms are excluded.

| Retrieval method | Recall@1 | Recall@3 | Mean reciprocal rank |
| --- | ---: | ---: | ---: |
| Token overlap | 0.625 | 0.875 | 0.740 |
| IDF-weighted overlap | 0.625 | 0.875 | 0.740 |

Each query has one labeled relevant document. Recall@k is the fraction of queries where it appears in the first k ranks. Mean reciprocal rank averages the inverse of the relevant document’s rank across queries, with misses scored as zero. The script prints the rank for each query so individual results can be checked.

Each of the eight documents has one direct query that uses its wording and one paraphrase that rephrases the request. The benchmark reports each group separately. Both methods ranked the relevant document first for all eight direct queries and for two of the eight paraphrases. The overall Recall@1 of 0.625 obscures that gap.

The two methods returned the same relevant ranks on this fixture. Both missed “get a copy of a past bill,” whose relevant document used “invoice.” The fixture is small and hand-written. These scores describe this corpus and query set, and answer generation is outside the scope of this baseline.

### Paraphrase challenge

Run `node retrieval-pilot.mjs --challenge` for eight additional hand-labeled paraphrases, one for each of the same synthetic documents. Add `--json` to export this run. On this fixture, token overlap retrieved the relevant document first for 5 of 8 queries, and IDF weighting did so for 6 of 8. Both methods found 6 of 8 in the top three. The difference came from one query about sending a read-only report link. The challenge uses the same small corpus and measures sensitivity to wording on these examples.

### Character-trigram experiment

Run `node retrieval-pilot.mjs --trigrams` to add a third lexical ranker. It compares sets of three-character sequences within words and scores twice the number of shared sequences divided by the combined set size. It put 5 of 8 baseline paraphrases first, compared with 2 of 8 for either word-based method. On the separate challenge (`--challenge --trigrams`), it tied IDF weighting at 6 of 8 top results. It also moved the recovery document from no result to fourth when the query used “space” and the document used “workspace.” These synthetic examples measure sensitivity to shared spelling.

Add `--compare` to report how often each pair of methods ranks the relevant document higher on the same query. A miss loses to any valid rank, and equal ranks or two misses count as a tie. For example, `node retrieval-pilot.mjs --challenge --trigrams --compare` shows one trigram win and seven ties against IDF weighting, even though the two methods have the same Recall@1.

With `--compare`, the terminal also shows pairwise counts per query group when the dataset has multiple groups. JSON reports include overall counts in `comparisons` and a `comparisonsByGroup` entry for each group.

### BM25 experiment

Run `node retrieval-pilot.mjs --bm25 --trigrams --compare` to compare all four rankers. BM25 accounts for repeated document terms and normalizes for document length, using the same tokenizer and unique query terms as the word-based baselines. The implementation uses `k1 = 1.2`, `b = 0.75`, and the positive IDF variant documented by [Apache Lucene](https://lucene.apache.org/core/10_5_2/core/org/apache/lucene/search/similarities/BM25Similarity.html), with the term-frequency factor from [Introduction to Information Retrieval](https://nlp.stanford.edu/IR-book/html/htmledition/okapi-bm25-a-non-binary-model-1.html). Length counts tokens after stopword filtering.

On the 16-query baseline, BM25 achieved Recall@1 of 0.625, Recall@3 of 0.813, and MRR of 0.731. It moved the recovery document from third to fifth for “recover a removed workspace.” On the eight-query challenge (`--challenge --bm25`), BM25 matched IDF-weighted overlap on every relevant rank, with all three metrics equal to 0.750. These small synthetic fixtures contain mostly short documents, so they provide limited evidence about BM25's behavior on longer, more varied corpora.

### Collection-management fixture

This separate fixture contains six synthetic museum collection procedures and 12 labeled queries, one direct match and one paraphrase for each document. The procedures and labels were AI-authored for this benchmark to exercise variable-length passages and overlapping vocabulary between related tasks, such as creating and extending a loan or exporting an image and requesting permission to reproduce it. They describe a fictional collection system.

```sh
node retrieval-pilot.mjs --documents fixtures/collection-documents.json --queries fixtures/collection-queries.json --bm25 --trigrams --compare
```

The GitHub Actions `retrieval-reports` artifact includes `collection-all-rankers.json` with the dataset fingerprint, paired comparisons, and scored candidate lists for all 12 queries.

| Retrieval method | Recall@1 | Recall@3 | MRR |
| --- | ---: | ---: | ---: |
| Token overlap | 0.667 | 0.833 | 0.750 |
| IDF-weighted overlap | 0.583 | 0.833 | 0.708 |
| Character trigram similarity | 0.750 | 1.000 | 0.861 |
| BM25 | 0.667 | 0.833 | 0.750 |

All four methods ranked the relevant document first for all six direct queries. BM25 ranked the image-export document first for the paraphrased TIFF request, compared with second for token overlap. Two other paraphrases had no word-based matches to their relevant documents. Trigrams found both at rank one. These results are descriptive of a small authored dataset with one positive label per query. They do not establish performance on real museum records or an independently labeled evaluation set.

### Reciprocal rank fusion experiment

Run `node retrieval-pilot.mjs --rrf --compare` to enable BM25, character trigrams, and their fusion. Each retrieved document receives `1 / (60 + rank)` from each list where it appears, using one-based ranks and the full positive-scoring candidate lists. The fused list sorts documents by their summed contributions. [Cormack, Clarke, and Büttcher, SIGIR 2009](https://cormack.uwaterloo.ca/cormack/cormacksigir09-rrf.pdf)

On the 16-query baseline, fusion found 15 relevant documents in the top three, compared with 13 for BM25 and 14 for trigrams. For first place, fusion found 12 and trigrams found 13. With `--challenge --rrf`, fusion matched trigram ranks on all eight queries. On the collection fixture above, replace `--bm25 --trigrams` with `--rrf` to reproduce the comparison. Fusion placed 10 of 12 relevant documents first compared with 9 for trigrams, while its top-three count was 11 compared with 12 for trigrams. These small synthetic datasets show a trade-off between first-place and top-three retrieval.

The GitHub Actions `retrieval-reports` artifact includes `baseline-rrf.json`, `paraphrase-challenge-rrf.json`, and `collection-rrf.json`. Each includes the rankings and scores for all five methods and their paired comparisons, so the fusion result can be traced back to its input rankings.

The next experiment will compare semantic retrieval on a larger query set with separate direct-match and paraphrase groups. Keeping an evaluation set aside before tuning will make the comparison easier to interpret.
