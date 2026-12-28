// @ts-check
/**
 * The library's lines of words (its text component, taken into a project under `saved/openfilm/text-text/`) in a 剪映
 * or CapCut draft as the editor's own text, not a rendered picture: one types into them there. What they look like is
 * read from the browser that draws the film (sampleTextPage): the words, the font and its file, the size, color, edge,
 * shadow, underline, spacing and alignment as computed, and where the words are on the picture frame by frame, with the clip's own
 * animation, the page's way in, loop and way out, and the clip's fades. That becomes the text's place, size, turn and
 * opacity and their keyframes (draftText), as few as reproduce every frame.
 *
 * Some characters in a look of their own (an override's runs) are the editor's own too: a style of their own for that
 * stretch of the text (its font and file, size, weight, color and underline), as the editor keeps a text's styles by
 * ranges.
 *
 * A look the editor's text can't hold (a gradient fill, a glow, a box behind the words, a blur, a wipe, more than one
 * shadow, columns, an arc, lines closer or further apart than usual, a turn in 3D, a skew) leaves the clip a rendered
 * picture, as every page is.
 */
import { LIBRARY, TEXT_COMPONENT } from 'openfilm/kernel/server/saved';
import { BUILT_IN } from 'openfilm/kernel/server/library';
import { existsSync } from 'node:fs';
import { installedFontFile } from 'openfilm/kernel/server/fonts';
import { fadeGain } from '../lib/film-doc.mjs';
import { casedAs, draftFont, jianyingShadow } from './jianying-captions.mjs';
import { exportNameKey } from './nle.mjs';

/** Where a project keeps the library's text component (as the editor's isTextClip has it). */
const TEXT_IN_PROJECT = `${LIBRARY}/${BUILT_IN}/${TEXT_COMPONENT.replace('/', '-')}/`;

/**
 * Whether a clip is the library's line of words: the project's copy, or one that came in with a thing of Saved (a
 * preset) or that a compound clip's film names from its folder (`../../saved/…`), as the editor's isTextClip has it.
 * @param {string | undefined} src
 */
export const isTextClipSrc = (src) => {
  const path = src?.split('#')[0] ?? '';
  return path.startsWith(TEXT_IN_PROJECT) || path.includes(`/${TEXT_IN_PROJECT}`);
};

/**
 * @typedef {{ x: number, y: number, a: number, b: number, c: number, d: number, o: number }} TextSample
 *   The words' middle on the picture (stage px), their linear transform there (a, b, c, d of a 2D matrix: their size
 *   and turn as drawn), and how much of them shows (0–1, without the clip's fades)
 * @typedef {{ url: string, weight: string }} TextFace The @font-face the words are drawn with: its file, its weight
 * @typedef {{ from: number, to: number, family: string, px: number, weight: number, italic: boolean, face: TextFace | null,
 *   color: string, underline: boolean }} TextRunLook
 *   Characters `from` up to `to` of the words (as their text has them) in a look of their own
 * @typedef {{ words: string, family: string, px: number, weight: number, italic: boolean, face: TextFace | null,
 *   color: string, underline: boolean, transform: string, spacing: number, stroke: { px: number, color: string }, shadow: string, align: string,
 *   samples: TextSample[], runs: TextRunLook[] }} TextLook
 *   As sampleTextPage reads a line of words: px in the page's own px
 */

/**
 * Run in the film's page (the export's probe, seeked to a moment the clip shows): clip `id`'s line of words, at each of
 * `times` (seconds into the clip) and `pageTimes` (its page's own seconds then). Its own animations and its page's are
 * held at those times here, as the host holds them for a frame. `{ reason }`: what the editor's text can't hold.
 * @param {{ id: string, times: number[], pageTimes: number[] }} ask
 * @returns {TextLook | { reason: string }}
 */
export function sampleTextPage({ id, times, pageTimes }) {
  const c = /** @type {any} */ (window).__filmEditor.stage.clips().find((/** @type {any} */ x) => x.id === id);
  if (!c?.el || !c.win) return { reason: 'its page did not open' };
  /** @type {HTMLElement} */
  const el = c.el;
  const doc = /** @type {Document} */ (c.win.document);
  const words = /** @type {HTMLElement | null} */ (doc.querySelector('.t'));
  const box = /** @type {HTMLElement | null} */ (doc.querySelector('.box'));
  if (!words || !box) return { reason: 'not the text component' };
  const style = (/** @type {Element} */ e) => /** @type {Window} */ (e.ownerDocument.defaultView).getComputedStyle(e);
  const degrees = (/** @type {string} */ v) => {
    const n = parseFloat(v);
    return v.endsWith('grad') ? n * 0.9 : v.endsWith('rad') ? (n * 180) / Math.PI : v.endsWith('turn') ? n * 360 : n;
  };
  const length = (/** @type {string} */ v, /** @type {number} */ size) => (v.endsWith('%') ? (parseFloat(v) / 100) * size : parseFloat(v));
  /* an element's own transform about its origin, in its own px (CSS Transforms 2: translate, rotate, scale, then
     transform); null in 3D */
  const own = (/** @type {HTMLElement} */ e) => {
    const cs = style(e);
    const [ox, oy] = cs.transformOrigin.split(' ').map(parseFloat);
    let m = new DOMMatrix().translate(ox, oy);
    if (cs.translate !== 'none') {
      const [x, y = '0px', z = '0px'] = cs.translate.split(' ');
      if (parseFloat(z) !== 0) return null;
      m = m.translate(length(x, e.offsetWidth), length(y, e.offsetHeight));
    }
    if (cs.rotate !== 'none') {
      const parts = cs.rotate.split(' ');
      const aboutZ = parts.length === 1 || parts[0] === 'z' || (parts.length === 4 && Number(parts[0]) === 0 && Number(parts[1]) === 0 && Number(parts[2]) > 0);
      if (!aboutZ) return null;
      m = m.rotate(degrees(parts[parts.length - 1]));
    }
    if (cs.scale !== 'none') {
      const [sx, sy = sx, sz = '1'] = cs.scale.split(' ');
      if (Number(sz) !== 1) return null;
      m = m.scale(Number(sx), Number(sy));
    }
    if (cs.transform !== 'none') m = m.multiply(new DOMMatrix(cs.transform));
    m = m.translate(-ox, -oy);
    return m.is2D ? m : null;
  };
  /* from an element's own px to its document's: each box it is laid out in (a moved or turned one is one) */
  const toDocument = (/** @type {HTMLElement} */ e) => {
    let m = new DOMMatrix();
    for (let at = /** @type {HTMLElement | null} */ (e); at;) {
      const local = own(at);
      if (!local) return null;
      const parent = /** @type {HTMLElement | null} */ (at.offsetParent);
      m = new DOMMatrix().translate(at.offsetLeft + (parent?.clientLeft ?? 0), at.offsetTop + (parent?.clientTop ?? 0)).multiply(local).multiply(m);
      at = parent;
    }
    return m;
  };
  const shown = (/** @type {Element} */ e) => {
    let o = 1;
    for (let at = /** @type {Element | null} */ (e); at; at = at.parentElement) o *= Number(style(at).opacity);
    return o;
  };
  /* what the editor's text can't draw, on the clip's element or in its page */
  const plain = (/** @type {CSSStyleDeclaration} */ cs) => cs.filter === 'none' && cs.clipPath === 'none'
    && (cs.maskImage === 'none' || !cs.maskImage) && cs.mixBlendMode === 'normal' && cs.backdropFilter === 'none';
  const ownCss = style(el), wordsCss = style(words), boxCss = style(box);
  const clear = (/** @type {string} */ color) => /rgba\(.*,\s*0\)$/.test(color) || color === 'transparent';
  if (ownCss.borderRadius !== '0px' || ownCss.boxShadow !== 'none' || ownCss.borderStyle.split(' ').some((s) => s !== 'none' && s !== 'hidden') && ownCss.borderWidth !== '0px'
    || !clear(ownCss.backgroundColor) || ownCss.backgroundImage !== 'none') return { reason: 'a look on the clip' };
  if (!clear(boxCss.backgroundColor) || boxCss.backgroundImage !== 'none' || boxCss.boxShadow !== 'none') return { reason: 'a box behind the words' };
  /* the page draws a fill over an edge on a copy of the words (data-over), and along stretches of their own (data-apart) */
  if (wordsCss.backgroundImage !== 'none' || wordsCss.webkitTextFillColor !== wordsCss.color || words.hasAttribute('data-over') || words.hasAttribute('data-apart')) return { reason: 'a fill of its own' };
  if (wordsCss.writingMode !== 'horizontal-tb') return { reason: 'columns' };
  if (words.querySelector('.c')) return { reason: 'words on an arc' };
  /* lines the browser broke where no new line was typed (pre-wrap in a narrow box): the editor's text does not */
  const range = doc.createRange();
  range.selectNodeContents(words);
  /* a line is the boxes whose middles are within one another's height (characters larger than the rest stand higher
     on the same line) */
  /** @type {{ top: number, bottom: number }[]} */
  const lines = [];
  for (const r of [...range.getClientRects()].filter((b) => b.width > 0)) {
    const middle = (r.top + r.bottom) / 2;
    const line = lines.find((l) => middle > l.top && middle < l.bottom);
    if (line) { line.top = Math.min(line.top, r.top); line.bottom = Math.max(line.bottom, r.bottom); } else lines.push({ top: r.top, bottom: r.bottom });
  }
  if (lines.length > (words.textContent ?? '').split('\n').length) return { reason: 'lines broken to fit its box' };
  const apart = parseFloat(wordsCss.lineHeight) / parseFloat(wordsCss.fontSize);
  if (lines.length > 1 && Number.isFinite(apart) && Math.abs(apart - 1.15) > 0.01) return { reason: 'lines closer or further apart' };
  /* more than one shadow (a comma outside a color's parentheses) */
  if (wordsCss.textShadow !== 'none' && /,(?![^(]*\))/.test(wordsCss.textShadow)) return { reason: 'more than one shadow' };
  const familyOf = (/** @type {CSSStyleDeclaration} */ cs) => (cs.fontFamily.match(/"[^"]*"|'[^']*'|[^,]+/g) ?? []).map((f) => f.trim().replace(/^["']|["']$/g, ''))[0] ?? '';
  /* the face a family is drawn with: the page's @font-face of it nearest the weight (its file, as the page names it) */
  const faceOf = (/** @type {string} */ family, /** @type {number} */ weight) => {
    /** @type {{ url: string, weight: string } | null} */
    let face = null;
    for (const sheet of [...doc.styleSheets]) {
      let rules;
      try { rules = [...sheet.cssRules]; } catch { continue; }
      for (const rule of rules) {
        if (!(rule instanceof /** @type {any} */ (doc.defaultView).CSSFontFaceRule)) continue;
        const css = /** @type {CSSFontFaceRule} */ (rule).style;
        if (css.getPropertyValue('font-family').trim().replace(/^["']|["']$/g, '') !== family) continue;
        /* Quoted CSS URLs may contain parentheses, as font files named "Family (2).ttf" do. */
        const url = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")]+?))\s*\)/i.exec(css.getPropertyValue('src'));
        const src = url?.[1] ?? url?.[2] ?? url?.[3];
        if (!src) continue;
        const declared = css.getPropertyValue('font-weight').trim() || '400';
        const near = (/** @type {string} */ w) => Math.abs((Number(w.split(' ')[0]) || (w === 'bold' ? 700 : 400)) - weight);
        if (!face || near(declared) < near(face.weight)) face = { url: new URL(src, sheet.href ?? doc.baseURI).href, weight: declared };
      }
    }
    return face;
  };
  const underlined = (/** @type {CSSStyleDeclaration} */ cs) => cs.textDecorationLine.includes('underline');
  const family = familyOf(wordsCss);
  const weight = Number(wordsCss.fontWeight) || 400;
  const face = faceOf(family, weight);
  /* characters in a look of their own (an override's runs, a span each): where they are in the words (as their text
     counts them, a character each however many UTF-16 units) and how they look */
  /** @type {TextRunLook[]} */
  const runs = [];
  let at = 0;
  for (const node of [...words.childNodes]) {
    const n = [...(node.textContent ?? '')].length;
    if (node.nodeType === 1 && /** @type {Element} */ (node).hasAttribute('data-film-run') && n) {
      const cs = style(/** @type {Element} */ (node));
      if (cs.backgroundImage !== 'none' || cs.webkitTextFillColor !== cs.color || !plain(cs)) return { reason: 'characters in a look the editor\'s text has not' };
      const w = Number(cs.fontWeight) || 400;
      runs.push({ from: at, to: at + n, family: familyOf(cs), px: parseFloat(cs.fontSize), weight: w, italic: cs.fontStyle === 'italic', face: faceOf(familyOf(cs), w), color: cs.color, underline: underlined(cs) || underlined(wordsCss) });
    }
    at += n;
  }
  /* the host's fade is put on the element as its opacity: the fade is the export's to say (see draftText) */
  el.style.removeProperty('opacity');
  const outer = el.getAnimations(), inner = doc.getAnimations();
  const spacing = wordsCss.letterSpacing === 'normal' ? 0 : parseFloat(wordsCss.letterSpacing) || 0;
  /* the middle of the words, not of their box: letter-spacing is added after the last letter too */
  const middle = new DOMPoint(words.offsetWidth / 2 - spacing / 2, words.offsetHeight / 2);
  /** @type {TextSample[]} */
  const samples = [];
  const r4 = (/** @type {number} */ n) => Math.round(n * 1e4) / 1e4;
  for (let i = 0; i < times.length; i++) {
    for (const a of outer) { a.pause(); a.currentTime = times[i] * 1000; }
    for (const a of inner) { a.pause(); a.currentTime = pageTimes[i] * 1000; }
    if (!plain(style(el)) || !plain(style(words)) || !plain(style(box))) return { reason: 'an effect the editor\'s text has not' };
    const page = toDocument(el), local = toDocument(words);
    if (!page || !local) return { reason: 'a turn in 3D' };
    const m = page.multiply(new DOMMatrix().translate(el.clientLeft, el.clientTop)).multiply(local);
    const p = m.transformPoint(middle);
    samples.push({ x: r4(p.x), y: r4(p.y), a: r4(m.a), b: r4(m.b), c: r4(m.c), d: r4(m.d), o: r4(shown(words) * shown(el)) });
  }
  return {
    words: words.textContent ?? '', family, px: parseFloat(wordsCss.fontSize), weight, italic: wordsCss.fontStyle === 'italic', face,
    color: wordsCss.color, underline: underlined(wordsCss), transform: wordsCss.textTransform, spacing, stroke: { px: parseFloat(wordsCss.webkitTextStrokeWidth) || 0, color: wordsCss.webkitTextStrokeColor },
    shadow: wordsCss.textShadow, align: boxCss.textAlign, samples, runs,
  };
}

/**
 * A CSS shadow (one, as the browser computes it: `color x y blur`), or null.
 * @param {string} css @returns {{ color: string, x: number, y: number, blur: number } | null}
 */
export function textShadowOf(css) {
  if (!css || css === 'none') return null;
  const color = /^(rgba?\([^)]*\)|#[\da-f]{3,8}|[a-z]+)\s+/i.exec(css.trim());
  const rest = (color ? css.trim().slice(color[0].length) : css.trim()).split(/\s+/).map(parseFloat);
  if (rest.length < 2 || rest.some((n) => !Number.isFinite(n))) return null;
  return { color: color?.[1] ?? 'rgb(0, 0, 0)', x: rest[0], y: rest[1], blur: rest[2] ?? 0 };
}

/**
 * The fewest of `values` (one a frame) that, joined by straight lines, stay within `tolerance` of every frame: their
 * indexes, the first and last always.
 * @param {readonly number[]} values @param {number} tolerance @returns {number[]}
 */
export function keyframesOf(values, tolerance) {
  const n = values.length;
  if (n <= 2) return [...Array(n).keys()];
  const fits = (/** @type {number} */ from, /** @type {number} */ to) => {
    for (let k = from + 1; k < to; k++) {
      const line = values[from] + ((values[to] - values[from]) * (k - from)) / (to - from);
      if (Math.abs(values[k] - line) > tolerance) return false;
    }
    return true;
  };
  const kept = [0];
  for (let i = 0; i < n - 1;) {
    let j = i + 1;
    while (j + 1 < n && fits(i, j + 1)) j++;
    kept.push(j);
    i = j;
  }
  return kept;
}

/**
 * @typedef {'KFTypePositionX' | 'KFTypePositionY' | 'KFTypeScaleX' | 'KFTypeRotation' | 'KFTypeAlpha'} KeyProperty
 * @typedef {{ x: number, y: number, scale: number, rotation: number, alpha: number }} TextPlace
 *   The editor's: its center in half-canvas units (y up), its size over the material's, its turn (degrees clockwise),
 *   its opacity; each what most of its frames have (its keyframes say each frame's)
 * @typedef {{ property: KeyProperty, points: [number, number][] }} TextKeys
 *   A property's keyframes: [frame from the clip's first, value]
 * @typedef {{ from: number, to: number, size: number, place: TextPlace, keys: TextKeys[] }} TextMotion
 *   The frames [from, to) it shows in, of the samples', and its size in stage px
 */

/* within these of every frame: a third of a pixel on the picture, a fifth of a percent, a twentieth of a degree */
const NEAR = { px: 0.35, scale: 0.002, rotation: 0.05, alpha: 0.004 };
const r6 = (/** @type {number} */ n) => { const r = Math.round(n * 1e6) / 1e6; return Object.is(r, -0) ? 0 : r; };

/**
 * A line of words' place on the picture, frame by frame, as the editor's: its center, size, turn and opacity, the clip's
 * fades in that opacity, and keyframes for whatever of them changes. The frames it shows in none of (all of it clear,
 * at its start or end) are left off, so the editor shows nothing there even where its text has no opacity keyframes.
 * `seconds`: each sample's time into the clip; `fade` and `length` its fades and its length on the film. Null when it
 * is skewed (not a size and a turn) or never shows.
 * @param {readonly TextSample[]} samples @param {{ w: number, h: number }} stage @param {number} px
 * @param {{ seconds: readonly number[], length: number, fade: [number, number] | null }} timing
 * @returns {TextMotion | null}
 */
export function draftText(samples, stage, px, { seconds, length, fade }) {
  const frames = samples.map((s, i) => {
    const sx = Math.hypot(s.a, s.b), sy = Math.hypot(s.c, s.d);
    /* a size and a turn only: the same size both ways, the axes square */
    const skew = Math.abs(sx - sy) > Math.max(sx, sy) * 0.002 || Math.abs(s.a * s.c + s.b * s.d) > sx * sy * 0.002 || s.a * s.d - s.b * s.c < 0;
    return { skew, x: s.x, y: s.y, scale: sx, rotation: (Math.atan2(s.b, s.a) * 180) / Math.PI, alpha: s.o * fadeGain(seconds[i], length, fade) };
  });
  if (frames.some((f) => f.skew)) return null;
  const shows = frames.map((f) => f.alpha > 0.002);
  const from = shows.indexOf(true);
  if (from < 0) return null;
  const to = shows.lastIndexOf(true) + 1;
  const kept = frames.slice(from, to);
  /* the size most of its frames have is the material's, the rest a scale of it */
  const sizes = kept.map((f) => f.scale).sort((a, b) => a - b);
  const base = sizes[Math.floor(sizes.length / 2)] || 1;
  /* a turn kept continuous (no jump from 180 to -180), then the editor's place */
  for (let i = 1; i < kept.length; i++) {
    const step = kept[i].rotation - kept[i - 1].rotation;
    if (Math.abs(step) > 180) kept[i].rotation -= Math.round(step / 360) * 360;
  }
  const series = {
    KFTypePositionX: { values: kept.map((f) => (f.x / stage.w) * 2 - 1), tolerance: (NEAR.px / stage.w) * 2 },
    KFTypePositionY: { values: kept.map((f) => 1 - (f.y / stage.h) * 2), tolerance: (NEAR.px / stage.h) * 2 },
    KFTypeScaleX: { values: kept.map((f) => f.scale / base), tolerance: NEAR.scale },
    KFTypeRotation: { values: kept.map((f) => f.rotation), tolerance: NEAR.rotation },
    KFTypeAlpha: { values: kept.map((f) => Math.min(1, f.alpha)), tolerance: NEAR.alpha },
  };
  /** @type {TextKeys[]} */
  const keys = [];
  for (const [property, { values, tolerance }] of Object.entries(series)) {
    const still = values.every((v) => Math.abs(v - values[0]) <= tolerance);
    if (still) continue;
    keys.push({ property: /** @type {KeyProperty} */ (property), points: keyframesOf(values, tolerance).map((i) => [i, r6(values[i])]) });
  }
  /* its place without keyframes: what most of its frames have (keyframes, where there are, say each frame's) */
  const most = (/** @type {keyof typeof series} */ key) => {
    const sorted = [...series[key].values].sort((a, b) => a - b);
    return r6(sorted[Math.floor(sorted.length / 2)]);
  };
  return {
    from, to, size: r6(px * base), keys,
    place: { x: most('KFTypePositionX'), y: most('KFTypePositionY'), scale: most('KFTypeScaleX'), rotation: most('KFTypeRotation'), alpha: most('KFTypeAlpha') },
  };
}

/* font files the editor reads (not a web font's WOFF) */
const EDITOR_FONTS = /\.(ttf|otf|ttc)$/i;

/**
 * A line of words as jianying.mjs writes it, from what sampleTextPage read: its motion (draftText), its words, its look
 * as a caption's CSS (jianyingCaptionStyle's: its size in stage px, its edge and spacing in em), its shadow, and its font:
 * the project's file the page draws it with (`ownFont`: to go beside the draft's media), else the system's of that name.
 * The editor makes words bold itself: only when the browser did (a weight the face hasn't), not for a bold face. Its
 * characters in a look of their own (`runs`): each stretch's look, font and shadow the same way.
 * `fontFile(url)`: the project file a face's address names, or null. Null when the motion can't be the editor's.
 * @param {TextLook} look
 * @param {{ stage: { w: number, h: number }, seconds: readonly number[], length: number, fade: [number, number] | null,
 *   fontFile: (url: string) => string | null }} at
 */
export async function jianyingText(look, { stage, seconds, length, fade, fontFile }) {
  const motion = draftText(look.samples, stage, look.px, { seconds, length, fade });
  if (!motion) return null;
  /* a look's font: the project's file it is drawn with, else the system's of that name; the editor makes words bold
     itself only when the browser did (a weight the face hasn't) */
  const typeOf = async (/** @type {{ family: string, weight: number, face: TextFace | null }} */ l) => {
    const file = l.face ? fontFile(l.face.url) : null;
    const own = file && EDITOR_FONTS.test(file) && existsSync(file) ? file : null;
    const faceWeight = l.face ? Math.max(...l.face.weight.split(/\s+/).map((w) => (w === 'bold' ? 700 : Number(w) || 400))) : 0;
    const font = own ? { name: l.family, path: own } : l.family ? await installedFontFile([l.family]) : undefined;
    return { font: font && await draftFont(font), own: Boolean(own), bold: l.weight >= 600 && !(own && faceWeight >= 600) };
  };
  /* of words `base` px tall: in em of them */
  const em = (/** @type {number} */ px, base = look.px) => String(Math.round((px / base) * 1e4) / 1e4);
  /** @param {TextLook | TextRunLook} l @param {boolean} bold */
  const cssOf = (l, bold) => ({
    'font-family': l.family, 'font-size': `${r6(motion.size * (l.px / look.px))}px`, 'font-weight': bold ? '700' : '400', 'font-style': l.italic ? 'italic' : 'normal',
    color: l.color, 'text-decoration': l.underline ? 'underline' : 'none', 'letter-spacing': em(look.spacing, l.px), 'text-align': look.align,
    '-webkit-text-stroke-width': em(look.stroke.px, l.px), '-webkit-text-stroke-color': look.stroke.color,
  });
  const type = await typeOf(look);
  /** @type {Record<string, string>} */
  const css = cssOf(look, type.bold);
  /* each stretch in a look of its own: a style of the editor's text for those characters */
  const runs = await Promise.all(look.runs.map(async (r) => {
    const own = await typeOf(r);
    return { from: r.from, to: r.to, css: cssOf(r, own.bold), ...(own.font ? { font: own.font } : {}), ownFont: own.own, shadow: jianyingShadow(textShadowOf(look.shadow), r.px) };
  }));
  return { motion, words: casedAs(look.words, look.transform), css, ...(type.font ? { font: type.font } : {}), ownFont: type.own, shadow: jianyingShadow(textShadowOf(look.shadow), look.px), runs };
}

/** `name`, or with a number before its extension when `taken` has it (`font (2).ttf`). @param {string} name @param {ReadonlySet<string>} taken */
export function freeName(name, taken) {
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  const used = new Set([...taken].map(exportNameKey));
  let free = name;
  for (let n = 2; used.has(exportNameKey(free)); n++) free = `${stem} (${n})${ext}`;
  return free;
}
