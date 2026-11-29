// Run with Node.js 18 or newer: node retrieval-pilot.mjs
// Synthetic documentation and hand-labeled queries for metric validation.
const documents = {
  restore: 'Restore a deleted workspace from the recovery page within 30 days.',
  export: 'Export workspace reports as CSV from the reports menu.',
  share: 'Share workspace reports with a viewer link from the reports menu.',
  alert: 'Manage weekly report alerts in notification settings.',
  rotate: 'Rotate an API token in the developer settings.',
  billing: 'Download an invoice from the billing history page.',
  members: 'Invite a workspace member from the access settings page.',
  timezone: 'Change the report time zone in workspace settings.',
};

const queries = [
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

const stopwords = new Set('a an as from in of on the to with'.split(' '));
const terms = text => new Set(
  (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(word => !stopwords.has(word)),
);

const index = Object.entries(documents).map(([id, text]) => [id, terms(text)]);
const weights = new Map();
for (const [, words] of index) {
  for (const word of words) weights.set(word, (weights.get(word) ?? 0) + 1);
}

function ranksFor(weighted) {
  return queries.map(([query, relevant]) => {
    const queryTerms = terms(query);
    const scores = index.map(([id, words]) => {
      let score = 0;
      for (const word of queryTerms) {
        if (words.has(word)) {
          score += weighted ? Math.log(1 + index.length / weights.get(word)) : 1;
        }
      }
      return { id, score };
    });
    const ranked = scores.filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id, 'en'));
    return ranked.findIndex(({ id }) => id === relevant) + 1;
  });
}

function metrics(ranks) {
  const recall = k => ranks.filter(rank => rank > 0 && rank <= k).length / ranks.length;
  return {
    'Recall@1': recall(1).toFixed(3),
    'Recall@3': recall(3).toFixed(3),
    MRR: (ranks.reduce((sum, rank) => sum + (rank ? 1 / rank : 0), 0) / ranks.length).toFixed(3),
  };
}

const overlap = ranksFor(false);
const weighted = ranksFor(true);
console.table({ 'Token overlap': metrics(overlap), 'IDF-weighted overlap': metrics(weighted) });
console.log('Results by query group:');
const groupedResults = [];
for (const group of ['Direct', 'Paraphrase']) {
  const queryIndexes = queries.flatMap(([, , label], index) => label === group ? [index] : []);
  groupedResults.push(
    { Group: group, Method: 'Token overlap', Queries: queryIndexes.length,
      ...metrics(queryIndexes.map(index => overlap[index])) },
    { Group: group, Method: 'IDF-weighted overlap', Queries: queryIndexes.length,
      ...metrics(queryIndexes.map(index => weighted[index])) },
  );
}
console.table(groupedResults);
console.log('Relevant document ranks (0 = no match):');
for (const [i, [query]] of queries.entries()) {
  console.log(`${overlap[i]} -> ${weighted[i]}  ${query}`);
}
