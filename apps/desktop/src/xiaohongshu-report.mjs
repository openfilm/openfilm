// Serialized into a top-level isolated world. The list operation never reads
// counts. Only the confirmed note's own labelled cells can supply a reading.
export function notePage(expected) {
  const unknown = { status: 'unverified' };
  const ambiguous = { status: 'ambiguous' };
  const listing = expected === undefined;
  if (!listing && (typeof expected !== 'string' || !/^[a-f0-9]{24}$/.test(expected))) return unknown;
  if (window !== window.top || location.origin !== 'https://creator.xiaohongshu.com' ||
      location.hash || !/^\/new\/note-manager\/?$/.test(location.pathname)) return unknown;
  const all = (q, el = document) => [...el.querySelectorAll(q)];
  const one = (q, el) => {
    const matches = all(q, el);
    return matches.length === 1 ? matches[0] : null;
  };
  const visible = el => !!el?.isConnected && !el.closest('[hidden],[inert],[aria-hidden=true],aside,nav,[contenteditable]') &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  function exposed(el, exact = false) {
    if (!visible(el)) return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight) return false;
    const y = r.top + r.height / 2;
    if (exact && (el.children.length || el.scrollWidth > el.clientWidth + 1)) return false;
    return [r.left + r.width / 2, ...(exact ? [r.left + 1, r.right - 1] : [])]
      .every(x => el.contains(document.elementFromPoint(x, y)));
  }
  if (all('[role=dialog],[aria-modal=true],.d-modal,[id*=captcha]').some(visible)) return unknown;
  const list = one('.note-list');
  if (!visible(list)) return unknown;
  const rows = all('.note-item', list);
  if (!rows.length) {
    const empty = one(':scope > .empty:only-child', list);
    return listing && exposed(empty) && /^(?:暂无笔记|还没有笔记)$/.test(empty.innerText.trim()) &&
      list.innerText.trim() === empty.innerText.trim() ? { status: 'listed', posts: [] } : unknown;
  }
  const idOf = a => /^https:\/\/(?:www\.)?xiaohongshu\.com\/(?:explore|discovery\/item)\/([a-f0-9]{24})\/?(?:[?#].*)?$/.exec(a.href)?.[1];
  const found = new Map();
  for (const row of rows) {
    if (!visible(row) || row.querySelector('.note-item')) continue;
    const title = one('.note-title', row);
    const links = all('a[href]', row).filter(a => idOf(a) && exposed(a));
    if (!links.length || !exposed(title) || title.children.length) continue;
    const ids = new Set(links.map(idOf));
    if (ids.size !== 1) return ambiguous;
    const [id] = ids;
    if (found.has(id)) return ambiguous;
    if (all('.status,.note-status', row).some(el => visible(el) && /审核|未通过|草稿|定时|已删除/.test(el.innerText))) continue;
    const text = title.innerText.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
    if (text && text.length <= 240) found.set(id, { title: text, row });
  }
  if (!found.size || found.size > 50) return unknown;
  if (listing) return { status: 'listed', posts: Array.from(found, ([postId, { title }]) => ({ postId, title })) };
  const match = found.get(expected);
  if (!match) return unknown;
  const group = one('.metrics', match.row);
  if (!visible(group)) return unknown;
  function metricKey(label) {
    if (/^(?:观看|浏览|播放)(?:次数|数|量)?$/.test(label)) return 'views'; // Exclude impressions and rates.
    if (/^点赞[数量]?$/.test(label)) return 'likes';
    if (/^评论[数量]?$/.test(label)) return 'comments';
    if (/^分享[数量]?$/.test(label)) return 'shares';
    if (/^收藏[数量]?$/.test(label)) return 'saves';
  }
  const seen = new Set(), values = {};
  for (const cell of all(':scope > .metric', group)) {
    const label = one(':scope > .label', cell);
    const value = one(':scope > .value', cell);
    if (!exposed(label, true) || !exposed(value, true)) continue;
    const key = metricKey(label.innerText.trim());
    if (!key) continue;
    if (seen.has(key)) return ambiguous;
    seen.add(key);
    const raw = value.innerText.trim();
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw)) continue;
    const count = Number(raw.replaceAll(',', ''));
    if (Number.isSafeInteger(count)) values[key] = count;
  }
  return Object.keys(values).length ? { status: 'ok', postId: expected, values } : unknown;
}
