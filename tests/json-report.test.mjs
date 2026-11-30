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
    assert.equal(groups.Paraphrase.recallAt1, 0.25);
  }
  assert.equal(report.queries.length, 16);
  assert.deepEqual(report.queries.find(({ query }) => query === 'get a copy of a past bill'), {
    query: 'get a copy of a past bill',
    group: 'Paraphrase',
    relevantDocument: 'billing',
    ranks: { overlap: 0, weighted: 0 },
  });
});
