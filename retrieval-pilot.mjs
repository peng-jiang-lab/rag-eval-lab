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
  ['restore a deleted workspace', 'restore'],
  ['recover a removed workspace', 'restore'],
  ['export workspace reports as CSV', 'export'],
  ['download spreadsheet of workspace reports', 'export'],
  ['share workspace reports with a viewer link', 'share'],
  ['let someone see workspace reports', 'share'],
  ['manage weekly report alerts', 'alert'],
  ['stop recurring email summaries', 'alert'],
  ['rotate an API token', 'rotate'],
  ['replace a developer credential', 'rotate'],
  ['download an invoice', 'billing'],
  ['get a copy of a past bill', 'billing'],
  ['invite a workspace member', 'members'],
  ['add a teammate to a workspace', 'members'],
  ['change the report time zone', 'timezone'],
  ['adjust timestamps on a report', 'timezone'],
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
console.log('Relevant document ranks (0 = no match):');
for (const [i, [query]] of queries.entries()) {
  console.log(`${overlap[i]} -> ${weighted[i]}  ${query}`);
}
