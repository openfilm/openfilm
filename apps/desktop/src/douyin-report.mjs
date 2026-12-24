/** Each function is serialized separately into a fresh isolated world. Keep IDs as
 * strings: distinct Douyin works can round to the same JavaScript number. */
export function listPage() {
  const unknown = { status: 'unverified' };
  const url = new URL(location.href);
  if (url.origin !== 'https://creator.douyin.com' || url.username || url.password ||
      !/^\/creator-micro\/content\/manage\/?$/.test(url.pathname)) return unknown;
  const rows = '[class*="video-card-content"],.video-card,.video-item,article,tr,[role="row"],[role="listitem"]';
  const title = '[class*="info-title-text"],.video-title,.work-title';
  const visible = el => !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  function exposed(el) {
    if (!visible(el)) return false;
    return [...el.getClientRects()].some(rect => {
      if (!rect.width || !rect.height || rect.top < 0 || rect.bottom > innerHeight) return false;
      let x = rect.left + rect.width / 2, y = rect.top + rect.height / 2, node = el;
      for (let view = window; ; view = view.parent) {
        if (!node.contains(view.document.elementFromPoint(x, y))) return false;
        if (view === view.top) return true;
        node = view.frameElement;
        if (!node || !visible(node)) return false;
        const bounds = node.getBoundingClientRect();
        x += bounds.left + node.clientLeft;
        y += bounds.top + node.clientTop;
      }
    });
  }
  function titleText(el) {
    // innerText alone includes transparent and aria-hidden descendants.
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let text = '';
    for (let part = walker.nextNode(); part; part = walker.nextNode()) {
      const owner = part.parentElement;
      if (!visible(owner) || owner.closest('button,input,svg,script,style')) continue;
      const range = document.createRange();
      range.selectNodeContents(part);
      if ([...range.getClientRects()].some(rect => rect.width && rect.height)) text += part.nodeValue;
    }
    return text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
  }
  // A cover may contain the duration. It can identify a work, never supply its title.
  const candidates = new Map();
  for (const link of document.links) {
    const id = /^https:\/\/(?:www\.)?douyin\.com\/video\/(\d{15,20})\/?(?:[?#].*)?$/.exec(link.href)?.[1];
    if (!id || !visible(link) || !link.getClientRects().length) continue;
    const row = link.closest(rows);
    if (!row || row.closest('aside,nav,[role="dialog"],[contenteditable]')) continue;
    if (!candidates.has(row)) candidates.set(row, { ids: new Set(), links: [] });
    const item = candidates.get(row);
    item.ids.add(id);
    if (exposed(link)) item.links.push(link);
  }
  const posts = [];
  const seen = new Set();
  for (const [row, { ids, links }] of candidates) {
    if (ids.size !== 1 || !links.length) continue;
    const [postId] = ids;
    if (seen.has(postId)) return unknown;
    seen.add(postId);
    const labels = [...row.querySelectorAll(title)].filter(el => el.closest(rows) === row);
    const sources = labels.length ? labels : links.filter(link =>
      !link.closest('[class*="cover"],[class*="action"],[role="button"]') &&
      !link.querySelector('img,svg,button,input,[class*="stat"],[class*="metric"]'));
    const titles = new Set();
    for (const el of sources) {
      if (!exposed(el)) continue;
      const text = titleText(el);
      if (text && text.length <= 240 && !/^(?:\d{1,2}:)?\d{1,2}:\d{2}$/.test(text)) titles.add(text);
    }
    if (titles.size === 1) posts.push({ postId, title: [...titles][0] });
    if (posts.length > 50) return unknown;
  }
  if (!posts.length) {
    // The same footer also appears after a non-empty list. A loading page, an
    // unknown row shape or a footer below any card cannot establish zero works.
    const lists = document.querySelectorAll(
      '[class*="manage-v2-card-"] [class*="manage-v2-list-"] [class*="list-scroll-"]');
    if (candidates.size || lists.length !== 1) return unknown;
    const marker = lists[0].querySelector(
      ':scope > [class*="load-more-"]:only-child > [class*="loading-text-"]:only-child, ' +
      ':scope > div:only-child > [class*="content-body-"]:empty:first-child + ' +
      '[class*="load-more-"]:last-child > [class*="loading-text-"]:only-child');
    if (!marker || marker.closest('aside,nav,[role="dialog"],[contenteditable]') || !exposed(marker) ||
        marker.innerText.trim() !== '没有更多作品' || lists[0].innerText.trim() !== marker.innerText.trim()) return unknown;
  }
  return { status: 'listed', posts };
}

/** Read cumulative counts for the one work the person chose. The link, the
 * metric label and the exact number all have to be present in the same row. */
export function reportPage(expectedPostId) {
  if (typeof expectedPostId !== 'string' || !/^\d{15,20}$/.test(expectedPostId)) return { status: 'invalid' };
  const unknown = { status: 'unverified' };
  const ambiguous = { status: 'ambiguous' };
  const url = new URL(location.href);
  if (url.origin !== 'https://creator.douyin.com' || url.username || url.password ||
      !/^\/creator-micro\/content\/manage\/?$/.test(url.pathname)) return unknown;
  const rows = '[class*="video-card-content"],.video-card,.video-item,article,tr,[role="row"],[role="listitem"]';
  const visible = el => !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  function exposed(el, rect, text = false) {
    if (!rect.width || !rect.height || rect.top < 0 || rect.bottom > innerHeight ||
        rect.left < 0 || rect.right > innerWidth) return false;
    const edge = Math.min(0.25, 2 / rect.width);
    return (text ? [edge, 0.5, 1 - edge] : [0.5]).every(part => {
      let x = rect.left + rect.width * part, y = rect.top + rect.height / 2, node = el;
      for (let view = window; ; view = view.parent) {
        if (!node.contains(view.document.elementFromPoint(x, y))) return false;
        if (view === view.top) return true;
        node = view.frameElement;
        if (!node || !visible(node)) return false;
        const bounds = node.getBoundingClientRect();
        x += bounds.left + node.clientLeft;
        y += bounds.top + node.clientTop;
      }
    });
  }
  const identities = new Map();
  const selected = new Set();
  for (const link of document.links) {
    const id = /^https:\/\/(?:www\.)?douyin\.com\/video\/(\d{15,20})\/?(?:[?#].*)?$/.exec(link.href)?.[1];
    if (!id || !visible(link) || !link.getClientRects().length) continue;
    const row = link.closest(rows);
    if (!row || row.closest('aside,nav,[role="dialog"],[contenteditable]')) continue;
    if (!identities.has(row)) identities.set(row, new Set());
    identities.get(row).add(id);
    if (id === expectedPostId && [...link.getClientRects()].some(rect => exposed(link, rect))) selected.add(row);
  }
  if (!selected.size) return unknown;
  const [row] = selected;
  if (selected.size !== 1 || identities.get(row).size !== 1) return ambiguous;

  function metric(label) {
    const name = label.trim().replace(/^累计/, '').replace(/(?:次数|量|数)$/, '');
    if (name === '播放') return 'views';
    if (name === '点赞' || name === '赞' || name === '获赞') return 'likes';
    if (name === '评论') return 'comments';
    if (name === '转发' || name === '分享') return 'shares';
    if (name === '收藏') return 'saves';
  }
  const values = {};
  let conflict = false;
  function count(key, text) {
    if (!key || !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return;
    const number = Number(text.replaceAll(',', ''));
    if (!Number.isSafeInteger(number)) return;
    if (key in values && values[key] !== number) conflict = true;
    values[key] = number;
  }
  const icons = 'svg,i,img,[role="img"]';
  function iconStat(el, text) {
    if (el === row || !/^\d[\d,]*$/.test(text) || el.children.length > 2 ||
        el.querySelectorAll(icons).length !== 1 || el.querySelector('a,button,input')) return;
    const icon = [...el.children].find(child => child.matches(icons));
    if (!icon || !visible(icon) || !exposed(icon, icon.getBoundingClientRect())) return;
    // Only explicit names attached to the visible icon. Never trust a tooltip's
    // number or assume that the n-th SVG means "likes".
    const labels = [icon.getAttribute('aria-label'), icon.getAttribute('title'), icon.getAttribute('alt')];
    if (icon.matches('svg')) labels.push(icon.querySelector(':scope > title')?.textContent);
    const keys = new Set(labels.filter(label => label?.trim()).map(metric));
    if (keys.size > 1) conflict = true;
    else if (keys.size === 1) count([...keys][0], text);
  }

  const ignored = 'a,button,input,textarea,select,[contenteditable],h1,h2,h3,h4,h5,h6,.title,.video-title,.work-title,' +
    '[class*="info-title"],[class*="info-desc"],[class*="video-card-cover"],.description,aside,nav,[role="dialog"]';
  function words(el, scan = false) {
    if (!(el instanceof HTMLElement) || !visible(el) || el.matches(ignored) || (el !== row && el.matches(rows))) return '';
    const parts = [];
    for (const child of el.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.matches(icons)) continue;
        const part = words(child, scan);
        if (part) parts.push(part);
      } else if (child.nodeType === Node.TEXT_NODE && child.nodeValue.trim()) {
        const range = document.createRange();
        range.selectNodeContents(child);
        const rects = [...range.getClientRects()].filter(rect => rect.width && rect.height);
        if (!rects.length || !rects.every(rect => exposed(el, rect, true))) return '';
        parts.push(child.nodeValue.trim());
      }
    }
    const text = parts.join(' ');
    if (scan && el !== row && !el.querySelector('a,button,input,[contenteditable]')) {
      const pair = /^(\p{Script=Han}{1,10})\s*[:：]?\s*(\d[\d,]*)$/u.exec(text);
      const reverse = /^(\d[\d,]*)\s*(\p{Script=Han}{1,10})$/u.exec(text);
      if (pair) count(metric(pair[1]), pair[2]);
      else if (reverse) count(metric(reverse[2]), reverse[1]);
      else iconStat(el, text);
    }
    return text;
  }
  const text = words(row, true);
  const daily = /[今昨][日天]/.test(text);
  const calendar = /[本上][周月]/.test(text);
  const rolling = /近\s*\d+\s*[日天]/.test(text);
  // A suffix in its own element can turn an otherwise exact inner number into a rounded value.
  const splitUnit = /\d\s+(?:[万亿千%％+]|[kKmM]\b|\.\d)/.test(text);
  if (daily || calendar || rolling || splitUnit) return ambiguous;
  if (row.matches('tr')) {
    const headers = row.closest('table')?.tHead?.rows;
    if (headers?.length === 1 && headers[0].cells.length === row.cells.length) {
      const head = [...headers[0].cells], cells = [...row.cells];
      if ([...head, ...cells].every(cell => cell.colSpan === 1 && cell.rowSpan === 1)) {
        cells.forEach((cell, index) => count(metric(words(head[index])), words(cell)));
      }
    }
  }
  if (conflict) return ambiguous;
  return Object.keys(values).length ? { status: 'ok', postId: expectedPostId, values } : unknown;
}
