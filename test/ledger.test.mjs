// Run offline with node --test test/ledger.test.mjs from the project root.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, mapCSV } from '../src/csv.js';
import { assemble, compare, dateKey, matches, money, newState, saveList, summarize } from '../src/ledger.js';

function file(text, defaultTab = '') {
  const parsed = parseCSV(text);
  return mapCSV(parsed, parsed.mapping, defaultTab);
}
function list(s, tab, rows, time = 1) {
  saveList(s, { tab, rows, totals: { [tab]: rows.length }, issues: [], empty: !rows.length }, time);
}
const select = (rows, filter) => rows.filter(r => matches(r, { search: '', ...filter }));

test('unknown totals remain distinct from a confirmed empty list', () => {
  const s = newState();
  assert.equal(s.labels.Open, undefined);
  list(s, 'Open', []);
  assert.equal(s.labels.Open, 0);
  assert.equal(s.labels.Drafts, undefined);
  const { rows } = assemble(s, 'portal');
  assert.deepEqual(rows, []);
  assert.deepEqual(summarize(rows).amounts, []);
});

test('Open includes advanced lifecycle states, and draft IDs are independent', () => {
  const s = newState();
  list(s, 'Open', ['Addressed', 'Awarded', 'Duplicate'].map((status, i) => ({ id: 'R' + i, status })));
  list(s, 'Closed', [{ id: 'R4', status: 'Duplicate' }]);
  list(s, 'Drafts', [{ id: 'R1' }, { title: 'Same' }, { title: 'Same' }]);
  const { rows } = assemble(s, 'portal');
  assert.deepEqual(['Open', 'Closed', 'Drafts'].map(tab => select(rows, { tab }).length), [3, 1, 3]);
  assert.equal(select(rows, { status: 'Duplicate' }).length, 2);
  assert.equal(select(rows, { tab: 'Open', status: 'Duplicate' }).length, 1);
  assert.equal(select(rows, { status: '?' }).length, 3);
});

test('most recent list wins moved IDs and a later refresh replaces its old rows', () => {
  const s = newState();
  list(s, 'Closed', [{ id: 'R1' }], 20);
  list(s, 'Open', [{ id: '#r1' }, { id: 'R2' }], 10);
  const { rows, issues } = assemble(s, 'portal');
  assert.equal(rows.length, 2);
  assert.equal(rows.find(r => r.id === 'R1').tab, 'Closed');
  assert.ok(issues.length);
  list(s, 'Open', [], 30);
  assert.deepEqual(assemble(s, 'portal').rows.map(r => r.id), ['R1']);
});

test('duplicate CSV IDs count once and detail overrides the amount without changing membership', () => {
  const s = newState();
  list(s, 'Open', [{ id: 'R1', status: 'Awarded' }]);
  s.file = file('ID,Tab,Title,Status,Amount\nR1,Closed,Example,Closed,USD 50\nr1,Closed,Again,Closed,USD 20');
  s.details.set('R1', { row: { id: 'R1', amount: 'USD 70', bounty: 'Paid' }, time: 3 });
  const { rows, issues } = assemble(s, 'combined');
  assert.equal(rows.length, 1);
  assert.ok(issues.length);
  assert.equal(select(rows, { tab: 'Open', status: 'Awarded', bounty: 'Paid', search: 'EXAMPLE r1' }).length, 1);
  assert.deepEqual(summarize(rows).amounts, ['USD 70']);
  assert.deepEqual(summarize(assemble(s, 'csv').rows).amounts, ['USD 50']);
  assert.equal(assemble(s, 'portal').rows[0].title, '');
});

test('CSV status never implies a tab and the default applies only with no mapped tab', () => {
  const s = newState();
  const text = 'ID,Report status\nR1,Closed';
  s.file = file(text);
  assert.equal(select(assemble(s, 'csv').rows, { tab: '?', status: 'Closed' }).length, 1);
  assert.equal(file(text, 'Open').rows[0].tab, 'Open');
  assert.deepEqual(file('ID,Tab\nR1,\nR2,draft\nR3,Other', 'Open').rows.map(r => r.tab), ['', 'Drafts', '']);
});

test('CSV supports BOM, delimiters, quoted newlines, escaped quotes and final empty fields', () => {
  for (const sep of [',', ';', '\t']) {
    const header = ['Report #', 'Report title', 'Bounty status'].join(sep);
    const row = ['R1', '"One' + sep + ' ""two""\r\nthree"', ''].join(sep);
    const result = file('\uFEFF' + header + '\r\n' + row);
    assert.equal(result.skipped, 0);
    assert.equal(result.rows[0].id, 'R1');
    assert.equal(result.rows[0].title, 'One' + sep + ' "two"\r\nthree');
    assert.equal(result.rows[0].bounty, '');
  }
});

test('CSV counts width and identity skips, rejects malformed input and leaves ambiguous headers unmapped', () => {
  const result = file('sep=;\nID;Title;Status\nR1;One;Received\nR2;Short\n;;Reviewed');
  assert.equal(result.rows.length, 1);
  assert.equal(result.skipped, 2);
  assert.equal(parseCSV('ID,ID,Title').mapping.id, -1);
  for (const text of ['', 'ID\0', 'Title\n"unfinished', 'Title\n"closed"x', 'A,'.repeat(128) + 'B']) {
    assert.throws(() => parseCSV(text));
  }
});

test('money totals preserve currencies and exclude ID-less, missing and unreadable awards', () => {
  const s = newState();
  list(s, 'Open', [{ id: 'A', amount: 'US$1,000.05' }, { id: 'B', amount: '0.10', currency: 'USD' },
    { id: 'C', amount: '€25' }, { id: 'D', amount: 'EUR 0' }, { id: 'E', amount: '500' },
    { id: 'F', amount: 'pending' }, { id: 'G' }, { title: 'No ID', amount: 'USD 90' }]);
  const { rows } = assemble(s, 'portal');
  const totals = summarize(rows);
  assert.deepEqual(totals.amounts.sort(), ['EUR 25', 'USD 1,000.15']);
  assert.equal(totals.valued, 4);
  assert.equal(totals.unreadable, 3);
  assert.equal(select(rows, { amount: 'unknown' }).length, 2);
  assert.equal(select(rows, { amount: 'positive' }).some(r => r.id === 'D'), false);
  assert.equal(money('USD 90', 'EUR'), null);
  assert.notEqual(money('$20')?.unit, 'USD');
});

test('duplicate CVEs across advisory and CVE columns count once, pending and missing stay separate', () => {
  const s = newState();
  list(s, 'Open', [{ id: 'A', cve: 'CVE-2099-1000', advisory: 'cve-2099-1000, CVE-2099-10001' },
    { id: 'B', advisory: 'CVE-2099-1000' }, { id: 'C', advisory: 'Pending' }, { id: 'D' }]);
  const { rows } = assemble(s, 'portal');
  assert.equal(summarize(rows).cves, 2);
  assert.deepEqual(['cve', 'missing', 'pending', 'unknown'].map(advisory => select(rows, { advisory }).length), [2, 2, 1, 1]);
});

test('date ranges include endpoints and exclude ambiguous or impossible dates', () => {
  assert.equal(dateKey('2024-02-29T23:58:00-08:00'), '2024-02-29');
  assert.equal(dateKey('2023-02-29'), '');
  assert.equal(dateKey('02/03/2024'), '');
  const s = newState();
  list(s, 'Open', ['29 Feb 2024', 'March 1, 2024', '2024-03-02', '03/01/2024'].map(date => ({ date })));
  assert.equal(select(assemble(s, 'portal').rows, { from: '2024-02-29', to: '2024-03-01' }).length, 2);
});

test('ascending and descending sorts use natural order and leave unknown values last', () => {
  const s = newState();
  list(s, 'Open', [{ id: 'R10', title: 'Z', status: 'Reviewed', date: '2024-05-02', amount: 'USD 100' },
    { id: 'R2', title: 'A', status: 'Received', date: '2024-05-01', amount: 'USD 9' }, {}]);
  const { rows } = assemble(s, 'portal');
  for (const field of ['id', 'title', 'status', 'dateKey', 'money']) {
    const order = sign => [...rows].sort((a, b) => compare(a, b, field, sign)).map(row => row.id);
    assert.deepEqual(order(1), ['R2', 'R10', ''], field);
    assert.deepEqual(order(-1), ['R10', 'R2', ''], field);
  }
});
