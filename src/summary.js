import { assemble, compare, identity, matches, money, newState, saveList } from './ledger.js';

// Only submitted lists establish membership. Detail and CSV rows can describe
// an existing ID but cannot turn a draft or an unmatched row into a filing.
export function buildSummary(lists, details = [], supplements = []) {
  const state = newState();
  const issues = new Set();
  const membership = new Map();
  const tabs = ['Open', 'Closed'];
  const latest = new Map();
  for (const list of lists) {
    if (!tabs.includes(list?.tab) || !Array.isArray(list.rows) || list.error) continue;
    if (!latest.has(list.tab) || list.time >= latest.get(list.tab).time) latest.set(list.tab, list);
  }
  const totals = {};
  for (const list of [...latest.values()].sort((a, b) => a.time - b.time)) {
    const { tab } = list;
    for (const issue of list.issues || []) issues.add(tab + ' · ' + issue);
    Object.assign(totals, list.totals);
    const rows = [];
    for (const row of list.rows) {
      const id = identity(row.id);
      if (!id || row.tab === 'Drafts') {
        issues.add(tab + ' · Skipped rows without a submitted report ID.');
        continue;
      }
      if (membership.has(id)) {
        issues.add(membership.get(id) === tab ? tab + ' · Repeated IDs counted once.' :
          'An ID appeared in both lists. The latest list wins.');
      }
      membership.set(id, tab);
      rows.push(row);
    }
    saveList(state, { ...list, rows }, list.time);
  }

  const linked = row => row.tab !== 'Drafts' && membership.has(identity(row.id));
  for (const detail of details) {
    if (!detail?.row || !linked(detail.row)) continue;
    const id = identity(detail.row.id);
    if (!state.details.has(id) || detail.time >= state.details.get(id).time) state.details.set(id, detail);
  }
  const seen = new Set();
  const extras = [];
  for (const row of supplements) {
    if (!linked(row)) continue;
    const id = identity(row.id);
    if (seen.has(id)) {
      issues.add('Repeated CSV IDs use the first matching row.');
      continue;
    }
    seen.add(id);
    if (row.tab && row.tab !== membership.get(id)) issues.add('CSV tab differs from the portal. Portal tab kept.');
    extras.push(row);
  }
  if (extras.length) state.file = { rows: extras };
  const { rows } = assemble(state, 'combined');
  function count(tab) {
    if (!latest.has(tab)) {
      issues.add(tab + ' list not read.');
      return null;
    }
    const n = rows.filter(row => row.tab === tab).length;
    if (Number.isInteger(totals[tab]) && totals[tab] !== n) {
      issues.add(tab + ' · ' + n + ' unique IDs vs ' + totals[tab] + ' on the portal.');
    }
    if (!n && (latest.get(tab).rows.length || totals[tab] > 0)) {
      issues.add(tab + ' · No reliable count.');
      return null;
    }
    return n;
  }
  const open = count('Open'), closed = count('Closed');
  const filed = open === null || closed === null ? null : rows.length;
  return { rows, filed, closed, open, partial: issues.size > 0, issues: [...issues] };
}

function bound(value) {
  const text = String(value).trim();
  if (!text) return null;
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(text)) return NaN;
  return money(text.replace(/^\./, '0.').replace(/\.$/, ''))?.cents ?? NaN;
}

// Compare nominal amounts in integer hundredths, without exchanging currencies.
export function filterRows(rows, { search = '', status = '', tab = '', cve = false, mine = false, from = '', to = '',
  min = '', max = '' } = {}) {
  const low = bound(min), high = bound(max);
  if (Number.isNaN(low) || Number.isNaN(high)) return [];
  const filters = { search, status, tab, from, to, advisory: cve ? 'cve' : '' };
  return rows.filter(row => {
    if (mine && row.lastComment !== 'mine') return false;
    if (low !== null && (!row.money || row.money.cents < low)) return false;
    if (high !== null && (!row.money || row.money.cents > high)) return false;
    return matches(row, filters);
  }).sort((a, b) => compare(a, b, 'id', -1));
}
