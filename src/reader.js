// Serialized by chrome.scripting into the top frame's isolated world.
// Overview only activates the two list links. Report mode is invoked for a
// single explicit popup expansion and must match a submitted ID before clicking.
export async function readPortal({ mode = 'overview', refresh = false, manualTab = '', id: requestedId, tab: requestedTab } = {}) {
  const fail = error => ({ error });
  if (location.origin !== 'https://security.apple.com' || window !== window.top) {
    return fail('Open your reports on security.apple.com.');
  }
  const all = (root, selector) => root ? Array.from(root.querySelectorAll(selector)) : [];
  const shown = el => !!el && !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
    el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  const first = (root, selector) => all(root, selector).find(shown);
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  const text = (root, selector) => clean(first(root, selector)?.innerText);
  const unique = values => [...new Set(values.filter(Boolean))];
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const signIn = () => !!first(document, 'input[type=password], input[autocomplete="one-time-code"]');
  const names = ['Open', 'Closed', 'Drafts'];
  const list = () => first(document, '.items-column .items-container');
  const controls = () => first(document, '.items-column .items-controls');
  const buttons = root => all(root, 'button.item').filter(shown);
  const rowId = el => text(el, '.item-id > div:first-child').toUpperCase();
  const reportID = /^OE\d{5,24}$/;
  const cves = values => unique((values.join(' ').match(/\bCVE-\d{4}-\d{4,}\b/gi) || []).map(s => s.toUpperCase())).join(', ');
  const money = s => /^(?:(?:USD|EUR|GBP|CAD|AUD|JPY|INR|CHF)\s*|(?:US|CA|AU)?[$€£¥₹]\s*)\d[\d,.]*(?:\s*(?:USD|EUR|GBP|CAD|AUD|JPY|INR|CHF))?$/i.test(s);
  const busy = root => root?.matches('[aria-busy=true]') || !!first(root, '[aria-busy=true],[role=progressbar],.loading-spinner');
  const filtered = () => !!first(controls(), 'input[placeholder*="Search" i]:not(:placeholder-shown),[aria-checked="true"],.menu-button-order.active,.menu-dropdown-button.selected,.menu-dropdown-button.checked');
  function navigation() {
    const links = {}, totals = {}, active = [];
    for (const a of all(controls(), '.tabnav-items a.tabnav-link').filter(shown)) {
      const name = clean(a.innerText).match(/^(Open|Closed|Drafts)(?:\s*\(?[\d,]+\)?)?$/)?.[1];
      if (!name || links[name]) return {};
      links[name] = a;
      if (a.matches('.current,[aria-selected=true],[aria-current=page]')) active.push(name);
      const counts = unique([a.innerText, a.getAttribute('aria-label')].map(s =>
        clean(s).match(/^(?:Open|Closed|Drafts)\s*\(?(\d{1,3}(?:,\d{3})+|\d+)\)?$/)?.[1]));
      if (counts.length === 1 && Number.isSafeInteger(Number(counts[0].replaceAll(',', '')))) {
        totals[name] = Number(counts[0].replaceAll(',', ''));
      }
    }
    return names.every(n => links[n]) && active.length === 1 ? { tab: active[0], links, totals } : {};
  }
  const start = navigation();
  if (signIn()) return fail('Finish signing in to Apple first.');
  if (!start.tab || !list()) return fail('Open the reports list on security.apple.com.');
  if (manualTab && manualTab !== start.tab) return fail('The selected list changed. Refresh again.');

  const panel = () => first(document, '.item-container');
  function selected() {
    const item = first(panel(), '.item-id');
    const id = text(item, ':scope > div:first-child').toUpperCase();
    const stamp = text(item, ':scope > div:nth-child(2)');
    return { id, date: stamp.match(/^(?:Reported|Submitted) on\s+(.+)$/i)?.[1] || '' };
  }
  function lastAuthor(root) {
    // Compare labels locally. Names, timestamps and message text never leave the page.
    const entries = all(root, '.entry:not(.entry-description)').filter(shown);
    if (!entries.length) return first(root, '.entry-description') ? 'none' : '';
    const author = text(entries.at(-1), '.entry-header .entry-author');
    const me = text(document, '.me-left .bottom-bar-title > div');
    if (!author) return '';
    if (/^you$/i.test(author)) return 'mine';
    if (!me) return '';
    return author === me ? 'mine' : 'other';
  }
  function detail() {
    const info = selected();
    const current = first(list(), 'button.item.current');
    if (!reportID.test(info.id) || !current || info.id !== rowId(current)) return fail('Wait for the selected report to load.');
    const root = panel();
    const area = first(root, '.item-detail-container');
    if (busy(root) || (area && busy(area))) return fail('Report still loading.');
    const values = name => unique(all(area, '.detail-' + name + ' .detail-value').filter(shown).map(el => clean(el.innerText)));
    const rewards = values('bounty'), advisories = values('advisory'), addressed = values('addressed-in');
    const amounts = rewards.filter(money), states = rewards.filter(s => !money(s));
    const issues = [];
    if (amounts.length > 1 || states.length > 1) issues.push('Multiple bounty values.');
    if (!rewards.length) issues.push('Bounty card unavailable.');
    if (!advisories.length) issues.push('Advisory card unavailable.');
    return { row: { ...info, lastComment: lastAuthor(root), bounty: states.length === 1 ? states[0].slice(0, 120) : '',
      amount: amounts.length === 1 ? amounts[0] : '', rewardNote: rewards.join(' · ').slice(0, 450),
      advisory: advisories.join(' · ').slice(0, 1000), cve: cves(advisories),
      addressed: addressed.join(' · ').slice(0, 400) }, issues };
  }
  if (mode === 'detail') return detail();

  async function scan(tab) {
    const root = list(), top = root?.scrollTop, wasFiltered = filtered();
    const unchanged = () => root && root === list() && navigation().tab === tab &&
      !signIn() && filtered() === wasFiltered;
    if (!unchanged()) return fail('The list changed. Refresh again.');
    const issues = new Set(), rows = new Map();
    const info = selected(), t0 = Date.now();
    if (wasFiltered) issues.add('Clear portal filters and search.');
    const go = y => root.scrollTo({ top: y, behavior: 'instant' });
    let stable = false, quiet = 0, unkeyed = [];
    try {
      if (top) { go(0); await delay(120); }
      for (let step = 0; step < 160 && Date.now() - t0 < 20000; step++) {
        if (!unchanged()) return fail('The list changed. Refresh again.');
        if (busy(root)) { await delay(180); quiet = 0; continue; }
        const page = buttons(root);
        const prior = rows.size;
        const seen = new Set(), anonymous = [];
        for (const button of page) {
          const id = rowId(button);
          const valid = tab === 'Drafts' ? /^[A-Z0-9_-]{2,80}$/.test(id) : reportID.test(id);
          const title = text(button, '.item-title').slice(0, 500);
          if (!valid && !title) { issues.add('Some rows were unreadable.'); continue; }
          const tags = all(button, '.item-tags .item-tag').filter(shown).map(el => clean(el.innerText));
          const amounts = unique(tags.filter(money));
          if (amounts.length > 1) issues.add('A row had multiple amounts.');
          const date = (id && id === info.id ? info.date : '') ||
            first(button, 'time.report-date, .item-id time[datetime]')?.getAttribute('datetime') || '';
          const lastComment = first(button, '.item-padded-content > svg.icon-reply') ? 'mine' : '';
          const row = { id: valid ? id : '', title, date, status: text(button, '.item-id > div:nth-child(2)').slice(0, 100),
            amount: amounts.length === 1 ? amounts[0] : '', cve: cves(tags), lastComment };
          if (!valid) { anonymous.push(row); continue; }
          if (seen.has(id)) issues.add('Repeated IDs were counted once.');
          seen.add(id);
          rows.set(id, row);
          if (rows.size >= 10000) break;
        }
        if (anonymous.length > unkeyed.length) unkeyed = anonymous;
        if (rows.size >= 10000) break;
        const left = root.scrollHeight - root.clientHeight - root.scrollTop;
        if (left <= 2) {
          if (rows.size === prior) quiet++;
          else quiet = 0;
          if (quiet >= 3) { stable = true; break; }
          await delay(190);
        } else {
          quiet = 0;
          const y = root.scrollTop;
          go(y + Math.max(1, Math.floor(root.clientHeight * .78)));
          await delay(100);
          if (Math.abs(root.scrollTop - y) < 1) break;
        }
      }
    } finally {
      if (unchanged() && top !== root.scrollTop) go(top);
    }
    if (!unchanged()) return fail('The list changed. Refresh again.');
    const { totals } = navigation();
    const total = totals[tab];
    const empty = rows.size === 0 && !unkeyed.length && all(root, 'p,h2,h3,span,div,[role=status]').some(el => {
      if (!shown(el) || el.closest('button.item') || el.childElementCount > 1) return false;
      const label = clean(el.innerText).match(/^(?:you (?:have no|don’t have any|don't have any)|no) (?:(open|closed) )?(drafts?|reports?)(?: yet| available)?[!.]?$/i);
      return label && (tab === 'Drafts') === /^draft/i.test(label[2]) && (!label[1] || label[1].toLowerCase() === tab.toLowerCase());
    });
    const result = [...rows.values(), ...unkeyed];
    if (!result.length && (wasFiltered || !stable || total > 0 || (total !== 0 && !empty))) {
      return { error: 'Could not confirm the ' + tab + ' list.', totals };
    }
    if (!stable) issues.add('The end of ' + tab + ' was not confirmed.');
    if (unkeyed.length) issues.add('Some rows lacked IDs.');
    if (total === undefined && !empty) issues.add('No independent count for ' + tab + '.');
    else if (total !== undefined && total !== result.length) issues.add(tab + ' differs from its label.');
    return { tab, totals, rows: result, issues: [...issues], empty, time: Date.now() };
  }
  if (mode === 'list') return scan(start.tab);

  // Popup windows are short-lived. This cache belongs only to this extension's
  // isolated world on this document. Never write it to the DOM or browser storage.
  const key = '__appleBBPortalV1';
  if (mode === 'clear') { delete window[key]; return { lists: [], details: [] }; }
  const cached = window[key];
  const fresh = cached && cached.controls === controls() && Date.now() - cached.time < 300000;
  if (cached?.running) {
    if (mode === 'overview' && cached.mode === 'overview') return cached.running;
    return fail('Wait for the current report to finish loading.');
  }
  const cache = fresh ? cached : { time: Date.now(), controls: controls(), lists: {}, details: {} };
  window[key] = cache;
  const output = note => ({ lists: Object.values(cache.lists), details: Object.values(cache.details), note });
  function rememberCard() {
    const card = detail();
    if (card.row) cache.details[card.row.id] = { ...card, time: Date.now() };
  }
  function unsafe() {
    return signIn() || filtered() || !!first(document, '[role=dialog], [contenteditable=true]') ||
      all(document, 'textarea.long-textarea').some(el => el.textLength > 0) ||
      all(document, 'input[type=file]').some(el => el.files?.length) ||
      !!first(document, '.attachment-list .attachment,.uploaded-file,.upload-progress');
  }
  function switcher(from, to) {
    const nav = navigation(), link = nav.links?.[to];
    const safe = a => a?.tagName === 'A' && a.getAttribute('href') === '#' &&
      !a.hasAttribute('target') && !a.hasAttribute('download') && !a.closest('form') &&
      a.closest('.items-column .items-controls .tabnav-items');
    if (nav.tab !== from || !['Open', 'Closed'].includes(to) || !safe(link) ||
        !safe(nav.links[from]) || unsafe()) return false;
    link.click();
    return true;
  }
  async function waitFor(tab, oldIds) {
    for (let n = 0; n < 24; n++) {
      await delay(125);
      if (signIn() || navigation().tab === 'Drafts') return false;
      const root = list();
      if (navigation().tab !== tab || !root || busy(root)) continue;
      const items = buttons(root);
      if (items.length && items.some(el => !oldIds.has(rowId(el)))) return true;
      if (!items.length && n >= 5 && first(root, 'p,h2,h3,[role=status],.empty')) return true;
    }
    return false;
  }
  async function openReport(id, tab) {
    if (!['Open', 'Closed'].includes(tab) || start.tab === 'Drafts' ||
        typeof id !== 'string' || !reportID.test(id)) return fail('Open a submitted report list first.');
    if (unsafe()) return fail('Finish any reply and clear portal filters before opening a report.');
    if (start.tab !== tab) {
      const old = new Set(buttons(list()).map(rowId));
      if (!switcher(start.tab, tab) || !await waitFor(tab, old)) return fail('Open ' + tab + ' in Apple and retry.');
    }
    const root = list();
    const safe = () => root && list() === root && !busy(root) && navigation().tab === tab && !unsafe();
    const locate = () => buttons(root).filter(button => rowId(button) === id);
    if (!safe()) return fail('The list changed. Refresh and retry.');
    // A recycled row might have moved out of the rendered viewport since the scan.
    const initialTop = root.scrollTop;
    if (!locate().length && root.scrollHeight > root.clientHeight && root.clientHeight > 0) {
      for (let i = 0; i < 60 && safe(); i++) {
        const top = i * Math.max(1, Math.floor(root.clientHeight * .8));
        root.scrollTo({ top, behavior: 'instant' });
        await delay(100);
        if (locate().length || root.scrollTop + root.clientHeight >= root.scrollHeight - 2) break;
      }
    }
    const matches = locate();
    const button = matches[0];
    if (!safe() || matches.length !== 1 || !button.matches('button.item') || button.disabled ||
        button.form || button.closest('form') || button.hasAttribute('form') ||
        button.hasAttribute('formaction') || button.closest('.item-description, .entry, .item-detail-container')) {
      if (safe() && root.scrollTop !== initialTop) root.scrollTo({ top: initialTop, behavior: 'instant' });
      return fail('Report unavailable. Refresh the list.');
    }
    if (!button.matches('.current')) button.click();
    // The highlighted row changes before the detail panel. Wait for both IDs
    // and stable metadata. A date is usable even when there are no reward cards.
    let previous = '', same = 0;
    for (let i = 0; i < 35; i++) {
      await delay(140);
      if (signIn() || navigation().tab !== tab) return fail('The selected list changed.');
      const current = first(list(), 'button.item.current');
      if (!current || rowId(current) !== id || selected().id !== id) {
        same = 0;
        continue;
      }
      const result = detail();
      if (result.row?.id !== id) { same = 0; continue; }
      const fingerprint = JSON.stringify(result.row);
      same = fingerprint === previous ? same + 1 : 0;
      previous = fingerprint;
      const hasValues = result.row.bounty || result.row.amount || result.row.advisory || result.row.addressed;
      if (same >= 2 && ((result.row.date && (hasValues || i >= 6)) || i >= 15)) {
        const entry = { ...result, time: Date.now() };
        cache.details[id] = entry;
        return entry;
      }
    }
    return fail('Details could not be verified. Reopen the report to retry.');
  }
  async function collect() {
    if (start.tab === 'Drafts') return output('Open a submitted report list. Drafts are excluded.');
    const home = start.tab, other = home === 'Open' ? 'Closed' : 'Open';
    const firstButton = buttons(list())[0];
    const canRestore = !firstButton || firstButton.matches('.current');
    const originalTop = list().scrollTop;
    if (filtered()) return output('Clear the portal search and filters, then refresh.');
    rememberCard();
    const local = await scan(home);
    if (local.error) return output(local.error);
    cache.lists[home] = local;
    rememberCard();
    if (!refresh && cache.lists[other]) return output('');
    const now = buttons(list())[0];
    if (unsafe() || !canRestore || (!!now !== !!firstButton) ||
        (now && (!now.matches('.current') || rowId(now) !== rowId(firstButton)))) {
      return output('Open ' + other + ' in the portal, then click the extension again.');
    }
    const originalIds = new Set(local.rows.map(r => r.id));
    if (!switcher(home, other)) return output('Open ' + other + ' in the portal, then click the extension again.');
    let note = '';
    try {
      if (await waitFor(other, originalIds)) {
        const next = await scan(other);
        if (!next.error && !next.rows.some(r => r.id && originalIds.has(r.id))) {
          cache.lists[other] = next;
        } else note = next.error || 'The two lists overlap. Refresh again.';
      } else note = 'Could not verify ' + other + '. Refresh again.';
    } finally {
      const away = list();
      const ids = new Set(buttons(away).map(rowId));
      if (switcher(other, home)) {
        if (await waitFor(home, ids)) list().scrollTo({ top: originalTop, behavior: 'instant' });
      } else note = 'Return to ' + home + ' in the portal.';
    }
    return output(note);
  }
  cache.mode = mode;
  cache.running = mode === 'report' ? openReport(requestedId, requestedTab) : collect();
  try { return await cache.running; }
  finally { delete cache.running; }
}
