import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../retrieval-pilot.mjs', import.meta.url));

function readReport(...args) {
  return JSON.parse(execFileSync(process.execPath, [script, '--json', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }));
}

test('CLI help lists options without opening input files or running the benchmark', () => {
  const output = execFileSync(process.execPath, [script, '--help', '--documents', 'missing.json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  assert.match(output, /^Usage: node retrieval-pilot\.mjs/);
  assert.match(output, /--documents <file>[^\n]+Requires --queries/);
  assert.match(output, /--rankings[^\n]+Requires --json/);
  assert.doesNotMatch(output, /Recall@1/);
});

test('JSON report exposes numeric metrics and labeled ranks', () => {
  const report = readReport();

  assert.equal(report.dataset.documentCount, 8);
  assert.equal(report.dataset.queryCount, 16);
  assert.match(report.dataset.sha256, /^[a-f0-9]{64}$/);
  assert.equal(report.methods.length, 2);
  for (const { overall, groups } of report.methods) {
    assert.equal(overall.recallAt1, 0.625);
    assert.equal(overall.recallAt3, 14 / 16);
    assert.deepEqual(groups.Direct, { count: 8, recallAt1: 1, recallAt3: 1, mrr: 1 });

    const paraphrases = groups.Paraphrase;
    assert.equal(paraphrases.count, 8);
    assert.equal(paraphrases.recallAt1, 2 / 8);
    assert.equal(paraphrases.recallAt3, 6 / 8);
    // Two rank-1 hits, three rank-2 hits, one rank-3 hit, and two misses.
    assert.ok(Math.abs(paraphrases.mrr - (2 + 3 / 2 + 1 / 3) / 8) < 1e-12);
    assert.ok(Math.abs(overall.mrr - (8 + 2 + 3 / 2 + 1 / 3) / 16) < 1e-12);
  }
  assert.equal(report.queries.length, 16);
  assert.deepEqual(report.queries.find(({ query }) => query === 'get a copy of a past bill'), {
    query: 'get a copy of a past bill',
    group: 'Paraphrase',
    relevantDocument: 'billing',
    ranks: { overlap: 0, weighted: 0 },
    topDocuments: { overlap: null, weighted: null },
  });
  assert.deepEqual(report.queries.find(({ query }) => query === 'recover a removed workspace').ranks, {
    overlap: 3,
    weighted: 3,
  });
});

test('the paraphrase challenge uses distinct queries and skips absent groups', () => {
  const baseline = readReport();
  const challenge = readReport('--challenge');
  const baselineQueries = new Set(baseline.queries.map(({ query }) => query));

  assert.equal(challenge.dataset.documentCount, baseline.dataset.documentCount);
  assert.equal(challenge.dataset.queryCount, 8);
  assert.notEqual(challenge.dataset.sha256, baseline.dataset.sha256);
  assert.equal(challenge.queries.length, 8);
  assert.equal(new Set(challenge.queries.map(({ relevantDocument }) => relevantDocument)).size, 8);
  assert.ok(challenge.queries.every(({ query, group }) =>
    group === 'Paraphrase' && !baselineQueries.has(query)));
  const linkQuery = challenge.queries.find(({ query }) => query === 'send a read-only link to the report');
  assert.deepEqual(linkQuery.topDocuments, { overlap: 'alert', weighted: 'share' });
  for (const { overall, groups } of challenge.methods) {
    assert.deepEqual(Object.keys(groups), ['Paraphrase']);
    assert.deepEqual(groups.Paraphrase, { count: 8, ...overall });
    assert.ok(Object.values(overall).every(Number.isFinite));
  }
});

test('character trigrams add a ranker only when requested', () => {
  const challenge = readReport('--challenge');
  const experiment = readReport('--challenge', '--trigrams');

  assert.deepEqual(experiment.dataset, challenge.dataset);
  assert.deepEqual(experiment.methods.slice(0, 2), challenge.methods);
  assert.equal(experiment.methods.length, 3);
  assert.equal(experiment.methods[2].id, 'trigrams');
  assert.ok(Number.isFinite(experiment.methods[2].overall.mrr));
  assert.equal(experiment.queries.length, challenge.queries.length);
  assert.equal(experiment.queries.find(({ relevantDocument }) => relevantDocument === 'restore').ranks.trigrams, 4);
  for (const [index, query] of experiment.queries.entries()) {
    const baseline = challenge.queries[index];
    assert.equal(query.ranks.overlap, baseline.ranks.overlap);
    assert.equal(query.ranks.weighted, baseline.ranks.weighted);
    assert.ok(Number.isInteger(query.ranks.trigrams));
    if (query.ranks.trigrams === 1) {
      assert.equal(query.topDocuments.trigrams, query.relevantDocument);
    }
  }
});

test('BM25 weights document term frequency and length, including empty token sets', t => {
  const directory = mkdtempSync(join(tmpdir(), 'rag-eval-'));
  const documentPath = join(directory, 'documents.json');
  const queryPath = join(directory, 'queries.json');
  writeFileSync(documentPath, JSON.stringify({
    'a-long': 'telescope camera camera camera',
    'b-repeat': 'telescope telescope',
    'c-short': 'telescope',
    'd-empty': 'a the',
  }));
  writeFileSync(queryPath, JSON.stringify([
    { query: 'telescope telescope', relevantDocument: 'b-repeat', group: 'Direct' },
    { query: 'the', relevantDocument: 'd-empty', group: 'Empty' },
  ]));
  t.after(() => {
    unlinkSync(documentPath);
    unlinkSync(queryPath);
    rmdirSync(directory);
  });

  const args = ['--documents', documentPath, '--queries', queryPath, '--trigrams', '--rankings'];
  const baseline = readReport(...args);
  const report = readReport(...args, '--bm25', '--compare');
  assert.deepEqual(report.dataset, baseline.dataset);
  assert.deepEqual(report.methods.slice(0, 3), baseline.methods);
  assert.equal(report.comparisons.length, 6);
  const ranking = report.queries[0].rankedDocuments.bm25;
  assert.deepEqual(ranking.map(({ id }) => id), ['b-repeat', 'c-short', 'a-long']);
  // Three of four documents match, with an average token count of 7 / 4.
  const expected = Math.log(1 + 1.5 / 3.5) * 4.4 / (2 + 1.2 * (0.25 + 0.75 * 2 / 1.75));
  assert.ok(Math.abs(ranking[0].score - expected) < 1e-12);
  assert.equal(report.queries[0].ranks.bm25, 1);
  assert.deepEqual(report.queries[1].rankedDocuments.bm25, []);
  assert.equal(report.methods[3].overall.mrr, 0.5);

  writeFileSync(documentPath, JSON.stringify({ 'd-empty': 'a the' }));
  writeFileSync(queryPath, JSON.stringify([
    { query: 'telescope', relevantDocument: 'd-empty', group: 'Empty' },
  ]));
  const empty = readReport(...args, '--bm25');
  assert.deepEqual(empty.queries[0].rankedDocuments.bm25, []);
  assert.deepEqual(empty.methods[3].overall, { recallAt1: 0, recallAt3: 0, mrr: 0 });
});

test('rank fusion sums one-based rank contributions from BM25 and trigrams', () => {
  const baseline = readReport('--challenge', '--trigrams', '--bm25');
  const summary = readReport('--challenge', '--rrf');
  const detailed = readReport('--challenge', '--rrf', '--rankings');
  assert.deepEqual(summary.methods.slice(0, 4), baseline.methods);
  assert.equal(summary.methods[4].id, 'rrf');
  assert.deepEqual(summary.methods, detailed.methods);

  for (const [index, query] of detailed.queries.entries()) {
    const { rankedDocuments, ...result } = query;
    assert.deepEqual(result, summary.queries[index]);
    const { bm25, trigrams, rrf } = rankedDocuments;
    const candidates = new Set([...bm25, ...trigrams].map(({ id }) => id));
    assert.equal(rrf.length, candidates.size);
    assert.deepEqual(new Set(rrf.map(({ id }) => id)), candidates);
    for (const { id, score } of rrf) {
      const bm25Rank = bm25.findIndex(candidate => candidate.id === id) + 1;
      const trigramRank = trigrams.findIndex(candidate => candidate.id === id) + 1;
      const expected = (bm25Rank ? 1 / (60 + bm25Rank) : 0) +
        (trigramRank ? 1 / (60 + trigramRank) : 0);
      assert.equal(score, expected);
    }
  }
  const recovery = summary.queries.find(({ relevantDocument }) => relevantDocument === 'restore');
  assert.equal(recovery.ranks.bm25, 0);
  assert.equal(recovery.ranks.rrf, 4);
});

test('paired comparisons treat a miss as worse than every valid rank', () => {
  const summary = readReport('--trigrams');
  assert.equal(summary.comparisons, undefined);
  assert.equal(summary.comparisonsByGroup, undefined);
  const { comparisons, comparisonsByGroup } = readReport('--trigrams', '--compare');
  assert.equal(comparisons.length, 3);
  assert.deepEqual(comparisons.find(({ left, right }) => left === 'weighted' && right === 'trigrams'), {
    left: 'weighted', right: 'trigrams', leftWins: 1, rightWins: 4, ties: 11,
  });
  assert.equal(comparisonsByGroup.Direct.length, 3);
  assert.ok(comparisonsByGroup.Direct.every(({ leftWins, rightWins, ties }) =>
    leftWins === 0 && rightWins === 0 && ties === 8));
  assert.deepEqual(comparisonsByGroup.Paraphrase.find(({ left, right }) => left === 'weighted' && right === 'trigrams'), {
    left: 'weighted', right: 'trigrams', leftWins: 1, rightWins: 4, ties: 3,
  });
  const challenge = readReport('--challenge', '--compare');
  assert.deepEqual(challenge.comparisons, [
    { left: 'overlap', right: 'weighted', leftWins: 0, rightWins: 1, ties: 7 },
  ]);
  assert.deepEqual(challenge.comparisonsByGroup, { Paraphrase: challenge.comparisons });
});

test('optional rankings expose ordered candidates and scores for each method', () => {
  const args = ['--trigrams', '--bm25', '--compare'];
  const baseline = readReport(...args);
  const detailed = readReport(...args, '--rankings');

  for (const [index, query] of detailed.queries.entries()) {
    const { rankedDocuments, ...summary } = query;
    assert.deepEqual(summary, baseline.queries[index]);
    for (const { id } of detailed.methods) {
      const ranking = rankedDocuments[id];
      assert.equal(ranking[0]?.id ?? null, query.topDocuments[id]);
      assert.equal(ranking.findIndex(({ id }) => id === query.relevantDocument) + 1, query.ranks[id]);
      assert.equal(new Set(ranking.map(({ id }) => id)).size, ranking.length);
      for (const [index, candidate] of ranking.entries()) {
        assert.ok(Number.isFinite(candidate.score) && candidate.score > 0);
        if (index > 0) {
          const previous = ranking[index - 1];
          assert.ok(previous.score > candidate.score ||
            (previous.score === candidate.score && previous.id.localeCompare(candidate.id, 'en') <= 0));
        }
      }
    }
  }
  const miss = detailed.queries.find(({ query }) => query === 'get a copy of a past bill');
  assert.deepEqual(miss.rankedDocuments.overlap, []);
  assert.deepEqual(detailed.methods, baseline.methods);
  assert.deepEqual(detailed.comparisons, baseline.comparisons);
  assert.throws(() => execFileSync(process.execPath, [script, '--rankings'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  }), /--rankings requires --json/);
});

test('canonically equivalent document IDs break score ties independently of file order', t => {
  const directory = mkdtempSync(join(tmpdir(), 'rag-eval-'));
  const documentPath = join(directory, 'documents.json');
  const queryPath = join(directory, 'queries.json');
  const composed = '\u00e9';
  const decomposed = 'e\u0301';
  const entries = [[composed, 'Calibrate a telescope.'], [decomposed, 'Calibrate a telescope.']];
  writeFileSync(documentPath, JSON.stringify(Object.fromEntries(entries)));
  writeFileSync(queryPath, JSON.stringify([
    { query: 'calibrate telescope', relevantDocument: decomposed, group: 'Direct' },
  ]));
  t.after(() => {
    unlinkSync(documentPath);
    unlinkSync(queryPath);
    rmdirSync(directory);
  });

  const args = ['--documents', documentPath, '--queries', queryPath, '--trigrams', '--bm25', '--rankings'];
  const first = readReport(...args);
  writeFileSync(documentPath, JSON.stringify(Object.fromEntries(entries.toReversed())));
  const second = readReport(...args);
  assert.deepEqual(first.queries, second.queries);
  assert.deepEqual(first.methods, second.methods);
  for (const { id } of first.methods) {
    assert.deepEqual(first.queries[0].rankedDocuments[id].map(({ id }) => id), [decomposed, composed]);
    assert.equal(first.queries[0].ranks[id], 1);
  }
});

test('a custom query file can evaluate new wording on the built-in corpus', t => {
  const directory = mkdtempSync(join(tmpdir(), 'rag-eval-'));
  const path = join(directory, 'custom queries.json');
  const query = { query: 'download an invoice', relevantDocument: 'billing', group: 'Custom' };
  writeFileSync(path, JSON.stringify([query]));
  t.after(() => {
    unlinkSync(path);
    rmdirSync(directory);
  });

  const flag = `--queries=${path}`;
  const report = readReport(flag);
  assert.deepEqual(readReport('--queries', path), report);
  writeFileSync(path, '\uFEFF' + JSON.stringify([query]));
  assert.deepEqual(readReport(flag), report);
  assert.equal(report.queries.length, 1);
  assert.deepEqual(report.queries[0].ranks, { overlap: 1, weighted: 1 });
  assert.deepEqual(report.methods[0].groups.Custom, { count: 1, recallAt1: 1, recallAt3: 1, mrr: 1 });
  assert.throws(() => readReport(flag, '--challenge'), /cannot be combined/);
  assert.throws(() => readReport('--queries'), /argument|value/i);
  assert.throws(() => readReport('--chalenge'), /Unknown option/);

  writeFileSync(path, JSON.stringify([{ ...query, relevantDocument: 'missing' }]));
  assert.throws(() => readReport(flag), /unknown relevantDocument/);
  writeFileSync(path, '[');
  assert.throws(() => readReport(flag), error => error.stderr.includes(`Invalid JSON in ${path}`));
  writeFileSync(path, Buffer.from(JSON.stringify([{ ...query, group: 'Caf\u00e9' }]), 'latin1'));
  assert.throws(() => readReport(flag), error => error.stderr.includes(`Invalid UTF-8 in ${path}`));
});

test('custom documents and queries evaluate a separate corpus', t => {
  const directory = mkdtempSync(join(tmpdir(), 'rag-eval-'));
  const documentPath = join(directory, 'documents.json');
  const queryPath = join(directory, 'queries.json');
  const documents = { telescope: 'Calibrate a telescope.', camera: 'Clean a camera lens.' };
  writeFileSync(documentPath, JSON.stringify(documents));
  writeFileSync(queryPath, JSON.stringify([
    { query: 'calibrate telescope', relevantDocument: 'telescope', group: 'Custom' },
  ]));
  t.after(() => {
    unlinkSync(documentPath);
    unlinkSync(queryPath);
    rmdirSync(directory);
  });
  const args = ['--documents', documentPath, '--queries', queryPath];
  const report = readReport(...args, '--trigrams');
  assert.equal(report.queries.length, 1);
  assert.deepEqual(report.queries[0].ranks, { overlap: 1, weighted: 1, trigrams: 1 });
  assert.equal(report.dataset.documentCount, 2);
  assert.equal(report.dataset.queryCount, 1);
  writeFileSync(documentPath, JSON.stringify(documents, null, 2));
  assert.deepEqual(readReport(...args).dataset, report.dataset);
  writeFileSync(documentPath, JSON.stringify({ ...documents, camera: 'Clean a camera sensor.' }));
  assert.notEqual(readReport(...args).dataset.sha256, report.dataset.sha256);
  writeFileSync(documentPath, JSON.stringify(documents));
  writeFileSync(queryPath, JSON.stringify([
    { query: 'calibrate telescope', relevantDocument: 'telescope', group: 'Direct' },
  ]));
  assert.notEqual(readReport(...args).dataset.sha256, report.dataset.sha256);
  assert.throws(() => readReport('--documents', documentPath), /requires --queries/);
  writeFileSync(queryPath, JSON.stringify([{ query: 'invoice', relevantDocument: 'billing', group: 'Custom' }]));
  assert.throws(() => readReport(...args), /unknown relevantDocument/);
  writeFileSync(documentPath, '{}');
  assert.throws(() => readReport(...args), /nonempty JSON object/);
  writeFileSync(documentPath, '{');
  assert.throws(() => readReport(...args), error => error.stderr.includes(`Invalid JSON in ${documentPath}`));
  writeFileSync(queryPath, JSON.stringify([
    { query: 'calibrate telescope', relevantDocument: 'telescope', group: 'Custom' },
  ]));
  writeFileSync(documentPath, Buffer.from(JSON.stringify({ telescope: 'Calibrate a telescope at the caf\u00e9.' }), 'latin1'));
  assert.throws(() => readReport(...args), error => error.stderr.includes(`Invalid UTF-8 in ${documentPath}`));
});

test('the collection fixture has one direct query and one paraphrase per document', () => {
  const documentPath = fileURLToPath(new URL('../fixtures/collection-documents.json', import.meta.url));
  const queryPath = fileURLToPath(new URL('../fixtures/collection-queries.json', import.meta.url));
  const report = readReport('--documents', documentPath, '--queries', queryPath, '--bm25', '--trigrams');
  assert.equal(report.dataset.documentCount, 6);
  assert.equal(report.dataset.queryCount, 12);
  assert.equal(new Set(report.queries.map(({ query }) => query)).size, 12);
  const direct = report.queries.filter(({ group }) => group === 'Direct');
  const paraphrases = report.queries.filter(({ group }) => group === 'Paraphrase');
  assert.equal(direct.length, 6);
  assert.equal(paraphrases.length, 6);
  const directIds = new Set(direct.map(({ relevantDocument }) => relevantDocument));
  assert.equal(directIds.size, 6);
  assert.deepEqual(new Set(paraphrases.map(({ relevantDocument }) => relevantDocument)), directIds);
  assert.equal(report.methods.length, 4);
  for (const { groups } of report.methods) {
    assert.deepEqual(groups.Direct, { count: 6, recallAt1: 1, recallAt3: 1, mrr: 1 });
    assert.equal(groups.Paraphrase.count, 6);
  }
  const tiff = paraphrases.find(({ relevantDocument }) => relevantDocument === 'image-export');
  assert.equal(tiff.ranks.overlap, 2);
  assert.equal(tiff.ranks.bm25, 1);
});
