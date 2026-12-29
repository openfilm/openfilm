// Used for both picker and preview. Only a visible post link under an allowed
// management route establishes identity. Do not read a single count on list.
export function reportPage(site, postIdOf, expected) {
  const unknown = { status: 'unverified' }, ambiguous = { status: 'ambiguous' };
  const all = (selector, parent = document) => [...parent.querySelectorAll(selector)];
  const shown = el => el?.isConnected && !el.closest('aside,nav,[hidden],[inert],[aria-hidden=true],[contenteditable]') &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  function exposed(el, exact = false) {
    if (!shown(el)) return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight) return false;
    if (exact && el.scrollWidth > el.clientWidth + 1) return false;
    const center = r.top + r.height / 2;
    return [r.left + r.width / 2, ...(exact ? [r.left + 1, r.right - 1] : [])]
      .every(x => el.contains(document.elementFromPoint(x, center)));
  }
  if (window !== window.top || all('[role=dialog],[aria-modal=true],[id*=captcha i],input[type=password]').some(shown)) return unknown;
  if (site.gate && all(site.gate).some(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) return unknown;
  const found = new Map();
  for (const row of all(site.rows)) {
    if (!shown(row) || row.querySelector(site.rows) || row.closest('[aria-busy=true]')) continue;
    const links = all('a[href]', row).filter(a => exposed(a) && !a.closest('blockquote, [role=comment]'));
    const ids = new Set(links.map(a => postIdOf(site.platform, a.href)).filter(Boolean));
    if (!ids.size) continue;
    if (ids.size !== 1) return ambiguous;
    const [id] = ids;
    if (expected !== undefined && id !== expected) continue;
    const statuses = all('.status,.post-status,.visibility,[data-testid=status],[role=status],.video-visibility', row);
    if (statuses.some(el => shown(el) && /草稿|审核|定时|未发布|已删除|私密|draft|(?:in|under) review|pending|scheduled|deleted|unpublished/i.test(el.innerText))) continue;
    const headings = all(site.heading, row).filter(el => exposed(el));
    const captions = headings.length ? headings : links.filter(a =>
      postIdOf(site.platform, a.href) === id && !a.querySelector('time,svg,img') && a.innerText.trim());
    const titles = new Set(captions.map(el => el.innerText.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()));
    if (titles.size !== 1) continue;
    const [title] = titles;
    if (!title || /^(?:view|edit|open|analytics|查看|编辑|数据分析)$/i.test(title)) continue;
    if (found.has(id) || found.size >= 50) return ambiguous;
    found.set(id, { title: title.slice(0, 240), row });
  }
  if (expected === undefined) {
    return found.size ? { status: 'listed', posts: [...found].map(([postId, { title }]) => ({ postId, title })) } : unknown;
  }
  const target = found.get(expected);
  if (!target) return unknown;
  const names = Object.entries(site.metricNames).map(([key, pattern]) => [key, new RegExp('^(?:' + pattern + ')$', 'i')]);
  const keyOf = text => {
    if (typeof text !== 'string') return;
    // On post-level dashboards, a generic view can mean an impression.
    if (['x', 'threads', 'linkedin', 'pinterest'].includes(site.platform) &&
        /^(?:views?|浏览(?:量|次数|数)?)$/i.test(text.trim())) return;
    return names.find(([, re]) => re.test(text.trim()))?.[0];
  };
  const seen = new Set(), values = {};
  // No guesses by position or icon. Only parse a whole visible number and
  // its explicit label, within the selected row. Column headers are resolved
  // only for unambiguous tables (one unmerged heading and one data row).
  const cells = all('td,[role=cell],[role=gridcell],.metric,.stat-item,.metric-item,[data-testid=metric],.tablecell-video,' +
    '[aria-label],[title],dl > div', target.row);
  for (const cell of cells) {
    if (!(cell instanceof HTMLElement) || !exposed(cell) || cell.closest('blockquote,[role=comment]') ||
        cell.closest(site.heading) || cell.matches('a[href]') && !/\/analytics\/?(?:[?#]|$)/.test(cell.href)) continue;
    let number = cell;
    const labels = all(':scope > .label,:scope > .metric-label,:scope > dt', cell);
    const numbers = all(':scope > .value,:scope > .metric-value,:scope > dd', cell);
    const keys = new Set();
    // e.g. “12 likes”. The accessible label can identify the metric, but
    // never supplies a hidden or more precise count than the visible text.
    for (const label of [cell.getAttribute('title'), cell.getAttribute('aria-label')]) {
      if (!label || label.length > 80) continue;
      const direct = keyOf(label);
      if (direct) keys.add(direct);
      const prefix = /^([0-9,]+)\s+([^0-9]+)$/.exec(label.trim());
      const suffix = /^([^0-9]+?)(?:[:：]\s*|\s+)([0-9,]+)$/.exec(label.trim());
      const type = keyOf(prefix?.[2] ?? suffix?.[1]);
      if (type && (prefix?.[1] ?? suffix[2]) === cell.innerText?.trim()) keys.add(type);
    }
    if (labels.length || numbers.length) {
      if (labels.length !== 1 || numbers.length !== 1 || !exposed(labels[0], true)) continue;
      const key = keyOf(labels[0].innerText);
      if (!key) continue;
      keys.add(key);
      number = numbers[0];
    }
    if (cell.tagName === 'TD' && cell.parentElement === target.row && cell.colSpan === 1 && cell.rowSpan === 1) {
      const table = cell.closest('table');
      const head = table?.tHead?.rows;
      if (head?.length === 1 && head[0].cells.length === target.row.cells.length &&
          [...head[0].cells, ...target.row.cells].every(c => c.colSpan === 1 && c.rowSpan === 1)) {
        const label = head[0].cells[cell.cellIndex];
        const key = label.tagName === 'TH' && exposed(label, true) && keyOf(label.innerText);
        if (key) keys.add(key);
      }
    }
    if (!keys.size || !exposed(number, true)) continue;
    const [key] = keys;
    if (keys.size > 1 || seen.has(key)) return ambiguous;
    seen.add(key);
    const raw = number.innerText.trim();
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw)) continue;
    const count = Number(raw.replaceAll(',', ''));
    if (Number.isSafeInteger(count)) values[key] = count;
  }
  return Object.keys(values).length ? { status: 'ok', postId: expected, values } : unknown;
}
