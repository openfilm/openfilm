/** Resolve only a canonical video permalink. Never follow short links or infer the work from the title. */
export function bvidOf(link) {
  if (typeof link !== 'string') return null;
  return /^https:\/\/(?:(?:www|m)\.)?bilibili\.com\/video\/(BV[a-zA-Z0-9]{10})\/?(?:[?#].*)?$/.exec(link)?.[1] ?? null;
}

export const managementUrl = 'https://member.bilibili.com/platform/upload-manager/article';

export function reportUrl(bvid) {
  // This public route opens the creator's own submissions. A per-BV deep link is not documented.
  return typeof bvid === 'string' && /^BV[a-zA-Z0-9]{10}$/.test(bvid)
    ? managementUrl : null;
}

/** Submitted work picker. Only a visible title link supplies a title. Cover links
 * corroborate its BV but are never a source of text (they contain durations). */
export function listPage() {
  const unknown = { status: 'unverified' };
  if (location.origin !== 'https://member.bilibili.com' ||
      !/^\/platform\/upload-manager\/article\/?$/.test(location.pathname)) return unknown;
  const visible = el => !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const covered = el => [...el.getClientRects()].every(rect => {
    if (!rect.width || !rect.height || rect.top < 0 || rect.bottom > innerHeight) return true;
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    for (let view = window, node = el, px = x, py = y; ; view = view.parent) {
      if (!node?.contains(view.document.elementFromPoint(px, py))) return true;
      if (view === view.top) return false;
      node = view.frameElement;
      if (!node || !visible(node)) return true;
      const bounds = node.getBoundingClientRect();
      px += bounds.left + node.clientLeft;
      py += bounds.top + node.clientTop;
    }
  });
  const rows = '.article-card,.article-item,.archive-item,.video-item,.video-card,article,tr,[role="row"]';
  const candidates = new Map();
  for (const link of document.links) {
    const bvid = /^https:\/\/(?:(?:www|m)\.)?bilibili\.com\/video\/(BV[a-zA-Z0-9]{10})\/?(?:[?#].*)?$/.exec(link.href)?.[1];
    if (!bvid || !visible(link) || !link.getClientRects().length) continue;
    const row = link.closest(rows);
    if (!row || row.closest('nav,aside,[role="dialog"],[contenteditable]')) continue;
    if (!candidates.has(row)) candidates.set(row, { ids: new Set(), titles: new Set() });
    const { ids, titles } = candidates.get(row);
    ids.add(bvid);
    if (link.matches('.cover-wrp') || covered(link)) continue;
    if (row.matches('.article-card') && !link.matches('.meta-title a.name')) continue;
    const title = link.innerText.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
    if (title && title.length <= 240) titles.add(title);
  }
  const posts = [];
  const seen = new Set();
  for (const { ids, titles } of candidates.values()) {
    if (ids.size !== 1 || titles.size !== 1) continue;
    const [bvid] = ids, [title] = titles;
    if (seen.has(bvid)) return unknown;
    seen.add(bvid);
    posts.push({ bvid, title });
    if (posts.length > 50) return unknown;
  }
  return posts.length ? { status: 'listed', posts } : unknown;
}

/** Serialized into an isolated world on one user action. Read only displayed counts paired with
 * an explicit label inside the target post's row. Never inspect page state, scripts or hidden counts. */
export function reportPage(expectedBvid) {
  if (typeof expectedBvid !== 'string' || !/^BV[a-zA-Z0-9]{10}$/.test(expectedBvid)) return { status: 'invalid' };
  const manager = /^\/platform\/upload-manager\/article\/?$/.test(location.pathname);
  const analytics = /^\/platform\/data-up\/video(?:\/dataCenter\/video)?\/?$/.test(location.pathname);
  if (location.origin !== 'https://member.bilibili.com' || !(manager || analytics)) return { status: 'unverified' };

  function exposed(element, rect, text = false) {
    if (rect.width <= 0 || rect.height <= 0 || rect.top < 0 || rect.bottom > innerHeight ||
        rect.left < 0 || rect.right > innerWidth) return false;
    const edge = Math.min(0.25, 3 / rect.width);
    const positions = text ? [edge, 0.5, 1 - edge] : [0.5];
    return positions.every(part => element.contains(document.elementFromPoint(rect.left + rect.width * part, rect.top + rect.height / 2)));
  }
  function visible(element) {
    return !element.closest('[hidden],[inert],[aria-hidden="true"]') &&
      element.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  }
  const rows = 'article,li,tr,[role="row"],[role="listitem"],.article-item,.article-card,.archive-item,.video-item,.video-card';
  const found = new Set();
  const seen = new Map();
  const titleLinks = new Set();
  for (const link of document.links) {
    if (!visible(link) || ![...link.getClientRects()].some(rect => exposed(link, rect))) continue;
    const bvid = /^https:\/\/(?:(?:www|m)\.)?bilibili\.com\/video\/(BV[a-zA-Z0-9]{10})\/?(?:[?#].*)?$/.exec(link.href)?.[1];
    if (!bvid) continue;
    const row = link.closest(rows);
    if (!row) continue;
    if (!seen.has(row)) seen.set(row, new Set());
    seen.get(row).add(bvid);
    if (bvid === expectedBvid) {
      found.add(row);
      if (link.matches('.meta-title a.name') && link.innerText.trim()) titleLinks.add(link);
    }
  }
  if (!found.size) return { status: seen.size ? 'wrongPost' : 'unverified' };
  const [row] = found;
  if (found.size > 1 || seen.get(row).size > 1) return { status: 'ambiguous' };

  const card = manager && row.matches('.article-card');
  if (card && titleLinks.size !== 1) return { status: 'unverified' };

  const values = {};
  let conflict = false;
  function metricKey(label) {
    // The data center also shows time windows and account summaries. Accept only explicitly
    // cumulative labels there. In the submissions list, the row's plain counts are totals.
    if (analytics && !label.startsWith('累计')) return;
    const metric = label.replace(/^累计/, '').replace(/(?:次数|数|量)$/, '');
    if (metric === '播放') return 'views';
    if (metric === '点赞') return 'likes';
    if (metric === '评论') return 'comments';
    if (metric === '分享') return 'shares';
    if (metric === '收藏') return 'saves';
    if (metric === '投币') return 'coins';
    if (metric === '弹幕') return 'danmaku';
  }
  function readCount(key, amount) {
    if (!key || !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(amount)) return;
    const value = Number(amount.replaceAll(',', ''));
    if (!Number.isSafeInteger(value)) return;
    if (key in values && values[key] !== value) conflict = true;
    values[key] = value;
  }

  // The current manager labels a two-child stat with a tooltip on the wrapper,
  // not on its PNG. Only trust that label for this exact title-linked card structure.
  // Never infer the key from the image filename or the order of icons.
  function cardStat(element) {
    if (!element.matches('.meta-wrp > .meta-footer > div.view-stat[title]') ||
        element.closest('.article-card') !== row || element.children.length !== 2) return;
    const [image, count] = element.children;
    if (!image.matches('img') || !visible(image) || !exposed(image, image.getBoundingClientRect()) ||
        !count.matches('span.icon-text') || count.children.length || !visible(count) ||
        element.textContent.trim() !== count.textContent.trim()) return;
    const label = element.title.trim();
    const key = label === '硬币' ? 'coins' : metricKey(label);
    if (!key) return;
    const labels = [image.title, image.getAttribute('aria-label'), element.getAttribute('aria-label')];
    if (labels.some(name => name?.trim() && name.trim() !== label && metricKey(name.trim()) !== key)) {
      conflict = true;
      return;
    }
    readCount(key, words(count, false));
  }

  // Elsewhere an accessible icon name can identify a displayed number. Arbitrary
  // container titles, the video link and the number itself cannot supply a label.
  const icon = 'i,svg,img,[role="img"],.iconfont';
  function readIcon(element, amount) {
    if (element === row || !/^\d[\d,]*$/.test(amount) || element.querySelector('a,button,input')) return;
    const icons = [...element.children].filter(child => child.matches(icon) && visible(child) &&
      exposed(child, child.getBoundingClientRect()));
    if (!icons.length) return;
    const labels = icons.flatMap(item => [item.getAttribute('aria-label'), item.getAttribute('title')])
      .map(label => label?.trim()).filter(Boolean);
    const keys = new Set(labels.map(metricKey));
    if (!labels.length || (keys.size === 1 && keys.has(undefined))) return;
    if (keys.size !== 1 || icons.length !== 1) { conflict = true; return; }
    if (element.children.length > 2 || element.querySelectorAll(icon).length !== 1) return;
    readCount([...keys][0], amount);
  }

  // Use rendered text fragments. A clipped, transparent or covered number is not an exact count.
  // Do not merge text from unrelated controls, adjacent rows, links or user-provided titles.
  function words(element, scan) {
    if (!(element instanceof HTMLElement) || !visible(element) ||
        element.matches('a,button,h1,h2,h3,h4,h5,h6,input,textarea,select,[contenteditable],.title,.description,.video-title')) return '';
    if (element !== row && (seen.has(element) || element.matches('article,tr,.article-item,.article-card,.archive-item,.video-item,.video-card'))) return '';
    if (card && element.matches('.view-stat')) {
      if (scan) cardStat(element);
      return '';
    }
    const pieces = [];
    for (const child of element.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.matches(icon) && (child.hasAttribute('aria-label') || child.hasAttribute('title'))) {
          if (visible(child) && /[\p{Letter}\p{Number}]/u.test(child.innerText || '')) return '';
          continue;
        }
        const part = words(child, scan);
        if (part) pieces.push(part);
      } else if (child.nodeType === Node.TEXT_NODE) {
        const range = document.createRange();
        range.selectNodeContents(child);
        const bounds = [...range.getClientRects()].filter(rect => rect.width && rect.height);
        if (!bounds.length) continue;
        if (!bounds.every(rect => exposed(element, rect, true))) return '';
        const value = child.nodeValue.trim();
        if (value) pieces.push(value);
      }
    }
    const text = pieces.join(' ');
    if (scan) {
      const pair = /^(\p{Script=Han}{1,10})\s*[:：]?\s*(\d[\d,]*)$/u.exec(text);
      if (pair) readCount(metricKey(pair[1]), pair[2]);
      const reverse = /^(\d[\d,]*)\s*(\p{Script=Han}{1,10})$/u.exec(text);
      if (reverse) readCount(metricKey(reverse[2]), reverse[1]);
      readIcon(element, text);
    }
    return text;
  }

  const text = words(row, true);
  const daily = /[今昨][日天]/.test(text);
  const calendar = /[本上][周月]/.test(text);
  const rolling = /近\s*\d+\s*[日天]/.test(text);
  if (daily || calendar || rolling) return { status: 'ambiguous' };
  // An abbreviation or rate suffix in its own element may invalidate an otherwise exact inner label.
  if (/\d\s+(?:[万亿千%％+]|[kKmM]\b|\.\d)/.test(text)) return { status: 'ambiguous' };
  if (row.matches('tr')) {
    const table = row.closest('table');
    const headings = table?.tHead?.rows;
    if (headings?.length === 1 && headings[0].cells.length === row.cells.length) {
      const headers = [...headings[0].cells];
      const cells = [...row.cells];
      if ([...headers, ...cells].every(cell => cell.colSpan === 1 && cell.rowSpan === 1)) {
        cells.forEach((cell, index) => readCount(metricKey(words(headers[index], false)), words(cell, false)));
      }
    }
  }
  if (conflict) return { status: 'ambiguous' };
  if (!Object.keys(values).length) return { status: 'unavailable' };
  return { status: 'ok', bvid: expectedBvid, values };
}
