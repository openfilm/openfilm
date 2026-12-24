// @ts-check
/**
 * Read the built-in timeline's flat, black stage without seeking any media. Chrome resolves the CSS, including
 * steps() and var(--clip-length), on the same local clock as timeline.mjs hold(). The caller checks the source
 * files, parses the supported filters and masks, and verifies the optional page over the picture separately.
 *
 * @typedef {{ id: string, src: string, time: number, box: [number, number, number, number],
 *   position: [number, number], fit?: 'contain'|'fill', scale: number, opacity: number, blend: string, filter: string,
 *   clip: string, mask: string }} MetalLayer
 * @typedef {{a: number, b: number, id: string, kind: string, track: number, src: string, blocked?: boolean, moving?: boolean, changes?: number[]}} MetalWindow
 */

/** @param {{first: number, last: number, fps: number, end: number, scan: boolean, captions: boolean}} how
 * @returns {{ frames: MetalLayer[][], overlay: boolean } | MetalWindow[] | null} */
function readLayers({ first, last, fps, end, scan, captions }) {
  const W = /** @type {any} */ (window);
  const stage = W.__filmEditor?.stage;
  if (!stage) return null;
  const clips = /** @type {any[]} */ (stage.clips());
  const at = (/** @type {number} */ f) => Math.min(f / fps, end - 1e-4);
  // The first tick at or after a cut. Multiplying by fps and rounding up is off by one at some exact cuts.
  const boundary = (/** @type {number} */ t, after = false) => {
    let lo = first, hi = last;
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 2);
      if (after ? at(mid) <= t : at(mid) < t) lo = mid + 1; else hi = mid;
    }
    return lo;
  };
  const active = [];
  for (const c of clips) {
    const start = c.pictureAt ?? c.at, stop = c.pictureEnd ?? c.end;
    if (c.hidden || c.disabled || c.missing || stop <= at(first) || start > at(last - 1)) continue;
    if (!Number.isFinite(c.at) || !Number.isFinite(c.end)) return null;
    const a = boundary(start), b = boundary(stop);
    if (a < b) active.push({ c, a, b });
  }
  const nudge = W.filmHost?.seekNudge;
  if (!Number.isFinite(nudge) || document.adoptedStyleSheets.length) return null;
  const { width, height } = W.film;
  const { body, documentElement: html } = document;
  const sections = [...body.children];
  const transparent = 'rgba(0, 0, 0, 0)';
  // A caption layer is present even between cues. The alpha tab draws titles and text together
  // in track order. Neither can be flattened over footage that should cover it.
  const withText = !!document.querySelector('track, [data-film-captions]') || stage.captions().length;
  const text = withText && captions && stage.captionPlan(scan ? boundary : null);
  if (withText && (!text || clips.some(c => !['video', 'sound', 'page'].includes(c.kind)))) return null;
  const textSections = new Set();
  /** @type {MetalWindow[]} */
  const overlays = [];
  if (text) for (const { track, el, src, changes } of text.tracks) {
    const section = sections[track];
    if (!section || section.children.length !== 2 || section.firstElementChild?.tagName !== 'TRACK'
      || section.lastElementChild !== el || getComputedStyle(el).zIndex !== String(sections.length - track)
      || active.some(({ c }) => c.kind === 'video' && c.track <= track)) return null;
    textSections.add(section);
    overlays.push({ a: first, b: last, id: 'captions-' + track, kind: 'captions', src, track, changes });
  }
  const nodes = sections.filter(s => !textSections.has(s)).flatMap(s => [...s.children]);
  if (sections.some(s => s.tagName !== 'SECTION') || nodes.length !== clips.length
    || clips.some((c, i) => c.node !== nodes[i] || c.node.parentElement !== sections[c.track])) return null;
  const parents = new Set([html, body, ...active.map(({ c }) => sections[c.track]), ...textSections]);

  // Allow only simple, time-independent selectors. A rule matching hidden neighbors, for example, would make
  // a clip's look depend on which other clips were visible while we read it.
  const allowed = (/** @type {CSSStyleDeclaration} */ style) => !/(?:blur|drop-shadow|grayscale|invert|opacity|url)\(/i.test(style.filter) && [...style].every(p =>
    /^(object-fit|object-position|opacity|mix-blend-mode|filter|clip-path|mask-image|scale|animation-[a-z-]+)$/.test(p));
  const blockedRules = [], filteredRules = [];
  for (const sheet of document.styleSheets) {
    if (text && text.sheets.has(sheet)) continue;
    // host.mjs filmStart installs these layout rules before the film's own CSS.
    if (sheet === document.styleSheets[0] && sheet.cssRules.length === 7
      && sheet.ownerNode?.textContent?.startsWith('html,body{margin:0;overflow:hidden}:where(body)')) continue;
    for (const rule of sheet.cssRules) {
      if (rule instanceof CSSKeyframesRule) continue; // check each active animation below
      if (!(rule instanceof CSSStyleRule) || rule.cssRules.length) return null;
      if (rule.selectorText === 'video, img' && rule.style.cssText === 'dynamic-range-limit: standard;') continue;
      if (text && !rule.selectorText.split(',').every(s => /^video(?:[.#][\w-]+)*$/.test(s.trim()))) return null;
      if (!rule.selectorText.split(',').every(s => /^(?:video|iframe|img|audio)?(?:[.#][\w-]+)*$/.test(s.trim()))) return null;
      // Ignore effects belonging solely to another window. A rule forcing an inactive clip visible is unsafe.
      if (rule.style.visibility) return null;
      if (!allowed(rule.style)) blockedRules.push(rule.selectorText);
      if (rule.style.filter && rule.style.filter !== 'none') filteredRules.push(rule.selectorText);
    }
  }
  const unsupported = blockedRules.join(','), filtered = filteredRules.join(',');
  for (const node of parents) {
    if (unsupported && node.matches(unsupported)) return null;
    const css = getComputedStyle(node);
    const section = node !== body && node !== html;
    if (!(node instanceof HTMLElement) || [...node.style].some(p => section ? p !== 'display'
      : node !== body || !/^(width|height|margin-(top|right|bottom|left)|overflow-[xy]|position)$/.test(p))) return null;
    if (section ? node.tagName !== 'SECTION' || css.display !== 'contents' : css.display !== 'block') return null;
    if (css.visibility !== 'visible' || css.opacity !== '1' || css.transform !== 'none' || css.scale !== 'none'
      || css.rotate !== 'none' || css.translate !== 'none' || css.perspective !== 'none' || css.filter !== 'none'
      || css.mixBlendMode !== 'normal' || css.maskImage !== 'none' || css.clipPath !== 'none' || node.getAnimations().length
      || css.backgroundImage !== 'none' || css.backgroundColor !== (node === body ? 'rgb(0, 0, 0)' : transparent)) return null;
    if (!section) {
      const r = node.getBoundingClientRect();
      if (r.x || r.y || r.width !== width || r.height !== height) return null;
    }
  }
  const style = document.createElement('div').style;
  // Scan only the styles available while hidden. Do not toggle visibility, flush layout for each clip, or move
  // the animation clocks until a window is sampled. Filter rules need a separate check as the host hides them.
  const blocked = (/** @type {any} */ c) => {
    if (c.kind === 'sound') return c.node.tagName !== 'AUDIO' || getComputedStyle(c.node).display !== 'none';
    const page = c.kind === 'page';
    const el = /** @type {HTMLElement} */ (c.el);
    const { row, span } = c;
    if ((!page && c.kind !== 'video') || !el || c.node !== el || c.fade || row.reverse || span.clock || row.overrides?.some((/** @type {{ at?: string }} */ o) => o.at !== undefined)
      || c.css !== (row.style ?? '') || el.style.getPropertyPriority('visibility')
      || !(span.speed > 0) || !(c.end > c.at) || typeof row.src !== 'string' || !row.src || /^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(row.src)
      || new URL(row.src, location.href).origin !== location.origin) return true;
    style.cssText = row.style ?? '';
    if (!allowed(style) || (unsupported && el.matches(unsupported))) return true;
    const css = getComputedStyle(el);
    if (page) return el.tagName !== 'IFRAME' || css.mixBlendMode !== 'normal' || css.maskImage !== 'none' || css.clipPath !== 'none'
      || (style.filter !== '' && style.filter !== 'none') || (filtered !== '' && el.matches(filtered));
    return el.tagName !== 'VIDEO' || !!c.el.controls || !!c.el.poster || !['cover', 'contain', 'fill'].includes(css.objectFit)
      || !['normal', 'screen'].includes(css.mixBlendMode);
  };
  if (scan) return [...overlays, ...active.map(({ c, a, b }) => ({ a, b, id: c.id, kind: c.kind, track: c.track, src: c.row.src,
    ...(c.kind === 'page' && c.moves ? { moving: true } : {}),
    ...(blocked(c) ? { blocked: true } : {}) }))];

  // The browser flattens the pages to a single transparent image. No video may need to paint above it.
  const front = new Float64Array(last - first).fill(Infinity);
  let video = false, overlay = !!text;
  for (const { c, a, b } of active) {
    if (blocked(c)) return null;
    if (c.kind === 'video') {
      video = true;
      for (let f = a; f < b; f++) front[f - first] = Math.min(front[f - first], c.track);
    }
  }
  for (const { c, a, b } of active) if (c.kind === 'page') {
    overlay = true;
    for (let f = a; f < b; f++) if (c.track >= front[f - first]) return null;
  }
  if (!video && !overlay) return null;
  /** @type {MetalLayer[][]} */
  const result = Array.from({ length: last - first }, () => []);
  const properties = ['offset', 'computedOffset', 'easing', 'composite', 'scale', 'opacity', 'clipPath'];
  // An animation's keyframes, as the browser gives them, leave out the numbers of its own that it moves
  // (an effect's, a finish's, a color's): their rules say those.
  const numbers = new Set([...document.styleSheets].flatMap(sheet => [...sheet.cssRules])
    .filter(rule => rule instanceof CSSKeyframesRule && /--[\w-]+\s*:/.test(rule.cssText)).map(rule => /** @type {CSSKeyframesRule} */ (rule).name));
  // Track zero paints last. Clips in one track paint in document order.
  for (const { c, a, b } of active.sort((x, y) => y.c.track - x.c.track)) {
    if (c.kind === 'sound') continue;
    const page = c.kind === 'page';
    const el = /** @type {HTMLElement} */ (c.el);
    const { row, span } = c;
    const animations = el.getAnimations();
    if (animations.some(a => !(a instanceof CSSAnimation) || numbers.has(a.animationName) || a.playState !== 'paused' || a.currentTime == null
      || a.timeline !== document.timeline || !(a.effect instanceof KeyframeEffect) || a.effect.target !== el || a.effect.pseudoElement
      || !a.effect.getKeyframes().every(k => Object.keys(k).every(p => properties.includes(p) && !(page && p === 'clipPath'))))) return null;
    const times = animations.map(a => a.currentTime);
    const was = el.style.visibility;
    try {
      // The host suppresses filters on hidden clips. Restore the visibility and paused clocks on every exit.
      el.style.visibility = 'visible';
      const css = getComputedStyle(el);
      /* a picture's finish is registered as a number (film-doc.mjs FINISH): every element has it, at 0 */
      if ([...css].some(p => p.startsWith('--of-') && css.getPropertyValue(p) !== '0')) return null;
      if (css.visibility !== 'visible' || css.position !== 'absolute' || css.display !== 'block' || css.left !== '0px' || css.top !== '0px'
        || css.zIndex !== String(sections.length - c.track) || css.translate !== 'none' || css.rotate !== 'none'
        || css.perspective !== 'none' || css.backdropFilter !== 'none' || css.boxShadow !== 'none' || css.borderRadius !== '0px'
        || css.borderWidth !== '0px' || css.padding !== '0px' || css.margin !== '0px' || css.backgroundImage !== 'none'
        || css.backgroundColor !== transparent || css.getPropertyValue('object-view-box') !== 'none'
        || css.maskSize !== 'auto' || css.maskMode !== 'match-source' || css.maskPosition !== '0% 0%'
        || css.maskClip !== 'border-box' || css.maskOrigin !== 'border-box' || css.maskRepeat !== 'repeat'
        || (css.animationName !== 'none' && !animations.length)) return null;
      const m = new DOMMatrixReadOnly(css.transform);
      if (!m.is2D || m.b || m.c || !(m.a > 0 && m.d > 0)) return null;
      const blend = css.mixBlendMode, filter = css.filter, mask = css.maskImage;
      if (page) {
        // The separate browser page paints its real placement, opacity and local animation clock.
        if (blend !== 'normal' || filter !== 'none' || css.clipPath !== 'none' || mask !== 'none') return null;
        continue;
      }
      if (m.a !== 1 || m.d !== 1) return null;
      const x = m.e, y = m.f, w = parseFloat(css.width), h = parseFloat(css.height);
      const [cx, cy] = css.transformOrigin.split(' ').map(parseFloat);
      if (!(w > 0 && h > 0 && Math.abs(cx - (x + w / 2)) <= 0.001 && Math.abs(cy - (y + h / 2)) <= 0.001)) return null;
      const fit = css.objectFit, pos = css.objectPosition.split(' ');
      if ((fit !== 'cover' && fit !== 'contain' && fit !== 'fill') || pos.length !== 2 || pos.some(p => !/^\d+(?:\.\d+)?%$/.test(p) || parseFloat(p) > 100)
        || !['normal', 'screen'].includes(blend)) return null;
      const u = parseFloat(pos[0]) / 100, v = parseFloat(pos[1]) / 100;
      for (let f = a; f < b; f++) {
        const local = Math.max(0, at(f) - c.at);
        for (const animation of animations) animation.currentTime = local * 1000;
        const scale = css.scale === 'none' ? 1 : Number(css.scale);
        if (!(scale > 0 && Number.isFinite(scale))) return null;
        // Match sourceAt() for forward video. Hold the last picture without moving the cut or pausing animations.
        const source = Math.min(span.from + local * span.speed, span.lastSeek ?? Infinity);
        const time = Math.floor((source + nudge) * 1e6 + 1e-3);
        if (!Number.isSafeInteger(time) || time < 0) return null;
        if (result[f - first].length >= 3) return null;
        result[f - first].push({ id: c.id, src: row.src, time, box: [x, y, w, h], position: [u, v],
          ...(fit === 'cover' ? {} : { fit }), scale, opacity: Number(css.opacity), blend, filter, clip: css.clipPath, mask });
      }
    } finally {
      animations.forEach((a, i) => { a.currentTime = times[i]; });
      el.style.visibility = was;
    }
  }
  return { frames: result, overlay };
}

/** @param {number} first @param {number} last @param {number} fps @param {number} end */
const valid = (first, last, fps, end) => Number.isSafeInteger(first) && first >= 0 && Number.isSafeInteger(last) && last > first
  && Number.isFinite(fps) && fps > 0 && Number.isFinite(end) && end > 0;

/** Active clips on [first, last), in document order. No media seeks or animation sampling.
 * @param {import('playwright-core').Page} page @param {number} first @param {number} last @param {number} fps @param {number} end */
export async function metalWindows(page, first, last, fps, end, captions = false) {
  if (!valid(first, last, fps, end)) return null;
  const result = await page.evaluate(readLayers, { first, last, fps, end, scan: true, captions }).catch(() => null);
  return Array.isArray(result) ? result : null;
}

/** @param {import('playwright-core').Page} page @param {number} frames @param {number} fps @param {number} end @param {number} [first] */
export async function metalLayers(page, frames, fps, end, first = 0, captions = false) {
  const last = first + frames;
  if (!valid(first, last, fps, end)) return null;
  const result = await page.evaluate(readLayers, { first, last, fps, end, scan: false, captions }).catch(() => null);
  return Array.isArray(result) ? null : result;
}
