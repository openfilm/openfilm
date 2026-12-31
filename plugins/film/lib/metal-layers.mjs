// @ts-check
/**
 * Read the built-in timeline's flat, black stage without seeking any media. Chrome resolves the CSS, including
 * steps() and var(--clip-length), on the same local clock as timeline.mjs hold(). The caller checks the source
 * files, parses the supported filters and masks, and verifies the optional page over the picture separately.
 *
 * @typedef {{ id: string, src: string, time: number, box: [number, number, number, number],
 *   position: [number, number], fit?: 'contain'|'fill', scale: number, opacity: number, blend: string, filter: string,
 *   clip: string, mask: string, luts?: string[], behind?: Behind, look?: undefined }} PlainLayer `luts`: what its colors go through, as written
 * @typedef {{ id: string, src: string, time: number, luts?: string[], behind?: Behind, flat?: boolean, look: import('./metal-look.mjs').Looks }} LookLayer
 *   `flat`: a page of one color, over the whole stage
 * @typedef {import('./metal-look.mjs').Behind} Behind
 * @typedef {PlainLayer | LookLayer} MetalLayer
 * @typedef {{a: number, b: number, id: string, kind: string, track: number, src: string, luts?: string[], blocked?: boolean, moving?: boolean, changes?: number[],
 *   tried?: MetalLayer[] | null, fills?: MetalLayer[] | null}} MetalWindow `tried`: a clip at its start, its middle and its end,
 *   null when it is none the compositor knows; `fills`: a page that would cover the stage, were it of one color, the same way
 * @typedef {{ captions?: boolean, looks?: boolean, live?: boolean }} MetalHow What the caller's compositor draws besides
 *   plain footage: captions over it, and the looks only the Mac's has (a fade, a photo, a turned box: metal-look.mjs).
 *   `live`: a tab draws each frame of the pages while it is composed, whatever they look like. Windows reads its layers here too.
 * @typedef {string[]} Flat The clips that are pages of one color: pictures of their own, wherever they lie.
 * @typedef {{ color: string, stage: [number, number] }} Ground What the stage is under its clips, where that is not black.
 */

/** @param {{first: number, last: number, fps: number, end: number, scan: boolean, tries?: boolean, flat?: Flat, shareStills?: boolean} & MetalHow} how
 * @returns {{ frames: MetalLayer[][], overlay: boolean, ground?: Ground } | MetalWindow[] | null} */
function readLayers({ first, last, fps, end, scan, tries, captions, looks, live, shareStills, flat = [] }) {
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
  const kinds = ['video', 'sound', 'page', ...(looks ? ['still'] : [])];
  if (withText && (!text || clips.some(c => !kinds.includes(c.kind)))) return null;
  const textSections = new Set();
  /** @type {MetalWindow[]} */
  const overlays = [];
  if (text) for (const { track, el, src, changes } of text.tracks) {
    const section = sections[track];
    if (!section || section.children.length !== 2 || section.firstElementChild?.tagName !== 'TRACK'
      || section.lastElementChild !== el || getComputedStyle(el).zIndex !== String(sections.length - track)
      // The frames with footage over the captions are the browser's (metalChunks), not all of them.
      || (!(looks && scan) && active.some(({ c }) => (c.kind === 'video' || c.kind === 'still' || flat.includes(c.id)) && c.track <= track))) return null;
    textSections.add(section);
    overlays.push({ a: first, b: last, id: 'captions-' + track, kind: 'captions', src, track, changes });
  }
  // What a clip fills the stage behind it with is a canvas before it, or a group of the two: its own frames are read instead.
  const nodes = sections.filter(s => !textSections.has(s)).flatMap(s => [...s.children]).filter(n => !(looks && n.matches('canvas[data-film-fill]')));
  if (sections.some(s => s.tagName !== 'SECTION') || nodes.length !== clips.length
    || clips.some((c, i) => c.node !== nodes[i] || c.node.parentElement !== sections[c.track])) return null;
  const parents = new Set([html, body, ...active.map(({ c }) => sections[c.track]), ...textSections]);

  // Allow only simple, time-independent selectors. A rule matching hidden neighbors, for example, would make
  // a clip's look depend on which other clips were visible while we read it.
  const effects = looks ? /(?:opacity|url)\(/i : /(?:blur|drop-shadow|grayscale|invert|opacity|url)\(/i;
  const properties = looks ? /^(object-fit|object-position|opacity|mix-blend-mode|filter|clip-path|mask-(?:image|composite|size|repeat)|(?:-webkit-)?mask-position(?:-[xy])?|transform-origin|translate|rotate|scale|animation-[a-z-]+|--of-flip|--of-lut|--of-fill|--fx-[a-z]+|object-view-box|width|height|background-[a-z-]+|pointer-events|user-select|cursor|box-shadow|box-sizing|outline-(width|style|color|offset)|border(-(top|right|bottom|left|image))*-(width|style|color|radius|outset|repeat|slice|source))$/
    : /^(object-fit|object-position|opacity|mix-blend-mode|filter|clip-path|mask-image|scale|animation-[a-z-]+)$/;
  const allowed = (/** @type {CSSStyleDeclaration} */ style) => !effects.test(style.filter) && [...style].every(p => properties.test(p));
  // What a film says of its page: a reset, a color, a face for its words. How it leaves the page itself is looked at below,
  // and what a clip has of it with the clip.
  const about = (/** @type {CSSStyleRule} */ rule) => {
    const all = rule.selectorText.split(',').map(s => s.trim()), has = [...rule.style];
    return all.every(s => /^(?:html|body|:root)$/.test(s)) && has.every(p => ground.test(p))
      || all.every(s => /^(?:\*|html|body|:root|\*?::?(?:before|after))$/.test(s)) && has.every(p => /^(?:(?:margin|padding)-(?:top|right|bottom|left)|box-sizing)$/.test(p));
  };
  const ground = /^(?:(?:margin|padding)-(?:top|right|bottom|left)|background-[a-z-]+|(?:min-|max-)?(?:width|height)|overflow-[xy]|position|box-sizing|color|font-[a-z-]+|line-height|letter-spacing|text-(?:align|rendering|size-adjust)|-webkit-(?:font-smoothing|text-size-adjust)|user-select|cursor)$/;
  // Captions are elements of this page too: a rule is apart from them when it names what none of them has.
  const apart = (/** @type {string} */ s) => /^(?:video|iframe|img|audio)|#/.test(s) || (s.match(/\.[\w-]+/g) ?? []).some(name => !text.names.has(name.slice(1)));
  const blockedRules = [], filteredRules = [];
  for (const sheet of document.styleSheets) {
    if (text && text.sheets.has(sheet)) continue;
    // host.mjs filmStart installs these layout rules before the film's own CSS.
    if (sheet === document.styleSheets[0] && sheet.cssRules.length === 7
      && sheet.ownerNode?.textContent?.startsWith('html,body{margin:0;overflow:hidden}:where(body)')) continue;
    for (const rule of sheet.cssRules) {
      if (rule instanceof CSSKeyframesRule || (looks && rule instanceof CSSFontFaceRule)) continue; // check each active animation below
      if (!(rule instanceof CSSStyleRule) || rule.cssRules.length) return null;
      if (rule.selectorText === 'video, img' && rule.style.cssText === 'dynamic-range-limit: standard;') continue;
      if (looks && (rule.selectorText === '[data-film-fill-group] > *' || about(rule))) continue; // what layersOf reads without
      const selectors = rule.selectorText.split(',').map(s => s.trim());
      if (text && !selectors.every(s => /^video(?:[.#][\w-]+)*$/.test(s) || (looks && apart(s)))) return null;
      if (!selectors.every(s => /^(?:video|iframe|img|audio)?(?:[.#][\w-]+)*$/.test(s))) return null;
      // Ignore effects belonging solely to another window. A rule forcing an inactive clip visible is unsafe.
      if (rule.style.visibility) return null;
      if (!allowed(rule.style)) blockedRules.push(rule.selectorText);
      if (rule.style.filter && rule.style.filter !== 'none') filteredRules.push(rule.selectorText);
    }
  }
  const unsupported = blockedRules.join(','), filtered = filteredRules.join(',');
  /** Colors with nothing showing through, the page's first: the nearer one is what is seen under the clips. @type {string[]} */
  const grounds = [];
  for (const node of parents) {
    if (unsupported && node.matches(unsupported)) return null;
    const css = getComputedStyle(node);
    const section = node !== body && node !== html;
    if (!(node instanceof HTMLElement) || [...node.style].some(p => section ? p !== 'display' : looks ? !ground.test(p)
      : node !== body || !/^(width|height|margin-(top|right|bottom|left)|overflow-[xy]|position)$/.test(p))) return null;
    if (section ? node.tagName !== 'SECTION' || css.display !== 'contents' : css.display !== 'block') return null;
    if (css.visibility !== 'visible' || css.opacity !== '1' || css.transform !== 'none' || css.scale !== 'none'
      || css.rotate !== 'none' || css.translate !== 'none' || css.perspective !== 'none' || css.filter !== 'none'
      || css.mixBlendMode !== 'normal' || css.maskImage !== 'none' || css.clipPath !== 'none' || node.getAnimations().length
      || css.backgroundImage !== 'none' || (css.backgroundColor !== (node === body ? 'rgb(0, 0, 0)' : transparent)
        && (section || !looks || !(css.backgroundColor === transparent || /^rgb\(/.test(css.backgroundColor))))) return null;
    if (!section) {
      if (css.backgroundColor !== transparent) grounds.push(css.backgroundColor);
      const r = node.getBoundingClientRect();
      if (r.x || r.y || r.width !== width || r.height !== height) return null;
    }
  }
  if (!grounds.length) return null;
  const under = grounds[grounds.length - 1], style = document.createElement('div').style;
  // Scan only the styles available while hidden. Do not toggle visibility, flush layout for each clip, or move
  // the animation clocks until a window is sampled. Filter rules need a separate check as the host hides them.
  // A page a tab draws may look as it likes (`any`), as long as it reads nothing of the footage under it.
  const blocked = (/** @type {any} */ c, any = live) => {
    if (c.kind === 'sound') return c.node.tagName !== 'AUDIO' || getComputedStyle(c.node).display !== 'none';
    const page = c.kind === 'page', still = looks && c.kind === 'still';
    const el = /** @type {HTMLElement} */ (c.el);
    const { row, span } = c;
    if (!el || el.style.getPropertyPriority('visibility') || !(span.speed > 0) || !(c.end > c.at)
      || typeof row.src !== 'string' || !row.src || /^(?:[a-z][a-z\d+.-]*:|[\\/])/i.test(row.src) || new URL(row.src, location.href).origin !== location.origin) return true;
    if (page && any) {
      const { mixBlendMode, backdropFilter } = getComputedStyle(el);
      return el.tagName !== 'IFRAME' || c.node !== el || mixBlendMode !== 'normal' || backdropFilter !== 'none';
    }
    if ((!page && !still && c.kind !== 'video') || (c.node !== el && !(looks && c.node === el.parentElement && c.node.matches('[data-film-fill-group]'))) || (c.fade && !looks) || row.reverse || (span.clock && !looks) || row.overrides?.some((/** @type {{ at?: string }} */ o) => o.at !== undefined)
      || c.css !== (row.style ?? '')) return true;
    style.cssText = row.style ?? '';
    if (!allowed(style) || (unsupported && el.matches(unsupported))) return true;
    const css = getComputedStyle(el);
    if (page) return el.tagName !== 'IFRAME' || css.mixBlendMode !== 'normal' || css.maskImage !== 'none' || css.clipPath !== 'none'
      || (style.filter !== '' && style.filter !== 'none') || (filtered !== '' && el.matches(filtered));
    const grade = looks ? stage.colorOf(c) : null;
    if (looks && (!grade || grade.treat || (still && grade.luts.length))) return true;
    // A moving picture has a clock of its own, and a graded one goes through a filter of the page's.
    if (still) return el.tagName !== 'IMG' || !(c.nw > 0 && c.nh > 0) || c.anim || c.pictureLut || c.color || /\.svgz?(?:[?#]|$)/i.test(row.src);
    return el.tagName !== 'VIDEO' || !!c.el.controls || !!c.el.poster || (!looks && (!['cover', 'contain', 'fill'].includes(css.objectFit)
      || !['normal', 'screen'].includes(css.mixBlendMode)));
  };
  const masking = ['maskImage', 'maskSize', 'maskRepeat', 'maskPosition', 'webkitMaskPositionX', 'webkitMaskPositionY'];
  const looking = ['translate', 'rotate', 'transformOrigin', 'filter', ...masking];
  const animated = ['offset', 'computedOffset', 'easing', 'composite', 'scale', 'opacity', 'clipPath', ...(looks ? looking : [])];
  /** Where a box lies on the stage, as CSS puts its transforms together; null for one seen in perspective.
   * @param {CSSStyleDeclaration} css @param {number} w @param {number} h */
  const placed = (css, w, h) => {
    const [ox, oy] = css.transformOrigin.split(' ').map(parseFloat);
    const m = new DOMMatrix().translateSelf(ox, oy);
    if (css.translate !== 'none') {
      const [x, y = '0px', z = '0px', more] = css.translate.split(' ');
      const [dx, dy, dz] = [[x, w], [y, h], [z, 0]].map(([v, size]) => /^-?[\d.e-]+(px|%)$/.test(String(v))
        ? parseFloat(String(v)) * (String(v).endsWith('%') ? Number(size) / 100 : 1) : NaN);
      if (more || dz !== 0 || !Number.isFinite(dx + dy)) return null;
      m.translateSelf(dx, dy);
    }
    if (css.rotate !== 'none') {
      const turn = /^(?:([xyz]) )?(-?[\d.e-]+)deg$/.exec(css.rotate);
      if (!turn) return null;
      m.rotateAxisAngleSelf(turn[1] === 'x' ? 1 : 0, turn[1] === 'y' ? 1 : 0, (turn[1] ?? 'z') === 'z' ? 1 : 0, Number(turn[2]));
    }
    if (css.scale !== 'none') {
      const [x, y = x, z = 1] = css.scale.split(' ').map(Number);
      if (z !== 1) return null;
      m.scaleSelf(x, y);
    }
    m.multiplySelf(new DOMMatrixReadOnly(css.transform)).translateSelf(-ox, -oy);
    // One turned out of the stage is seen from straight before it, and has no depth of its own.
    const flat = [m.m11, m.m12, m.m21, m.m22, m.m41, m.m42];
    return !m.m14 && !m.m24 && m.m44 === 1 && flat.every(Number.isFinite) ? flat : null;
  };
  // An animation's keyframes, as the browser gives them, leave out the numbers of its own that it moves
  // (an effect's, a finish's, a color's): their rules say those.
  // Those of an effect show in the filter and the anchor the page computes.
  const own = looks ? /--(?!fx-(?:blur|brightness|contrast|saturate|hue|grayscale|invert|glow|ax|ay)\s*:)[\w-]+\s*:/ : /--[\w-]+\s*:/;
  const naming = (/** @type {RegExp} */ said) => new Set([...document.styleSheets].flatMap(sheet => [...sheet.cssRules])
    .filter(rule => rule instanceof CSSKeyframesRule && said.test(rule.cssText)).map(rule => /** @type {CSSKeyframesRule} */ (rule).name));
  const numbers = naming(own), effected = naming(/--fx-/);
  /** @param {any} c @returns {{ luts?: string[] }} */
  const lutsOf = (c) => {
    const luts = looks && (c.kind === 'video' || c.kind === 'still') ? stage.colorOf(c)?.luts : null;
    return luts?.length ? { luts } : {};
  };
  /** A clip as it is at some of its frames, or null when it is not one the compositor knows. A page has no layer of its own,
   * but for a flat one.
   * @param {any} c @param {number[]} frames @param {boolean} [even] a page read as one color @returns {MetalLayer[] | null} */
  const layersOf = (c, frames, even = false) => {
    const page = c.kind === 'page' && !even;
    if (page && live) return [];
    const el = /** @type {HTMLElement} */ (c.el);
    const { row } = c;
    const luts = lutsOf(c);
    const animations = el.getAnimations();
    if (animations.some(a => !(a instanceof CSSAnimation) || numbers.has(a.animationName) || a.playState !== 'paused' || a.currentTime == null
      || a.timeline !== document.timeline || !(a.effect instanceof KeyframeEffect) || a.effect.target !== el || a.effect.pseudoElement
      || !a.effect.getKeyframes().every(k => Object.keys(k).every(p => animated.includes(p) && !(page && p === 'clipPath'))))) return null;
    const times = animations.map(a => a.currentTime);
    const was = el.style.visibility;
    const group = c.node === el ? null : /** @type {HTMLElement} */ (c.node);
    // The host lays a clip's fade over its own opacity (timeline.mjs fadeAt). Read that one without it.
    const faded = c.faded && !page ? /** @type {const} */ ([el.style.getPropertyValue('opacity'), el.style.getPropertyPriority('opacity')]) : null;
    try {
      // The host suppresses filters on hidden clips. Restore the visibility and paused clocks on every exit.
      el.style.visibility = 'visible';
      group?.removeAttribute('data-film-fill-group');
      if (faded) {
        style.cssText = row.style ?? '';
        if (style.opacity) el.style.setProperty('opacity', style.opacity);
        else el.style.removeProperty('opacity');
      }
      const css = getComputedStyle(el), framed = looks && !page && !even;
      /* a picture's finish is registered as a number (film-doc.mjs FINISH): every element has it, at 0 */
      if ([...css].some(p => p.startsWith('--of-') && css.getPropertyValue(p) !== '0' && !(framed && (p === '--of-flip' || p === '--of-lut' || p === '--of-fill')))) return null;
      if (css.visibility !== 'visible' || css.position !== 'absolute' || css.display !== 'block' || css.left !== '0px' || css.top !== '0px'
        || css.zIndex !== String(sections.length - c.track) || ((css.translate !== 'none' || css.rotate !== 'none') && !(looks && !page))
        || css.perspective !== 'none' || css.backdropFilter !== 'none' || (!framed && (css.boxShadow !== 'none' || css.borderRadius !== '0px'
        || css.borderWidth !== '0px' || css.outlineStyle !== 'none')) || css.padding !== '0px' || css.margin !== '0px' || css.backgroundImage !== 'none'
        // Footage that fills its box leaves nothing to be seen of a color behind it.
        || (css.backgroundColor !== transparent && !(looks && c.kind === 'video' && ['cover', 'fill'].includes(css.objectFit) && css.borderWidth === '0px'))
        || (!framed && css.getPropertyValue('object-view-box') !== 'none')
        || (!framed && (!/^auto(, auto)*$/.test(css.maskSize) || !/^0% 0%(, 0% 0%)*$/.test(css.maskPosition) || !/^repeat(, repeat)*$/.test(css.maskRepeat)))
        || !/^match-source(, match-source)*$/.test(css.maskMode)
        || !/^border-box(, border-box)*$/.test(css.maskClip) || !/^border-box(, border-box)*$/.test(css.maskOrigin)
        || (css.animationName !== 'none' && !animations.length)) return null;
      const m = new DOMMatrixReadOnly(css.transform);
      const blend = css.mixBlendMode, filter = css.filter, mask = css.maskImage;
      if (page) {
        // The separate browser page paints its real placement, opacity and local animation clock.
        if (!m.is2D || m.b || m.c || !(m.a > 0 && m.d > 0) || blend !== 'normal' || filter !== 'none' || css.clipPath !== 'none' || mask !== 'none') return null;
        return [];
      }
      const [cx, cy] = css.transformOrigin.split(' ').map(parseFloat);
      const fit = css.objectFit, pos = css.objectPosition.split(' ');
      /** @param {string} line @param {string} width @param {string} color */
      const stroke = (line, width, color) => line === 'none' || width === '0px' ? null
        : line === 'solid' && /^[\d.]+px$/.test(width) ? { width: parseFloat(width), color } : undefined;
      const border = stroke(css.borderStyle, css.borderWidth, css.borderColor), outline = stroke(css.outlineStyle, css.outlineWidth, css.outlineColor);
      if (border === undefined || outline === undefined || (border && css.borderImageSource !== 'none')) return null;
      const room = border && css.boxSizing === 'content-box' ? 2 * border.width : 0;
      const x = m.e, y = m.f, w = parseFloat(css.width) + room, h = parseFloat(css.height) + room;
      if (!(w > 0 && h > 0)) return null;
      const dressed = border || outline || css.boxShadow !== 'none' || css.borderRadius !== '0px' || /blur|drop-shadow/.test(filter);
      const dress = { view: css.getPropertyValue('object-view-box'), radius: [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomRightRadius, css.borderBottomLeftRadius],
        shadow: css.boxShadow, border, outline: outline && { ...outline, offset: parseFloat(css.outlineOffset) } };
      // Footage upright in its box, sized about its middle, at most cut to a shape.
      const plain = c.kind === 'video' && !dressed && m.is2D && !m.b && !m.c && m.a === 1 && m.d === 1
        && Math.abs(cx - (x + w / 2)) <= 0.001 && Math.abs(cy - (y + h / 2)) <= 0.001
        && (fit === 'cover' || fit === 'contain' || fit === 'fill') && pos.length === 2 && pos.every(p => /^\d+(?:\.\d+)?%$/.test(p) && parseFloat(p) <= 100)
        && ['normal', 'screen'].includes(blend) && css.translate === 'none' && css.rotate === 'none'
        && !(looks && (/grayscale|invert/.test(filter) || css.clipPath !== 'none' || mask !== 'none' || css.getPropertyValue('object-view-box') !== 'none'
          || animations.some(a => effected.has(/** @type {CSSAnimation} */ (a).animationName)
            || /** @type {KeyframeEffect} */ (a.effect).getKeyframes().some(k => 'clipPath' in k || looking.some(p => p in k)))));
      if (!plain && !looks) return null;
      const u = parseFloat(pos[0]) / 100, v = parseFloat(pos[1]) / 100, filled = framed && css.getPropertyValue('--of-fill') !== '';
      /** @type {MetalLayer[]} */
      const layers = [];
      // Within this synchronous read, a still has no source clock and gainAt is constant without a fade.
      // Share its object over the wire. A new read samples the DOM again, even for the same clip and file.
      const fixed = shareStills && c.kind === 'still' && !animations.length && !c.fade && !filled;
      for (const f of frames) {
        if (fixed && layers.length) { layers.push(layers[0]); continue; }
        const local = Math.max(0, at(f) - c.at);
        for (const animation of animations) animation.currentTime = stage.animationTime(c, animation, local);
        const time = c.kind === 'still' || even ? 0 : Math.floor((stage.source(c, at(f)) + nudge) * 1e6 + 1e-3);
        if (!Number.isSafeInteger(time) || time < 0) return null;
        const back = filled ? stage.behind(c) : null, behind = back && { behind: { ...back, stage: [width, height], filter: css.filter } };
        if (!plain) {
          const matrix = placed(css, w, h);
          if (!matrix) return null;
          const [a, b, m, d, e, f0] = matrix;
          if (even && (b || m || !(a > 0 && d > 0) || e > 0 || f0 > 0 || e + a * w < width || f0 + d * h < height
            || css.filter !== 'none' || css.clipPath !== 'none' || css.maskImage !== 'none')) return null;
          layers.push({ id: c.id, src: row.src, time, ...luts, ...behind, ...(even ? { flat: true } : {}), look: { still: c.kind === 'still' || even, natural: even ? [1, 1] : [c.nw, c.nh], box: [w, h], matrix, fit,
            position: css.objectPosition, opacity: Number(css.opacity) * stage.gain(c, at(f)), blend, filter: css.filter, clip: css.clipPath,
            mask: css.maskImage, meets: css.maskComposite, tile: [css.maskSize, css.maskPosition, css.maskRepeat], ...dress,
            ...(/^[xy] /.test(css.rotate) ? { deep: true } : {}) } });
          continue;
        }
        const scale = css.scale === 'none' ? 1 : Number(css.scale);
        if (!(scale > 0 && Number.isFinite(scale))) return null;
        layers.push({ id: c.id, src: row.src, time, ...luts, ...behind, box: [x, y, w, h], position: [u, v],
          ...(fit === 'cover' ? {} : { fit }), scale, opacity: Number(css.opacity) * stage.gain(c, at(f)), blend, filter, clip: css.clipPath, mask });
      }
      return layers;
    } finally {
      animations.forEach((a, i) => { a.currentTime = times[i]; });
      el.style.visibility = was;
      group?.setAttribute('data-film-fill-group', '');
      if (faded) el.style.setProperty('opacity', ...faded);
    }
  };
  if (scan) return [...overlays, ...active.flatMap(({ c, a, b }) => {
    /** @type {MetalWindow} */
    const window = { a, b, id: c.id, kind: c.kind, track: c.track, src: c.row.src, ...lutsOf(c) };
    if (blocked(c)) return [{ ...window, blocked: true }];
    const some = [...new Set([a, (a + b) >> 1, b - 1])];
    if (tries && (c.kind === 'video' || c.kind === 'still')) return [{ ...window, tried: layersOf(c, some) }];
    if (c.kind !== 'page') return [window];
    if (tries && !blocked(c, false)) window.fills = layersOf(c, some, true);
    if (c.moves) return [{ ...window, moving: true }];
    // A page's picture changes with each frame of its fades, and stands between them.
    const from = c.fade ? Math.min(b, Math.max(a, boundary(c.at + c.fade[0]))) : a;
    const to = c.fade ? Math.min(b, Math.max(from, boundary(c.at + c.span.length - c.fade[1], true))) : b;
    return [{ ...window, b: from, moving: true }, { ...window, a: from, b: to }, { ...window, a: to, moving: true }].filter(w => w.a < w.b);
  })];

  // The browser flattens the pages to a single transparent image. No video may need to paint above it.
  const front = new Float64Array(last - first).fill(Infinity);
  let footage = false, overlay = !!text;
  const even = (/** @type {any} */ c) => c.kind === 'page' && flat.includes(c.id);
  for (const { c, a, b } of active) {
    if (blocked(c)) return null;
    if (c.kind === 'video' || c.kind === 'still' || even(c)) {
      footage = true;
      for (let f = a; f < b; f++) front[f - first] = Math.min(front[f - first], c.track);
    }
  }
  for (const { c, a, b } of active) if (c.kind === 'page' && !even(c)) {
    overlay = true;
    for (let f = a; f < b; f++) if (c.track >= front[f - first]) return null;
  }
  if (!footage && !overlay) return null;
  /** @type {MetalLayer[][]} */
  const result = Array.from({ length: last - first }, () => []);
  // Track zero paints last. Clips in one track paint in document order.
  for (const { c, a, b } of active.sort((x, y) => y.c.track - x.c.track)) {
    if (c.kind === 'sound') continue;
    const layers = layersOf(c, Array.from({ length: b - a }, (_, i) => a + i), even(c));
    if (!layers) return null;
    for (const [i, layer] of layers.entries()) {
      const below = result[a - first + i];
      if (!looks && below.length >= 3) return null;
      below.push(layer);
    }
  }
  return { frames: result, overlay, ...(under === 'rgb(0, 0, 0)' ? {} : { ground: { color: under, stage: [width, height] } }) };
}

/** @param {number} first @param {number} last @param {number} fps @param {number} end */
const valid = (first, last, fps, end) => Number.isSafeInteger(first) && first >= 0 && Number.isSafeInteger(last) && last > first
  && Number.isFinite(fps) && fps > 0 && Number.isFinite(end) && end > 0;

/** Active clips on [first, last), in document order. No media seeks, and no animation sampling but at the three frames of
 * a clip that `tries` asks for.
 * @param {import('playwright-core').Page} page @param {number} first @param {number} last @param {number} fps @param {number} end */
export async function metalWindows(page, first, last, fps, end, captions = false, looks = false, tries = false, live = false) {
  if (!valid(first, last, fps, end)) return null;
  const result = await page.evaluate(readLayers, { first, last, fps, end, scan: true, tries, captions, looks, live }).catch(() => null);
  return Array.isArray(result) ? result : null;
}

/** @param {import('playwright-core').Page} page @param {number} frames @param {number} fps @param {number} end @param {number} [first]
 * @param {boolean} [captions] @param {boolean} [looks] @param {Flat} [flat] @param {boolean} [live] */
export async function metalLayers(page, frames, fps, end, first = 0, captions = false, looks = false, flat = [], live = false) {
  const last = first + frames;
  if (!valid(first, last, fps, end)) return null;
  const result = await page.evaluate(readLayers, { first, last, fps, end, scan: false, captions, looks, flat, live,
    shareStills: looks && process.platform === 'darwin' && process.arch === 'arm64' }).catch(() => null);
  return Array.isArray(result) ? null : result;
}
