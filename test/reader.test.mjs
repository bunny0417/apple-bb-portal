// Offline only. Supply jsdom 26.1.0 via NODE_PATH, then run node --test test/reader.test.mjs.
// All markup and records are synthetic. No extension runtime or live page is needed.
import { createRequire } from 'node:module';
import { runInContext } from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import { STATUSES, dateKey } from '../src/ledger.js';
import { readPortal } from '../src/reader.js';

const { JSDOM } = createRequire(import.meta.url)('jsdom');

function item(id, status, { title = 'Sample report', tags = [], selected = false } = {}) {
  return `<button class="item${selected ? ' current' : ''}">
    <div class="item-padded-content">
      <div class="item-title-container"><div class="item-title">${title}</div></div>
      <div class="item-description">Private sample body OE999999 CVE-2099-9999 $59,999</div>
      <div class="item-tags">${tags.map(tag => `<span class="item-tag">${tag}</span>`).join('')}</div>
    </div>
    <div class="item-id"><div>${id}</div><div>${status}</div></div>
  </button>`;
}

function detail(id, bounty, advisory) {
  const card = (name, value) => value === undefined ? '' : `
    <div class="detail detail-${name.toLowerCase()}">
      <div class="detail-title">${name}</div>
      <div class="detail-value-container"><div class="detail-value">${value}</div></div>
    </div>`;
  return `<div class="item-container">
    <div class="item-id"><div>${id}</div><div>Reported on 25/12/2025, 10:30</div></div>
    <div class="item-detail-container">${card('Bounty', bounty)}${card('Advisory', advisory)}</div>
    <section class="item-description">Private sample body OE999999 CVE-2099-9999 $59,999</section>
  </div>`;
}

function fixture(t, { tab = 'Open', rows = [], side = '', url = 'https://security.apple.com/reports/', extra = '', allowNavigation = false } = {}) {
  const links = ['Open', 'Closed', 'Drafts'].map(name =>
    `<li class="tabnav-item"><a href="#" class="tabnav-link${name === tab ? ' current' : ''}">${name}</a></li>`).join('');
  const dom = new JSDOM(`<!doctype html><body><div class="section-items">
    <div class="items-column">
      <div class="items-controls"><div class="tabnav"><ul class="tabnav-items">${links}</ul></div>${extra}</div>
      <div class="items-container" style="overflow-y:auto">${rows.join('')}</div>
    </div>${side}</div></body>`, { url, runScripts: 'outside-only' });
  const { window } = dom;
  const { document } = window;
  t.after(() => window.close());
  const list = document.querySelector('.items-container');

  // JSDOM has no layout. Model rendered blocks and in-list scroll bounds explicitly.
  window.Element.prototype.getClientRects = function () {
    return this.closest('[hidden]') ? [] : [{ width: 400, height: 100 }];
  };
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
    get() {
      return [...this.childNodes].map(n => n.nodeType === 3 ? n.nodeValue.trim() : n.innerText)
        .filter(Boolean).join('\n');
    }
  });
  Object.defineProperty(document, 'scrollingElement', { value: document.documentElement });
  window.HTMLElement.prototype.scrollTo = function ({ top }) { this.scrollTop = top; };
  window.setTimeout = fn => setImmediate(fn);
  const actions = [], clicks = [];
  let requested;
  for (const event of ['click', 'submit', 'input', 'change']) {
    document.addEventListener(event, e => {
      e.preventDefault();
      const link = e.target;
      if (allowNavigation && event === 'click' &&
          link.matches('.items-column .items-controls .tabnav-items a.tabnav-link[href="#"]:not([target])') &&
          ['Open', 'Closed'].includes(link.innerText)) clicks.push(link.innerText);
      else if (event === 'click' && requested && link.matches('.items-container > button.item') &&
          !link.form && link.querySelector('.item-id > div')?.innerText === requested.id &&
          document.querySelector('.tabnav-link.current')?.innerText === requested.tab) clicks.push(requested.id);
      else actions.push(e.type);
    }, true);
  }

  // Match the serialized isolated function boundary. No fixture scripts are run.
  const read = runInContext('(' + readPortal.toString() + ')', dom.getInternalVMContext());
  const scan = async (mode = 'list', manualTab = '', refresh = false, target = {}) => {
    const result = structuredClone(await read({ mode, manualTab, refresh, statuses: STATUSES, ...target }));
    assert.deepEqual(actions, [], 'reader must never click other controls, submit or edit');
    assert.doesNotMatch(JSON.stringify(result), /Private sample body|OE999999|CVE-2099-9999|59,999|Sample Author|Sample Responder|Private message|Unsent reply/i);
    return result;
  };
  const report = async (id, tab) => {
    requested = { id, tab };
    try { return await scan('report', '', false, requested); }
    finally { requested = undefined; }
  };
  return { document, list, scan, clicks, report };
}

test('Open rows preserve lifecycle, identity, title and tags without side-panel or description data', async t => {
  const { scan } = fixture(t, {
    rows: [
      item('OE123456', 'Addressed', { selected: true, title: 'First report', tags: ['CVE-2099-1234', '$1,000'] }),
      item('OE123457', 'Awarded', { title: 'Second report' }),
      item('OE123458', 'Duplicate', { title: 'Third report' })
    ],
    side: detail('OE123456', 'Reviewing', 'Sample update CVE-2099-5678')
  });
  const result = await scan();
  assert.equal(result.error, undefined);
  assert.equal(result.tab, 'Open');
  assert.deepEqual(result.rows.map(r => [r.id, r.title, r.status]), [
    ['OE123456', 'First report', 'Addressed'],
    ['OE123457', 'Second report', 'Awarded'],
    ['OE123458', 'Third report', 'Duplicate']
  ]);
  assert.equal(result.rows[0].amount, '$1,000');
  assert.equal(result.rows[0].cve, 'CVE-2099-1234');
  assert.ok(!result.rows[1].amount && !result.rows[1].bounty && !result.rows[1].cve);
  assert.equal(result.totals.Open, undefined);
  assert.ok(result.issues.length > 0, 'no independent label to confirm the list total');
});

test('Closed is a portal tab even when the row has a different lifecycle', async t => {
  const { scan } = fixture(t, { tab: 'Closed', rows: [item('OE123456', 'Reproduced')] });
  const result = await scan();
  assert.equal(result.tab, 'Closed');
  assert.equal(result.rows[0].status, 'Reproduced');
  assert.ok((await scan('list', 'Open')).error);
});

test('Drafts retain separate IDs even for equal titles and never inherit title metadata', async t => {
  const title = 'CVE-2099-4444 $3,000';
  const { scan } = fixture(t, { tab: 'Drafts', rows: [
    item('DRAFT123456', '', { title }), item('DRAFT123457', '', { title })
  ] });
  const result = await scan();
  assert.equal(result.tab, 'Drafts');
  assert.deepEqual(result.rows.map(r => r.id), ['DRAFT123456', 'DRAFT123457']);
  assert.ok(result.rows.every(r => r.title === title && !r.status && !r.cve && !r.amount));
});

test('Detail cards belong to the selected ID, including date, bounty state and advisory CVE', async t => {
  const { scan } = fixture(t, {
    rows: [item('OE123456', 'Addressed', { selected: true }), item('OE123457', 'Received')],
    side: detail('OE123456', 'Reviewing', 'Sample update CVE-2099-5678')
  });
  const { row, error } = await scan('detail');
  assert.equal(error, undefined);
  assert.equal(row.id, 'OE123456');
  assert.equal(row.bounty, 'Reviewing');
  assert.ok(!row.amount);
  assert.match(row.advisory, /Sample update/);
  assert.equal(row.cve, 'CVE-2099-5678');
  assert.equal(dateKey(row.date), '2025-12-25');
});

test('A monetary bounty card is an amount, and a missing advisory stays unavailable', async t => {
  const { scan } = fixture(t, {
    rows: [item('OE123456', 'Awarded', { selected: true })],
    side: detail('OE123456', '$1,000')
  });
  const { row, error } = await scan('detail');
  assert.equal(error, undefined);
  assert.equal(row.amount, '$1,000');
  assert.ok(!row.advisory && !row.cve);
});

test('Mismatched selected ID and detail panel cannot attach a bounty to the wrong row', async t => {
  const { scan } = fixture(t, {
    rows: [item('OE123456', 'Reviewed', { selected: true })],
    side: detail('OE123457', '$1,000')
  });
  assert.ok((await scan('detail')).error);
});

test('Recycled overlapping rows count once and the original scroll position is restored', async t => {
  const rows = Array.from({ length: 7 }, (_, i) => item('OE' + (123450 + i), 'In progress'));
  const { list, scan } = fixture(t, { rows: rows.slice(2, 5) });
  Object.defineProperties(list, { scrollHeight: { value: 700 }, clientHeight: { value: 300 } });
  const positions = [];
  list.scrollTop = 200;
  list.scrollTo = ({ top }) => {
    list.scrollTop = Math.max(0, Math.min(400, top));
    positions.push(list.scrollTop);
    const start = Math.floor(list.scrollTop / 100);
    list.innerHTML = rows.slice(start, start + 3).join('');
  };
  const result = await scan();
  assert.equal(result.error, undefined);
  assert.deepEqual(result.rows.map(r => r.id).sort(), rows.map((_, i) => 'OE' + (123450 + i)));
  assert.ok(positions.includes(0) && positions.includes(400));
  assert.equal(list.scrollTop, 200);
});

test('An unreadable list retains independent badges without claiming zero captured reports', async t => {
  const { document, scan } = fixture(t);
  document.querySelector('.tabnav-link.current').setAttribute('aria-label', 'Open (29)');
  const result = await scan();
  assert.ok(result.error);
  assert.equal(result.totals.Open, 29);
  assert.equal(result.rows, undefined);
});

test('No drafts is an explicit empty state, distinct from missing markup', async t => {
  const { scan } = fixture(t, { tab: 'Drafts', rows: ['<p>No drafts yet.</p>'] });
  const result = await scan();
  assert.equal(result.tab, 'Drafts');
  assert.deepEqual(result.rows, []);
  assert.equal(result.empty, true);
});

test('Changing the active tab during scrolling aborts the snapshot', async t => {
  const { document, list, scan } = fixture(t, { rows: [item('OE123456', 'Received')] });
  Object.defineProperties(list, { scrollHeight: { value: 400 }, clientHeight: { value: 100 } });
  list.scrollTo = ({ top }) => {
    list.scrollTop = top;
    document.querySelector('.tabnav-link.current').classList.remove('current');
    document.querySelectorAll('.tabnav-link')[1].classList.add('current');
  };
  const result = await scan();
  assert.ok(result.error);
  assert.equal(result.rows, undefined);
});

test('Off-origin lookalike pages are rejected for both list and detail', async t => {
  const { scan } = fixture(t, {
    url: 'https://security.apple.com.example.invalid/reports/',
    rows: [item('OE123456', 'Received')], side: detail('OE123456', '$1,000')
  });
  assert.ok((await scan()).error);
  assert.ok((await scan('detail')).error);
});

test('A sign-in prompt stops collection without reading input values', async t => {
  const { document, scan } = fixture(t, {
    rows: [item('OE123456', 'Received')], extra: '<input type="password">'
  });
  Object.defineProperty(document.querySelector('input'), 'value', {
    get() { assert.fail('input values must not be read'); }
  });
  const result = await scan();
  assert.ok(result.error);
  assert.equal(result.rows, undefined);
});

// Simulate Apple changing the highlighted tab first and replacing the old rows
// later, without a navigation or a new document. No page scripts or requests.
function popup(t, { tab = 'Open', extra = '', delay = 0, selected = 0 } = {}) {
  const pages = {
    Open: [item('OE123450', 'Awarded', { selected: selected === 0, tags: ['$1,000'] }),
      item('OE123451', 'Duplicate', { selected: selected === 1 })],
    Closed: [item('OE123452', 'Addressed', { selected: true, tags: ['CVE-2099-1234'] })],
    Drafts: [item('DRAFT123453', '', { title: 'Local draft' })]
  };
  const sides = {
    Open: selected === 0 ? detail('OE123450', '$1,000') : detail('OE123451', 'Reviewing'),
    Closed: detail('OE123452', 'Reviewing', 'Sample update CVE-2099-1234'),
    Drafts: ''
  };
  const page = fixture(t, { tab, rows: pages[tab], side: sides[tab], extra, allowNavigation: true });
  const { document, list, scan } = page;
  const links = Object.fromEntries([...document.querySelectorAll('.tabnav-link')].map(a => [a.innerText, a]));
  const activate = name => {
    for (const [key, link] of Object.entries(links)) link.classList.toggle('current', key === name);
    let remaining = delay;
    const load = () => {
      if (remaining-- > 0) return setImmediate(load);
      list.innerHTML = pages[name].join('');
      list.scrollTop = 0;
      document.querySelector('.item-container')?.remove();
      document.querySelector('.section-items').insertAdjacentHTML('beforeend', sides[name]);
    };
    load();
  };
  for (const [name, link] of Object.entries(links)) link.addEventListener('click', () => activate(name));
  const overview = (refresh = false) => scan('overview', '', refresh);
  return { ...page, links, pages, overview };
}

const reportIDs = result => Object.fromEntries(result.lists.map(list => [list.tab, list.rows.map(row => row.id)]));

for (const initial of ['Open', 'Closed']) {
  test('Popup reads both submitted lists and restores ' + initial + ' after delayed rendering', async t => {
    const { clicks, links, list, overview } = popup(t, { tab: initial, delay: 7 });
    list.scrollTop = 120;
    const result = await overview();
    assert.deepEqual(clicks, [initial === 'Open' ? 'Closed' : 'Open', initial]);
    assert.deepEqual(reportIDs(result), { Open: ['OE123450', 'OE123451'], Closed: ['OE123452'] });
    assert.ok(links[initial].classList.contains('current'));
    assert.equal(list.scrollTop, 120);
    assert.equal(list.querySelector('.item.current .item-id > div').innerText, reportIDs(result)[initial][0]);
    assert.equal(result.lists.find(list => list.tab === 'Open').rows[0].status, 'Awarded');
    assert.doesNotMatch(JSON.stringify(result), /Local draft|DRAFT123453/);
  });
}

for (const [name, extra] of [
  ['an unsent message', '<textarea class="long-textarea">Do not send</textarea>'],
  ['an open dialog', '<div role="dialog">Confirmation</div>'],
  ['an attachment', '<div class="attachment-list"><span class="attachment">Local file</span></div>'],
  ['an active filter', '<button aria-checked="true">Filter</button>'],
  ['an editable field', '<div contenteditable="true">Do not send</div>']
]) {
  test('Popup preserves ' + name + ' without switching lists, including on refresh', async t => {
    const { clicks, overview } = popup(t, { extra });
    const result = await overview(true);
    assert.deepEqual(clicks, []);
    assert.ok(result.error || result.note);
    assert.doesNotMatch(JSON.stringify(result), /Do not send|Local file/);
  });
}

for (const link of ['Open', 'Closed']) {
  test('Popup refuses an unrecognized ' + link + ' link before leaving the page', async t => {
    const { links, clicks, overview } = popup(t);
    links[link].setAttribute('href', '/unexpected');
    const result = await overview(true);
    assert.deepEqual(clicks, []);
    assert.ok(result.note || result.error);
  });
}

test('Popup ignores Drafts without opening any report or returning a draft title', async t => {
  const { overview, clicks } = popup(t, { tab: 'Drafts' });
  const result = await overview();
  assert.deepEqual(clicks, []);
  assert.deepEqual(result.lists, []);
  assert.deepEqual(result.details, []);
  assert.doesNotMatch(JSON.stringify(result), /Local draft|DRAFT123453/);
});

test('Popup preserves a non-first selection and reads only its matching card', async t => {
  const { overview, clicks, list } = popup(t, { selected: 1 });
  const result = await overview(true);
  assert.deepEqual(clicks, []);
  assert.deepEqual(reportIDs(result), { Open: ['OE123450', 'OE123451'] });
  assert.equal(list.querySelector('.item.current .item-id > div').innerText, 'OE123451');
  assert.equal(result.details[0].row.id, 'OE123451');
  assert.equal(result.details[0].row.bounty, 'Reviewing');
});

test('Popup rechecks selection if the user changes it while the initial list settles', async t => {
  const { overview, clicks, list } = popup(t);
  const pending = overview(true);
  const [first, second] = list.querySelectorAll('.item');
  first.classList.remove('current');
  second.classList.add('current');
  await pending;
  assert.deepEqual(clicks, []);
  assert.ok(second.classList.contains('current') && second.isConnected);
});

test('Reopening reuses the other list until refresh, and clear drops the old snapshot', async t => {
  const { overview, scan, clicks, pages } = popup(t);
  const first = await overview();
  pages.Closed.push(item('OE123454', 'Reviewed'));
  assert.deepEqual(reportIDs(await overview()), reportIDs(first));
  assert.deepEqual(clicks, ['Closed', 'Open']);
  const fresh = await overview(true);
  assert.deepEqual(reportIDs(fresh).Closed, ['OE123452', 'OE123454']);
  assert.deepEqual(clicks, ['Closed', 'Open', 'Closed', 'Open']);
  const cleared = await scan('clear');
  assert.deepEqual(cleared.lists, []);
  assert.deepEqual(cleared.details, []);
  pages.Closed.pop();
  assert.deepEqual(reportIDs(await overview()), reportIDs(first));
  assert.deepEqual(clicks, ['Closed', 'Open', 'Closed', 'Open', 'Closed', 'Open']);
});

test('Concurrent invocations in one isolated document share a single round trip', async t => {
  const { overview, clicks } = popup(t, { delay: 3 });
  const [a, b] = await Promise.all([overview(), overview()]);
  assert.deepEqual(reportIDs(a), reportIDs(b));
  assert.deepEqual(clicks, ['Closed', 'Open']);
});

const selfName = 'Sample Author', otherName = 'Sample Responder';
const profile = `<div class="me-left"><div class="bottom-bar-title"><div>${selfName}</div></div></div>`;

function entry(author, attributes = '') {
  return `<article class="entry" ${attributes}>
    <div class="entry-header"><div class="entry-author">${author}</div></div>
    <p>Private message from ${author}</p>
  </article>`;
}

function thread(id, authors) {
  return detail(id).replace('</section>', '</section>' +
    entry(selfName).replace('class="entry"', 'class="entry entry-description"') +
    authors.map(author => entry(author)).join(''));
}

test('Only a visible direct reply icon on an item marks its last comment as mine', async t => {
  const { list, scan } = fixture(t, {
    rows: ['OE123450', 'OE123451', 'OE123452', 'OE123453'].map(id => item(id, 'Received'))
  });
  const [mine, hidden, nested] = list.querySelectorAll('.item-padded-content');
  mine.insertAdjacentHTML('afterbegin', '<svg class="icon-reply"></svg>');
  hidden.insertAdjacentHTML('afterbegin', '<svg class="icon-reply" hidden></svg>');
  nested.querySelector('.item-description').insertAdjacentHTML('beforeend', '<svg class="icon-reply"></svg>');
  const result = await scan();
  assert.deepEqual(result.rows.map(row => row.lastComment), ['mine', '', '', '']);
});

for (const [expected, authors] of [
  ['mine', [otherName, selfName]], ['other', [selfName, otherName]], ['none', []], ['', [otherName]]
]) {
  test('Detail returns ' + (expected || 'unknown') + ' for last author without returning names or message bodies', async t => {
    const { scan, document } = fixture(t, {
      rows: [item('OE123450', 'Received', { selected: true })],
      side: thread('OE123450', authors), extra: expected ? profile : ''
    });
    const panel = document.querySelector('.item-container');
    panel.querySelector('.item-detail-container').remove();
    panel.insertAdjacentHTML('beforeend', entry(expected === 'mine' ? otherName : selfName, 'hidden'));
    const result = await scan('detail');
    assert.equal(result.error, undefined);
    assert.equal(result.row.id, 'OE123450');
    assert.equal(dateKey(result.row.date), '2025-12-25');
    assert.equal(result.row.lastComment, expected);
    assert.ok(!result.row.bounty && !result.row.advisory);
  });
}

// The list selection changes before the side panel is available. Keep the
// previous report on screen for several ticks to expose premature reads.
function respondToSelection({ document, list }, authors, wrongID = '') {
  list.addEventListener('click', event => {
    const target = event.target;
    if (!target.matches('button.item')) return;
    for (const row of list.querySelectorAll('button.item')) row.classList.toggle('current', row === target);
    const id = target.querySelector('.item-id > div').innerText;
    let remaining = 5;
    const finish = () => {
      if (remaining-- > 0) return setImmediate(finish);
      document.querySelector('.item-container').outerHTML = thread(wrongID || id, authors);
    };
    finish();
  });
}

for (const tab of ['Open', 'Closed']) {
  test('Explicit report opens only the requested ' + tab + ' row, waits for matching detail, and leaves it selected', async t => {
    const page = popup(t, { extra: profile, delay: 5 });
    const target = tab === 'Open' ? 'OE123451' : 'OE123454';
    page.pages.Closed.push(item('OE123454', 'Reviewed'));
    respondToSelection(page, [otherName, selfName]);
    const result = await page.report(target, tab);
    assert.equal(result.error, undefined);
    assert.deepEqual(page.clicks, tab === 'Open' ? [target] : ['Closed', target]);
    assert.ok(page.links[tab].classList.contains('current'));
    assert.equal(page.list.querySelector('button.item.current .item-id > div').innerText, target);
    assert.equal(result.row.id, target);
    assert.equal(dateKey(result.row.date), '2025-12-25');
    assert.equal(result.row.lastComment, 'mine');
    assert.ok(Number.isFinite(result.time));
    assert.ok(!result.row.bounty && !result.row.advisory);
  });
}

test('Report opening never returns an old or wrong side-panel ID', async t => {
  const page = popup(t, { extra: profile });
  respondToSelection(page, [otherName], 'OE123460');
  const result = await page.report('OE123451', 'Open');
  assert.deepEqual(page.clicks, ['OE123451']);
  assert.ok(result.error);
  assert.equal(result.row, undefined);
});

for (const [name, options, id, tab] of [
  ['active Drafts', { tab: 'Drafts' }, 'OE123451', 'Open'],
  ['requested Drafts', {}, 'OE123451', 'Drafts'],
  ['a draft identifier', {}, 'DRAFT123453', 'Open'],
  ['an invalid report ID', {}, 'OE123451 extra', 'Open'],
  ['a missing report', {}, 'OE123460', 'Open'],
  ['an unsent reply', { extra: '<textarea class="long-textarea">Unsent reply</textarea>' }, 'OE123451', 'Open'],
  ['an unsent reply before switching tabs', { extra: '<textarea class="long-textarea">Unsent reply</textarea>' }, 'OE123452', 'Closed']
]) {
  test('Report request refuses ' + name + ' before any click', async t => {
    const { report, clicks } = popup(t, options);
    const result = await report(id, tab);
    assert.ok(result.error);
    assert.equal(result.row, undefined);
    assert.deepEqual(clicks, []);
  });
}

test('Report request refuses a button inside a form', async t => {
  const { report, clicks, list, document } = popup(t);
  const form = document.createElement('form');
  const target = list.querySelector('button.item:not(.current)');
  target.before(form);
  form.append(target);
  const result = await report('OE123451', 'Open');
  assert.ok(result.error);
  assert.equal(result.row, undefined);
  assert.deepEqual(clicks, []);
});

test('Report request refuses a non-portal destination on a tab link', async t => {
  const { report, clicks, links } = popup(t);
  links.Closed.setAttribute('href', '/unexpected');
  const result = await report('OE123452', 'Closed');
  assert.ok(result.error);
  assert.equal(result.row, undefined);
  assert.deepEqual(clicks, []);
});

test('Report request refuses a submit button associated with an external form attribute', async t => {
  const { report, clicks, list } = popup(t, { extra: '<form id="new-reply"></form>' });
  const target = list.querySelector('button.item:not(.current)');
  target.setAttribute('form', 'new-reply');
  target.setAttribute('type', 'submit');
  const result = await report('OE123451', 'Open');
  assert.ok(result.error);
  assert.equal(result.row, undefined);
  assert.deepEqual(clicks, []);
});

test('Report reader ignores a stale row ID from the previous list during a delayed tab change', async t => {
  const page = popup(t, { extra: profile, delay: 5 });
  const result = await page.report('OE123451', 'Closed');
  assert.ok(result.error);
  assert.equal(result.row, undefined);
  assert.ok(page.clicks.every(name => ['Open', 'Closed'].includes(name)));
});
