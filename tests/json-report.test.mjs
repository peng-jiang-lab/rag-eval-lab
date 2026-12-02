import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../retrieval-pilot.mjs', import.meta.url));

test('JSON report exposes numeric metrics and labeled ranks', () => {
  const report = JSON.parse(execFileSync(process.execPath, [script, '--json'], {
    encoding: 'utf8',
  }));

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
  });
  assert.deepEqual(report.queries.find(({ query }) => query === 'recover a removed workspace').ranks, {
    overlap: 3,
    weighted: 3,
  });
});
