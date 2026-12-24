import { randomUUID } from 'node:crypto';

// The management page renders each work as buttons, with no permalink in the
// card. A choice is valid only in the original document and on the original row.
const choices = new WeakMap();
const changed = { status: 'changed' };
const unverified = { status: 'unverified' };

/** Serialized into the main document's isolated world. Only the read phase
 * collects counts, after a separate confirmation and resolution of the work ID. */
function cardPage(action, expected) {
  if (window !== window.top || location.origin !== 'https://creator.douyin.com' ||
      !/^\/creator-micro\/content\/manage\/?$/.test(location.pathname)) return null;
  const row = '[class*="creator-work-card-"][class*="video-card-"]';
  const all = (selector, root = document) => [...root.querySelectorAll(selector)];
  const one = (selector, root = document) => {
    const items = root ? all(selector, root) : [];
    return items.length === 1 ? items[0] : null;
  };
  function visible(el) {
    return !!el?.isConnected && !el.closest('aside,nav,[hidden],[inert],[aria-hidden=true],[role=dialog],[contenteditable]') &&
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  }
  function exposed(el, entire = false) {
    if (!visible(el)) return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) return false;
    const center = r.top + r.height / 2;
    return [r.left + r.width / 2, ...(entire ? [r.left + 1, r.right - 1] : [])]
      .every(x => el.contains(document.elementFromPoint(x, center)));
  }
  const list = one('[class*="manage-v2-card-"] [class*="manage-v2-list-"] [class*="list-scroll-"]');
  const body = one('[class*="content-body-"]', list);
  if (!body) return null;
  const rows = all(':scope > ' + row, body);
  if (!rows.length) return null;
  if (all('[role="dialog"]:not(.shepherd-element),.semi-modal,[aria-modal=true],[id*=captcha]').some(e =>
    e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width)) return [];
  function describe(el) {
    const heading = one('[class*="creator-work-card__heading-"]', el);
    const title = one('button[type=button][class*="creator-work-card__title-"]', heading);
    const publish = one('[class*="creator-work-card__publish-"]', el);
    const time = one(':scope > span', publish);
    if (!exposed(title) || !exposed(time) || title.children.length || el.querySelector('a[href*="/video/"]')) return null;
    const label = title.innerText.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
    const publishedAt = time.innerText.trim();
    if (!label || label.length > 240 || !/^\d{4}年\d{1,2}月\d{1,2}日 \d{2}:\d{2}$/.test(publishedAt)) return null;
    const pending = all('button[data-content-tag]', publish).some(tag => exposed(tag) && tag.innerText.trim() === '审核中');
    if (!pending && el.dataset.disabled === 'true') return null;
    return { title: label, publishedAt, pending };
  }
  if (action === 'list') {
    const entries = [];
    for (const [index, el] of rows.entries()) {
      const item = describe(el);
      if (item) entries.push({ index, ...item });
      if (entries.length > 50) return [];
    }
    return entries;
  }
  const el = rows[expected.index];
  const current = el && describe(el);
  if (!current || current.title !== expected.title || current.publishedAt !== expected.publishedAt ||
      current.pending !== expected.pending) return null;
  if (action === 'bind') return el;
  if (el !== this || current.pending) return null;

  const group = one('[class*="creator-work-card__metrics-"]', el);
  const container = one('[class*="metric-container-"]', group);
  if (!container) return null;
  const items = all(':scope > [class*="metric-item-container-"] > [class^="metric-item-"]', container);
  const keys = new Map([['播放', 'views'], ['点赞', 'likes'], ['评论', 'comments'], ['分享', 'shares'], ['收藏', 'saves']]);
  const metrics = new Map();
  for (const item of items) {
    const label = one(':scope > [class*="metric-label-"]', item);
    const value = one(':scope > [class*="metric-value-"]', item);
    if (!exposed(label) || !exposed(value, true) || value.children.length || value.tagName !== 'DIV' ||
        value.closest('a,button,form,[role=button],[role=link]')) continue;
    const name = label.innerText.trim();
    const key = keys.get(name);
    if (!key || (label.title && label.title !== name)) continue;
    if (metrics.has(key)) return null;
    metrics.set(key, value);
  }
  const plays = metrics.get('views');
  if (!plays || !plays.parentElement.matches('[class*="metric-item-hoverable-"]')) return null;
  if (action === 'identify') {
    // Only the selected work's read-only analytics tile. The dedicated browser
    // denies the new window. No share menu, clipboard or account control is used.
    plays.click();
    return true;
  }
  if (action !== 'counts') return null;
  const values = {};
  for (const [key, value] of metrics) {
    const text = value.innerText.trim();
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text) || value.scrollWidth > value.clientWidth + 1) continue;
    const count = Number(text.replaceAll(',', ''));
    if (Number.isSafeInteger(count)) values[key] = count;
  }
  return values;
}

export async function listCards(page, frame) {
  choices.delete(page);
  if (!frame) return null;
  const visible = await frame.invoke(cardPage, 'list');
  if (!visible?.length) return null;
  const handles = new Map(), cards = [];
  for (const item of visible) {
    const bound = await frame.bind(cardPage, 'bind', item);
    if (!bound?.loader) return unverified;
    const key = randomUUID();
    handles.set(key, { item, loader: bound.loader, nodeId: bound.nodeId });
    cards.push({ key, title: item.title, publishedAt: item.publishedAt, pending: item.pending });
  }
  choices.set(page, handles);
  return { status: 'listed', posts: [], cards };
}

// Listen only during the synchronous click. A missing, additional or unrelated
// destination cannot supply an ID. Never navigate there or retain its parameters.
async function identify(debug, command, bound, item) {
  await command('Page.enable', {});
  const opened = [];
  const listener = (_event, name, params) => {
    if (name !== 'Page.windowOpen') return;
    const match = /^https:\/\/creator\.douyin\.com\/creator-micro\/work-management\/work-detail\/(\d{15,20})\/?(?:\?|$)/.exec(params.url);
    opened.push(match?.[1]);
  };
  debug.on('message', listener);
  try {
    const clicked = await bound.invoke(cardPage, 'identify', item);
    return clicked && opened.length === 1 ? opened[0] : null;
  } finally { debug.removeListener('message', listener); }
}

export async function readCard({ page, cardKey, postId }, frame, command) {
  if (!frame) return cardKey ? changed : null;
  const handle = cardKey && choices.get(page)?.get(cardKey);
  if (cardKey && (!handle || handle.item.pending)) return changed;
  // A pasted ID / linked export has no temporary selection. Require one visible
  // card and verify its actual ID before reading. Never try every work in turn.
  const rows = handle ? [handle.item] : await frame.invoke(cardPage, 'list');
  if (!rows?.length) return null;
  if (rows.length !== 1 || rows[0].pending) return unverified;
  const item = rows[0];
  const bound = await frame.bind(cardPage, 'bind', item);
  if (!bound?.loader || (handle && (handle.loader !== bound.loader || handle.nodeId !== bound.nodeId))) return changed;
  const id = await identify(page.debugger, command, bound, item);
  if (!id || (postId !== undefined && postId !== id)) return unverified;
  const values = await bound.invoke(cardPage, 'counts', item);
  if (!values || !Object.keys(values).length) return unverified;
  return { status: 'read', ...(cardKey ? { cardKey } : {}), postId: id, values, observedAt: Date.now() };
}
