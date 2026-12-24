/**
 * A title of the library, which draws itself (a page of its own): what its lines say in the app's language and in one's
 * own words, and how those are put into its page. One way for all: the Library's tiles draw it (library-page/live-title)
 * and a film gets it (`titleInFilm`), so what is pressed is what one gets.
 *
 * The page runs apart from Studio (a frame with an origin of its own): it is handed its words and told when to play, and
 * says where on it something is drawn. Long words are made smaller until they fit.
 */
import { currentLanguage, type Language } from '@/i18n';
import { pageUrl, type LibraryItem } from '@/lib/library';
import said from '@/lib/title-words.json';

/** Of a title's lines: which is the person's own to fill (none: numbers and buttons say what they are), which are left
 * empty with it, and what they say in a language before that. */
interface Lines { own?: number; clear?: readonly number[]; [lang: string]: number | readonly number[] | readonly string[] | undefined }
const LINES = said as Record<string, Lines>;
const linesOf = (item: LibraryItem): Lines | undefined => LINES[(item.cid ?? item.id).split('/').at(-1)!];
/** Which of its lines is the person's own to fill; -1: none. */
export const ownLine = (item: LibraryItem): number => linesOf(item)?.own ?? -1;
/** Its fullest moment, seconds from its beginning. */
export const titleHold = (item: LibraryItem): number => ((item.durationMs ?? 3000) / 1000) * 0.62;

/** What a title says: each of its lines, null where it keeps what its page has. */
export function titleLines(item: LibraryItem, lang: Language, own: string): (string | null)[] {
  const lines = linesOf(item);
  const all: (string | null)[] = [...((lines?.[lang] as readonly string[] | undefined) ?? [])];
  if (own && lines?.own !== undefined) {
    while (all.length <= lines.own) all.push(null);
    all[lines.own] = own;
    for (const i of lines.clear ?? []) all[i] = '';
  }
  return all;
}

/* what is put into its page: plain script, for it runs there and nothing of Studio's is there */
const FIRST = '<script>window.filmHost = {};</script><style>[data-shade]::before, [data-shade]::after { opacity: 0 !important; }</style>';
const HAND = `<script>(() => {
  const all = [...document.body.querySelectorAll('*')].filter((el) => !el.closest('script,style,svg,.fx') && [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()));
  const was = all.map((el) => [...el.childNodes].map((n) => (n.nodeType === 3 ? n.data.trim() : n.localName === 'br' ? '\\n' : '')).join(''));
  const now = [...was];
  let hold = 2, at = 2, playing = false, began = 0, main = -1, typed = false, runs = null, made = null, signs = [], named = [];
  const lined = document.head.appendChild(document.createElement('style'));
  const seek = (t) => { at = t; for (const a of document.getAnimations()) { a.pause(); a.currentTime = t * 1000; } window.film?.frame?.(t); };
  const write = (el, text) => {
    const own = [...el.childNodes].filter((n) => n.nodeType === 3 || n.localName === 'br');
    own[0].before(...text.split('\\n').flatMap((line, i) => (i ? [document.createElement('br'), document.createTextNode(line)] : [document.createTextNode(line)])));
    for (const n of own) n.remove();
  };
  const around = (rects) => { let l = 1e9, t = 1e9, r = -1e9, b = -1e9; for (const x of rects) { if (x.width < 1 || x.height < 1) continue; l = Math.min(l, x.left); t = Math.min(t, x.top); r = Math.max(r, x.right); b = Math.max(b, x.bottom); } return r < l ? null : { l, t, r, b }; };
  const words = (els) => els.flatMap((el) => [...el.childNodes].filter((n) => n.nodeType === 3 && n.data.trim()).map((n) => { const range = document.createRange(); range.selectNode(n); return range.getBoundingClientRect(); }));
  const filled = (s) => s.backgroundImage !== 'none' && s.webkitBackgroundClip !== 'text' || !/, 0\\)$/.test(s.backgroundColor) || ['Top', 'Right', 'Bottom', 'Left'].some((side) => parseFloat(s['border' + side + 'Width']) > 0 && s['border' + side + 'Style'] !== 'none');
  const drawn = () => [...document.body.querySelectorAll('*')].filter((el) => {
    if (el.closest('script,style') || el.closest('svg') !== (el.localName === 'svg' ? el : null)) return false;
    const s = getComputedStyle(el);
    return s.opacity !== '0' && (el.localName === 'svg' || el.localName === 'canvas' || el.localName === 'img' || filled(s));
  }).map((el) => el.getBoundingClientRect());
  /* what is drawn before or after an element: where it is put, else where its element is; a shade over all of the page is
     for a film under it, not for a tile */
  const beside = () => [...document.body.querySelectorAll('*')].flatMap((el) => ['::before', '::after'].flatMap((side) => {
    const s = getComputedStyle(el, side);
    if (s.content === 'none' || s.content === 'normal' || s.display === 'none' || el.closest('script,style')) return [];
    const box = el.getBoundingClientRect();
    if (s.position !== 'absolute') return s.display !== 'inline' && box.width > innerWidth * 0.97 ? [] : [box];
    const [x, y, w, h] = [s.left, s.top, s.width, s.height].map(parseFloat);
    if (w > innerWidth * 0.97 && h > innerHeight * 0.97) { el.setAttribute('data-shade', ''); return []; }
    return [x, y, w, h].every(Number.isFinite) ? [new DOMRect(box.left + x, box.top + y, w, h)] : [];
  }));
  const sizeOf = (el) => parseFloat(getComputedStyle(el).fontSize);
  const moves = (el, what) => el.getAnimations().some((one) => one.effect.getKeyframes().some((frame) => what in frame));
  const boxOf = (el) => { const s = getComputedStyle(el, '::after'); return around([...words([el]), ...(s.display === 'inline' && !/^(none|normal|"")$/.test(s.content) ? [el.getBoundingClientRect()] : [])]); };
  /* how each of its words was laid out as it was made: how wide, whether its lines broke by themselves, what it stands on
     (a card, a bubble) and how near the edges of that it came, and which of what it is in stood whole on the page */
  const look = () => {
    /* a bubble its page holds narrower than its words */
    for (const el of all) if (el.scrollWidth > el.clientWidth + 1 && filled(getComputedStyle(el))) el.style.maxWidth = 'none';
    const things = [...document.body.querySelectorAll('*')].filter((el) => !el.closest('script,style') && (el.localName === 'svg' || !el.closest('svg') && filled(getComputedStyle(el)))).map((el) => [el, el.getBoundingClientRect()]).filter(([, b]) => b.width > 1 && (b.width < innerWidth * 0.97 || b.height < innerHeight * 0.97));
    signs = [...document.querySelectorAll('svg')].map((sign) => [sign, parseFloat(getComputedStyle(sign).width)]);
    return all.map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const box = around(words([el]));
      const card = box && things.filter(([one, b]) => (one === el || !el.contains(one)) && b.left <= box.l + 1 && b.right >= box.r - 1 && b.top <= (box.t + box.b) / 2 && b.bottom >= (box.t + box.b) / 2).sort(([, x], [, y]) => x.width * x.height - y.width * y.height)[0];
      const copy = el.nextElementSibling?.classList.contains('fx') ? [el, el.nextElementSibling] : [el];
      return {
        wide: box ? box.r - box.l : 1, size: sizeOf(el), own: [el.style.fontSize, el.style.whiteSpace],
        breaks: new Set([...range.getClientRects()].map((one) => Math.round(one.top / 4))).size > [...el.childNodes].filter((n) => n.localName === 'br').length + 1,
        card: card?.[0], gap: card ? Math.max(0, Math.min(box.l - card[1].left, card[1].right - box.r, card[1].width * 0.05)) : 0,
        /* its outline, its shadow and its ring are as wide as they are, however large its letters */
        lines: copy.map((one) => { const s = getComputedStyle(one); return [one, parseFloat(s.webkitTextStrokeWidth) || 0, s.textShadow !== 'none' && !moves(one, 'textShadow') && s.textShadow, /drop-shadow/.test(s.filter) && !moves(one, 'filter') && s.filter]; }),
        whole: things.filter(([one, b]) => one.contains(el) && b.left >= -1 && b.right <= innerWidth + 1),
      };
    });
  };
  /* Other words than those it was made with are kept on their line, and are made smaller until they are where those were:
     of a row that has become too long, the words that grew the most, so that what is beside them (a button, a sign, a
     clock) stays as it was. */
  const fit = () => {
    all.forEach((el, i) => { [el.style.fontSize, el.style.whiteSpace] = made[i].own; });
    const other = all.map((_, i) => i).filter((i) => now[i] !== was[i] && now[i] && !(i === main && runs));
    for (const i of other) if (!made[i].breaks || typed && i === main) all[i].style.whiteSpace = 'pre';
    const out = (i, box) => {
      if (!made[i].card || !box) return 0;
      const c = made[i].card.getBoundingClientRect();
      const gap = made[i].gap * (made[i].card === all[i] ? Math.min(1, sizeOf(all[i]) / made[i].size) : 1);
      return box.l < c.left + gap - 1.5 || box.r > c.right - gap + 1.5 ? Math.max(1.03, (box.r - box.l) / Math.max(1, c.width - 2 * gap)) : 0;
    };
    const stood = around(other.flatMap((i) => made[i].whole.map(([, b]) => b)));
    for (let n = 0; n < 40; n++) {
      const boxes = all.map((el, i) => (now[i] ? boxOf(el) : null));
      const grown = (i) => (boxes[i] ? (boxes[i].r - boxes[i].l) / made[i].wide : 0);
      const most = (some) => some.reduce((a, b) => (grown(b) > grown(a) ? b : a), some[0]);
      let who = -1, by = 1;
      for (const i of other) {
        const box = boxes[i];
        if (!box) continue;
        const over = Math.max((box.r - box.l) / (innerWidth * 0.94), (box.b - box.t) / (innerHeight * 0.9), box.l < 0 || box.r > innerWidth ? 1.06 : 0, out(i, box));
        if (over > by) { who = i; by = over; }
      }
      if (who >= 0) {
        const row = most(other.filter((i) => boxes[i] && Math.min(boxes[i].b, boxes[who].b) - Math.max(boxes[i].t, boxes[who].t) > 0.3 * Math.min(boxes[i].b - boxes[i].t, boxes[who].b - boxes[who].t)));
        if (row !== who) { who = row; by = 1.05; }
      } else {
        const stands = around(other.flatMap((i) => made[i].whole.map(([one]) => one.getBoundingClientRect())));
        if (stands && (stands.r - stands.l > Math.max(innerWidth * 0.98, stood.r - stood.l + 1) || stands.l < Math.min(0, stood.l) - 1 || stands.r > Math.max(innerWidth, stood.r) + 1)
          || signs.some(([sign, wide]) => parseFloat(getComputedStyle(sign).width) < wide * 0.9)
          || all.some((_, i) => !other.includes(i) && out(i, boxes[i]))) { who = most(other); by = 1.05; }
      }
      if (who < 0 || grown(who) < 0.7 && by === 1.05) break;
      all[who].style.fontSize = sizeOf(all[who]) / Math.min(2, Math.max(1.03, by)) + 'px';
    }
    lined.textContent = other.flatMap((i) => edges(i).map(([one, css], n) => {
      if (!css) return '';
      one.dataset.lined = i + '-' + n;
      return '[data-lined="' + i + '-' + n + '"] { ' + Object.entries(css).map(([what, is]) => what.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()) + ': ' + is + ' !important; ').join('') + '}';
    })).join('');
  };
  /* what is drawn around the letters goes with their size; one drawn over them would cover the thin strokes of these */
  const edges = (i) => made[i].lines.map(([one, line, shadow, filter]) => {
    const less = sizeOf(all[i]) / made[i].size;
    const thin = line && getComputedStyle(one).webkitBackgroundClip === 'text' && /[\\u3040-\\u9fff\\uac00-\\ud7af]/.test(now[i]);
    if (less > 0.97 && !thin) return [one, null];
    const small = (what) => what.replace(/(-?[\\d.]+)px/g, (_, px) => (px * less).toFixed(2) + 'px');
    return [one, {
      ...(line ? { WebkitTextStrokeWidth: (thin ? sizeOf(one) * 0.02 : line * less).toFixed(2) + 'px' } : {}), ...(thin ? { fontWeight: '800' } : {}),
      ...(shadow ? { textShadow: small(shadow) } : {}), ...(filter ? { filter: small(filter) } : {}),
    }];
  });
  /* where a line is on its page, as a film finds it: what the page itself calls it, else its id, a class it has alone,
     or the way to it, and which it is of those */
  const nameOf = (el) => {
    const found = (s) => { try { return [...document.querySelectorAll(s)]; } catch { return []; } };
    const called = named.find(({ at, n }) => (n ? found(at)[n - 1] === el : found(at).length === 1 && found(at)[0] === el));
    if (called) return called.n ? { at: called.at, n: called.n } : { at: called.at };
    const alone = (s) => found(s).length === 1;
    if (el.id && alone('#' + CSS.escape(el.id))) return { at: '#' + CSS.escape(el.id) };
    for (const cls of el.classList) if (alone('.' + CSS.escape(cls))) return { at: '.' + CSS.escape(cls) };
    const way = [];
    for (let node = el; node !== document.body; node = node.parentElement) {
      if (node !== el && node.id) { way.unshift('#' + CSS.escape(node.id)); break; }
      const same = [...node.parentElement.children].filter((n) => n.localName === node.localName);
      way.unshift(node.localName + (same.length > 1 ? ':nth-of-type(' + (same.indexOf(node) + 1) + ')' : ''));
    }
    const at = way.join(' > ');
    return alone(at) ? { at } : { at, n: found(at).indexOf(el) + 1 };
  };
  /* its lines as a film changes them (a clip's overrides): the words, and what makes them fit */
  const filmed = () => all.flatMap((el, i) => {
    if (now[i] === was[i]) return [];
    const [size, space] = made[i].own;
    const kept = el.style.whiteSpace;
    /* kept on its line only where it would break */
    const at = JSON.stringify(boxOf(el));
    el.style.whiteSpace = space;
    const breaks = JSON.stringify(boxOf(el)) !== at;
    el.style.whiteSpace = kept;
    const own = { ...(el.style.fontSize !== size ? { fontSize: el.style.fontSize } : {}), ...(breaks ? { whiteSpace: kept } : {}), ...(el.style.maxWidth === 'none' ? { maxWidth: 'none' } : {}) };
    return edges(i).flatMap(([one, css], n) => {
      const style = { ...(n ? {} : own), ...css };
      const styled = Object.keys(style).length ? { style } : {};
      return n ? (css ? [{ ...nameOf(one), ...styled }] : []) : [{ ...nameOf(el), text: now[i], ...styled }];
    });
  });
  /* letters that come in one after another need longer to be all there, the more of them there are */
  const still = () => hold + (main >= 0 && document.querySelector('.fx') ? Math.max(0, now[main].length - was[main].length) * 0.12 : 0);
  /* a bar across a film has few words for its length, near its beginning, or they run through it */
  const early = (box) => { const own = all[main] && around(words([all[main]])); return Boolean(own) && own.r - own.l < (box.r - box.l) * 0.45 && own.r - box.l < (box.r - box.l) * 0.6; };
  const tell = () => { const box = around([...words(all), ...drawn().filter((x) => x.width < innerWidth * 0.97 || x.height < innerHeight * 0.97), ...beside()]); parent.postMessage({ bar: Boolean(box) && box.r - box.l > innerWidth * 0.6 && (Boolean(runs) || early(box)), drawn: box ? [Math.max(0, box.l), Math.max(0, box.t), Math.min(innerWidth, box.r), Math.min(innerHeight, box.b)] : [0, 0, innerWidth, innerHeight] }, '*'); };
  const play = (time) => { if (!playing) return; seek(((time - began) / 1000) % (hold / 0.62 + still() - hold)); requestAnimationFrame(play); };
  addEventListener('message', ({ data }) => {
    if (!data || typeof data !== 'object') return;
    if (data.lines) {
      hold = data.hold; main = data.main; typed = data.typed; named = data.named ?? [];
      const say = () => {
        if (!made) { seek(hold); made = look(); const box = all[main] && around(words([all[main]])); runs = Boolean(box && box.r - box.l > innerWidth); }
        all.forEach((el, i) => { const text = data.lines[i] ?? was[i]; if (text !== now[i]) { write(el, text || '\\u200b'); now[i] = text; } });
      };
      const lay = () => { seek(still()); fit(); seek(still()); };
      /* asked for a film: each step once its letters are here, whether anyone sees the page or not */
      const lettered = () => { document.body.getBoundingClientRect(); return document.fonts.ready; };
      if (data.film) lettered().then(say).then(lettered).then(() => { lay(); parent.postMessage({ filmed: filmed() }, '*'); });
      else { say(); requestAnimationFrame(() => { lay(); tell(); }); }
    }
    if ('play' in data && data.play !== playing) { playing = data.play; if (playing) { began = performance.now(); requestAnimationFrame(play); } else seek(still()); }
  });
  parent.postMessage({ ready: true }, '*');
})();</script>`;

/** The pages read, by their thing: a few kilobytes each, kept while the window is open. */
const pages = new Map<string, Promise<string>>();
export function titlePage(item: LibraryItem): Promise<string> {
  let page = pages.get(item.id);
  if (!page) {
    const at = pageUrl(item);
    page = fetch(at).then((response) => { if (!response.ok) throw new Error(String(response.status)); return response.text(); })
      .then((html) => html.replace(/<head>/i, `<head><base href="${new URL(at, window.location.href).href}">${FIRST}`).replace(/<\/body>(?![\s\S]*<\/body>)/i, `${HAND}</body>`));
    page.catch(() => pages.delete(item.id));
    pages.set(item.id, page);
  }
  return page;
}

/** A line of its page as a film changes it, an entry of a clip's `overrides`: where it is, what it says, what makes that fit. */
export interface TitleLine { at: string; n?: number; text?: string; style?: Record<string, string> }

/** The lines a page says it has (its clip's `data-props`): changed by the same names, they are found where one edits them. */
function linesNamed(props: string | undefined): { at: string; n?: number }[] {
  try {
    const list: unknown = JSON.parse(props || '[]');
    return Array.isArray(list) ? list.filter((one) => one?.type === 'text' && typeof one.at === 'string') : [];
  } catch { return []; }
}

let last: { key: string; lines: TitleLine[] } | null = null;
/**
 * What a film changes of its page for it to say what its tile says: `words` of one's own, else words in the app's
 * language, as large as they can be on a page `w` × `h` px (`props`: the clip's `data-props`). Measured on its page, out
 * of sight. None when its page is not to be had: it says what it was made with.
 */
export async function titleInFilm(item: LibraryItem, words: string, { w, h }: { w: number; h: number }, props?: string): Promise<TitleLine[]> {
  const lines = titleLines(item, currentLanguage(), words);
  if (lines.every((line) => line === null)) return [];
  const key = JSON.stringify([item.id, lines, w, h]);
  if (last?.key === key) return last.lines;
  const html = await titlePage(item).catch(() => null);
  if (!html) return [];
  const said = await new Promise<TitleLine[] | null>((done) => {
    const frame = document.createElement('iframe');
    const end = (made: TitleLine[] | null) => { window.removeEventListener('message', hear); window.clearTimeout(late); frame.remove(); done(made); };
    const hear = ({ source, data }: MessageEvent<{ ready?: true; filmed?: TitleLine[] } | null>) => {
      if (source !== frame.contentWindow || !data) return;
      if (data.ready) frame.contentWindow!.postMessage({ lines, named: linesNamed(props), main: ownLine(item), typed: Boolean(words), hold: titleHold(item), film: true }, '*');
      if (data.filmed) end(data.filmed);
    };
    const late = window.setTimeout(() => end(null), 4000);
    window.addEventListener('message', hear);
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = `position:fixed;left:0;top:0;width:${w}px;height:${h}px;border:0;opacity:0;pointer-events:none;z-index:-1`;
    frame.srcdoc = html;
    document.body.append(frame);
  });
  if (!said) return [];
  last = { key, lines: said };
  return said;
}
