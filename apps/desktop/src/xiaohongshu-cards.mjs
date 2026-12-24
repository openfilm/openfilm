import { randomUUID } from 'node:crypto';

const choices = new WeakMap();
const changed = { status: 'changed' };
const unverified = { status: 'unverified' };

// Serialized into an isolated world. No clicks, private requests, or application
// state. The only identifier we take from a visible card is its NoteTarget ID.
async function cardPage(action, expected) {
  if (window !== window.top || location.origin !== 'https://creator.xiaohongshu.com' ||
      location.hash || !/^\/new\/note-manager\/?$/.test(location.pathname)) return null;
  const all = (selector, root = document) => [...root.querySelectorAll(selector)];
  const one = (selector, root) => {
    const nodes = root ? all(selector, root) : [];
    return nodes.length === 1 ? nodes[0] : null;
  };
  const visible = el => !!el?.isConnected && !el.closest('[inert],[hidden],[aria-hidden=true],nav,aside,[contenteditable]') &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  function exposed(el, exact = false) {
    if (!visible(el)) return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight) return false;
    if (exact && (el.childElementCount || el.scrollWidth > el.clientWidth + 1)) return false;
    return [r.left + r.width / 2, ...(exact ? [r.left + 1, r.right - 1] : [])]
      .every(x => el.contains(document.elementFromPoint(x, r.top + r.height / 2)));
  }
  const rows = all('.notes-container .d-tabs-pane > .content > div.note-card').filter(visible);
  if (!rows.length) return null; // The older link-based layout has its own reader.
  if (all('[role=dialog],[aria-modal=true],.d-modal,[id*=captcha]').some(visible)) return [];
  function identity(row) {
    const data = row.getAttribute('data-impression');
    if (!data || data.length > 4096) return;
    try {
      const target = JSON.parse(data)?.noteTarget;
      const id = target?.value?.noteId;
      if (target?.type === 'NoteTarget' && typeof id === 'string' && /^[0-9a-f]{24}$/.test(id)) return id;
    } catch { /* An unrecognized card must not supply an ID. */ }
  }
  const seen = new Set(), items = [];
  for (const [index, row] of rows.entries()) {
    const body = one(':scope > .note-card__body', row);
    const group = one(':scope > .note-card__row--header > .note-card__title-group', body);
    const heading = one(':scope > span.note-card__title', group);
    const time = one(':scope > .note-card__row--time > span.note-card__time', body);
    if (!exposed(heading) || heading.childElementCount || !exposed(time, true)) continue;
    const postId = identity(row);
    if (!postId || row.querySelector('.note-card')) continue;
    if (seen.has(postId)) return [];
    seen.add(postId);
    const title = heading.innerText.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
    const date = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01]) ([01]\d|2[0-3]):([0-5]\d)$/.exec(time.innerText.trim());
    if (!title || title.length > 240 || !date) continue;
    const publishedAt = date[1] + '年' + date[2] + '月' + date[3] + '日 ' + date[4] + ':' + date[5];
    const tags = all('.note-card__tag', body);
    if (tags.some(tag => !exposed(tag) || !/^(审核中|已发布|置顶)$/.test(tag.innerText.trim()))) continue;
    const pending = tags.some(tag => tag.innerText.trim() === '审核中');
    items.push({ index, postId, title, publishedAt, pending });
    if (items.length > 50) return [];
  }
  if (action === 'list') return items;
  const item = items.find(v => v.postId === expected.postId);
  if (!item || item.index !== expected.index || item.title !== expected.title ||
      item.publishedAt !== expected.publishedAt || item.pending !== expected.pending) return null;
  const row = rows[item.index];
  if (action === 'bind') return row;
  if (action !== 'counts' || this !== row || item.pending) return null;

  // In the icon-only layout, match the exact vector we verified on the site.
  // Never depend on column order. New icons or abbreviated counts stay unknown.
  const icons = new Map([
    ['6dea39a3066198df3f32bf28c5ba1fd21cd4ef3cfed9639aa1a9cdf2784d1609', 'views'],
    ['c314fd37ee2273dfdd07cdf2a1c1c94175ed02077e913408a45510d5d9a8e02e', 'comments'],
    ['458830fd364727b85b69ec3b6f407f0e4bc40e6083bb22b18e06d4a28e965a54', 'likes'],
    ['6d1a511b8ff35cc2ef6432557f6168784d201ef544aefb5b3685441bf3fcff8d', 'saves'],
    ['2c6b226ac8247f2ffa2b60665f6b23d10494e40e6eba0ee6947928dbfb0102a0', 'shares'],
  ]);
  const labels = new Map([['观看', 'views'], ['评论', 'comments'], ['点赞', 'likes'], ['收藏', 'saves'], ['分享', 'shares']]);
  const stats = one(':scope > .note-card__body > .note-card__row--stats', row);
  if (!visible(stats)) return null;
  const cells = all(':scope > div.note-card__stat', stats);
  if (!cells.length || cells.length > 12) return null;
  const entries = await Promise.all(cells.map(async cell => {
    const icon = one(':scope > svg[viewBox="0 0 16 16"]', cell);
    const value = one(':scope > span', cell);
    if (!exposed(icon) || !exposed(value, true) || cell.childElementCount !== 2 ||
        cell.closest('a,button,form,[role=button],[role=link]')) return;
    const d = one(':scope > path', icon)?.getAttribute('d');
    if (!d || d.length > 4096) return;
    const label = one(':scope > title', icon)?.textContent.trim();
    if (icon.querySelector('title') && !labels.has(label)) return;
    const raw = value.innerText.trim();
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(d));
    const key = icons.get(Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join(''));
    if (key && label && labels.get(label) !== key) return;
    return { key: key ?? labels.get(label), raw };
  }));
  if (!row.isConnected || identity(row) !== item.postId || !row.contains(stats)) return null;
  const keys = new Set(), values = {};
  for (const entry of entries) {
    if (!entry?.key) continue;
    if (keys.has(entry.key)) return null;
    keys.add(entry.key);
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(entry.raw)) continue;
    const count = Number(entry.raw.replaceAll(',', ''));
    if (Number.isSafeInteger(count)) values[entry.key] = count;
  }
  return values;
}

export async function listCards(page, frame) {
  choices.delete(page);
  if (!frame) return null;
  const rows = await frame.invoke(cardPage, 'list');
  if (!rows) return null;
  if (!rows.length) return unverified;
  const handles = new Map(), cards = [];
  for (const item of rows) {
    const bound = await frame.bind(cardPage, 'bind', item);
    if (!bound?.loader) return unverified;
    const key = randomUUID();
    handles.set(key, { item, loader: bound.loader, nodeId: bound.nodeId });
    cards.push({ key, title: item.title, publishedAt: item.publishedAt, pending: item.pending });
  }
  choices.set(page, handles);
  return { status: 'listed', posts: [], cards };
}

export async function readCard({ page, cardKey, postId }, frame) {
  if (!frame) return cardKey ? changed : null;
  const handle = cardKey && choices.get(page)?.get(cardKey);
  if (cardKey && (!handle || handle.item.pending)) return changed;
  const rows = handle ? [handle.item] : await frame.invoke(cardPage, 'list');
  if (!rows) return null;
  const item = handle?.item ?? rows.find(row => row.postId === postId);
  if (!item) return unverified;
  if (item.pending) return { status: 'unverified', pending: true };
  const bound = await frame.bind(cardPage, 'bind', item);
  if (!bound?.loader || (handle && (bound.loader !== handle.loader || bound.nodeId !== handle.nodeId))) return changed;
  const values = await bound.invoke(cardPage, 'counts', item);
  if (!values || !Object.keys(values).length) return unverified;
  return { status: 'read', ...(cardKey ? { cardKey } : {}), postId: item.postId, values, observedAt: Date.now() };
}
