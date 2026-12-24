/**
 * A title of the library as it is, drawn by its own page close up: in words of the app's language as it comes, and in
 * one's own as they are typed, so what is pressed is what one gets. It stands still at its fullest moment, and is played
 * from its beginning under the pointer.
 *
 * Its page runs apart from Studio (a frame with an origin of its own): it is handed its words and told when to play, and
 * says where on it something is drawn, which is brought up to fill the tile. Long words are made smaller until they fit.
 */
import * as React from 'react';
import type { Language } from '@/i18n';
import { pageUrl, type LibraryItem } from '@/lib/library';
import said from '@/lib/title-words.json';
import css from './tiles.module.css';

/** Of a title's lines: which is the person's own to fill (none: numbers and buttons say what they are), which are left
 * empty with it, and what they say in a language before that. */
interface Lines { own?: number; clear?: readonly number[]; [lang: string]: number | readonly number[] | readonly string[] | undefined }
const LINES = said as Record<string, Lines>;
const linesOf = (item: LibraryItem): Lines | undefined => LINES[(item.cid ?? item.id).split('/').at(-1)!];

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
  let hold = 2, at = 2, playing = false, began = 0, main = -1, typed = false, runs = null, made = null, signs = [];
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
    /* what is drawn around the letters goes with their size; one drawn over them would cover the thin strokes of these */
    lined.textContent = other.flatMap((i) => made[i].lines.map(([one, line, shadow, filter], n) => {
      const less = sizeOf(all[i]) / made[i].size;
      const thin = line && getComputedStyle(one).webkitBackgroundClip === 'text' && /[\\u3040-\\u9fff\\uac00-\\ud7af]/.test(now[i]);
      if (less > 0.97 && !thin) return '';
      const small = (what) => what.replace(/(-?[\\d.]+)px/g, (_, px) => (px * less).toFixed(2) + 'px');
      one.dataset.lined = i + '-' + n;
      return '[data-lined="' + i + '-' + n + '"] { ' + (line ? '-webkit-text-stroke-width: ' + (thin ? sizeOf(one) * 0.02 : line * less).toFixed(2) + 'px !important; ' : '') + (thin ? 'font-weight: 800 !important; ' : '')
        + (shadow ? 'text-shadow: ' + small(shadow) + ' !important; ' : '') + (filter ? 'filter: ' + small(filter) + ' !important; ' : '') + '}';
    })).join('');
  };
  /* letters that come in one after another need longer to be all there, the more of them there are */
  const still = () => hold + (main >= 0 && document.querySelector('.fx') ? Math.max(0, now[main].length - was[main].length) * 0.12 : 0);
  /* a bar across a film has few words for its length, near its beginning, or they run through it */
  const early = (box) => { const own = all[main] && around(words([all[main]])); return Boolean(own) && own.r - own.l < (box.r - box.l) * 0.45 && own.r - box.l < (box.r - box.l) * 0.6; };
  const tell = () => { const box = around([...words(all), ...drawn().filter((x) => x.width < innerWidth * 0.97 || x.height < innerHeight * 0.97), ...beside()]); parent.postMessage({ bar: Boolean(box) && box.r - box.l > innerWidth * 0.6 && (Boolean(runs) || early(box)), drawn: box ? [Math.max(0, box.l), Math.max(0, box.t), Math.min(innerWidth, box.r), Math.min(innerHeight, box.b)] : [0, 0, innerWidth, innerHeight] }, '*'); };
  const play = (time) => { if (!playing) return; seek(((time - began) / 1000) % (hold / 0.62 + still() - hold)); requestAnimationFrame(play); };
  addEventListener('message', ({ data }) => {
    if (!data || typeof data !== 'object') return;
    if (data.lines) {
      hold = data.hold; main = data.main; typed = data.typed;
      if (!made) { seek(hold); made = look(); const box = all[main] && around(words([all[main]])); runs = Boolean(box && box.r - box.l > innerWidth); }
      all.forEach((el, i) => { const text = data.lines[i] ?? was[i]; if (text !== now[i]) { write(el, text || '\\u200b'); now[i] = text; } });
      requestAnimationFrame(() => { seek(still()); fit(); seek(still()); tell(); });
    }
    if ('play' in data && data.play !== playing) { playing = data.play; if (playing) { began = performance.now(); requestAnimationFrame(play); } else seek(still()); }
  });
  parent.postMessage({ ready: true }, '*');
})();</script>`;

/** The pages read, by their thing: a few kilobytes each, kept while the window is open. */
const pages = new Map<string, Promise<string>>();
function pageOf(item: LibraryItem): Promise<string> {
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

/** How much of the tile it fills, at the most. */
const WIDE = 0.84;
const HIGH = 0.56;

export function LiveTitle({ item, lang, own = '', playing = false, large = false }: { item: LibraryItem; lang: Language; own?: string | undefined; playing?: boolean; /** as large as the window */ large?: boolean }) {
  const holder = React.useRef<HTMLSpanElement>(null);
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [html, setHtml] = React.useState<string | null>(null);
  const [ready, setReady] = React.useState(false);
  const [drawn, setDrawn] = React.useState<readonly [number, number, number, number] | null>(null);
  const [across, setAcross] = React.useState(false);
  const [room, setRoom] = React.useState<readonly [number, number]>([0, 0]);
  React.useEffect(() => {
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    /* a page that did not come (a network that dropped it) is asked for again while its place is looked at */
    const read = () => { pageOf(item).then((text) => { if (live) setHtml(text); }, () => { if (live) again = setTimeout(read, 4000); }); };
    read();
    return () => { live = false; clearTimeout(again); };
  }, [item]);
  React.useLayoutEffect(() => {
    const el = holder.current;
    if (!el) return undefined;
    const tell = () => setRoom([el.clientWidth, el.clientHeight]);
    tell();
    const watch = new ResizeObserver(tell);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  React.useEffect(() => {
    const hear = ({ source, data }: MessageEvent<{ ready?: true; bar?: boolean; drawn?: [number, number, number, number] } | null>) => {
      if (!frame.current || source !== frame.current.contentWindow || !data) return;
      if (data.ready) setReady(true);
      if (data.drawn) { setDrawn(data.drawn); setAcross(Boolean(data.bar)); }
    };
    window.addEventListener('message', hear);
    return () => window.removeEventListener('message', hear);
  }, []);
  /* its own size: as it is made (w × h), no larger than it is ever seen here */
  const [w, h] = [item.w ?? 1920, item.h ?? 1080];
  const less = Math.min(1, 720 / w, 420 / h);
  const lines = React.useMemo(() => titleLines(item, lang, own), [item, lang, own]);
  React.useEffect(() => {
    if (ready) frame.current?.contentWindow?.postMessage({ lines, main: linesOf(item)?.own ?? -1, typed: Boolean(own), hold: ((item.durationMs ?? 3000) / 1000) * 0.62 }, '*');
  }, [ready, lines, own, item]);
  React.useEffect(() => { if (ready) frame.current?.contentWindow?.postMessage({ play: playing }, '*'); }, [ready, playing]);
  const [l, t, r, b] = drawn ?? [0, 0, w * less, h * less];
  const whole = Math.min((room[0] * WIDE) / Math.max(1, r - l), (room[1] * HIGH) / Math.max(1, b - t), large ? 8 : 4);
  /* a bar across the whole of a film would be a thread: its beginning is shown, large enough to be read, and it runs on */
  const bar = !large && across && (r - l) / Math.max(1, b - t) > 6 && whole * (b - t) < room[1] * 0.2;
  const near = bar ? Math.min(whole * 1.9, (room[1] * 0.3) / Math.max(1, b - t)) : whole;
  const middle = bar ? l + (room[0] * (WIDE / 2)) / near : (l + r) / 2;
  return (
    <span ref={holder} className={css.title} aria-hidden>
      {html ? <iframe ref={frame} title="" tabIndex={-1} sandbox="allow-scripts" srcDoc={html} style={{ width: w * less, height: h * less, opacity: drawn ? 1 : 0, transform: `scale(${near.toFixed(4)}) translate(${(-middle).toFixed(1)}px, ${(-(t + b) / 2).toFixed(1)}px)` }} /> : null}
    </span>
  );
}
