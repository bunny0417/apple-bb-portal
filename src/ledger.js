export const TABS = ['Open', 'Closed', 'Drafts'];
export const STATUSES = ['Addressed', 'Awarded', 'Closed', 'Duplicate', 'In progress',
  'Received', 'Reproduced', 'Reviewed', 'Reviewing'];
export const FIELDS = {
  id: 'Report ID', title: 'Title', tab: 'Portal tab', status: 'Report status', date: 'Report date',
  bounty: 'Bounty status', amount: 'Bounty amount', currency: 'Currency', advisory: 'Advisory', cve: 'CVE'
};
export const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const compact = value => String(value ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
const usable = value => /^(?:-+|[—–]|n\/a|null|unknown|unavailable|not available|not provided)$/i.test(value) ? '' : value;
export function identity(value) {
  const raw = usable(compact(value)).replace(/^(?:report\s*id\s*:?\s*)?#?/i, '');
  return /^[a-z0-9][a-z0-9_.-]{0,99}$/i.test(raw) ? raw.toUpperCase() : '';
}
const keyFor = row => {
  const id = identity(row.id);
  return id && (row.tab === 'Drafts' ? 'draft/' : 'report/') + id;
};

// Never infer USD from "$". Sorting and adding operate on integer hundredths.
export function money(value, currency = '') {
  const raw = compact(value).toUpperCase();
  const match = raw.match(/^([A-Z]{3}|US\$|CA\$|AU\$|[€£¥₹$])?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*([A-Z]{3})?$/);
  if (!match) return null;
  const units = { 'US$': 'USD', 'CA$': 'CAD', 'AU$': 'AUD', '€': 'EUR', '£': 'GBP', '₹': 'INR' };
  const explicit = compact(currency).toUpperCase();
  if (explicit && !/^[A-Z]{3}$/.test(explicit)) return null;
  const prefix = units[match[1]] || match[1] || '';
  const unit = explicit || match[4] || prefix;
  if (explicit && match[4] && explicit !== match[4]) return null;
  if (prefix && unit !== prefix && !(prefix === '$' && /^(USD|CAD|AUD|NZD|SGD|HKD)$/.test(unit)) &&
    !(prefix === '¥' && /^(JPY|CNY)$/.test(unit))) return null;
  const cents = Number(match[2].replaceAll(',', '') + (match[3] || '').padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? { unit, cents } : null;
}
export function displayMoney({ unit, cents }) {
  const whole = Math.floor(cents / 100).toLocaleString('en-US');
  const fraction = cents % 100 ? '.' + String(cents % 100).padStart(2, '0') : '';
  return (unit ? unit + (unit.length === 3 ? ' ' : '') : '') + whole + fraction;
}

// Preserve calendar dates. Ambiguous numeric formats stay visible but are not sorted as guesses.
export function dateKey(raw) {
  const value = compact(raw);
  const iso = value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[ T])/);
  let y, m, d;
  if (iso) [, y, m, d] = iso;
  else if (/^\d{1,2}\/\d{1,2}\/\d{4}\b/.test(value)) {
    const [, a, b, year] = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (+a <= 12 && +b <= 12 && +a !== +b) return '';
    [d, m, y] = +a > 12 ? [a, b, year] : [b, a, year];
  }
  else {
    const named = value.match(/^(?:(\d{1,2})\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2},?\s+)?(\d{4})\b/);
    if (!named || !!named[1] === !!named[3]) return '';
    y = named[4];
    m = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(named[2].slice(0, 3).toLowerCase()) + 1;
    d = parseInt(named[1] || named[3], 10);
  }
  const date = new Date(Date.UTC(+y, +m - 1, +d));
  return date.getUTCFullYear() === +y && date.getUTCMonth() === +m - 1 && date.getUTCDate() === +d
    ? date.toISOString().slice(0, 10) : '';
}

function normalize(raw) {
  const row = {};
  for (const key of [...Object.keys(FIELDS), 'rewardNote', 'addressed']) {
    const v = compact(raw[key]);
    row[key] = key === 'title' ? v : usable(v);
  }
  row.status = STATUSES.find(s => s.toLowerCase() === row.status.toLowerCase()) || row.status;
  row.id = identity(row.id);
  row.lastComment = ['mine', 'other', 'none'].includes(raw.lastComment) ? raw.lastComment : '';
  if (!TABS.includes(row.tab)) row.tab = '';
  return row;
}
function enrich(row) {
  row.dateKey = dateKey(row.date);
  row.money = money(row.amount, row.currency);
  row.ids = [...new Set(((row.cve + ' ' + row.advisory).match(/\bCVE-\d{4}-\d{4,}\b/gi) || []).map(id => id.toUpperCase()))];
  row.advisoryState = !row.advisory ? 'unknown' :
    /^(?:none|no|no (?:security )?advisory|not applicable)[.!]?$/i.test(row.advisory) ? 'none' :
    /pending|not yet|no (?:security )?advisory|unpublished|not (?:published|assigned)|awaiting/i.test(row.advisory) ? 'pending' : 'recorded';
  row.search = [row.id, row.title, row.tab, row.status, row.date, row.bounty, row.amount, row.currency,
    row.advisory, row.cve, row.rewardNote, row.addressed].join(' ').toLowerCase();
  return row;
}

export function newState() {
  return { lists: new Map(), details: new Map(), labels: {}, labelTime: 0, file: null };
}
export function saveList(state, result, time) {
  state.lists.set(result.tab, { ...result, time });
  state.labels = result.totals;
  state.labelTime = time;
}

// Rebuild from independent snapshots on each refresh. A newer list takes precedence
// for a moved ID. CSV can fill a blank but never overrule a portal list or detail.
export function assemble(state, view) {
  const index = new Map();
  let repeated = 0, moved = 0, excluded = 0, unkeyed = 0, disagreements = 0;
  const issues = [];
  const includeLive = view !== 'csv';
  const includeFile = view !== 'portal' && state.file;
  const snapshots = [...state.lists.values()].sort((a, b) => a.time - b.time);
  if (includeLive) for (const list of snapshots) {
    for (const raw of list.rows) {
      const row = normalize({ ...raw, tab: list.tab });
      const key = keyFor(row);
      if (key && index.has(key)) {
        if (index.get(key).tab !== list.tab) moved++;
        else repeated++;
      }
      row.sources = [{ name: list.tab + ' list', time: list.time }];
      index.set(key || Symbol(), row);
    }
  }
  if (includeFile) {
    const seen = new Set();
    for (const raw of state.file.rows) {
      const csv = normalize(raw);
      const key = keyFor(csv);
      if (!key && includeLive && (state.lists.size || state.details.size)) { excluded++; continue; }
      if (key && seen.has(key)) { repeated++; continue; }
      if (key) seen.add(key);
      const portal = index.get(key);
      const row = portal || { ...csv, sources: [] };
      if (portal) {
        if (csv.tab && csv.tab !== row.tab) disagreements++;
        for (const field of ['status', 'date', 'title', 'bounty', 'cve', 'advisory']) {
          if (!row[field]) row[field] = csv[field];
        }
        if (!row.amount) { row.amount = csv.amount; row.currency = csv.currency; }
      }
      row.sources.push({ name: 'CSV', time: state.file.time });
      index.set(key || Symbol(), row);
    }
    if (state.file.skipped) issues.push(state.file.skipped + ' CSV records were skipped.');
  }
  if (includeLive) for (const entry of state.details.values()) {
    const card = normalize(entry.row);
    const key = keyFor(card);
    if (!key) continue;
    const row = index.get(key) || { ...card, sources: [] };
    // Prefer a known author on the matched report, unless a later list scan
    // could reflect a new comment. CSV text never supplies author identity.
    const listTime = row.sources.find(source => source.name.endsWith(' list'))?.time;
    const older = entry.time < listTime;
    if (card.lastComment && !older) row.lastComment = card.lastComment;
    for (const field of ['date', 'bounty', 'rewardNote', 'advisory', 'cve', 'addressed']) {
      if (card[field] && (!older || !row[field])) row[field] = card[field];
    }
    if (card.amount && (!older || !row.amount)) { row.amount = card.amount; row.currency = card.currency; }
    row.detail = entry;
    row.sources.push({ name: 'Detail', time: entry.time });
    index.set(key, row);
  }
  const rows = [...index.values()].map(enrich);
  unkeyed = rows.filter(row => !row.id).length;
  if (moved) issues.push(moved + ' IDs appeared in both lists. The latest capture wins. Refresh both tabs.');
  if (disagreements) issues.push(disagreements + ' CSV tab assignments differ from the portal. The portal wins.');
  if (repeated) issues.push(repeated + ' repeated IDs collapsed. Only the first CSV row per ID is used.');
  if (excluded) issues.push(excluded + ' CSV rows without usable IDs are only shown in CSV view.');
  if (unkeyed) issues.push(unkeyed + ' rows lack usable IDs. They cannot be matched across sources or included in amounts.');
  if (rows.some(r => !r.tab)) issues.push('Unassigned records have no confirmed portal tab.');
  if (includeLive && includeFile && state.lists.size && rows.some(r => r.tab && r.sources[0].name === 'CSV')) {
    issues.push('Some tab assignments are CSV-only. Check the file date or switch to Portal only.');
  }
  return { rows, issues };
}

export function summarize(rows) {
  const amounts = new Map(), cves = new Set();
  let valued = 0, unreadable = 0, overflow = false;
  for (const row of rows) {
    row.ids.forEach(id => cves.add(id));
    if (!row.amount) continue;
    if (!row.money?.unit || !row.id) { unreadable++; continue; }
    const { unit, cents } = row.money;
    const sum = (amounts.get(unit) || 0) + cents;
    if (!Number.isSafeInteger(sum)) overflow = true;
    amounts.set(unit, sum);
    valued++;
  }
  return { amounts: overflow ? [] : [...amounts].map(([unit, cents]) => displayMoney({ unit, cents })),
    valued, unreadable, overflow, cves: cves.size };
}

export function matches(row, f) {
  if (f.tab && f.tab !== (row.tab || '?')) return false;
  if (f.status && f.status !== (row.status || '?')) return false;
  if (f.bounty && f.bounty !== (row.bounty || '?')) return false;
  if (f.advisory === 'cve' && !row.ids.length) return false;
  if (f.advisory === 'missing' && row.ids.length) return false;
  if (f.advisory && !['cve', 'missing'].includes(f.advisory) && row.advisoryState !== f.advisory) return false;
  if (f.amount === 'amount' && !row.money) return false;
  if (f.amount === 'unknown' && row.money) return false;
  if (f.amount === 'positive' && !(row.money?.cents > 0)) return false;
  if (f.from && (!row.dateKey || row.dateKey < f.from)) return false;
  if (f.to && (!row.dateKey || row.dateKey > f.to)) return false;
  return f.search.toLowerCase().trim().split(/\s+/).every(word => row.search.includes(word));
}

export function compare(a, b, field, sign) {
  const left = a[field], right = b[field];
  if (!left || !right) return Number(!left) - Number(!right);
  if (field === 'money') {
    return collator.compare(left.unit, right.unit) || sign * (left.cents - right.cents);
  }
  return sign * collator.compare(left, right);
}
