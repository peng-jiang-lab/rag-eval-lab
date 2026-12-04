// Synthetic queries written for this benchmark, one per existing document.
export const challengeQueries = [
  ['bring back a space I accidentally removed', 'restore'],
  ['save a spreadsheet copy of my reports', 'export'],
  ['send a read-only link to the report', 'share'],
  ['adjust reminders for the weekly summaries', 'alert'],
  ['issue a fresh API credential', 'rotate'],
  ['where can I see an itemized statement of what we owe', 'billing'],
  ['give a new colleague access to our workspace', 'members'],
  ['set report timestamps to local time', 'timezone'],
].map(([query, document]) => [query, document, 'Paraphrase']);
