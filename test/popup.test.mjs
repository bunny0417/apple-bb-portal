// Offline UI regression tests. Supply jsdom 26.1.0 via NODE_PATH.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { JSDOM } = createRequire(import.meta.url)('jsdom');
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const html = read(manifest.action.default_popup);
const tick = () => new Promise(resolve => setImmediate(resolve));
const list = (tab, rows) => ({ tab, rows, issues: [], totals: { [tab]: rows.length }, time: 1 });
const sample = {
  lists: [
    list('Open', [
      { id: 'R1', status: 'Awarded', title: 'Alpha', date: '2024-06-01', amount: 'USD 25' },
      { id: 'R2', status: 'Duplicate', title: 'Beta', cve: 'CVE-2099-1234' }
    ]),
    list('Closed', [{ id: 'R3', status: 'Duplicate', title: 'Gamma' }])
  ],
  details: []
};

// Import the real popup module afresh. No extension, page reader or network runs.
async function popup(t, { url = 'https://security.apple.com/reports/', response = () => sample } = {}) {
  const { window } = new JSDOM(html);
  const { document, Option } = window;
  const calls = [];
  const chrome = {
    tabs: { query: async () => [{ id: 7, url }] },
    scripting: { executeScript: async request => {
      calls.push(request);
      return [{ documentId: 'synthetic-document', result: structuredClone(await response(calls.length, request.args[0])) }];
    } }
  };
  for (const [name, value] of Object.entries({ window, document, Option, chrome })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
  t.after(() => window.close());
  await import('../src/popup.js?test=' + encodeURIComponent(t.name));
  await tick();
  const $ = id => document.getElementById(id);
  const ids = () => [...$('results').querySelectorAll('.code')].map(e => e.textContent).sort();
  const input = (id, value) => {
    $(id).value = value;
    $(id).dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  return { $, ids, input, calls, document };
}

test('Apple BB Portal keeps All statuses without the sort menu or direction button', async t => {
  const { $, document } = await popup(t);
  assert.equal(manifest.name, 'Apple BB Portal');
  assert.equal(manifest.action.default_title, manifest.name);
  assert.equal(document.title, manifest.name);
  assert.equal(document.querySelector('h1').textContent, manifest.name);
  assert.equal($('sort'), null);
  assert.equal($('order'), null);
  assert.equal($('status').selectedOptions[0].textContent, 'All statuses');
  assert.equal($('reset').hidden, true);
});

test('status, search and count cards intersect without changing the captured totals', async t => {
  const { $, ids, input, calls } = await popup(t);
  assert.deepEqual(ids(), ['R1', 'R2', 'R3']);
  input('status', 'Duplicate');
  assert.deepEqual(ids(), ['R2', 'R3']);
  $('done').click();
  assert.deepEqual(ids(), ['R3']);
  assert.equal($('done').getAttribute('aria-pressed'), 'true');
  input('search', 'beTa');
  assert.deepEqual(ids(), []);
  $('all').click();
  assert.deepEqual(ids(), ['R2']);
  assert.equal($('all').getAttribute('aria-pressed'), 'true');
  assert.equal($('filed').textContent, '3');
  assert.equal($('closed').textContent, '1');
  assert.equal($('reset').hidden, false);
  $('reset').click();
  assert.deepEqual(ids(), ['R1', 'R2', 'R3']);
  assert.equal($('search').value, '');
  assert.equal($('status').value, '');
  assert.equal($('reset').hidden, true);
  assert.equal(calls.length, 1, 'local filters must not reread the portal');
});

test('CVE and more filters work independently and reset together', async t => {
  const { $, ids, input } = await popup(t);
  input('status', '@cve');
  assert.deepEqual(ids(), ['R2']);
  $('reset').click();
  $('more').click();
  assert.equal($('options').hidden, false);
  input('from', '2024-06-01');
  input('min', '25.00');
  assert.deepEqual(ids(), ['R1']);
  $('cve').click();
  assert.deepEqual(ids(), []);
  $('apply').click();
  assert.equal($('options').hidden, true);
  $('reset').click();
  assert.equal($('cve').checked, false);
  assert.deepEqual(ids(), ['R1', 'R2', 'R3']);
});

test('an unrelated tab shows unavailable counts without invoking the reader', async t => {
  const { $, calls } = await popup(t, { url: 'https://security.apple.com.example.invalid/' });
  assert.equal(calls.length, 0);
  assert.equal($('filed').textContent, '—');
  assert.equal($('closed').textContent, '—');
  assert.match($('notice').textContent, /security\.apple\.com/);
  assert.equal($('refresh').disabled, false);
});

test('a failed refresh preserves a partial snapshot and leaves refresh available', async t => {
  const { $, ids, calls } = await popup(t, { response: n => {
    if (n > 1) throw new Error('Synthetic read failure');
    return { lists: [sample.lists[1]], details: [] };
  } });
  assert.equal($('filed').textContent, '—');
  assert.equal($('closed').textContent, '1');
  assert.match($('hint').textContent, /partial/i);
  $('refresh').click();
  await tick();
  assert.deepEqual(calls.map(c => c.args[0].refresh), [false, true]);
  assert.deepEqual(ids(), ['R3']);
  assert.equal($('filed').textContent, '—');
  assert.match($('notice').textContent, /could not read/i);
  assert.equal($('refresh').disabled, false);
});

const overview = {
  lists: [
    list('Open', [
      { id: 'OE123450', title: 'Alpha', status: 'Addressed', lastComment: '' },
      { id: 'OE123451', title: 'Beta', status: 'Received', lastComment: 'mine' },
      { id: 'OE123452', title: 'Gamma', status: 'Duplicate', lastComment: 'mine' }
    ]),
    list('Closed', [{ id: 'OE123453', title: 'Delta', status: 'Closed', lastComment: '' }])
  ],
  details: []
};
const detail = (id, fields) => ({ row: { id, ...fields }, time: Date.now() });
const responseWith = reply => (_, request) => request.mode === 'overview' ? overview : reply;

test('last comment toggle uses known authors only, with detail evidence taking priority', async t => {
  const details = [detail('OE123451', { lastComment: 'other' }), detail('OE123453', { lastComment: 'mine' })];
  const { $, ids, calls } = await popup(t, { response: () => ({ ...overview, details }) });
  assert.equal($('lastComment').getAttribute('aria-pressed'), 'false');
  $('lastComment').click();
  assert.equal($('lastComment').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(ids(), ['OE123452', 'OE123453']);
  assert.equal($('reset').hidden, false);
  $('lastComment').click();
  assert.equal($('lastComment').getAttribute('aria-pressed'), 'false');
  assert.equal(ids().length, 4);
  $('lastComment').click();
  $('done').click();
  assert.deepEqual(ids(), ['OE123453']);
  assert.equal($('filed').textContent, '4');
  $('reset').click();
  assert.equal($('lastComment').getAttribute('aria-pressed'), 'false');
  assert.equal(ids().length, 4);
  assert.equal(calls.length, 1, 'filtering must not open reports');
});

async function expand({ $, calls }, id, tab) {
  const entry = () => [...$('results').querySelectorAll('.code')].find(el => el.textContent === id)?.closest('details');
  assert.equal(calls.length, 1, 'no detail reads before expanding a report');
  entry().querySelector('summary').click();
  // Native details.toggle is queued as a task, then the report read resolves asynchronously.
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].target, { tabId: 7, documentIds: ['synthetic-document'] });
  assert.deepEqual(calls[1].args[0], { mode: 'report', id, tab });
  assert.ok(entry()?.open, 'expanded details should stay open after the response');
  const facts = {};
  for (const label of entry().querySelectorAll('dt')) {
    const value = label.nextElementSibling;
    assert.equal(value?.localName, 'dd');
    facts[label.textContent] = value.textContent.trim();
    assert.doesNotMatch(facts[label.textContent], /^[-—–]?$/, label.textContent + ' needs a useful value');
    assert.notEqual(facts[label.textContent], 'Checking…', label.textContent + ' should be settled');
  }
  return facts;
}

test('opening a report adds its date, explains an undecided amount and updates the author filter', async t => {
  const reply = detail('OE123450', { date: '25/12/2025', bounty: 'Reviewing', amount: '',
    cve: '', advisory: '', lastComment: 'mine' });
  const ui = await popup(t, { response: responseWith(reply) });
  const facts = await expand(ui, 'OE123450', 'Open');
  assert.match(facts['Report date'], /2025-12-25|25\/12\/2025|Dec.*25.*2025/);
  assert.match(facts.Bounty, /reviewing/i);
  assert.match(facts.Amount, /Apple is deciding/i);
  assert.match(facts.CVE, /no |not |none|unavailable|unknown/i);
  assert.match(facts.Advisory, /no |not |none|unavailable|unknown/i);
  ui.$('lastComment').click();
  assert.deepEqual(ui.ids(), ['OE123450', 'OE123451', 'OE123452']);
});

test('closed and not awarded does not imply review, and actual advisory information is shown', async t => {
  const reply = detail('OE123453', { bounty: 'Not awarded', amount: '', cve: 'CVE-2099-1234',
    advisory: 'Synthetic update', lastComment: 'other' });
  const ui = await popup(t, { response: responseWith(reply) });
  const facts = await expand(ui, 'OE123453', 'Closed');
  assert.match(facts.Bounty, /not awarded/i);
  assert.doesNotMatch(facts.Amount, /deciding|reviewing/i);
  assert.match(facts.CVE, /CVE-2099-1234/);
  assert.match(facts.Advisory, /Synthetic update/);
});

test('a closed report with no bounty card makes no claim about a pending review', async t => {
  const ui = await popup(t, { response: responseWith(detail('OE123453', { date: '2025-01-02' })) });
  const facts = await expand(ui, 'OE123453', 'Closed');
  assert.ok(facts.Bounty && facts.Amount);
  assert.doesNotMatch(facts.Bounty + ' ' + facts.Amount, /deciding|reviewing/i);
});

for (const [name, reply] of [
  ['unavailable', { error: 'Could not read this report.' }],
  ['mismatched', detail('OE123451', { date: '2099-09-09', amount: 'USD 4242', advisory: 'Wrong report' })]
]) {
  test(name + ' detail response leaves useful labels and never borrows another report’s fields', async t => {
    const ui = await popup(t, { response: responseWith(reply) });
    const facts = await expand(ui, 'OE123450', 'Open');
    for (const key of ['Report date', 'Bounty', 'Amount', 'CVE', 'Advisory']) assert.ok(facts[key], key);
    assert.doesNotMatch(ui.$('results').textContent, /2099|4,?242|Wrong report/);
    assert.doesNotMatch(facts.Amount, /Apple is deciding/i);
    assert.equal(ui.$('filed').textContent, '4');
  });
}

test('a fresh detail outside the active amount range leaves the filtered list', async t => {
  const record = { id: 'OE123456', title: 'Sample', amount: 'USD 40' };
  const ui = await popup(t, { response: (_, request) => request.mode === 'overview'
    ? { lists: [list('Open', [record]), list('Closed', [])], details: [] }
    : detail(record.id, { amount: 'USD 15' }) });
  ui.input('min', '20');
  assert.deepEqual(ui.ids(), [record.id]);
  ui.$('results').querySelector('summary').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
  assert.deepEqual(ui.ids(), []);
  assert.equal(ui.$('filed').textContent, '1');
});
