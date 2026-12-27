// @ts-check
/**
 * A page of a person's own that is an effect, a transition or a template: one file, all it needs in it, drawn by its
 * `window.film` (plugins/film/SPEC.md). Seen in a tile, drawn for its picture and shared, it runs behind the same
 * guard: nothing of the network, nothing of Studio, only what is written in it.
 *
 * Pure: the page and the server read it alike, and OpenFilm's service checks a shared one for the same first line.
 */

/** What a page given to others begins with, to the letter: it can load nothing, only draw what is in it. */
export const PAGE_GUARD = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri \'none\'; form-action \'none\'">\n';
/** The largest one may be (bytes). */
export const PAGE_MAX_BYTES = 2 * 1024 * 1024;
/** How long one may last (seconds). */
export const PAGE_MAX_SECONDS = 60;

/** The page behind the guard, once. @param {string} html */
export const guarded = (html) => (html.startsWith(PAGE_GUARD) ? html : PAGE_GUARD + html.replace(/^\uFEFF?\s*<!doctype[^>]*>\s*/i, ''));

/**
 * Why a file is no page of this sort: it draws no film, it asks for something that is not in it, it is too large. Null: it is one.
 * @param {string} html @returns {'no-film' | 'outside' | 'too-big' | null}
 */
export function pageProblem(html) {
  if (new TextEncoder().encode(html).length > PAGE_MAX_BYTES) return 'too-big';
  if (!/\bwindow\s*\.\s*film\s*=|\bwindow\s*\[\s*['"]film['"]\s*\]\s*=/.test(html)) return 'no-film';
  const tags = html.match(/<(?:script|link|img|video|audio|source|iframe|object|embed|image|use)\b[^>]*>/gi) ?? [];
  const outside = (/** @type {string} */ at) => Boolean(at) && !/^(?:data:|blob:|#)/i.test(at.trim());
  for (const tag of tags) for (const [, , quoted, plain] of tag.matchAll(/\s(?:xlink:)?(?:src|href|data|poster)\s*=\s*(?:(["'])(.*?)\1|([^\s>]+))/gi)) if (outside(quoted ?? plain ?? '')) return 'outside';
  for (const [, , at] of html.matchAll(/\burl\(\s*(["']?)([^"')]+)\1\s*\)/gi)) if (outside(at ?? '')) return 'outside';
  if (/@import\b|\bimport\s*(?:\(|[\w{*][^;'"]*from\s*['"]|['"])/.test(html.replace(/\/\*[\s\S]*?\*\//g, ''))) return 'outside';
  return null;
}

/* told when to play and where to stand; says how long it is, once it can be drawn */
const HAND = `<script>(() => {
  let length = 0, playing = false, began = 0, at = 0, busy = false;
  const film = () => window.film;
  const draw = async (t) => {
    if (busy) return;
    busy = true;
    try {
      for (const one of document.getAnimations()) { one.pause(); one.currentTime = t * 1000; }
      await film()?.frame?.(t, { sample: 0, samples: 1, preview: true });
    } catch { /* what it can not draw is left as it was */ } finally { busy = false; }
  };
  const go = (now) => { if (!playing) return; void draw(((now - began) / 1000) % length); requestAnimationFrame(go); };
  addEventListener('message', ({ data, source }) => {
    if (source !== parent || !data || !length) return;
    if (typeof data.at === 'number') { at = data.at; if (!playing) void draw(length * at); }
    if (typeof data.play === 'boolean' && data.play !== playing) { playing = data.play; if (playing) { began = performance.now(); requestAnimationFrame(go); } else void draw(length * at); }
  });
  const wait = async () => {
    for (let n = 0; n < 200 && !film()?.frame; n += 1) await new Promise((next) => setTimeout(next, 50));
    if (!film()?.frame) { parent.postMessage({ page: null }, '*'); return; }
    try { await (typeof film().ready === 'function' ? film().ready() : film().ready); } catch { /* drawn as far as it is ready */ }
    const own = Number(film().duration);
    length = own > 0 && Number.isFinite(own) ? Math.min(own, 600) : 3;
    parent.postMessage({ page: { seconds: length, w: Number(film().width) || 0, h: Number(film().height) || 0 } }, '*');
  };
  void wait();
})();</script>`;
/** The page as a tile holds it (an <iframe sandbox="allow-scripts" srcdoc>): `{ at: 0–1 }` stands it at a moment, `{ play }` plays it. @param {string} html */
export const handedPage = (html) => `${guarded(html)}<style>html, body { overflow: hidden !important; }</style>${HAND}`;
