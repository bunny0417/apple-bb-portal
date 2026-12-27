import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSummary, filterRows } from '../src/summary.js';

const list = (tab, rows = [], time = 1) => ({ tab, time, rows, totals: {}, issues: [] });
const counts = s => [s.filed, s.open, s.closed, s.partial];
const ids = (s, options) => filterRows(s.rows, options).map(r => r.id);

test('missing tabs are unknown, captured empty tabs count as zero, drafts never count', () => {
  const drafts = list('Drafts', [{ id: 'D1' }]);
  assert.deepEqual(counts(buildSummary([drafts])), [null, null, null, true]);
  assert.deepEqual(counts(buildSummary([list('Open')])), [null, 0, null, true]);
  assert.deepEqual(counts(buildSummary([list('Closed')])), [null, null, 0, true]);
  assert.deepEqual(counts(buildSummary([list('Closed'), list('Open'), drafts])), [0, 0, 0, false]);
});

test('unreadable rows cannot supply a false zero for a submitted list', () => {
  const s = buildSummary([list('Closed', [{ title: 'Missing identifier' }]), list('Open')]);
  assert.deepEqual(counts(s), [null, 0, null, true]);
});

test('only submitted IDs count, and the newest list wins conflicts regardless of input order', () => {
  const open = list('Open', [{ id: 'R1' }, { id: '#r2' }, { id: 'R2' }, { title: 'No ID' }], 2);
  const closed = list('Closed', [{ id: 'R1' }, { id: 'R3' }], 3);
  const s = buildSummary([closed, open, list('Open', [{ id: 'OLD' }], 1)]);
  assert.deepEqual(counts(s), [3, 1, 2, true]);
  assert.deepEqual(ids(s, { tab: 'Closed' }), ['R3', 'R1']);
  assert.deepEqual(ids(s, { tab: 'Open' }), ['R2']);
  assert.ok(s.issues.length >= 3);
});

test('list warnings and mismatched portal labels mark observed counts as partial', () => {
  const open = list('Open', [{ id: 'R1' }]);
  const closed = list('Closed', [], 2);
  closed.issues.push('Loading');
  assert.deepEqual(counts(buildSummary([open, closed])), [1, 1, 0, true]);
  closed.issues = [];
  closed.totals.Open = 2;
  assert.deepEqual(counts(buildSummary([open, closed])), [1, 1, 0, true]);
});

test('supplements only fill missing fields on existing IDs and the latest matching detail wins', () => {
  const lists = [list('Open', [{ id: 'R1', status: 'Awarded' }]), list('Closed')];
  const details = [
    { time: 3, row: { id: 'R1', amount: 'USD 15.05', advisory: 'CVE-2099-1000' } },
    { time: 1, row: { id: 'R1', amount: 'USD 1' } },
    { time: 4, row: { id: 'R1', tab: 'Drafts', amount: 'USD 50' } },
    { time: 2, row: { id: 'R2' } }
  ];
  const csv = [{ id: 'r1', tab: 'Closed', status: 'Closed', title: 'Example', date: 'Sep 1, 2024' },
    { id: 'R1', title: 'Duplicate' }, { id: 'R3' }];
  const s = buildSummary(lists, details, csv);
  assert.deepEqual(counts(s), [1, 1, 0, true]);
  assert.equal(s.rows[0].money.cents, 1505);
  assert.deepEqual(ids(s, { tab: 'Open', status: 'Awarded', search: 'EXAMPLE 2099', cve: true,
    from: '2024-09-01', to: '2024-09-01' }), ['R1']);
  assert.deepEqual(ids(s, { status: 'Closed' }), []);
  assert.deepEqual(ids(buildSummary([], details, csv)), []);
  assert.equal(lists[0].rows[0].title, undefined);
});

test('amount bounds include exact decimals and zero, and exclude unknown amounts when set', () => {
  const s = buildSummary([list('Open', [{ id: 'R2', amount: 'USD 0' }, { id: 'R3', amount: '$0.10' },
    { id: 'R4', amount: '0.11 USD' }, { id: 'R10' }]), list('Closed')]);
  assert.deepEqual(ids(s), ['R10', 'R4', 'R3', 'R2']);
  assert.deepEqual(ids(s, { min: '.10', max: '0.10' }), ['R3']);
  assert.deepEqual(ids(s, { max: 0 }), ['R2']);
  assert.deepEqual(ids(s, { min: '0.11' }), ['R4']);
  assert.deepEqual(ids(s, { min: '1', max: '0' }), []);
  assert.deepEqual(ids(s, { min: '0.123' }), []);
});

test('reports keep descending ID order through filtering without changing the source array', () => {
  const s = buildSummary([list('Open', [{ id: 'A' }, { id: 'B', date: '2024-05-02', amount: 'USD 1' },
    { id: 'C', date: '2024-05-01', amount: 'USD 10' }, { id: 'D', date: '2024-05-01', amount: 'USD 10' }])]);
  assert.deepEqual(ids(s), ['D', 'C', 'B', 'A']);
  assert.deepEqual(ids(s, { min: 1 }), ['D', 'C', 'B']);
  assert.deepEqual(ids(s, { from: '2024-05-02' }), ['B']);
  assert.deepEqual(s.rows.map(r => r.id), ['A', 'B', 'C', 'D']);
});

test('a cached detail cannot replace a newer list amount, CVE or reply indicator', () => {
  const data = buildSummary([list('Open', [
    { id: 'R7', lastComment: 'mine', amount: 'USD 25', cve: 'CVE-2099-1010' }
  ], 4)], [
    { time: 3, row: { id: 'R7', date: '2025-12-01', lastComment: 'other', amount: 'USD 2', cve: 'CVE-2099-2020' } }
  ]);
  assert.equal(data.rows[0].dateKey, '2025-12-01');
  assert.equal(data.rows[0].money.cents, 2500);
  assert.deepEqual(data.rows[0].ids, ['CVE-2099-1010']);
  assert.deepEqual(ids(data, { mine: true }), ['R7']);
});
