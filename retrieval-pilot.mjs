// Run with Node.js 24: node retrieval-pilot.mjs
// Synthetic documentation and hand-labeled queries for metric validation.
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync, writeSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { challengeQueries } from './fixtures/paraphrase-challenge.mjs';

const builtInDocuments = {
  restore: 'Restore a deleted workspace from the recovery page within 30 days.',
  export: 'Export workspace reports as CSV from the reports menu.',
  share: 'Share workspace reports with a viewer link from the reports menu.',
  alert: 'Manage weekly report alerts in notification settings.',
  rotate: 'Rotate an API token in the developer settings.',
  billing: 'Download an invoice from the billing history page.',
  members: 'Invite a workspace member from the access settings page.',
  timezone: 'Change the report time zone in workspace settings.',
};

const baselineQueries = [
  ['restore a deleted workspace', 'restore', 'Direct'],
  ['recover a removed workspace', 'restore', 'Paraphrase'],
  ['export workspace reports as CSV', 'export', 'Direct'],
  ['download spreadsheet of workspace reports', 'export', 'Paraphrase'],
  ['share workspace reports with a viewer link', 'share', 'Direct'],
  ['let someone see workspace reports', 'share', 'Paraphrase'],
  ['manage weekly report alerts', 'alert', 'Direct'],
  ['stop recurring email summaries', 'alert', 'Paraphrase'],
  ['rotate an API token', 'rotate', 'Direct'],
  ['replace a developer credential', 'rotate', 'Paraphrase'],
  ['download an invoice', 'billing', 'Direct'],
  ['get a copy of a past bill', 'billing', 'Paraphrase'],
  ['invite a workspace member', 'members', 'Direct'],
  ['add a teammate to a workspace', 'members', 'Paraphrase'],
  ['change the report time zone', 'timezone', 'Direct'],
  ['adjust timestamps on a report', 'timezone', 'Paraphrase'],
];

const { values: options } = parseArgs({
  options: {
    documents: { type: 'string' },
    queries: { type: 'string' },
    challenge: { type: 'boolean' },
    trigrams: { type: 'boolean' },
    bm25: { type: 'boolean' },
    rrf: { type: 'boolean' },
    compare: { type: 'boolean' },
    json: { type: 'boolean' },
    rankings: { type: 'boolean' },
    help: { type: 'boolean' },
  },
});

if (options.help) {
  writeSync(process.stdout.fd, `Usage: node retrieval-pilot.mjs [options]

Run the built-in retrieval benchmark or evaluate labeled queries on a custom corpus.

  --queries <file>     Read labeled queries from JSON. Replaces the default queries.
  --documents <file>   Read a document ID-to-text JSON object. Requires --queries.
  --challenge         Use the built-in paraphrase challenge. Incompatible with --queries.
  --trigrams          Include the character trigram ranker.
  --bm25              Include the BM25 ranker.
  --rrf               Include BM25, trigrams, and their reciprocal rank fusion.
  --compare           Show pairwise rank comparisons overall and by query group.
  --json              Write a machine-readable JSON report.
  --rankings          Include scored candidate lists. Requires --json.
  --help              Show this usage information.
`);
  process.exit(0);
}

if (options.rankings && !options.json) {
  throw new Error('--rankings requires --json');
}

function readJsonFile(path) {
  const bytes = readFileSync(path);
  if (!isUtf8(bytes)) throw new SyntaxError(`Invalid UTF-8 in ${path}`);
  const content = bytes.toString('utf8').replace(/^\uFEFF/, '');
  try {
    return JSON.parse(content);
  } catch (error) {
    throw new SyntaxError(`Invalid JSON in ${path}: ${error.message}`);
  }
}

function loadDocumentFile(path) {
  if (!path) throw new Error('--documents requires a JSON file path');
  const records = readJsonFile(path);
  if (!records || typeof records !== 'object' || Array.isArray(records) || Object.keys(records).length === 0) {
    throw new Error('Document file must contain a nonempty JSON object');
  }
  for (const [id, text] of Object.entries(records)) {
    if (!id.trim() || typeof text !== 'string' || !text.trim()) {
      throw new Error('Document IDs and texts must be nonempty strings');
    }
  }
  return records;
}

if (options.documents !== undefined && options.queries === undefined) {
  throw new Error('--documents requires --queries with labels for that corpus');
}
const documents = options.documents === undefined
  ? builtInDocuments
  : loadDocumentFile(options.documents);

function loadQueryFile(path) {
  if (!path) throw new Error('--queries requires a JSON file path');
  const records = readJsonFile(path);
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error('Query file must contain a nonempty JSON array');
  }
  return records.map((record, index) => {
    const { query, relevantDocument, group } = record ?? {};
    const row = `Query ${index + 1}`;
    if (typeof query !== 'string' || !query.trim() || typeof group !== 'string' || !group.trim()) {
      throw new Error(`${row} requires nonempty query and group strings`);
    }
    if (typeof relevantDocument !== 'string' || !Object.hasOwn(documents, relevantDocument)) {
      throw new Error(`${row} has an unknown relevantDocument ID`);
    }
    return [query, relevantDocument, group];
  });
}

const hasCustomQueries = options.queries !== undefined;
if (hasCustomQueries && options.challenge) {
  throw new Error('--queries and --challenge cannot be combined');
}
const queries = hasCustomQueries
  ? loadQueryFile(options.queries)
  : options.challenge ? challengeQueries : baselineQueries;

const stopwords = new Set('a an as from in of on the to with'.split(' '));
const tokens = text => (text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
  .filter(word => !stopwords.has(word));
const terms = text => new Set(tokens(text));

const index = Object.entries(documents).map(([id, text]) => [id, terms(text)]);
const weights = new Map();
for (const [, words] of index) {
  for (const word of words) weights.set(word, (weights.get(word) ?? 0) + 1);
}

function overlapScore(queryTerms, documentTerms, weight = () => 1) {
  let score = 0;
  for (const term of queryTerms) {
    if (documentTerms.has(term)) score += weight(term);
  }
  return score;
}

function trigrams(text) {
  const grams = new Set();
  for (const word of terms(text)) {
    for (let start = 0; start + 3 <= word.length; start++) {
      grams.add(word.slice(start, start + 3));
    }
  }
  return grams;
}

function trigramScore(queryGrams, documentGrams) {
  const total = queryGrams.size + documentGrams.size;
  return total === 0 ? 0 : 2 * overlapScore(queryGrams, documentGrams) / total;
}

function compareDocumentIds(left, right) {
  const localeOrder = left.localeCompare(right, 'en');
  if (localeOrder !== 0 || left === right) return localeOrder;
  return left < right ? -1 : 1;
}

function compareCandidates(left, right) {
  return right.score - left.score || compareDocumentIds(left.id, right.id);
}

function rankedResult(candidates, relevant) {
  candidates.sort(compareCandidates);
  return {
    rank: candidates.findIndex(({ id }) => id === relevant) + 1,
    topDocument: candidates[0]?.id ?? null,
    rankedDocuments: candidates,
  };
}

function resultsFor(documentIndex, tokenize, scoreDocument, keepRankings = options.rankings) {
  return queries.map(([query, relevant]) => {
    const queryTerms = tokenize(query);
    const candidates = documentIndex
      .map(([id, words]) => ({ id, score: scoreDocument(queryTerms, words) }))
      .filter(({ score }) => score > 0);

    if (keepRankings) return rankedResult(candidates, relevant);

    const relevantCandidate = candidates.find(({ id }) => id === relevant);
    let rank = relevantCandidate ? 1 : 0;
    let topCandidate;
    for (const candidate of candidates) {
      if (relevantCandidate && compareCandidates(candidate, relevantCandidate) < 0) rank++;
      if (!topCandidate || compareCandidates(candidate, topCandidate) < 0) topCandidate = candidate;
    }
    return { rank, topDocument: topCandidate?.id ?? null };
  });
}

function fuseRankings(rankings) {
  const scores = new Map();
  const k = 60;
  for (const ranking of rankings) {
    for (const [index, { id }] of ranking.entries()) {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + index + 1));
    }
  }
  return Array.from(scores, ([id, score]) => ({ id, score }));
}

function metrics(ranks) {
  const recall = k => ranks.filter(rank => rank > 0 && rank <= k).length / ranks.length;
  return {
    recallAt1: recall(1),
    recallAt3: recall(3),
    mrr: ranks.reduce((sum, rank) => sum + (rank ? 1 / rank : 0), 0) / ranks.length,
  };
}

function formatMetrics({ recallAt1, recallAt3, mrr }) {
  return { 'Recall@1': recallAt1.toFixed(3), 'Recall@3': recallAt3.toFixed(3), MRR: mrr.toFixed(3) };
}

function compareRankers(methodIds, queryResults) {
  return methodIds.flatMap((left, index) => methodIds.slice(index + 1).map(right => {
    let leftWins = 0;
    let rightWins = 0;
    for (const { ranks } of queryResults) {
      const leftRank = ranks[left] || Infinity;
      const rightRank = ranks[right] || Infinity;
      if (leftRank < rightRank) leftWins++;
      if (rightRank < leftRank) rightWins++;
    }
    return { left, right, leftWins, rightWins, ties: queryResults.length - leftWins - rightWins };
  }));
}

const groupIndexes = Object.create(null);
for (const [index, [, , group]] of queries.entries()) {
  (groupIndexes[group] ??= []).push(index);
}
const groupEntries = Object.entries(groupIndexes);
const methodNames = { overlap: 'Token overlap', weighted: 'IDF-weighted overlap' };
const idf = word => Math.log(1 + index.length / weights.get(word));
const results = {
  overlap: resultsFor(index, terms, overlapScore),
  weighted: resultsFor(index, terms, (queryTerms, words) => overlapScore(queryTerms, words, idf)),
};
if (options.trigrams || options.rrf) {
  methodNames.trigrams = 'Character trigram similarity';
  const trigramIndex = Object.entries(documents).map(([id, text]) => [id, trigrams(text)]);
  results.trigrams = resultsFor(trigramIndex, trigrams, trigramScore, options.rankings || options.rrf);
}
if (options.bm25 || options.rrf) {
  methodNames.bm25 = 'BM25';
  const k1 = 1.2;
  const b = 0.75;
  const bm25Index = Object.entries(documents).map(([id, text]) => {
    const words = tokens(text);
    const frequencies = new Map();
    for (const word of words) frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
    return [id, { frequencies, length: words.length }];
  });
  const averageLength = bm25Index.reduce((sum, [, doc]) => sum + doc.length, 0) / bm25Index.length;
  results.bm25 = resultsFor(bm25Index, terms, (queryTerms, { frequencies, length }) => {
    if (length === 0) return 0;
    const normalization = k1 * (1 - b + b * length / averageLength);
    let score = 0;
    for (const term of queryTerms) {
      const frequency = frequencies.get(term);
      if (frequency === undefined) continue;
      const documentFrequency = weights.get(term);
      const idf = Math.log(1 + (index.length - documentFrequency + 0.5) / (documentFrequency + 0.5));
      score += idf * (k1 + 1) * frequency / (frequency + normalization);
    }
    return score;
  }, options.rankings || options.rrf);
}
if (options.rrf) {
  methodNames.rrf = 'BM25 and trigram rank fusion';
  results.rrf = queries.map(([, relevant], index) => {
    const candidates = fuseRankings([
      results.bm25[index].rankedDocuments,
      results.trigrams[index].rankedDocuments,
    ]);
    return rankedResult(candidates, relevant);
  });
}
const methods = Object.entries(methodNames).map(([id, name]) => {
  const ranks = results[id].map(({ rank }) => rank);
  const groups = Object.fromEntries(groupEntries.map(([group, indexes]) => [
    group, { count: indexes.length, ...metrics(indexes.map(index => ranks[index])) },
  ]));
  return { id, name, overall: metrics(ranks), groups };
});
const queryResults = queries.map(([query, relevantDocument, group], index) => ({
  query, group, relevantDocument,
  ranks: Object.fromEntries(methods.map(({ id }) => [id, results[id][index].rank])),
  topDocuments: Object.fromEntries(methods.map(({ id }) => [id, results[id][index].topDocument])),
  rankedDocuments: options.rankings
    ? Object.fromEntries(methods.map(({ id }) => [id, results[id][index].rankedDocuments]))
    : undefined,
}));
const methodIds = Object.keys(methodNames);
const comparisons = options.compare ? compareRankers(methodIds, queryResults) : undefined;
const comparisonsByGroup = options.compare
  ? Object.fromEntries(groupEntries.map(([group, indexes]) => [
    group, compareRankers(methodIds, indexes.map(index => queryResults[index])),
  ]))
  : undefined;

if (options.json) {
  const documentEntries = Object.entries(documents);
  const dataset = {
    documentCount: documentEntries.length,
    queryCount: queries.length,
    sha256: createHash('sha256').update(JSON.stringify([documentEntries, queries])).digest('hex'),
  };
  console.log(JSON.stringify({ dataset, methods, queries: queryResults, comparisons, comparisonsByGroup }, null, 2));
} else {
  console.table(Object.fromEntries(methods.map(({ name, overall }) => [name, formatMetrics(overall)])));
  console.log('Results by query group:');
  console.table(groupEntries.flatMap(([group]) => methods.map(({ name, groups }) => ({
    Group: group, Method: name, Queries: groups[group].count, ...formatMetrics(groups[group]),
  }))));
  if (comparisons) {
    console.log('Paired rank comparisons:');
    console.table(comparisons);
    if (groupEntries.length > 1) {
      console.log('Paired rank comparisons by query group:');
      console.table(Object.entries(comparisonsByGroup).flatMap(([group, pairs]) =>
        pairs.map(pair => ({ group, ...pair })),
      ));
    }
  }
  console.log('Relevant document ranks (0 = no match):');
  for (const { query, ranks } of queryResults) {
    console.log(`${Object.values(ranks).join(' -> ')}  ${query}`);
  }
}
