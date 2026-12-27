// Treat fields as inert text. Only a column describing the list can set the tab.
const aliases = {
  id: ['report id', 'report number', 'report identifier', 'submission id', 'case id', 'id', 'identifier'],
  title: ['report title', 'title', 'report name', 'subject', 'summary'],
  tab: ['portal tab', 'report tab', 'tab', 'tab name', 'report list', 'list', 'folder'],
  status: ['report status', 'lifecycle status', 'status', 'report state', 'state'],
  date: ['report date', 'date reported', 'date submitted', 'submission date', 'submitted at',
    'submitted on', 'submitted', 'created at', 'date created', 'created', 'date'],
  bounty: ['bounty status', 'award status', 'bounty state', 'payment status', 'reward status'],
  amount: ['bounty amount', 'award amount', 'bounty awarded', 'reward amount', 'amount', 'bounty'],
  currency: ['bounty currency', 'currency code', 'currency'],
  advisory: ['security advisory', 'advisory', 'advisories', 'advisory url', 'advisory link',
    'advisory title', 'advisory status', 'security advisories'],
  cve: ['cve id', 'cve ids', 'cve', 'cves', 'cve number', 'cve identifier', 'cve identifiers']
};

function suggestMapping(headers) {
  const names = headers.map(h => h.toLowerCase().replaceAll('#', 'number').replace(/[^a-z0-9]/g, ''));
  const mapping = {};
  for (const [key, options] of Object.entries(aliases)) {
    mapping[key] = -1;
    for (const option of options) {
      const name = option.replaceAll(' ', '');
      const index = names.indexOf(name);
      if (index < 0) continue;
      if (index === names.lastIndexOf(name)) mapping[key] = index;
      break;
    }
  }
  return mapping;
}

function delimiterFor(text) {
  const counts = new Map([[',', 0], ['\t', 0], [';', 0]]);
  let quoted = false;
  for (const ch of text) {
    if (ch === '"') quoted = !quoted; // An escaped pair toggles twice.
    if (quoted) continue;
    if (ch === '\n' || ch === '\r') break;
    if (counts.has(ch)) counts.set(ch, counts.get(ch) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0][0];
}

export function parseCSV(text) {
  if (typeof text !== 'string' || text.includes('\0')) {
    throw new Error('Choose a UTF-8 CSV file.');
  }
  if (text.length > 10 * 1024 * 1024) throw new Error('Choose a smaller CSV file.');
  text = text.replace(/^\uFEFF/, '').replace(/^(?:[ \t]*(?:\r\n?|\n))+/, '');
  const hint = /^sep=([,;\t])(?:\r\n?|\n)/i.exec(text);
  const delimiter = hint ? hint[1] : delimiterFor(text);
  const rows = [];
  let headers, row = [], skipped = 0, cells = 0, i = hint?.[0].length ?? 0;
  const atEnd = () => i >= text.length || text[i] === '\r' || text[i] === '\n';
  const malformed = () => new Error('Invalid CSV quoting. Choose an unedited export.');

  while (i < text.length || row.length) {
    if (++cells > 500000 || row.length >= 128) {
      throw new Error('CSV exceeds the limit of 128 columns or 500,000 cells.');
    }
    while (text[i] === ' ') i++;
    let value;
    if (text[i] === '"') {
      const start = ++i;
      while (true) {
        i = text.indexOf('"', i);
        if (i < 0) throw malformed();
        if (i - start > 262144) throw new Error('CSV field exceeds 262,144 characters.');
        if (text[i + 1] !== '"') break;
        i += 2;
      }
      value = text.slice(start, i++).replaceAll('""', '"');
      while (text[i] === ' ') i++;
      if (!atEnd() && text[i] !== delimiter) throw malformed();
    } else {
      const start = i;
      while (!atEnd() && text[i] !== delimiter) {
        if (text[i] === '"') throw malformed();
        i++;
      }
      if (i - start > 262144) throw new Error('CSV field exceeds 262,144 characters.');
      value = text.slice(start, i);
    }
    row.push(value.trim());
    if (text[i] === delimiter) {
      i++;
      continue;
    }
    if (row.some(Boolean)) {
      if (rows.length + skipped >= 25000) throw new Error('CSV exceeds 25,000 data rows.');
      if (!headers) headers = row;
      else if (row.length !== headers.length) skipped++;
      else rows.push(row);
    }
    if (i >= text.length) break;
    if (text[i++] === '\r' && text[i] === '\n') i++;
    row = [];
  }
  if (!headers) throw new Error('The CSV is empty. Choose an export with column headers.');
  return { headers, rows, mapping: suggestMapping(headers), skipped };
}

function tabName(value) {
  switch (value.trim().toLowerCase()) {
    case 'open': return 'Open';
    case 'closed': return 'Closed';
    case 'draft':
    case 'drafts': return 'Drafts';
    default: return '';
  }
}

// The returned skip count includes rows discarded by the parser.
export function mapCSV(parsed, mapping, defaultTab = '') {
  const rows = [];
  let skipped = parsed.skipped;
  for (const cells of parsed.rows) {
    const row = {};
    for (const key of Object.keys(aliases)) {
      row[key] = cells[mapping[key]] ?? '';
    }
    if (!row.id && !row.title) {
      skipped++;
      continue;
    }
    row.tab = tabName(mapping.tab >= 0 ? row.tab : defaultTab);
    rows.push(row);
  }
  return { rows, skipped };
}
