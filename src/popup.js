import { readPortal } from './reader.js';
import { STATUSES, displayMoney, identity } from './ledger.js';
import { buildSummary, filterRows } from './summary.js';
import { parseCSV, mapCSV } from './csv.js';

const $ = id => document.getElementById(id);
const make = (tag, value, cls) => {
  const element = document.createElement(tag);
  if (value !== undefined) element.textContent = value;
  if (cls) element.className = cls;
  return element;
};
const dash = '—';
const format = n => n == null ? dash : n.toLocaleString();
const fields = ['search', 'status', 'list', 'from', 'to', 'min', 'max'];
let snapshot = { lists: [], details: [] };
let extra = [], data = buildSummary([]), reading = false;
let result = [], limit = 50, mine = false;
let source = null, detailQueue = Promise.resolve();

function message(s, loading = false) {
  $('notice').classList.toggle('busy', loading);
  $('notice').textContent = s;
}
function updateCount(id, count) {
  const number = $(id);
  const value = format(count);
  // Animate a changed total just once. Search and filters leave it untouched.
  if (number.textContent !== value) number.replaceChildren(make('span', value, 'count-value'));
}
function amountText(row) {
  return row.money ? displayMoney(row.money) : row.amount;
}

function titleText(row) {
  return !row.title || /^[-—–]+$/.test(row.title) ? 'Untitled report' : row.title;
}

function fillFacts(facts, row, loading = false) {
  const amount = amountText(row);
  const deciding = /^(?:pending(?: review| decision)?|in review|reviewing|under review|in progress|under consideration|being reviewed)$/i.test(row.bounty);
  const denied = /^(?:not awarded|no bounty|ineligible|not eligible|declined|not applicable)$/i.test(row.bounty);
  const awarded = row.status === 'Awarded' || /^(awarded|paid)$/i.test(row.bounty);
  const missing = loading ? 'Checking…' : row.detail ? 'Not assigned' : 'Unavailable';
  const date = row.dateKey || row.date?.replace(/,\s*\d{1,2}:\d{2}.*$/, '');
  const status = row.bounty || (awarded ? 'Awarded' : amount ? 'Amount listed' : '');
  const noAmount = denied ? 'No award' : deciding ? 'Apple is deciding' :
    awarded ? 'Not shown' : row.detail ? 'No amount listed' : 'Unavailable';
  const cve = row.ids.join(', ') || row.cve;
  const fields = [
    ['Title', titleText(row)], ['Portal tab', row.tab || 'Unknown'], ['Status', row.status || 'Unknown'],
    ['Report date', date || (loading ? 'Checking…' : 'Date unavailable')],
    ['Bounty', status || (loading ? 'Checking…' : 'No decision shown')],
    ['Amount', amount || (loading ? 'Checking…' : noAmount)],
    ['CVE', cve || missing], ['Advisory', row.advisory || missing],
    ...(row.addressed ? [['Addressed in', row.addressed]] : [])
  ];
  facts.setAttribute('aria-busy', String(loading));
  facts.replaceChildren(...fields.flatMap(([label, value]) => [
    make('dt', label), make('dd', value, value === 'Checking…' ? 'pending' : '')
  ]));
}

function fillMeta(meta, row) {
  const badge = make('span', row.status || 'Unknown', 'badge');
  if (['Addressed', 'Awarded'].includes(row.status)) badge.classList.add('positive');
  if (['In progress', 'Received', 'Reviewing', 'Reproduced'].includes(row.status)) badge.classList.add('live');
  meta.replaceChildren(make('span', row.id, 'code'), badge);
  if (row.ids.length) meta.append(make('span', 'CVE'));
  const amount = amountText(row);
  if (amount) meta.append(make('span', amount, 'amount'));
}

// A detail request belongs to the same portal document as the list that
// produced the ID. Read one report at a time so two selections cannot race.
async function loadReport(entry, row, facts, meta, target) {
  if (!entry.isConnected || !entry.open || !target || target !== source || reading) return;
  $('refresh').disabled = true;
  try {
    const [injection] = await chrome.scripting.executeScript({
      target, world: 'ISOLATED', func: readPortal,
      args: [{ mode: 'report', id: row.id, tab: row.tab }]
    });
    const card = injection?.result;
    if (card?.row?.id !== row.id || card.error) {
      if (entry.isConnected && entry.open) message(card?.error || 'Could not verify this report. Reopen it to retry.');
      return;
    }
    snapshot.details = [...snapshot.details.filter(d => d.row.id !== row.id), card];
    data = buildSummary(snapshot.lists, snapshot.details, extra);
    const updated = data.rows.find(r => r.id === row.id);
    if (updated) {
      Object.assign(row, updated);
      fillMeta(meta, row);
      if (entry.isConnected && !filterRows([row], criteria()).length) render();
    }
    if (entry.open && entry.isConnected) message(snapshot.note || '');
  } catch {
    if (entry.open && entry.isConnected) message('Could not load details. Reopen this report to retry.');
  } finally {
    fillFacts(facts, row);
    $('refresh').disabled = false;
  }
}

function report(row) {
  const entry = make('details');
  const summary = make('summary');
  const name = make('span', titleText(row), 'title');
  name.title = 'Open this report in Apple and show its details';
  const meta = make('span', undefined, 'subline');
  fillMeta(meta, row);
  summary.append(name, meta);
  const facts = make('dl');
  facts.setAttribute('aria-live', 'polite');
  entry.addEventListener('toggle', () => {
    if (!entry.open || !entry.isConnected) return;
    for (const other of $('results').querySelectorAll('details[open]')) {
      if (other !== entry) other.open = false;
    }
    fillFacts(facts, row, !reading && !!source);
    const target = source;
    if (!reading && target) detailQueue = detailQueue.then(() => loadReport(entry, row, facts, meta, target));
    const results = $('results');
    results.scrollTop += entry.getBoundingClientRect().top - results.getBoundingClientRect().top;
  });
  entry.append(summary, facts);
  return entry;
}
function renderRows() {
  const container = $('results');
  container.replaceChildren(...result.slice(0, limit).map(report));
  if (result.length > limit) {
    const next = make('button', 'Show more');
    next.id = 'next';
    next.onclick = () => { limit += 50; renderRows(); };
    container.append(next);
  }
  if (!result.length) {
    const hint = data.rows.length ? 'No matching reports.' : reading ? 'Reading lists…' : 'No reports to show.';
    container.append(make('p', hint, 'empty'));
  }
}
function criteria() {
  const values = Object.fromEntries(fields.map(key => [key, $(key).value]));
  const cve = $('cve').checked || values.status === '@cve';
  if (values.status === '@cve') values.status = '';
  return { ...values, tab: values.list, cve, mine };
}
function render() {
  const filters = criteria();
  result = filterRows(data.rows, filters);
  $('lastComment').setAttribute('aria-pressed', String(mine));
  updateCount('filed', data.filed);
  updateCount('closed', data.closed);
  for (const card of [$('all'), $('done')]) card.setAttribute('aria-pressed', String(filters.list === card.dataset.list));
  const filtered = filters.cve || mine || fields.some(k => filters[k]);
  $('more').classList.toggle('on', $('cve').checked || fields.slice(2).some(k => filters[k]));
  $('reset').hidden = !filtered;
  const count = result.length;
  $('matches').textContent = filtered ? format(count) + ' of ' + format(data.rows.length) + ' reports' :
    data.rows.length || data.filed !== null ? format(count) + (count === 1 ? ' report' : ' reports') : '';
  limit = 50;
  $('results').scrollTop = 0;
  renderRows();
}

function rebuild() {
  data = buildSummary(snapshot.lists, snapshot.details, extra);
  const status = $('status'), prev = status.value;
  const names = new Set([...STATUSES, ...data.rows.map(r => r.status).filter(Boolean)]);
  status.replaceChildren(new Option('All statuses', ''),
    ...[...names].sort().map(s => new Option(s, s)), new Option('CVE', '@cve'), new Option('Unknown', '?'));
  if ([...status.options].some(o => o.value === prev)) status.value = prev;
  const haveBoth = data.filed !== null;
  $('hint').textContent = !snapshot.lists.length ? 'How counts work' :
    !haveBoth ? 'Partial count · one list missing' :
    data.partial || snapshot.note ? 'Counted from list rows · total unverified' : 'Counts match the portal';
  const notes = [
    'Filed counts unique IDs across Open and Closed. Drafts are excluded. A report’s status is independent of its tab.',
    ...snapshot.lists.map(s => s.tab + ' · ' + format(s.rows.length) + ' rows at ' +
      new Date(s.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })),
    ...data.issues,
    'Refresh reads both lists when safe. Clear search and filters in Apple first. Reload the portal page to clear its temporary snapshot.',
    'Expanding a report selects it in Apple to read its submission date and cards. “Not assigned” means no assignment was displayed. Date and bounty ranges skip unknown values.',
    '“I replied last” uses Apple’s reply icon and the last visible author on opened reports. Reports with no evidence of your reply are excluded.'
  ];
  $('explain').replaceChildren(...notes.map(s => make('p', s)));
  render();
}

async function sync(refresh) {
  if (reading) return;
  reading = true;
  $('refresh').disabled = true;
  message('Reading Open and Closed…', true);
  render();
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url?.startsWith('https://security.apple.com/')) {
      message('Open your reports on security.apple.com, then click this icon.');
      return;
    }
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] }, world: 'ISOLATED',
      func: readPortal, args: [{ mode: 'overview', refresh }]
    });
    const captured = injection?.result;
    if (!captured?.lists) {
      message(captured?.error || 'Wait for your reports to load and refresh.');
      return;
    }
    snapshot = captured;
    source = injection.documentId ? { tabId: tab.id, documentIds: [injection.documentId] } :
      { tabId: tab.id, frameIds: [0] };
    message(snapshot.note || '');
  } catch {
    message('Could not read the portal. Reopen the popup on your signed-in reports tab.');
  } finally {
    reading = false;
    $('refresh').disabled = false;
    rebuild();
  }
}

function toggleFilters(open) {
  $('options').hidden = !open;
  $('more').setAttribute('aria-expanded', String(open));
  if (open) $('help').open = false;
}
async function readFile() {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file) return;
  try {
    if (file.size > 10 * 1024 * 1024) throw new Error();
    const parsed = parseCSV(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
    if (parsed.mapping.id < 0) {
      $('fileInfo').textContent = 'The CSV needs a Report ID column.';
      return;
    }
    const known = new Set(data.rows.map(row => row.id));
    const { rows, skipped } = mapCSV(parsed, parsed.mapping);
    extra = rows.filter(row => known.has(identity(row.id)) && row.tab !== 'Drafts');
    $('fileInfo').textContent = format(extra.length) + ' matching file rows · ' + format(skipped) +
      ' skipped. Added fields last until the popup closes.';
    rebuild();
  } catch { $('fileInfo').textContent = 'Choose a valid UTF-8 portal CSV up to 10 MiB.'; }
}
$('refresh').onclick = () => sync(true);
$('more').onclick = () => toggleFilters($('options').hidden);
$('apply').onclick = () => toggleFilters(false);
$('all').onclick = () => { $('list').value = ''; render(); };
$('done').onclick = () => { $('list').value = $('list').value === 'Closed' ? '' : 'Closed'; render(); };
$('lastComment').onclick = () => { mine = !mine; render(); };
$('csv').onclick = () => $('file').click();
$('file').onchange = readFile;
$('reset').onclick = () => {
  for (const key of fields) $(key).value = '';
  $('cve').checked = false;
  mine = false;
  render();
};
for (const key of [...fields, 'cve']) $(key).addEventListener('input', render);
rebuild();
sync(false);
