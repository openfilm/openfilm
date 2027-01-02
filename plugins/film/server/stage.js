/*
 * Studio's stage inside the film's timeline page (plugins/film/lib/timeline.mjs), injected after bridge.js. The editor runs on
 * another origin and cannot touch the picture's DOM, so what the stage needs of it lives here: what is under a point,
 * what a layer is (its kind, words, style, override, parents), where it is drawn, a move / scale / turn / style / text
 * shown before it is kept, the in-place text box, and the keys pressed while the picture has focus.
 *
 * Nothing here writes film.html: a change is only shown (as a preview of the clip's `overrides`, or a clip placed in a
 * box) until the editor keeps it, and the film's next update takes the shown change back.
 *
 *   editor → { source: 'openfilm-studio', type: 'stage', seq, op, ...args }    (ops below, at `ops`)
 *   film   → { source: 'openfilm-film', type: 'stage', seq, result }           the answer (null when nothing)
 *            { type: 'stage-event', event: 'typing', handle, value }   the words of an in-place edit as they are typed
 *            { type: 'stage-event', event: 'text', handle, commit, value?, before? }   an in-place edit ended
 *            { type: 'stage-event', event: 'key', key, code, repeat, metaKey, ctrlKey, shiftKey, altKey }
 *                                                   a key pressed in the picture (not while typing in it)
 *            { type: 'stage-event', event: 'wheel', x, y, deltaX, deltaY, deltaMode, ctrlKey, metaKey, shiftKey, buttons }
 *                                                   a wheel or pinch over the picture (the viewer's zoom)
 *
 * Points and boxes are in stage px (the film's own size, before the editor scales its frame). A layer is named by a
 * `handle` (a number, good while its element is in the page) and by `loc`: its selector, with `#n` when the selector
 * finds several (the override target `{ at, n }`).
 *
 * Only the editor's origin is listened to and answered (the server puts it in for EDITOR).
 */
(() => {
  const EDITOR = __EDITOR__;
  const BLUE = '#0d99ff';
  const post = (message) => parent.postMessage({ source: 'openfilm-film', ...message }, EDITOR);
  const editor = () => window.__filmEditor;
  const hooks = () => window.__filmEditor?.stage;
  const clips = () => hooks()?.clips() ?? [];

  /* ── handles: a number per element, kept weakly; counted from this load of the film's own base (its `load`, see
     editor/Preview), so a handle the editor kept from an earlier load names nothing here, and the layer is found by its
     selector instead ── */
  let nextHandle = (Number(new URL(location.href).searchParams.get('load')) || 0) * 2 ** 32 + 1;
  const byHandle = new Map();
  const handles = new WeakMap();
  const handleOf = (el) => {
    let h = handles.get(el);
    if (!h) {
      h = nextHandle++;
      handles.set(el, h);
      byHandle.set(h, new WeakRef(el));
      if (byHandle.size > 4000) for (const [k, ref] of byHandle) if (!ref.deref()?.isConnected) byHandle.delete(k);
    }
    return h;
  };
  const nodeOf = (h) => {
    if (h == null) return null;
    const el = byHandle.get(h)?.deref();
    return el?.isConnected ? el : null;
  };
  const clipOfNode = (el) => clips().find((c) => c.kind === 'page' && c.win === el?.ownerDocument?.defaultView) ?? null;
  const clipById = (id) => clips().find((c) => c.id === id) ?? null;

  /* ── a clip on the stage: its placement maps its own px to stage px ── */
  /* where the clip's element draws, as the browser applies it: about its transform-origin (the film places a scaled or
     turned clip about its middle, timeline.mjs place), its translate, rotate and scale, then its transform (as
     timeline.mjs matrixOf), so a point is found in the clip where it is drawn */
  const matrixOf = (c) => {
    const css = getComputedStyle(c.el);
    const [ox = 0, oy = 0] = css.transformOrigin.split(' ').map(parseFloat);
    const m = new DOMMatrix().translateSelf(ox, oy);
    if (css.translate && css.translate !== 'none') {
      const [x = '0', y = '0', z = '0'] = css.translate.split(' ');
      m.translateSelf(parseFloat(x), parseFloat(y), parseFloat(z));
    }
    if (css.rotate && css.rotate !== 'none') {
      const parts = css.rotate.split(' ');
      const deg = parseFloat(parts.pop() ?? '0');
      const axis = parts.length === 3 ? parts.map(Number) : parts[0] === 'x' ? [1, 0, 0] : parts[0] === 'y' ? [0, 1, 0] : [0, 0, 1];
      m.rotateAxisAngleSelf(axis[0], axis[1], axis[2], deg);
    }
    if (css.scale && css.scale !== 'none') {
      const [sx, sy = sx, sz = '1'] = css.scale.split(' ');
      m.scaleSelf(parseFloat(sx), parseFloat(sy), parseFloat(sz));
    }
    return m.multiplySelf(new DOMMatrix(css.transform === 'none' ? undefined : css.transform)).translateSelf(-ox, -oy);
  };
  const mapPoint = (M, x, y) => { const p = M.transformPoint(new DOMPoint(x, y)); return { x: p.x, y: p.y }; };
  /** A box in the clip's px → the stage box around it. */
  const mapRect = (M, r) => {
    const pts = [[r.left, r.top], [r.left + r.width, r.top], [r.left + r.width, r.top + r.height], [r.left, r.top + r.height]]
      .map(([x, y]) => mapPoint(M, x, y));
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
  };
  /** A frame (center, size, turn) in the clip's px → the same frame on the stage (the clip's turn and scale added). */
  const mapFrame = (M, f) => {
    const rad = (f.r * Math.PI) / 180;
    const ux = { x: Math.cos(rad), y: Math.sin(rad) };
    const uy = { x: -Math.sin(rad), y: Math.cos(rad) };
    const at = (kx, ky) => mapPoint(M, f.cx + (ux.x * kx * f.w + uy.x * ky * f.h) / 2, f.cy + (ux.y * kx * f.w + uy.y * ky * f.h) / 2);
    const c = mapPoint(M, f.cx, f.cy);
    const p0 = at(-1, -1);
    const p1 = at(1, -1);
    const p3 = at(-1, 1);
    const r = (Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180) / Math.PI;
    return { cx: c.x, cy: c.y, w: Math.hypot(p1.x - p0.x, p1.y - p0.y), h: Math.hypot(p3.x - p0.x, p3.y - p0.y), r: Math.abs(r) < 1e-6 ? 0 : r };
  };
  const clipTurn = (M) => (Math.atan2(M.b, M.a) * 180) / Math.PI;
  const clipScale = (M) => Math.hypot(M.a, M.b) || 1;

  /** The picture clips a person sees now, the top one first (track 0 is on top). */
  const shown = () => clips()
    .filter((c) => c.el && c.kind !== 'sound' && c.el.style.visibility === 'visible' && !(Number(c.el.style.opacity || 1) <= 0))
    .sort((a, b) => a.ti - b.ti);
  /** The top clip under a stage point, by its placed box (a full-frame video draws nothing a point test could find). */
  const clipAt = (x, y, pictures = false) => {
    for (const c of shown()) {
      if (pictures && c.kind === 'page') continue;
      const p = matrixOf(c).inverse().transformPoint(new DOMPoint(x, y));
      if (p.x >= 0 && p.y >= 0 && p.x <= c.w && p.y <= c.h) return c;
    }
    return null;
  };

  /* ── a page's layers (ported from the old Studio's stage-dom / stage-inspect) ── */
  const SKIP = new Set(['script', 'style', 'link', 'meta', 'template', 'noscript', 'title', 'head', 'br', 'wbr']);
  const IMAGE_TAGS = new Set(['img', 'video', 'canvas', 'picture']);
  const SHAPE_TAGS = new Set(['svg', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'g', 'text', 'tspan', 'use']);
  const SVG_TEXT_TAGS = new Set(['text', 'tspan', 'textpath']);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const INLINE = new Set(['BR', 'WBR', 'EM', 'STRONG', 'B', 'I', 'U', 'S', 'SPAN', 'SMALL', 'SUP', 'SUB', 'A', 'MARK', 'CODE', 'ABBR', 'Q', 'TIME']);
  const EDITOR_ATTR = 'data-openfilm-text-editor';
  /** A part of an element's words the film animates on its own (an override's split, plugins/film/lib/overrides.mjs). */
  const PART_ATTR = 'data-film-part';
  /** Characters of a line in a look of their own (an override's runs, overrides.mjs): still the line's words, no layer. */
  const RUN_ATTR = 'data-film-run';
  const ownPart = (node) => node.hasAttribute(PART_ATTR) || node.hasAttribute(RUN_ATTR);
  const LIMIT = 1500;
  /** At most this many custom properties, and as many words, as a page's template controls. */
  const CONTROLS = 40;

  const view = (el) => el.ownerDocument.defaultView;
  const css = (el) => view(el).getComputedStyle(el);
  const tagKind = (tag) => (IMAGE_TAGS.has(tag) ? 'image' : SHAPE_TAGS.has(tag) ? 'shape' : null);
  const isSvgText = (el) => el.namespaceURI === SVG_NS && SVG_TEXT_TAGS.has(el.localName.toLowerCase());
  const isGroup = (el) => Boolean(el?.hasAttribute?.('data-group'));
  const kebab = (key) => key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);

  /**
   * A copy a page draws of its own words (letters coming in one by one over a line left see-through): hidden from
   * reading and from the pointer. The line it copies is the layer; the copy follows it.
   */
  const drawnCopy = (el) => {
    const copy = el.closest('[aria-hidden="true"]');
    return Boolean(copy) && css(copy).pointerEvents === 'none';
  };
  /** Every element of a page that can be a layer, in document order. */
  const layersOf = (doc) => {
    const out = [];
    if (!doc.body) return out;
    for (const el of doc.body.querySelectorAll('*')) {
      if (out.length >= LIMIT) break;
      if (SKIP.has(el.localName.toLowerCase()) || el.hasAttribute(EDITOR_ATTR) || el.closest(`[${EDITOR_ATTR}]`) || el.closest(`[${RUN_ATTR}]`) || drawnCopy(el)) continue;
      out.push(el);
    }
    return out;
  };

  /** Faded out to nothing, here or on the way up: not hit, not framed. */
  const invisible = (el) => {
    for (let node = el; node; node = node.parentElement) {
      if (!(Number.parseFloat(css(node).opacity) > 0)) return true;
      if (node === el.ownerDocument.documentElement) break;
    }
    return false;
  };

  const collapse = (raw) => raw.replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').trim();
  /** The words on an element as written, line breaks kept (`<br>` and block children both break a line). */
  const stageText = (el) => {
    let out = '';
    el.childNodes.forEach((node) => {
      if (node.nodeType === 3) { out += node.nodeValue ?? ''; return; }
      if (node.nodeType !== 1) return;
      if (node.localName === 'br') { out += '\n'; return; }
      /* a part the film split its words into, or characters in a look of their own (plugins/film/lib/overrides.mjs):
         still those words */
      if (ownPart(node)) { out += node.textContent ?? ''; return; }
      const display = css(node).display;
      if (!display.startsWith('inline') && display !== 'contents' && out && !out.endsWith('\n')) out += '\n';
      out += stageText(node);
    });
    return collapse(out);
  };
  /** An element's own words: all of them, or, when it holds inline parts (`<em>`, `<br>`…), those written in it. */
  const ownWords = (el) => [...el.childNodes].filter((n) => n.nodeType === 3 || (n.nodeType === 1 && ownPart(n)))
    .map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim();
  /* an icon beside the words (a badge's ✓, a button's arrow) does not stop them being the element's text: its own
     words are typed in place, and the icon stays (a text override changes the element's own words only) */
  const ICON = new Set(['svg', 'img']);
  /** Words alone, or lines between <br>s: a `text` override changes all of them, a <br> at each line break. */
  const onlyBreaks = (el) => [...el.children].every((ch) => ch.localName === 'br' || ownPart(ch));
  /* words of its own beside blocks of their own (a title with its subtitle written inside it) are its text too: the
     blocks are layers of their own, and a text override changes its own words only */
  const textOf = (el) => (onlyBreaks(el) ? stageText(el) : ownWords(el));
  /** The blocks written inside a line of words (a subtitle inside its title): layers of their own. */
  const blocksOf = (el) => [...el.children].filter((ch) => !INLINE.has(ch.tagName) && !ICON.has(ch.localName) && !SKIP.has(ch.localName.toLowerCase()));
  /** Those shown now: still shown while the line's own words are typed. */
  const blocksIn = (el) => blocksOf(el).filter((ch) => css(ch).visibility === 'visible');
  /**
   * A line of words with blocks written inside it: its own words are the layer (its box hugs them, the inspector shows
   * them), and the blocks in it stay where they are and as they look when it is moved or restyled (holdBlocks).
   */
  const mixedText = (el) => el.namespaceURI !== SVG_NS && !onlyBreaks(el) && blocksOf(el).length > 0 && Boolean(ownWords(el));
  /** The box of an element's own words on its page (the union of their lines' boxes). */
  const wordsRect = (el) => {
    const range = el.ownerDocument.createRange();
    // Font fallback can give a text Range taller than its CSS line box.
    // Keep the selection centred on each line. A rotated bounding box
    // includes horizontal extent, so it must retain the measured bounds.
    const style = css(el);
    const line = Math.max(parseFloat(style.fontSize), parseFloat(style.lineHeight));
    const cap = line > 0 && style.writingMode === 'horizontal-tb' && Math.abs(totalTurn(el) % 360) < 0.01 && el.offsetHeight
      ? line * el.getBoundingClientRect().height / el.offsetHeight : Infinity;
    let l = Infinity; let t = Infinity; let r = -Infinity; let b = -Infinity;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.data.trim()) continue;
      range.selectNodeContents(n);
      for (const x of range.getClientRects()) {
        if (x.width < 0.5 && x.height < 0.5) continue;
        const inset = Math.max(0, x.height - cap) / 2;
        l = Math.min(l, x.left); t = Math.min(t, x.top + inset); r = Math.max(r, x.right); b = Math.max(b, x.bottom - inset);
      }
    }
    if (l < r && t < b) return { left: l, top: t, width: r - l, height: b - t };
    const x = el.getBoundingClientRect();
    return { left: x.left, top: x.top, width: x.width, height: x.height };
  };
  /** The size of an element's own words as laid out, before any transform (each run measured in a span of its own). */
  const wordsSize = (el) => {
    const doc = el.ownerDocument;
    let l = Infinity; let t = Infinity; let r = -Infinity; let b = -Infinity;
    for (const n of [...el.childNodes]) {
      if (n.nodeType !== 3 || !n.data.trim()) continue;
      const span = doc.createElement('span');
      n.before(span);
      span.append(n);
      l = Math.min(l, span.offsetLeft); t = Math.min(t, span.offsetTop);
      r = Math.max(r, span.offsetLeft + span.offsetWidth); b = Math.max(b, span.offsetTop + span.offsetHeight);
      span.replaceWith(n);
    }
    return l < r && t < b ? { w: r - l, h: b - t } : { w: el.offsetWidth, h: el.offsetHeight };
  };

  const transparent = (color) => {
    const c = color.trim();
    if (!c || c === 'transparent') return true;
    const m = /^rgba\([^)]*,\s*([\d.]+)\s*\)$/.exec(c);
    return m != null && Number(m[1]) === 0;
  };
  /** Whether a layer paints anything itself: a fill, a border, a background picture, a shadow. */
  const paints = (cs) => !transparent(cs.backgroundColor)
    || (cs.backgroundImage && cs.backgroundImage !== 'none')
    || (Number.parseFloat(cs.borderTopWidth) > 0 && !transparent(cs.borderTopColor))
    || (cs.boxShadow && cs.boxShadow !== 'none')
    || (Number.parseFloat(cs.outlineWidth) > 0 && cs.outlineStyle !== 'none' && !transparent(cs.outlineColor))
    || (cs.backdropFilter && cs.backdropFilter !== 'none');
  /** Whether the person changed how it looks in Studio (an override's style is written with priority): theirs to
      select again, though it paints nothing now (its fill taken off) */
  const restyled = (el) => [...el.style].some((p) => el.style.getPropertyPriority(p) === 'important');

  /** text, image, shape or box; null for an empty shell (a click there goes to what is under it). */
  const kindOf = (el) => {
    if (isSvgText(el) && textOf(el)) return 'text';
    const byTag = tagKind(el.localName.toLowerCase());
    if (byTag) return byTag;
    if (el.namespaceURI !== SVG_NS && textOf(el)) return 'text';
    return paints(css(el)) || restyled(el) ? 'box' : null;
  };

  const angleDeg = (raw) => {
    const v = Number.parseFloat(raw);
    if (!Number.isFinite(v)) return 0;
    if (/rad$/i.test(raw)) return (v * 180) / Math.PI;
    if (/turn$/i.test(raw)) return v * 360;
    if (/grad$/i.test(raw)) return v * 0.9;
    return v;
  };
  const transformTurn = (transform) => {
    if (!transform || transform === 'none') return 0;
    const m = /matrix(3d)?\(([^)]+)\)/i.exec(transform);
    if (!m) return 0;
    const n = m[2].split(',').map((x) => Number.parseFloat(x));
    return Number.isFinite(n[0]) && Number.isFinite(n[1]) ? (Math.atan2(n[1], n[0]) * 180) / Math.PI : 0;
  };
  const ownTurn = (el) => { const r = css(el).rotate; return r && r !== 'none' ? angleDeg(r.split(/\s+/).pop()) : 0; };
  /** How far a layer and everything around it in its page is turned (the `rotate` property and `transform`). */
  const totalTurn = (el) => {
    let r = 0;
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) r += ownTurn(node) + transformTurn(css(node).transform);
    return r;
  };

  /** The override geometry painted on a layer now (inline translate / scale / rotate). */
  const paintedOf = (el) => {
    const tr = el.style.getPropertyValue('translate').trim();
    const sc = el.style.getPropertyValue('scale').trim();
    const ro = el.style.getPropertyValue('rotate').trim();
    const px = tr && tr !== 'none' ? tr.split(/\s+/).map((v) => Number.parseFloat(v) || 0) : [];
    const sp = sc && sc !== 'none' ? sc.split(/\s+/).map((v) => Number.parseFloat(v) || 1) : [];
    return { t: [px[0] ?? 0, px[1] ?? 0], s: [sp[0] ?? 1, sp[1] ?? sp[0] ?? 1], r: ro && ro !== 'none' ? angleDeg(ro) : 0 };
  };

  /** A layer's box in its page. A group's is the box of what is in it (it fills the frame and paints nothing). */
  const rectOf = (el) => {
    if (isGroup(el)) {
      let l = Infinity; let t = Infinity; let r = -Infinity; let b = -Infinity;
      for (const c of el.querySelectorAll('*')) {
        if (isGroup(c) || SKIP.has(c.localName.toLowerCase()) || invisible(c)) continue;
        const x = c.getBoundingClientRect();
        if (x.width < 1 || x.height < 1) continue;
        l = Math.min(l, x.left); t = Math.min(t, x.top); r = Math.max(r, x.right); b = Math.max(b, x.bottom);
      }
      if (l < r && t < b) return { left: l, top: t, width: r - l, height: b - t };
    }
    if (mixedText(el)) return wordsRect(el);
    const x = el.getBoundingClientRect();
    return { left: x.left, top: x.top, width: x.width, height: x.height };
  };

  /**
   * A layer's frame in its page as drawn: center from its box, true width and height worked out from its laid-out
   * aspect (times the override's scale) and its turn, so whatever scaled it is counted.
   */
  const measureFrame = (el, s, r) => {
    const mixed = mixedText(el);
    const box = mixed ? wordsRect(el) : el.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    if (mixed && Math.abs(r % 360) < 0.01) return { cx, cy, w: box.width, h: box.height, r: 0 };
    let { w: lw, h: lh } = mixed ? wordsSize(el) : { w: el.offsetWidth, h: el.offsetHeight };
    if (!(lw > 0 && lh > 0)) {
      try { const bb = el.getBBox?.(); lw = bb?.width ?? 0; lh = bb?.height ?? 0; } catch { lw = 0; lh = 0; }
    }
    if (!(lw > 0 && lh > 0)) return { cx, cy, w: box.width, h: box.height, r: 0 };
    const ratio = (lw * s[0]) / (lh * s[1]);
    const rad = (r * Math.PI) / 180;
    const c = Math.abs(Math.cos(rad));
    const sn = Math.abs(Math.sin(rad));
    const h = (box.width + box.height) / (ratio * c + sn + ratio * sn + c);
    return { cx, cy, w: ratio * h, h, r };
  };
  /** The frame a layer is drawn in (turned with it and its parents): hover, hit and the selection box share it. */
  const frameOf = (el, rect = rectOf(el)) => {
    const r = totalTurn(el);
    if (Math.abs(r % 360) < 0.01 || isGroup(el)) return { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2, w: rect.width, h: rect.height, r: 0 };
    return measureFrame(el, paintedOf(el).s, r);
  };
  const inFrame = (f, x, y) => {
    if (!f.r) return Math.abs(x - f.cx) <= f.w / 2 && Math.abs(y - f.cy) <= f.h / 2;
    const rad = (-f.r * Math.PI) / 180;
    const dx = x - f.cx;
    const dy = y - f.cy;
    return Math.abs(dx * Math.cos(rad) - dy * Math.sin(rad)) <= f.w / 2 + 0.5 && Math.abs(dx * Math.sin(rad) + dy * Math.cos(rad)) <= f.h / 2 + 0.5;
  };
  /** Override px → page px: `translate` is in the parent's coordinates, so the parent's own scale counts. */
  const localScale = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const r = p.getBoundingClientRect();
      if (p.offsetWidth > 0 && r.width > 0) return r.width / p.offsetWidth;
    }
    return 1;
  };

  /* ── selectors: a name a person's tweak keeps pointing at when the page is rewritten around it ── */
  const stepOf = (el) => {
    const tag = el.localName;
    const classes = [...el.classList].filter((c) => /^[A-Za-z_][\w-]*$/.test(c)).slice(0, 3);
    const named = tag + classes.map((c) => `.${CSS.escape(c)}`).join('');
    const siblings = [...el.parentElement.children];
    if (siblings.filter((c) => c.tagName === el.tagName && classes.every((k) => c.classList.contains(k))).length === 1) return named;
    const typed = siblings.filter((c) => c.tagName === el.tagName);
    return `${named}:nth-of-type(${typed.indexOf(el) + 1})`;
  };
  const selectorOf = (el) => {
    const doc = el.ownerDocument;
    if (el.id && doc.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1) return `#${CSS.escape(el.id)}`;
    const parentEl = el.parentElement;
    if (!parentEl || el === doc.body) return el.localName;
    return `${parentEl === doc.body ? 'body' : selectorOf(parentEl)} > ${stepOf(el)}`;
  };
  const matches = (doc, o) => {
    let nodes = [];
    try { nodes = [...doc.querySelectorAll(o.at)]; } catch { return []; }
    return o.n ? nodes.slice(o.n - 1, o.n) : nodes;
  };
  /**
   * The selector of the clip's kept entry that finds this layer and only it (`.t1`, as the agent wrote it), last first:
   * a layer named so takes every change into that one entry, never another one beside it. Null when none does.
   */
  const keptAt = (el) => {
    const kept = clipOfNode(el)?.overrides ?? [];
    for (let i = kept.length - 1; i >= 0; i -= 1) {
      const o = kept[i];
      if (typeof o?.at !== 'string' || o.n) continue;
      const found = matches(el.ownerDocument, o);
      if (found.length === 1 && found[0] === el) return o.at;
    }
    return null;
  };
  /** Its selector, and which match it is when the selector finds several. */
  const locOf = (el) => {
    const kept = keptAt(el);
    if (kept) return { at: kept, loc: kept };
    const at = selectorOf(el);
    const all = matches(el.ownerDocument, { at });
    if (all.length <= 1) return { at, loc: at };
    const n = all.indexOf(el) + 1;
    return { at, n, loc: `${at}#${n}`, instance: n, instances: all.length };
  };
  const targetOf = (el) => { const { at, n } = locOf(el); return n ? { at, n } : { at }; };
  /** Layers like it, wherever they are: its tag and classes (`h2.title`), or null when it has no class to go by. */
  const similarOf = (el) => {
    const classes = [...el.classList].filter((c) => /^[A-Za-z_][\w-]*$/.test(c)).slice(0, 3);
    return classes.length ? el.localName + classes.map((c) => `.${CSS.escape(c)}`).join('') : null;
  };

  /** The clip's kept override that applies to this element (the last one that finds it). */
  const overrideOf = (c, el) => {
    let found = null;
    for (const o of c.overrides ?? []) if (matches(el.ownerDocument, o).includes(el)) found = o;
    if (!found) return null;
    const out = {};
    if (Array.isArray(found.t)) out.t = [Number(found.t[0]) || 0, Number(found.t[1]) || 0];
    if (found.s != null) out.s = found.s;
    if (typeof found.r === 'number') out.r = found.r;
    if (found.style && typeof found.style === 'object') out.style = found.style;
    if (found.lock === true) out.lock = true;
    if (typeof found.text === 'string') out.text = found.text;
    return Object.keys(out).length ? out : null;
  };
  /** Locked here or on a layer around it: not dragged, not boxed, not hovered. */
  const lockedOf = (c, el) => {
    const locks = (c.overrides ?? []).filter((o) => o.lock === true);
    if (!locks.length) return false;
    const held = new Set(locks.flatMap((o) => matches(el.ownerDocument, o)));
    for (let node = el; node; node = node.parentElement) if (held.has(node)) return true;
    return false;
  };

  /* what arrange (below) needs to know of a layer and its parents */
  const FLEX_OR_GRID = /^(inline-)?(flex|grid)$/;
  const stackingContext = (node) => {
    /* the root only: a body with a background of its own would hide a layer sent behind it */
    if (node === node.ownerDocument.documentElement) return true;
    const cs = css(node);
    /* a flex or grid item with a z-index is one too (zOf, below) */
    return cs.isolation === 'isolate' || (cs.position !== 'static' && cs.zIndex !== 'auto') || Number.parseFloat(cs.opacity) < 1
      || cs.transform !== 'none' || cs.translate !== 'none' || cs.scale !== 'none' || cs.rotate !== 'none'
      || cs.filter !== 'none' || cs.mixBlendMode !== 'normal' || cs.clipPath !== 'none'
      || (cs.maskImage || cs.webkitMaskImage || 'none') !== 'none' || zOf(node) != null;
  };
  /** Whether a z-index on it counts: it has a position, or it is laid out by a flex or grid parent. */
  const placedIn = (node) => css(node).position !== 'static' || FLEX_OR_GRID.test(css(node.parentElement ?? node).display);
  /** The z-index it is drawn by, null for auto (a z-index where it does not count is auto). */
  const zOf = (node) => {
    if (!placedIn(node)) return null;
    const z = Number.parseInt(css(node).zIndex, 10);
    return Number.isFinite(z) ? z : null;
  };
  /**
   * Where a layer is drawn in the stacking context it is in, as CSS paints them: by z-index (auto is 0); at the same
   * z, those without a position first, then those with one and the stacking contexts made otherwise (a transform, an
   * opacity, an isolation); then in document order (compare `order` last).
   */
  const paintKey = (node) => {
    const z = zOf(node);
    if (z == null) return [0, css(node).position !== 'static' || stackingContext(node) ? 1 : 0];
    return [z, z < 0 ? 0 : z === 0 ? 1 : 2];
  };
  const paintCompare = (a, b) => {
    const ka = paintKey(a);
    const kb = paintKey(b);
    return ka[0] - kb[0] || ka[1] - kb[1] || (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
  };
  /**
   * The part of a layer drawn last: the layer itself when it is a stacking context (all of it is drawn at once), else
   * the latest of it and what is in it, since those are drawn among its siblings (a transformed card inside a plain
   * column is drawn with the positioned layers, after a sibling column with a z-index of 0). `memo`: per reading.
   */
  const reachOf = (node, memo) => {
    let best = memo.get(node);
    if (best) return best;
    best = node;
    if (!stackingContext(node)) {
      for (const ch of node.children) {
        if (SKIP.has(ch.localName.toLowerCase())) continue;
        const r = reachOf(ch, memo);
        if (paintCompare(best, r) < 0) best = r;
      }
    }
    memo.set(node, best);
    return best;
  };
  /** Siblings in the order they are drawn, by what of each is drawn last; a fresh reading each time. */
  const siblingOrder = (nodes) => {
    const memo = new Map();
    return [...nodes].sort((a, b) => paintCompare(reachOf(a, memo), reachOf(b, memo)));
  };
  /** whether giving `node` a position would move what is placed inside it against something further out */
  const unsafe = (node) => [...node.querySelectorAll('*')].some((inner) => {
    if (css(inner).position !== 'absolute') return false;
    for (let up = inner.parentElement; up && up !== node; up = up.parentElement) if (css(up).position !== 'static') return false;
    return true;
  });

  /* styles the inspector shows per kind (computed: a page states none as source keys) */
  const TEXT_STYLE_KEYS = ['fontFamily', 'fontWeight', 'fontStyle', 'fontSize', 'lineHeight', 'letterSpacing', 'textAlign', 'color', 'opacity'];
  const SVG_TEXT_STYLE_KEYS = ['fontFamily', 'fontWeight', 'fontStyle', 'fontSize', 'letterSpacing', 'fill', 'opacity'];
  const KIND_STYLE_KEYS = {
    text: [...TEXT_STYLE_KEYS, 'textTransform', 'textDecorationLine'],
    image: ['opacity', 'borderRadius', 'objectFit', 'objectPosition', 'clipPath'],
    shape: ['opacity', 'fill'],
    box: ['backgroundColor', 'borderRadius', 'opacity', 'clipPath', 'boxShadow'],
  };
  /* the look every kind shows (blend, adjustments and shadow, stroke, faded edges, what is behind blurred): as the
     page draws it, its CSS's or its own */
  const LOOK_STYLE_KEYS = ['mixBlendMode', 'filter', 'border', 'outline', 'outlineOffset', 'backdropFilter', 'maskImage', 'maskComposite'];
  const LOOK_KEYS = new Set([...LOOK_STYLE_KEYS, 'textTransform', 'textDecorationLine', 'objectPosition', 'clipPath', 'boxShadow']);
  const UNITLESS = new Set(['opacity', 'fontWeight', 'lineHeight', 'zIndex', 'flex', 'flexGrow', 'flexShrink', 'order', 'zoom', 'scale', 'fillOpacity', 'strokeOpacity', 'strokeMiterlimit']);
  const isColorKey = (key) => /^(color|fill|stroke|background|backgroundColor|borderColor|outlineColor|stopColor)$/.test(key) || /Color$/.test(key);
  const pxNumber = (value) => {
    const m = /^(-?[\d.]+)px$/.exec(String(value).trim());
    if (!m) return undefined;
    const n = Number(m[1]);
    return Number.isFinite(n) ? Math.round(n * 10) / 10 : undefined;
  };
  /** `rgb(…)` / `rgba(…)` as hex; a see-through color keeps its alpha (`#00ff0080`), as the inspector wrote it. */
  const rgbToHex = (color) => {
    const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(color.trim());
    if (!m) return color.startsWith('#') ? color : undefined;
    const hex = (n) => Number(n).toString(16).padStart(2, '0');
    const a = m[4] == null ? 1 : Number(m[4]);
    return `#${[m[1], m[2], m[3]].map(hex).join('')}${a < 1 ? hex(Math.round(a * 255)) : ''}`;
  };
  const own = (el, name) => el.style.getPropertyValue(name).trim();
  const styleValue = (el, key, cs) => {
    const name = kebab(key);
    if (key === 'lineHeight') {
      const mine = own(el, 'line-height');
      if (mine && !mine.endsWith('px')) { const n = Number(mine); return Number.isFinite(n) ? n : mine; }
      const size = pxNumber(cs.fontSize);
      const leading = pxNumber(mine || cs.lineHeight);
      return leading != null && size ? Math.round((leading / size) * 100) / 100 : undefined;
    }
    if (isColorKey(key)) {
      const mine = own(el, name);
      if (mine && /gradient|url\(/i.test(mine)) return mine;
      return rgbToHex(mine || cs.getPropertyValue(name)) ?? (mine || undefined);
    }
    if (key === 'fontWeight') return own(el, 'font-weight') || cs.fontWeight || undefined;
    if (key === 'fontFamily') return own(el, 'font-family') || cs.fontFamily || undefined;
    if (key === 'fontStyle') { const v = own(el, 'font-style') || cs.fontStyle; return v && v !== 'normal' ? v : undefined; }
    if (key === 'textAlign') { const v = own(el, 'text-align') || cs.textAlign; return v && v !== 'start' ? v : undefined; }
    if (LOOK_KEYS.has(key)) {
      const v = own(el, name) || cs.getPropertyValue(name);
      /* an outline is computed color first: "rgb(0, 0, 0) none 0px" is none */
      if (key === 'outline' && /\bnone\b/.test(v)) return undefined;
      return v && !/^(none|normal|add|50% 50%)$/.test(v) && !/^0px none\b/.test(v) ? v : undefined;
    }
    if (UNITLESS.has(key)) {
      const mine = own(el, name);
      const n = Number(mine || cs.getPropertyValue(name));
      return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : (mine || undefined);
    }
    const mine = own(el, name);
    if (!mine || /^-?[\d.]+px$/.test(mine) || mine === '0') { const n = pxNumber(mine || cs.getPropertyValue(name)); if (n != null) return n; }
    return mine || undefined;
  };
  const styleOf = (el, kind) => {
    const style = {};
    const cs = css(el);
    let keys = [...(kind === 'text' && isSvgText(el) ? SVG_TEXT_STYLE_KEYS : KIND_STYLE_KEYS[kind]), ...LOOK_STYLE_KEYS];
    /* a line with its own fill (a badge, a tag) is a box too */
    if (kind === 'text' && paints(cs)) keys.push('backgroundColor', 'borderRadius', 'boxShadow');
    keys = [...new Set(keys)];
    for (const key of keys) {
      if (key === 'backgroundColor' && transparent(cs.backgroundColor)) continue;
      if (key === 'objectFit') { const fit = own(el, 'object-fit') || cs.objectFit; if (fit) style[key] = fit; continue; }
      if (key === 'borderRadius') {
        const mine = own(el, 'border-radius');
        /* four corners not alike: all four, as the shorthand writes them (top left, top right, bottom right, left) */
        const corners = [cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius];
        if (!mine && new Set(corners).size > 1 && corners.every((c) => pxNumber(c) != null)) { style[key] = corners.join(' '); continue; }
        const n = pxNumber(mine || cs.borderTopLeftRadius);
        if (n != null) style[key] = n; else if (mine) style[key] = mine;
        continue;
      }
      const value = styleValue(el, key, cs);
      if (value != null && value !== '') style[key] = value;
    }
    /* words drawn in a fill of their page's own (-webkit-text-fill-color: gold or gradient words), not in their color */
    if (kind === 'text' && !isSvgText(el) && ownTextFill(el)) style.WebkitTextFillColor = styleValue(el, 'WebkitTextFillColor', cs);
    return style;
  };
  /**
   * Whether `el`'s words are drawn in a fill of their own rather than their color. A fill that follows the color
   * reads as that color, so the color is changed for a moment (nothing is drawn in between) to see if it follows.
   */
  const ownTextFill = (el) => {
    const was = el.getAttribute('style');
    el.style.setProperty('color', 'rgb(1, 2, 3)', 'important');
    const fill = css(el).webkitTextFillColor;
    if (was == null) el.removeAttribute('style'); else el.setAttribute('style', was);
    return fill !== 'rgb(1, 2, 3)';
  };

  const labelOf = (el, kind) => {
    if (kind === 'text') {
      const text = textOf(el).replace(/\s+/g, ' ');
      if (text) return text.length <= 32 ? text : `${text.slice(0, 32)}…`;
    }
    if (kind === 'image') {
      const src = el.getAttribute('src') ?? '';
      const name = src.startsWith('data:') ? null : src.split(/[?#]/)[0].split('/').pop();
      if (name) { try { return decodeURIComponent(name); } catch { return name; } }
    }
    if ((kind === 'box' || kind === 'shape') && el.querySelectorAll('*').length <= 1) {
      const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ');
      if (text && text.length <= 24) return text;
    }
    return el.localName.toLowerCase();
  };
  /** The layers around this one in its page (nearest first), at most four: the inspector's breadcrumb. */
  const parentsOf = (el) => {
    const out = [];
    for (let node = el.parentElement; node && node !== el.ownerDocument.body && out.length < 4; node = node.parentElement) {
      const kind = kindOf(node) ?? (isGroup(node) ? 'box' : null);
      if (kind) out.push({ loc: locOf(node).loc, label: labelOf(node, kind), kind });
    }
    return out;
  };

  /** All layers under a point of a clip's page, the smallest first (equal areas: the one drawn later first). */
  const layersAt = (c, x, y, includeLocked) => {
    const doc = c.win.document;
    /* what is really at the point: a line's own stroke, not the box around it (a diagonal line's box covers the words
       beside it, and as the smaller box it was taken for them) */
    const under = seeingAll(doc, () => doc.elementsFromPoint(x, y));
    const hits = [];
    layersOf(doc).forEach((el, order) => {
      const rect = mixedText(el) ? wordsRect(el) : el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return;
      if (!under.some((u) => el === u || el.contains(u))) return;
      const frame = frameOf(el, rect);
      if (frame.r && !inFrame(frame, x, y)) return;
      const kind = kindOf(el);
      if (!kind || invisible(el)) return;
      if (!includeLocked && lockedOf(c, el)) return;
      hits.push({ el, kind, rect, frame, area: frame.w * frame.h, order });
    });
    return hits.sort((a, b) => a.area - b.area || b.order - a.order);
  };
  /**
   * A box that fills its whole page is the page's backdrop: a click there takes the clip
   * (moving the picture), not the box (which would only move what is inside the page). It is selected in Layers, or
   * with Alt, and once in hand a click on it keeps it.
   */
  const backdrop = (c, hit) => hit.kind === 'box' && !hit.frame.r
    && hit.rect.left <= 1 && hit.rect.top <= 1 && hit.rect.right >= c.win.innerWidth - 1 && hit.rect.bottom >= c.win.innerHeight - 1;
  /** A layer that fills its whole page, whatever it is (a vignette's box, a grain's canvas, a letterbox's picture). */
  const fillsPage = (c, hit) => !hit.frame.r
    && hit.rect.left <= 1 && hit.rect.top <= 1 && hit.rect.right >= c.win.innerWidth - 1 && hit.rect.bottom >= c.win.innerHeight - 1;
  /**
   * The page a point of the picture is about. The top page under it, unless all it has there fills the page (a
   * letterbox, a vignette, grain laid over the film) while a page under it has a layer of its own there: then that
   * one, so a click on a title under a full-frame overlay takes the title. A layer in hand keeps its own page.
   */
  const pageAt = (x, y, includeLocked, held) => {
    const inside = (c) => { const p = matrixOf(c).inverse().transformPoint(new DOMPoint(x, y)); return p.x >= 0 && p.y >= 0 && p.x <= c.w && p.y <= c.h ? p : null; };
    if (held) {
      const own = shown().find((c) => c.kind === 'page' && c.win && c.win.document === held.ownerDocument && inside(c));
      if (own) return own;
    }
    const top = clipAt(x, y);
    if (!top || top.kind !== 'page' || !top.win) return top;
    for (const c of shown()) {
      const p = inside(c);
      if (!p) continue;
      if (c.kind !== 'page' || !c.win) break;
      if (layersAt(c, p.x, p.y, includeLocked).some((h) => !fillsPage(c, h))) return c;
    }
    return top;
  };
  /** A layer inside a group is the group until the group is entered (a layer of it is in hand). */
  const liftToGroup = (hit, current) => {
    const groups = [];
    for (let n = hit.el.parentElement; n && n !== hit.el.ownerDocument.body; n = n.parentElement) if (isGroup(n)) groups.unshift(n);
    for (const g of groups) {
      if (current && current !== g && g.contains(current)) continue;
      return { el: g, kind: 'box' };
    }
    return hit;
  };

  /**
   * The picture a layer draws, when it is one a file can be put in place of: an <img> (what it shows now, the file an
   * override's `content` puts there before its own), or a box painted with one image (`bg`). A box that holds one
   * <img> filling most of it (a frame around a photo, what a click on it takes first) has that picture: `at` / `n`
   * name the <img>, where the file goes. `changed`: the clip has put another file there.
   */
  const pictureOf = (c, el) => {
    const url = (v) => /^url\("?([^"]*)"?\)$/.exec(v ?? '')?.[1] ?? null;
    const changed = (target, key) => overrideOf(c, target)?.style?.[key] != null;
    const imgOf = (img) => {
      const src = url(css(img).content) ?? (img.currentSrc || img.src);
      return src ? { kind: 'img', src, changed: changed(img, 'content') } : null;
    };
    if (el.localName.toLowerCase() === 'img') return imgOf(el);
    const painted = url(css(el).backgroundImage);
    if (painted) return { kind: 'bg', src: painted, changed: changed(el, 'backgroundImage') };
    const imgs = [...el.querySelectorAll('img')].filter((img) => !img.closest('svg'));
    if (imgs.length !== 1) return null;
    const box = el.getBoundingClientRect();
    const pic = imgs[0].getBoundingClientRect();
    const w = Math.max(0, Math.min(box.right, pic.right) - Math.max(box.left, pic.left));
    const h = Math.max(0, Math.min(box.bottom, pic.bottom) - Math.max(box.top, pic.top));
    if (!(box.width * box.height > 0) || w * h < 0.6 * box.width * box.height) return null;
    const inner = imgOf(imgs[0]);
    return inner ? { ...inner, ...targetOf(imgs[0]) } : null;
  };
  /** What the editor gets of a layer: who it is, and where it is on the stage now. */
  const describe = (c, el, kind = kindOf(el) ?? (isGroup(el) ? 'box' : null)) => {
    if (!kind) return null;
    const M = matrixOf(c);
    const rect = rectOf(el);
    const g = paintedOf(el);
    const group = isGroup(el);
    const local = group
      ? { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2, w: rect.width, h: rect.height, r: 0 }
      : measureFrame(el, g.s, totalTurn(el));
    const words = kind === 'text' ? textOf(el) : '';
    const picture = kind === 'image' || kind === 'box' ? pictureOf(c, el) : null;
    const where = locOf(el);
    const turn = clipTurn(M);
    return {
      handle: handleOf(el),
      clip: c.id,
      ...where,
      kind,
      tag: el.localName.toLowerCase(),
      ...(similarOf(el) ? { similar: similarOf(el) } : {}),
      label: labelOf(el, kind),
      ...(words ? { text: { value: words, shape: 'value' } } : {}),
      ...(picture ? { picture } : {}),
      style: styleOf(el, kind),
      parents: parentsOf(el),
      override: overrideOf(c, el),
      group,
      locked: lockedOf(c, el),
      svg: el.namespaceURI === SVG_NS,
      rect: mapRect(M, rect),
      frame: mapFrame(M, local),
      geo: {
        g,
        /* stage px per override px */
        k: localScale(el) * clipScale(M),
        parentR: (el.parentElement ? totalTurn(el.parentElement) : 0) + turn,
        around: totalTurn(el) - ownTurn(el) + turn,
      },
    };
  };
  /** Just where a hovered layer is (asked once a frame). */
  const outline = (c, hit) => {
    const M = matrixOf(c);
    const turned = hit.frame.r || clipTurn(M);
    /* `of`: the clip it is in (`clip` would say it is the whole clip's outline) */
    return { handle: handleOf(hit.el), of: c.id, rect: mapRect(M, hit.rect), ...(turned ? { frame: mapFrame(M, hit.frame) } : {}) };
  };
  /** A layer by its handle, else by its clip and its selector (`at` and `n`, or a `loc`: `at`, or `at#n`). */
  const layerOf = (ref) => {
    let el = nodeOf(ref.handle);
    let c = el ? clipOfNode(el) : null;
    if (!el && ref.clip) {
      c = clipById(ref.clip);
      const doc = c?.win?.document;
      const loc = ref.loc && /^(.*)#(\d+)$/.exec(ref.loc);
      if (doc && ref.at) el = matches(doc, { at: ref.at, n: ref.n })[0] ?? null;
      else if (doc && ref.loc) el = matches(doc, { at: ref.loc })[0] ?? (loc ? matches(doc, { at: loc[1], n: Number(loc[2]) })[0] : null) ?? null;
    }
    return el && c ? { el, c } : null;
  };

  /* ── changes shown before they are kept: the clip's overrides with the drafts merged, as its preview ── */
  const drafts = new Map();
  const sameTarget = (o, t) => o.at === t.at && (o.n ?? null) === (t.n ?? null);
  const show = (c) => {
    const d = drafts.get(c.id);
    if (!d) return;
    const list = (c.overrides ?? []).map((o) => ({ ...o, ...(o.style ? { style: { ...o.style } } : {}) }));
    for (const { target, patch } of d.items.values()) {
      /* null: the override taken away */
      if (patch === null) { const i = list.findIndex((x) => sameTarget(x, target)); if (i >= 0) list.splice(i, 1); continue; }
      let o = list.find((x) => sameTarget(x, target));
      if (!o) { o = { at: target.at, ...(target.n ? { n: target.n } : {}) }; list.push(o); }
      if (patch.t) o.t = patch.t;
      if ('s' in patch) o.s = patch.s;
      if ('r' in patch) o.r = patch.r;
      if (patch.style) {
        const style = { ...(o.style ?? {}) };
        for (const [k, v] of Object.entries(patch.style)) { if (v == null || v === '') delete style[k]; else style[k] = v; }
        o.style = style;
      }
      if ('text' in patch) { if (patch.text == null) delete o.text; else o.text = patch.text; }
      if ('runs' in patch) { if (patch.runs == null) delete o.runs; else o.runs = patch.runs; }
    }
    editor()?.preview(c.id, list);
  };
  const draftKey = (target) => `${target.at}\u0000${target.n ?? ''}`;
  /** Show a change of a layer (`patch` null: its override taken away); the blocks written inside it stay put. */
  const draft = (c, target, patch) => {
    let d = drafts.get(c.id);
    if (!d) { d = { base: JSON.stringify(c.overrides ?? []), items: new Map() }; drafts.set(c.id, d); }
    const el = c.win ? matches(c.win.document, target)[0] : null;
    const blocks = el && mixedText(el) ? blocksOf(el).map(blockNow) : null;
    const g0 = blocks ? paintedOf(el) : null;
    const key = draftKey(target);
    const prev = d.items.get(key)?.patch ?? {};
    d.items.set(key, { target, patch: patch === null ? null : { ...prev, ...patch, ...(prev.style || patch.style ? { style: { ...(prev.style ?? {}), ...(patch.style ?? {}) } } : {}) } });
    show(c);
    if (blocks) holdBlocks(c, blocks, g0, paintedOf(el));
  };
  /* what a block keeps when the line it is written in changes: its look (the type it takes from the line) and its place */
  const INHERITED = ['color', 'WebkitTextFillColor', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'wordSpacing', 'textTransform', 'textAlign', 'textShadow', 'fontVariant'];
  // offsetWidth/Height round twice across a restyle. Subpixel font
  // advances can then move a flex neighbour almost a whole pixel.
  // Prefer the untransformed used border box when it agrees with layout.
  const usedExtent = (cs, axis, rounded, a, b) => {
    let size = Number.parseFloat(cs[axis]);
    if (cs.boxSizing !== 'border-box') {
      for (const side of [a, b]) size += Number.parseFloat(cs['padding' + side]) + Number.parseFloat(cs['border' + side + 'Width']);
    }
    return Math.abs(size - rounded) <= .501 ? size : rounded;
  };
  const blockNow = (b) => {
    const cs = css(b);
    const turn = totalTurn(b);
    const f = measureFrame(b, paintedOf(b).s, turn);
    const box = b.getBoundingClientRect();
    /* held by the side its words start from (a block's width follows the line's, its words do not) */
    const align = cs.textAlign;
    const ax = /center/.test(align) ? 0.5 : /right|end/.test(align) ? 1 : 0;
    return {
      b, turn, ax, look: Object.fromEntries(INHERITED.map((k) => [k, cs[k]])),
      box: { left: box.left, top: box.top, width: box.width, height: box.height },
      frame: { w: f.w, h: f.h, ow: usedExtent(cs, 'width', b.offsetWidth, 'Left', 'Right'), oh: usedExtent(cs, 'height', b.offsetHeight, 'Top', 'Bottom') },
    };
  };
  /**
   * The blocks inside a line put back as they were: the type they took from it written on them, then their move, scale
   * and turn undone around where they were (their own overrides, drafted: written with the line's edit, see riders).
   */
  const holdBlocks = (c, before, g0, g1) => {
    /* the line's own scale and turn, undone on each block (exact: from its overrides, not measured) */
    const ks = [g1.s[0] ? g0.s[0] / g1.s[0] : 1, g1.s[1] ? g0.s[1] / g1.s[1] : 1];
    const dr = g0.r - g1.r;
    for (const was of before) {
      const { b } = was;
      const own = overrideOf(c, b)?.style ?? {};
      const cs = css(b);
      const look = {};
      for (const k of INHERITED) if (!(k in own) && cs[k] !== was.look[k]) look[k] = was.look[k];
      if (Object.keys(look).length) draft(c, targetOf(b), { style: look });
      const now = blockNow(b);
      const g = paintedOf(b);
      /* its anchor (the start of its words, its top) where it was, with its box as it will be: its laid-out size at
         the scale and turn it had */
      const rad = (was.turn * Math.PI) / 180;
      const fw = was.frame.ow > 0 ? (was.frame.w * now.frame.ow) / was.frame.ow : 0;
      const fh = was.frame.oh > 0 ? (was.frame.h * now.frame.oh) / was.frame.oh : 0;
      const flat = Math.abs(was.turn % 360) < 0.01;
      const w = flat ? (was.box.width * now.frame.ow) / (was.frame.ow || 1) : Math.abs(fw * Math.cos(rad)) + Math.abs(fh * Math.sin(rad));
      const h = flat ? (was.box.height * now.frame.oh) / (was.frame.oh || 1) : Math.abs(fw * Math.sin(rad)) + Math.abs(fh * Math.cos(rad));
      const center = { x: was.box.left + was.ax * was.box.width + (0.5 - was.ax) * w, y: was.box.top + h / 2 };
      const moved = Math.hypot(now.box.left + now.box.width / 2 - center.x, now.box.top + now.box.height / 2 - center.y);
      if (Math.abs(ks[0] - 1) < 1e-4 && Math.abs(ks[1] - 1) < 1e-4 && Math.abs(dr) < 0.01 && moved < 0.05) continue;
      const round = (n) => Math.round(n * 10000) / 10000;
      paintAround(b, c, { t: g.t, s: [round(g.s[0] * ks[0]), round(g.s[1] * ks[1])], r: Math.round((g.r + dr) * 100) / 100 }, center);
    }
  };
  /* clips shown with overrides of an inspector's not written yet (the show op): their own overrides then */
  const shownWith = new Map();
  const release = (id) => {
    if (!drafts.delete(id)) return;
    editor()?.preview(id, null);
  };
  /* the film was updated: a clip whose kept overrides changed shows them, not the drafts made against the old ones */
  const updated = () => {
    for (const [id, base] of shownWith) {
      const c = clipById(id);
      if (c && JSON.stringify(c.overrides ?? []) === base) continue;
      shownWith.delete(id);
      editor()?.preview(id, null);
    }
    for (const [id, d] of drafts) {
      const c = clipById(id);
      if (!c || JSON.stringify(c.overrides ?? []) !== d.base) release(id);
    }
  };

  const paint = (el, c, g) => draft(c, targetOf(el), { t: [g.t[0], g.t[1]], s: g.s[0] === g.s[1] ? g.s[0] : [g.s[0], g.s[1]], r: g.r });
  /**
   * Paint an override and shift its offset until the layer's center sits at `target` (page px): CSS scales and turns
   * about the box before the page's own transform, so a layer the page moved (or an SVG shape) would otherwise not
   * scale or turn in place. The offset is outermost, a pure shift: paint, measure, correct, two or three times.
   */
  const paintAround = (el, c, g, target) => {
    /* the center moves with the offset as an affine map (whatever turns and scales the parents): measured at the offset
       and one px along each axis, then solved for the offset that puts it at `target` */
    const centerAt = (t) => {
      paint(el, c, { ...g, t });
      const box = mixedText(el) ? wordsRect(el) : el.getBoundingClientRect();
      return [box.left + box.width / 2, box.top + box.height / 2];
    };
    const t0 = [g.t[0], g.t[1]];
    const p0 = centerAt(t0);
    let t = t0;
    if (Math.abs(target.x - p0[0]) >= 0.05 || Math.abs(target.y - p0[1]) >= 0.05) {
      const px = centerAt([t0[0] + 1, t0[1]]);
      const py = centerAt([t0[0], t0[1] + 1]);
      const a = px[0] - p0[0]; const b = py[0] - p0[0]; const cy = px[1] - p0[1]; const d = py[1] - p0[1];
      const det = a * d - b * cy;
      const ex = target.x - p0[0]; const ey = target.y - p0[1];
      if (Math.abs(det) > 1e-9) t = [t0[0] + (d * ex - b * ey) / det, t0[1] + (a * ey - cy * ex) / det];
    }
    t = [Math.round(t[0] * 10) / 10, Math.round(t[1] * 10) / 10];
    paint(el, c, { ...g, t });
    return { ...g, t };
  };
  /** Where a frame's center goes when it takes a new size with `pivot` (a corner, an edge or the center) held. */
  const pivotCenter = (f, next, pivot) => {
    const rad = (f.r * Math.PI) / 180;
    const ux = { x: Math.cos(rad), y: Math.sin(rad) };
    const uy = { x: -Math.sin(rad), y: Math.cos(rad) };
    const ax = f.cx + (ux.x * pivot.hx * f.w) / 2 + (uy.x * pivot.hy * f.h) / 2;
    const ay = f.cy + (ux.y * pivot.hx * f.w) / 2 + (uy.y * pivot.hy * f.h) / 2;
    return { x: ax - (ux.x * pivot.hx * next.w) / 2 - (uy.x * pivot.hy * next.h) / 2, y: ay - (ux.y * pivot.hx * next.w) / 2 - (uy.y * pivot.hy * next.h) / 2 };
  };
  const pair = (s) => (Array.isArray(s) ? [s[0] ?? 1, s[1] ?? 1] : typeof s === 'number' && s > 0 ? [s, s] : [1, 1]);
  const placed = (el, c) => {
    const M = matrixOf(c);
    const g = paintedOf(el);
    return { rect: mapRect(M, rectOf(el)), frame: mapFrame(M, measureFrame(el, g.s, totalTurn(el))) };
  };

  /* ── typing a line in place ── */
  let editing = null;
  /**
   * The box typed in when the line cannot be typed in itself: an SVG text (no contentEditable there), or a line with
   * inline parts (only its own words are its text). Fixed in the page over the line, in its type, the line hidden.
   */
  const openOverlay = (el) => {
    const doc = el.ownerDocument;
    const rect = el.getBoundingClientRect();
    const cs = css(el);
    const svg = isSvgText(el);
    let scale = 1;
    if (svg) {
      try {
        const bb = el.getBBox?.();
        if (bb && bb.height > 0 && rect.height > 0) scale = rect.height / bb.height;
        else { const ctm = el.getScreenCTM?.(); if (ctm) scale = Math.hypot(ctm.a, ctm.b) || 1; }
      } catch { scale = 1; }
    }
    const round = (n) => Math.round(n * 100) / 100;
    const size = pxNumber(cs.fontSize);
    const spacing = pxNumber(cs.letterSpacing);
    const fill = cs.fill.trim();
    const color = svg ? (/^url\(/i.test(fill) || fill === 'none' || !fill ? '#ffffff' : fill) : cs.color;
    const align = svg ? (cs.textAnchor === 'middle' ? 'center' : cs.textAnchor === 'end' ? 'right' : 'left') : cs.textAlign;
    const box = doc.createElement('div');
    box.setAttribute(EDITOR_ATTR, '');
    box.textContent = textOf(el);
    const style = {
      position: 'fixed', left: `${round(rect.left)}px`, top: `${round(rect.top)}px`,
      'min-width': `${round(Math.max(1, rect.width))}px`, 'min-height': `${round(Math.max(1, rect.height))}px`,
      ...(svg ? { height: `${round(Math.max(1, rect.height))}px`, 'line-height': `${round(Math.max(1, rect.height))}px` } : { 'line-height': cs.lineHeight }),
      margin: '0', padding: '0', border: '0', background: 'transparent', 'box-sizing': 'content-box',
      'white-space': svg ? 'pre' : 'pre-wrap', 'text-align': align,
      'font-family': cs.fontFamily, 'font-weight': cs.fontWeight, 'font-style': cs.fontStyle || 'normal',
      'font-size': size != null ? `${round(size * scale)}px` : cs.fontSize,
      ...(spacing != null ? { 'letter-spacing': `${round(spacing * scale)}px` } : {}),
      ...(cs.textTransform && cs.textTransform !== 'none' ? { 'text-transform': cs.textTransform } : {}),
      color, 'z-index': '2147483647',
    };
    for (const [name, value] of Object.entries(style)) box.style.setProperty(name, value, 'important');
    (doc.body ?? doc.documentElement).appendChild(box);
    return box;
  };
  const finishText = (commit) => {
    const edit = editing;
    if (!edit) return;
    editing = null;
    edit.cleanup();
    const { el, host, c } = edit;
    const value = edit.overlay ? collapse(host.innerText ?? host.textContent ?? '') : stageText(host);
    if (edit.overlay) host.remove();
    const put = (name, v) => { if (v == null) el.removeAttribute(name); else el.setAttribute(name, v); };
    put('contenteditable', edit.attrs.contentEditable);
    put('style', edit.attrs.style);
    put('spellcheck', edit.attrs.spellcheck);
    for (const [b, style] of edit.blocks) { if (style == null) b.removeAttribute('style'); else b.setAttribute('style', style); }
    el.replaceChildren(...edit.children);
    edit.data.forEach((text, n) => { n.data = text; });
    el.ownerDocument.getSelection()?.removeAllRanges();
    if (c.win) el.dispatchEvent(new c.win.CustomEvent('film-typing', { detail: false }));
    const kept = commit && value && value !== edit.before;
    /* the new words stay on screen until the edit is kept (or refused: the editor releases the clip), with what held
       the others in place as they were typed (kept with them) */
    const hold = kept && edit.hold && Object.keys(edit.hold).length ? edit.hold : null;
    /* a line of words fitted as it was typed (fitTyped): its words' size as shown, kept with the words until written
       (shown again with the clip's overrides, the size set on the page itself would go, and the words jump) */
    const size = kept && edit.fit ? c.win?.document.documentElement.style.getPropertyValue('--size') : '';
    if (size) draft(c, { at: ':root' }, { style: { '--size': size } });
    if (kept) draft(c, edit.target, { text: value, ...(hold ? { style: hold } : {}) });
    const done = { type: 'stage-event', event: 'text', handle: edit.handle, commit: Boolean(kept), ...(kept ? { value, before: edit.before, ...(hold ? { hold } : {}) } : {}) };
    /* words on an arc were typed in straight: bent again now, their box around them before the picture is drawn */
    if (kept && edit.fit?.stands === 'arc') void Promise.resolve().then(() => { const size = fitTyped(edit); post(size ? { ...done, size } : done); });
    else post(done);
  };
  /**
   * Only `el` takes the pointer in its document until the returned function is called. While a line is typed in, a
   * press on its words moves the caret or selects them, though the page draws something over it there (a number still
   * to come in, at opacity 0; a grain) or another clip lies on top; a press anywhere else blurs it, which keeps it.
   */
  const TYPING_ATTR = 'data-openfilm-typing';
  const onlyHit = (el) => {
    const doc = el.ownerDocument;
    const style = doc.createElement('style');
    style.textContent = `* { pointer-events: none !important; } [${TYPING_ATTR}], [${TYPING_ATTR}] * { pointer-events: auto !important; }`;
    el.setAttribute(TYPING_ATTR, '');
    (doc.head ?? doc.documentElement).append(style);
    return () => { style.remove(); el.removeAttribute(TYPING_ATTR); };
  };
  /** `fit`: it is a line of words whose box follows its words as they are typed (see textFit). */
  const startText = ({ handle, fit }) => {
    const el = nodeOf(handle);
    const c = el && clipOfNode(el);
    if (!el || !c || editing) return false;
    const doc = el.ownerDocument;
    /* a page that lays its words out itself (the text component's arc) has them plain while they are typed in */
    el.dispatchEvent(new c.win.CustomEvent('film-typing', { detail: true }));
    const data = new Map();
    const walker = doc.createTreeWalker(el, 4);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) data.set(n, n.data);
    const attrs = { contentEditable: el.getAttribute('contenteditable'), style: el.getAttribute('style'), spellcheck: el.getAttribute('spellcheck') };
    /* typed in place, lines and all, where it can be: the line keeps its own width and wraps as it does */
    const overlay = isSvgText(el) || !onlyBreaks(el);
    /* typed in place, the words beside it and under it stay where they are as it grows (holdSearch), its box hugging
       them: worked out from the page as it is now, and shown on it as each word is typed */
    const search = !overlay && el instanceof c.win.HTMLElement ? holdSearch(c.win, el, keptHold(c, targetOf(el)).unheld) : null;
    const kebab = (k) => k.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase());
    const inlineWas = new Map(HOLD_KEYS.map((k) => [k, [el.style.getPropertyValue(kebab(k)), el.style.getPropertyPriority(kebab(k))]]));
    const holdInline = (extra) => {
      for (const k of HOLD_KEYS) {
        const prop = kebab(k);
        if (!(k in extra)) { const [v, pr] = inlineWas.get(k); if (v) el.style.setProperty(prop, v, pr); else el.style.removeProperty(prop); }
        else if (extra[k] == null) el.style.removeProperty(prop);
        else el.style.setProperty(prop, extra[k], 'important');
      }
    };
    /* the editor shows the words as they are typed (the inspector's box with them); they are kept at Enter or blur */
    const onInput = () => {
      if (!editing) return;
      /* a line of words whose box follows its words (textFit): its box made so here, before the picture is drawn again
         (asked of the editor, it would come a frame or more late: the words shrunk or wrapped meanwhile) */
      const size = editing.fit ? fitTyped(editing) : null;
      if (search && !editing.fit) editing.hold = search(holdInline);
      post({ type: 'stage-event', event: 'typing', handle, value: overlay ? collapse(host.innerText ?? host.textContent ?? '') : stageText(host), ...(size ? { size } : {}) });
    };
    const host = overlay ? openOverlay(el) : el;
    /* the line hidden under its overlay, the blocks in it still shown (they are not what is typed) */
    const blocks = overlay ? blocksIn(el).map((b) => [b, b.getAttribute('style')]) : [];
    if (overlay) el.style.setProperty('visibility', 'hidden', 'important');
    for (const [b] of blocks) b.style.setProperty('visibility', 'visible', 'important');
    try { host.contentEditable = 'plaintext-only'; } catch { host.contentEditable = 'true'; }
    if (host.contentEditable !== 'plaintext-only') host.contentEditable = 'true';
    host.spellcheck = false;
    for (const [name, value] of [['user-select', 'text'], ['-webkit-user-select', 'text'], ['cursor', 'text'], ['outline', 'none'], ['pointer-events', 'auto'], ['caret-color', BLUE]]) {
      host.style.setProperty(name, value, 'important');
    }
    /* Shift+Enter breaks the line (where the words can hold one); Enter keeps them, Esc gives them up */
    const lines = !overlay;
    const onKey = (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); finishText(false); }
      else if (e.key === 'Enter' && !(lines && e.shiftKey)) { e.preventDefault(); finishText(true); }
    };
    const onBlur = () => finishText(true);
    host.addEventListener('keydown', onKey);
    host.addEventListener('blur', onBlur);
    host.addEventListener('input', onInput);
    editing = {
      el, host, c, handle, overlay, data, attrs, blocks, target: targetOf(el),
      children: [...el.childNodes],
      before: textOf(el),
      hold: null,
      fit: null,
      holdOff: () => holdInline({}),
      refit: () => onInput(),
      cleanup: () => { host.removeEventListener('keydown', onKey); host.removeEventListener('blur', onBlur); host.removeEventListener('input', onInput); release(); },
    };
    /* the line in its page, and its page in the film */
    const hits = [onlyHit(host), onlyHit(c.el)];
    const release = () => { for (const off of hits) off(); };
    window.focus();
    c.win.focus();
    host.focus({ preventScroll: true });
    doc.getSelection()?.selectAllChildren(host);
    if (fit) fitFrom(fit);
    return true;
  };
  /** The line being typed in is a line of words: its box fitted to its words from now on (null: no more). */
  const fitFrom = (fit) => {
    if (!editing) return false;
    editing.fit = fit && typeof fit === 'object' ? { ...fit } : null;
    /* its words' size in px while it is typed in (its box's height changes as lines come and go; a size in vh of it
       would change with it); what was typed before this came: fitted now */
    if (editing.fit) {
      editing.c.win?.document.documentElement.style.setProperty('--size', `${Math.round(editing.fit.font * 100) / 100}px`);
      editing.holdOff();
      editing.hold = null;
      editing.refit();
    }
    return true;
  };

  /**
   * The box of a line of words fitted to its words as they are shown now, in the same task as what changed them (typed
   * in, or a look being tried: fitWords), so no frame is drawn with the old one. A line hugs its words with their room
   * (never wider than `maxW`, where they are made smaller or wrap), one a side was pulled on keeps its width; words in
   * columns or on an arc are hugged both ways (their columns no taller than `maxH`). Its words as large (`font`; --size
   * is set in px meanwhile), grown from the side they are aligned to, else about its middle. `fit` (from the editor):
   * its box and place as kept (w0 × h0 at x0, y0, scale s, turn r), its font size, whether it hugs, how its words stand
   * there (`stands`). Answers its size, and its place as `x`, `y`.
   */
  const fitTyped = ({ c, fit: f }) => {
    const box = c.win?.document?.querySelector('.box');
    if (!box || !hooks()) return null;
    const n = unwrapped(box);
    const most = (size, limit) => Math.max(1, Math.min(limit || 16384, 16384, Math.round(size)));
    let w = f.w0, h = 0;
    if (n.stands === 'line') { if (f.hug) w = most(n.nw + n.along, f.maxW); } else {
      const wide = n.nw + (n.stands === 'arc' ? n.along : n.across), tall = n.nh + (n.stands === 'arc' ? n.across : n.along);
      const k = Math.min(1, (f.maxW || Infinity) / wide, (f.maxH || Infinity) / tall);
      w = most(wide * k); h = most(tall * k);
    }
    /* grown from its side as it is aligned (columns: from their top or their foot); about its middle where they stand
       another way than they did */
    const grow = (n.stands !== (f.stands ?? 'line') || n.stands === 'arc') ? 0.5
      : f.align === 'left' || f.align === 'start' ? 0 : f.align === 'right' || f.align === 'end' ? 1 : 0.5;
    /* words in columns or on an arc, or back from there, stay in the picture where their box was in it */
    const turned = !f.r && (n.stands !== 'line' || (f.stands ?? 'line') !== 'line');
    const inside = (from, size, from0, size0, limit) => {
      const all = (limit || 0) * f.s, long = size * f.s;
      return turned && long <= all + 1 && from0 >= -1 && from0 + size0 * f.s <= all + 1 ? Math.max(0, Math.min(from, all - long)) : from;
    };
    const at = () => ({
      x: inside(f.x0 - (w - f.w0) * f.s * (n.stands === 'columns' ? 0.5 : grow), w, f.x0, f.w0, f.maxW),
      y: inside(f.y0 - (h - f.h0) * f.s * (n.stands === 'columns' ? grow : 0.5), h, f.y0, f.h0, f.maxH),
    });
    const show = () => {
      const { x, y } = at();
      hooks().place(c.id, { x: Math.round(x), y: Math.round(y), w: Math.round(w * f.s), h: Math.round(h * f.s), ...(f.r ? { r: f.r } : {}) }, { w, h });
    };
    if (!h) {
      h = f.h ?? f.h0;
      show();
      const tall = most(tallAt(box, w, n));
      if (Math.abs(tall - h) >= 2) { h = tall; show(); }
    } else show();
    f.h = h;
    return { w, h, ...at() };
  };

  /**
   * A line of words' box (`el`, or the words alone) with nothing wrapped: its size (`nw` × `nh`), its words' `font` size,
   * how they stand (`line`, `columns`, on an `arc`), and the room its box keeps beyond it, both sides together: `across`
   * its lines, and `along` them, where a little of their length is kept too (a motion that grows them grows them by it).
   */
  const unwrapped = (el) => {
    const line = el.matches('.t') ? el : el.querySelector('.t') ?? el;
    const css = (node) => node && el.ownerDocument.defaultView.getComputedStyle(node);
    /* the words on one line, and a box around them not held to its page's width (its max-width) while measured */
    const set = (node, prop, value) => {
      const was = [node.style.getPropertyValue(prop), node.style.getPropertyPriority(prop)];
      node.style.setProperty(prop, value, 'important');
      return () => { if (was[0]) node.style.setProperty(prop, was[0], was[1]); else node.style.removeProperty(prop); };
    };
    const back = [set(line, 'white-space', 'pre'), ...(line !== el ? [set(el, 'max-width', 'none')] : [])];
    const nw = el.offsetWidth, nh = el.offsetHeight;
    for (const undo of back) undo();
    const stands = css(line).writingMode !== 'horizontal-tb' ? 'columns' : line.querySelector('.c') && Number.parseFloat(css(el.ownerDocument.documentElement).getPropertyValue('--arc')) ? 'arc' : 'line';
    const font = Number.parseFloat(css(line).fontSize) || 0;
    const across = 2 * (Number.parseFloat(css(line.closest('.stage'))?.getPropertyValue('--room')) || 0.23) * font;
    return { nw, nh, font, stands, across, along: across + 0.08 * (stands === 'columns' ? nh : nw) };
  };
  /** How tall a line of words' box is at a page `w` wide: its lines as they are drawn (smaller where they are wider than it) and their room. */
  const tallAt = (box, w, n) => {
    const k = (w - n.across) / (box.offsetWidth || 1);
    return (box.offsetHeight + (n.stands === 'columns' ? n.along : n.across)) * (k > 0.99 ? 1 : Math.max(k, 0.01));
  };

  /* ── keys pressed while the picture has focus go to the editor (its own keys work there too) ── */
  const typing = (target) => {
    const el = target?.nodeType === 1 ? target : null;
    return Boolean(el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable));
  };
  const EDITOR_KEYS = new Set([' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', '[', ']']);
  const onKey = (e) => {
    if (editing || typing(e.target)) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    /* ⌘A is the editor's select-all, not the page's text selected */
    if ((EDITOR_KEYS.has(e.key) && (!mod || e.key.startsWith('Arrow'))) || (mod && (k === 'z' || (k === 'a' && !e.shiftKey && !e.altKey) || (e.shiftKey && (k === 'h' || k === 'l'))))) e.preventDefault();
    post({ type: 'stage-event', event: 'key', key: e.key, code: e.code, repeat: e.repeat, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey });
  };
  /*
   * A wheel or a pinch over the picture reaches here only while words are typed in it (the editor's overlay steps aside
   * then): sent on for the viewer's zoom and pan, at its place in stage px. ⌘/Ctrl + wheel is never the page's (a
   * browser would zoom all of Studio).
   */
  const onWheel = (e) => {
    if (e.ctrlKey || e.metaKey) e.preventDefault();
    let x = e.clientX, y = e.clientY;
    for (let win = e.view; win && win !== window && win.frameElement; win = win.parent) {
      const frame = win.frameElement;
      const r = frame.getBoundingClientRect();
      x = r.left + x * (r.width / (frame.clientWidth || r.width));
      y = r.top + y * (r.height / (frame.clientHeight || r.height));
    }
    post({
      type: 'stage-event', event: 'wheel', x, y, deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode,
      ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, buttons: e.buttons,
    });
  };
  /* by document: a page closed and opened again (the timeline does, far from the playhead) is a new one to hear */
  const listening = new WeakSet();
  const listen = (win) => {
    if (!win?.document || listening.has(win.document)) return;
    listening.add(win.document);
    win.addEventListener('keydown', onKey, true);
    win.addEventListener('wheel', onWheel, { capture: true, passive: false });
  };
  const listenAll = () => { listen(window); for (const c of clips()) if (c.win) listen(c.win); };
  listen(window);
  (async () => {
    while (!window.film) await new Promise((r) => setTimeout(r, 20));
    try { await window.film.ready; } catch { return; }
    listenAll();
    const h = hooks();
    /* an update may have added pages: their keys are heard too */
    /* a page opened after its frame was drawn (one just put in at the playhead): the editor draws the frame again, so
       it shows without the playhead being moved */
    if (h) { h.updated = () => { listenAll(); updated(); }; h.woke = () => { listenAll(); post({ type: 'stage-event', event: 'woke' }); }; }
  })();

  /* ── restacking ── */
  /** Hit tests that see every layer (a page may turn pointer events off), for as long as `fn` runs. */
  const seeingAll = (doc, fn) => {
    const probe = doc.createElement('style');
    probe.textContent = '* { pointer-events: auto !important; }';
    doc.head.append(probe);
    try { return fn(); } finally { probe.remove(); }
  };
  /**
   * Whether `upper` (or anything in it) is drawn over `lower` where their boxes overlap, as hit tests at a few points
   * there find them: null when they do not overlap or nothing of them is found there. The page's paint, not a model
   * of it (a transformed layer deep inside a group is drawn with the positioned ones, wherever its group is).
   */
  const drawnOver = (upper, lower) => {
    const doc = upper.ownerDocument;
    const a = upper.getBoundingClientRect();
    const b = lower.getBoundingClientRect();
    const l = Math.max(a.left, b.left), t = Math.max(a.top, b.top);
    const r = Math.min(a.right, b.right), bt = Math.min(a.bottom, b.bottom);
    if (r - l < 1 || bt - t < 1) return null;
    let over = 0;
    let under = 0;
    for (const fx of [0.2, 0.5, 0.8]) for (const fy of [0.2, 0.5, 0.8]) {
      const hits = doc.elementsFromPoint(l + (r - l) * fx, t + (bt - t) * fy);
      const iu = hits.findIndex((h) => upper === h || upper.contains(h));
      const il = hits.findIndex((h) => lower === h || lower.contains(h));
      if (iu < 0 || il < 0) continue;
      if (iu < il) over += 1; else under += 1;
    }
    return over + under ? over > under : null;
  };
  const near = (p, q) => Math.abs(p.left - q.left) < 0.5 && Math.abs(p.top - q.top) < 0.5 && Math.abs(p.width - q.width) < 0.5 && Math.abs(p.height - q.height) < 0.5;
  /**
   * Restacking edits (override targets and styles) as they can be kept, or null. A position given to a layer the page
   * left static makes the offsets its CSS gave it count (top: 2em on a static block is nothing, on a relative one a
   * shift), so the edits are shown for a moment and every layer measured, then again with those offsets set back to
   * auto. `check`, asked while they are shown: whether they do what they were for.
   */
  const steady = (c, edits, check = () => true) => {
    const seen = layersOf(c.win.document);
    const before = seen.map((o) => o.getBoundingClientRect());
    const had = drafts.get(c.id);
    const kept = had && new Map(had.items);
    const holds = (list) => {
      for (const e of list) draft(c, e.target, { style: e.style });
      const ok = seen.every((o, i) => near(o.getBoundingClientRect(), before[i])) && check();
      if (had) { had.items = new Map(kept); drafts.set(c.id, had); show(c); } else release(c.id);
      return ok;
    };
    if (holds(edits)) return edits;
    const inset = { top: 'auto', right: 'auto', bottom: 'auto', left: 'auto' };
    const pinned = edits.map((e) => (e.style.position ? { ...e, style: { ...e.style, ...inset } } : e));
    return pinned.some((e) => e.style.position) && holds(pinned) ? pinned : null;
  };

  /* ── a layer restyled: the others stay where they are; one layer's look never moves another ── */
  /** The style a hold sets (holdFor): kept apart from what the person set, so a new hold replaces the one before. */
  const HOLD_KEYS = ['marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'width'];
  const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
  /**
   * The search for a hold, begun while the page shows `el` as it was: what the other layers' places are, the room `el`
   * takes in the page's flow, where its words sit. Returned: the search itself, given how to show `el` changed with a
   * hold's style on it (`show`, style keys to null take a kept one away). `unheld`: a hold kept before, taken away
   * first (it was for the change before).
   *
   * The layer takes its new size (its box grows with a larger font or more words); margins
   * give back to the page's flow the room it gained or lost, on the side the flow lays it out from, so what is beside
   * it, under it or lined up with its baseline stays put. Words in a block as wide as what holds it get a box that hugs
   * them, and stay where they were set in it (centered, at its end).
   */
  const holdSearch = (win, el, unheld) => {
    const others = layersOf(el.ownerDocument).filter((o) => o !== el && !o.contains(el) && !el.contains(o));
    const before = others.map((o) => o.getBoundingClientRect());
    const marginsNow = () => {
      const cs = win.getComputedStyle(el);
      return Object.fromEntries(SIDES.map((side) => [side, Number.parseFloat(cs[`margin${side}`]) || 0]));
    };
    const was = marginsNow();
    const cs = win.getComputedStyle(el);
    const width = () => usedExtent(cs, 'width', el.offsetWidth, 'Left', 'Right');
    const height = () => usedExtent(cs, 'height', el.offsetHeight, 'Top', 'Bottom');
    const roomW = width() + was.Left + was.Right;
    const roomH = height() + was.Top + was.Bottom;
    const fit = Boolean(textOf(el)) && !isGroup(el) && /^(block|flow-root|list-item)$/.test(cs.display) ? { width: 'fit-content' } : {};
    const align = cs.textAlign;
    const anchorOf = () => (/center/.test(align) ? el.offsetLeft + el.offsetWidth / 2 : /right|end/.test(align) ? el.offsetLeft + el.offsetWidth : el.offsetLeft);
    const anchor0 = anchorOf();
    /* how far the others went, the furthest, and which way up or down */
    const moved = () => {
      let far = 0;
      let dy = 0;
      others.forEach((o, i) => {
        const r = o.getBoundingClientRect();
        const d = Math.max(Math.abs(r.left - before[i].left), Math.abs(r.top - before[i].top));
        if (d > far) { far = d; dy = r.top - before[i].top; }
      });
      return { far, dy };
    };
    return (show) => {
      const base = { ...unheld, ...fit };
      show(base);
      /* changed, with the page's own margins: the room it would take, more or less than it takes now */
      const margin = marginsNow();
      const shift = fit.width ? anchor0 - anchorOf() : 0;
      const dw = width() + margin.Left + margin.Right - roomW;
      const dh = height() + margin.Top + margin.Bottom - roomH;
      const hold = (give) => {
        const side = { ...give, Left: (give.Left ?? 0) - shift, Right: (give.Right ?? 0) + shift };
        return { ...base, ...Object.fromEntries(SIDES.filter((k) => side[k]).map((k) => [`margin${k}`, `${Math.round((margin[k] - side[k]) * 100) / 100}px`])) };
      };
      show(hold({}));
      const alone = moved().far;
      if (alone < 0.5) return hold({});
      let best = { hold: hold({}), far: alone };
      const tryGive = (give) => {
        const h = hold(give);
        show(h);
        const m = moved();
        if (m.far < best.far) best = { hold: h, far: m.far };
        return m;
      };
      /* laid out from the start, the middle or the end of its row and of its column */
      const across = [{ Right: dw }, { Left: dw / 2, Right: dw / 2 }, { Left: dw }];
      const down = [{ Bottom: dh }, { Top: dh / 2, Bottom: dh / 2 }, { Top: dh }];
      for (const x of across) {
        for (const y of down) {
          const give = { ...x, ...y };
          let m = tryGive(give);
          /* lined up by its baseline: the words sit higher or lower in the new box, the room above them gives that back */
          for (let i = 0; i < 2 && m.far >= 0.5 && Math.abs(m.dy) >= 0.5; i++) {
            give.Top = (give.Top ?? 0) + m.dy;
            give.Bottom = (give.Bottom ?? 0) - m.dy;
            m = tryGive(give);
          }
          if (best.far < 0.5) return best.hold;
        }
      }
      show(best.hold);
      return best.hold;
    };
  };
  /** The style keys of a hold kept for this layer, to null: taken away before a hold is worked out again. */
  const keptHold = (c, target) => {
    const kept = (c.overrides ?? []).find((o) => o.at === target.at && (o.n ?? null) === (target.n ?? null));
    return { style: kept?.style ?? {}, text: kept?.text, unheld: Object.fromEntries(HOLD_KEYS.filter((k) => k in (kept?.style ?? {})).map((k) => [k, null])) };
  };
  /**
   * What the layer at `target` needs besides `style` (and new words, `text`) so that no other layer of its page moves
   * (holdSearch): style for the same override; {} when it needs none, or the change is what is kept already (a preview
   * taken back: the hold kept with it stands). Measured against the page as shown without this change (the kept
   * overrides, and other changes not kept yet).
   */
  const holdFor = (c, target, style, text) => {
    const doc = c.win?.document;
    /* a size or margin the person sets is meant to move what is around it */
    if (!doc || ['width', 'height', ...HOLD_KEYS, 'margin'].some((k) => k in style)) return {};
    const kept = keptHold(c, target);
    if (Object.entries(style).every(([k, v]) => k in kept.style && String(kept.style[k]) === String(v)) && (text == null || text === kept.text)) return {};
    const had = drafts.get(c.id);
    const items0 = had && new Map(had.items);
    const key = draftKey(target);
    const own = items0?.get(key)?.patch;
    const ownStyle = { ...(own?.style ?? {}) };
    for (const k of [...Object.keys(style), ...HOLD_KEYS]) delete ownStyle[k];
    const { text: _ownText, ...ownRest } = own ?? {};
    const showWith = (extra, changed) => {
      const items = new Map(items0 ?? []);
      const patch = { ...(changed || text == null ? own ?? {} : ownRest), style: { ...ownStyle, ...(changed ? style : {}), ...extra }, ...(changed && text != null ? { text } : {}) };
      items.set(key, { target, patch });
      drafts.set(c.id, { base: had?.base ?? JSON.stringify(c.overrides ?? []), items });
      show(c);
    };
    try {
      showWith({}, false);
      const el = matches(doc, target)[0];
      if (!el || !(el instanceof c.win.HTMLElement)) return {};
      return holdSearch(c.win, el, kept.unheld)((extra) => showWith(extra, true));
    } finally {
      if (had) { had.items = new Map(items0); drafts.set(c.id, had); show(c); } else release(c.id);
    }
  };

  /* ── the Layers panel's tree ── */
  const ROWS = 800;
  /**
   * Per element, whether the clip's kept overrides hide it (the panel's eye), lock it, or delete it (`display: none`,
   * the panel's delete: it has no row): the last one to say counts.
   */
  const ownOverrides = (c) => {
    const out = new Map();
    for (const o of c.overrides ?? []) {
      const says = {
        ...(o.style && 'visibility' in o.style ? { hidden: o.style.visibility === 'hidden' } : {}),
        ...('lock' in o ? { locked: o.lock === true } : {}),
        ...(o.style && 'display' in o.style ? { deleted: o.style.display === 'none' } : {}),
      };
      if (Object.keys(says).length) for (const el of matches(c.win.document, o)) out.set(el, { ...out.get(el), ...says });
    }
    return out;
  };
  const nameOf = (el) => {
    if (el.id) return `#${el.id}`;
    const cls = [...el.classList].find((k) => /^[A-Za-z_][\w-]*$/.test(k));
    return cls ? `${el.localName}.${cls}` : el.localName;
  };
  /**
   * A page's layers as rows: words, pictures and SVG drawings are rows without rows inside; an element around
   * several rows is a group row (its own paint, if any, makes it a box); one around a single row is no row of its
   * own (that row stands for it). `branch` is the handle of the child of the row's parent row that holds it: rows are
   * restacked by it. `off`: not drawn at this moment (faded out, hidden, no size).
   */
  const rowsOf = (c) => {
    let count = 0;
    const doc = c.win.document;
    const kept = ownOverrides(c);
    const collect = (parentEl) => {
      const out = [];
      for (const ch of parentEl.children) {
        if (count >= ROWS) break;
        const tag = ch.localName.toLowerCase();
        if (SKIP.has(tag) || ch.hasAttribute(EDITOR_ATTR) || kept.get(ch)?.deleted) continue;
        const kind = kindOf(ch) ?? (isGroup(ch) ? 'box' : null);
        const leaf = tag === 'svg' || kind === 'text' || kind === 'image';
        const inner = leaf ? [] : collect(ch);
        if (!kind && !leaf) {
          if (!inner.length) continue;
          if (inner.length === 1) { out.push({ ...inner[0], branch: handleOf(ch), at: ch }); continue; }
        }
        count += 1;
        const own = kept.get(ch) ?? {};
        const r = ch.getBoundingClientRect();
        const where = locOf(ch);
        const named = kind ? labelOf(ch, kind) : tag;
        out.push({
          handle: handleOf(ch),
          branch: handleOf(ch),
          at: ch,
          loc: where.loc,
          ...(where.instance ? { instance: where.instance } : {}),
          tag,
          kind: kind ?? (leaf ? 'shape' : 'group'),
          /* a layer with nothing better to go by than its tag goes by its id or class */
          label: named === tag ? nameOf(ch) : named,
          hidden: own.hidden === true,
          locked: own.locked === true,
          off: invisible(ch) || css(ch).visibility === 'hidden' || r.width < 1 || r.height < 1,
          children: inner,
        });
      }
      /* the one drawn on top first; `at` is the element each row is restacked by, dropped once sorted */
      const drawn = siblingOrder(out.map((r) => r.at));
      return out.sort((a, b) => drawn.indexOf(b.at) - drawn.indexOf(a.at)).map(({ at, ...row }) => row);
    };
    return collect(doc.body);
  };

  /* ── a layer as it looks now, to be written into another page (the editor's lib/layer-paste pastedElsewhere) ── */
  /** What of an element's computed style is its look: where it is, its box, its type, its paint. */
  const LOOK = [
    'display', 'position', 'left', 'top', 'right', 'bottom', 'width', 'height', 'box-sizing', 'margin', 'padding',
    'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'align-content', 'align-self', 'flex', 'gap', 'order',
    'grid-template-columns', 'grid-template-rows', 'grid-column', 'grid-row',
    'color', 'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat',
    'border', 'border-radius', 'outline', 'box-shadow', 'opacity', 'visibility', 'overflow', 'z-index',
    'transform', 'transform-origin', 'translate', 'scale', 'rotate', 'filter', 'backdrop-filter', 'mix-blend-mode',
    'clip-path', 'mask-image', 'object-fit', 'object-position',
    'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'word-spacing', 'text-align',
    'text-transform', 'text-decoration', 'text-shadow', 'white-space', '-webkit-text-stroke', 'text-indent', 'vertical-align',
    'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset',
  ];
  const DEFAULT_LOOK = new Map();
  /** A property's value an element of this tag has with no CSS of the page's: not written. */
  const defaultLook = (doc, tag) => {
    if (DEFAULT_LOOK.has(tag)) return DEFAULT_LOOK.get(tag);
    const probe = doc.createElement(tag);
    let out = new Map();
    try {
      probe.style.all = 'initial';
      doc.body.append(probe);
      const cs = doc.defaultView.getComputedStyle(probe);
      out = new Map(LOOK.map((p) => [p, cs.getPropertyValue(p)]));
    } finally { probe.remove(); }
    DEFAULT_LOOK.set(tag, out);
    return out;
  };
  /**
   * `el` as it looks now, as markup that holds its look itself: each element's computed look written in its style (no
   * class: another page's CSS does not reach it; its ids are made new ones where it goes), what it loads as full
   * addresses, no scripts or handlers; the root placed where it is in its page (`position: absolute`, page px). With
   * the page's @font-face rules of the fonts in it.
   */
  const snapshotOf = (el) => {
    const doc = el.ownerDocument;
    const view = doc.defaultView;
    const copy = el.cloneNode(true);
    const from = [el, ...el.querySelectorAll('*')];
    const to = [copy, ...copy.querySelectorAll('*')];
    const families = new Set();
    from.forEach((src, i) => {
      const out = to[i];
      if (!out) return;
      const cs = view.getComputedStyle(src);
      const plain = defaultLook(doc, src.localName);
      const turned = ['transform', 'scale', 'rotate'].some((p) => cs.getPropertyValue(p) !== 'none');
      const decls = LOOK.filter((p) => {
        const v = cs.getPropertyValue(p);
        if (v === plain.get(p)) return false;
        /* a border or outline not drawn, a turning point of nothing turned: not its look */
        if ((p === 'border' || p === 'outline') && (/(^|\s)0px(\s|$)/.test(v) || /\bnone\b/.test(v))) return false;
        return p !== 'transform-origin' || turned;
      }).map((p) => `${p}: ${cs.getPropertyValue(p)}`);
      for (const f of cs.fontFamily.split(',')) families.add(f.trim().replace(/^["']|["']$/g, ''));
      out.removeAttribute('class');
      for (const a of [...out.attributes]) if (/^on/i.test(a.name)) out.removeAttribute(a.name);
      out.setAttribute('style', decls.join('; '));
      for (const a of ['src', 'href', 'poster']) if (src[a] && typeof src[a] === 'string' && out.hasAttribute(a)) out.setAttribute(a, src[a]);
    });
    for (const n of copy.querySelectorAll('script')) n.remove();
    /* the root where it is in its page, its own box: not the flow it was in */
    let left = 0;
    let top = 0;
    let [w, h] = [el.offsetWidth, el.offsetHeight];
    if (el.offsetParent !== undefined) for (let n = el; n; n = n.offsetParent) { left += n.offsetLeft; top += n.offsetTop; }
    else {
      /* an SVG element has no offset*: where it is drawn in its page */
      const r = el.getBoundingClientRect();
      [left, top, w, h] = [r.left, r.top, r.width, r.height];
    }
    copy.style.setProperty('position', 'absolute');
    copy.style.setProperty('left', `${left}px`);
    copy.style.setProperty('top', `${top}px`);
    copy.style.setProperty('width', `${w}px`);
    copy.style.setProperty('height', `${h}px`);
    copy.style.setProperty('margin', '0');
    copy.style.setProperty('box-sizing', 'border-box');
    copy.style.removeProperty('right');
    copy.style.removeProperty('bottom');
    const fonts = [];
    for (const sheet of doc.styleSheets) {
      let list = [];
      try { list = [...sheet.cssRules]; } catch { continue; }
      for (const r of list) {
        if (r.type !== 5) continue;
        const family = r.style.getPropertyValue('font-family').trim().replace(/^["']|["']$/g, '');
        if (!families.has(family)) continue;
        /* its files as full addresses */
        const base = sheet.href ?? doc.baseURI;
        fonts.push(r.cssText.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) => { try { return `url("${new URL(u, base).href}")`; } catch { return m; } }));
      }
    }
    return { html: copy.outerHTML, fonts, base: new URL('.', location.href).href };
  };

  /* ── a layer to be written into its page (the editor's lib/layer-paste) ── */
  /** Where `el` is in `root`: element after element, from it. */
  const pathIn = (root, el) => {
    const path = [];
    for (let n = el; n !== root; n = n.parentElement) path.unshift([...n.parentElement.children].indexOf(n));
    return path;
  };
  /** A selector list's parts: split at its own commas, not those in :is(…) or [a="b, c"]. */
  const selectorParts = (list) => {
    const got = [];
    let depth = 0;
    let quote = null;
    let from = 0;
    for (let i = 0; i < list.length; i++) {
      const ch = list[i];
      if (quote) { if (ch === quote && list[i - 1] !== '\\') quote = null; continue; }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth--;
      else if (ch === ',' && depth === 0) { got.push(list.slice(from, i).trim()); from = i + 1; }
    }
    got.push(list.slice(from).trim());
    return got;
  };
  /** A selector's weight [ids, classes and the like, types] (CSS Selectors 4: :is() / :not() / :has() their heaviest). */
  const specificityOf = (sel) => {
    const w = [0, 0, 0];
    const add = (x) => { w[0] += x[0]; w[1] += x[1]; w[2] += x[2]; };
    const heavier = (x, y) => (x[0] - y[0] || x[1] - y[1] || x[2] - y[2]) > 0;
    const heaviest = (list) => selectorParts(list).map(specificityOf).reduce((m, x) => (heavier(x, m) ? x : m), [0, 0, 0]);
    const name = (i) => { let k = i; while (k < sel.length && (/[\w-]/.test(sel[k]) || sel.charCodeAt(k) > 127 || sel[k] === '\\')) k += sel[k] === '\\' ? 2 : 1; return k; };
    const inner = (i) => {
      let depth = 0;
      for (let k = i; k < sel.length; k++) {
        if (sel[k] === '(') depth++;
        else if (sel[k] === ')' && --depth === 0) return [sel.slice(i + 1, k), k + 1];
      }
      return [sel.slice(i + 1), sel.length];
    };
    for (let i = 0; i < sel.length;) {
      const ch = sel[i];
      if (ch === '#') { w[0]++; i = name(i + 1); } else if (ch === '.') { w[1]++; i = name(i + 1); } else if (ch === '[') {
        w[1]++;
        i = sel.indexOf(']', i) + 1 || sel.length;
      } else if (ch === ':' && sel[i + 1] === ':') {
        w[2]++;
        i = name(i + 2);
        if (sel[i] === '(') i = inner(i)[1];
      } else if (ch === ':') {
        const end = name(i + 1);
        const pseudo = sel.slice(i + 1, end).toLowerCase();
        i = end;
        if (['before', 'after', 'first-line', 'first-letter'].includes(pseudo)) { w[2]++; continue; }
        if (sel[i] !== '(') { w[1]++; continue; }
        const [arg, next] = inner(i);
        i = next;
        if (pseudo === 'where') continue;
        if (['is', 'not', 'has', 'matches', '-webkit-any'].includes(pseudo)) { add(heaviest(arg)); continue; }
        w[1]++;
        const of = /\sof\s([^]*)$/.exec(arg);
        if ((pseudo === 'nth-child' || pseudo === 'nth-last-child') && of) add(heaviest(of[1]));
      } else if (/[A-Za-z_-]/.test(ch) || sel.charCodeAt(i) > 127) { w[2]++; i = name(i); } else i++;
    }
    return w;
  };
  /**
   * The page's style rules in their order: each one's selector list in parts (a nested rule's, as it reads where it
   * is: `&` its parent, `:is(…)`), its declarations as written, the at-rules it is in (`@media …`, `@supports …`,
   * `@layer …`, `@container …`, outermost first), and the stylesheet it is in (its `<style>` or `<link>`, by place among
   * them).
   */
  const styleRules = (doc) => {
    const out = [];
    const nest = (parts, parent) => (parent == null ? parts : parts.map((p) => (p.includes('&') ? p.replaceAll('&', `:is(${parent})`) : `:is(${parent}) ${p}`)));
    const walk = (rules, within, sheet, parent) => {
      for (const r of rules) {
        if (r.selectorText != null) {
          const parts = nest(selectorParts(r.selectorText), parent);
          out.push({ parts, style: r.style, within, sheet });
          if (r.cssRules?.length) walk(r.cssRules, within, sheet, parts.join(', '));
        } else if (r.styleSheet) {
          let list = [];
          try { list = [...r.styleSheet.cssRules]; } catch { /* another origin's */ }
          walk(list, within, sheet, parent);
        } else if (r.cssRules) walk(r.cssRules, [...within, r.cssText.slice(0, r.cssText.indexOf('{')).trim()], sheet, parent);
      }
    };
    const owners = [...doc.querySelectorAll('style, link[rel~="stylesheet" i]')];
    for (const sheet of doc.styleSheets) {
      let list = [];
      try { list = [...sheet.cssRules]; } catch { continue; }
      walk(list, [], owners.indexOf(sheet.ownerNode), null);
    }
    return out;
  };
  const matchesAny = (el, parts) => parts.some((part) => { try { return el.matches(part); } catch { return false; } });
  /**
   * A rule's declarations as it writes them, shorthands and `var()` kept (its longhands read one by one lose a
   * shorthand written with a `var()`): [property, value] in its order.
   */
  const declsOf = (style) => {
    const out = [];
    let depth = 0;
    let quote = null;
    let from = 0;
    const text = style.cssText;
    const take = (part) => {
      const at = part.indexOf(':');
      if (at > 0) out.push([part.slice(0, at).trim(), part.slice(at + 1).trim()]);
    };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quote) { if (ch === quote && text[i - 1] !== '\\') quote = null; continue; }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '(') depth++;
      else if (ch === ')') depth--;
      else if (ch === ';' && depth === 0) { take(text.slice(from, i)); from = i + 1; }
    }
    take(text.slice(from));
    return out;
  };
  /** An element's words as its page draws them, without what the clip's changes of words wrote (plugins/film/lib/overrides.mjs). */
  const pageWords = (c, el) => {
    const texts = new Map();
    for (const saved of c.touched?.values?.() ?? []) for (const [node, data] of saved.texts ?? []) texts.set(node, data);
    const of = (n) => {
      if (n.nodeType === 3) return texts.has(n) ? texts.get(n) : n.data;
      if (n.nodeType !== 1) return '';
      const saved = c.touched?.get?.(n);
      if (saved?.nodes) return saved.nodes.map((x) => x.textContent ?? '').join('');
      return [...n.childNodes].map(of).join('');
    };
    return of(el);
  };
  /**
   * Where an element is laid out: its `position`, and its box (px) in what places it, as `position: absolute` would
   * place it there. An SVG's own shapes are placed by it: null.
   */
  const layoutOf = (el) => {
    const view = el.ownerDocument.defaultView;
    const position = view.getComputedStyle(el).position;
    if (el.offsetParent !== undefined) {
      /* from what places it absolutely (its nearest positioned parent, else the page), through the offset parents
         between (a table cell is one, and places nothing) */
      let box = el.parentElement;
      while (box && view.getComputedStyle(box).position === 'static') box = box.parentElement;
      let [left, top] = [0, 0];
      for (let n = el; n && n !== box;) {
        left += n.offsetLeft;
        top += n.offsetTop;
        n = n.offsetParent;
        if (n && n !== box) { left += n.clientLeft; top += n.clientTop; }
      }
      /* its size as laid out, fractions kept: offsetWidth rounds, and a copy 0.4px narrower wraps its words */
      const cs = view.getComputedStyle(el);
      const edges = (/** @type {string[]} */ ...names) => names.reduce((sum, n) => sum + (parseFloat(cs.getPropertyValue(n)) || 0), 0);
      const exact = (/** @type {string} */ size, /** @type {number} */ rounded, /** @type {string[]} */ sides) => {
        const v = parseFloat(size);
        if (!Number.isFinite(v)) return rounded;
        const outer = cs.boxSizing === 'border-box' ? v : v + edges(...sides);
        return Math.abs(outer - rounded) < 1 ? outer : rounded;
      };
      return {
        position, left, top,
        width: exact(cs.width, el.offsetWidth, ['padding-left', 'padding-right', 'border-left-width', 'border-right-width']),
        height: exact(cs.height, el.offsetHeight, ['padding-top', 'padding-bottom', 'border-top-width', 'border-bottom-width']),
      };
    }
    if (el.localName !== 'svg' || el.ownerSVGElement) return null;
    /* an <svg> in the page: no offset*; its box from where it is drawn, in what places it (its offset parent's) */
    let box = el.parentElement;
    while (box && box !== el.ownerDocument.body && view.getComputedStyle(box).position === 'static') box = box.parentElement;
    const r = el.getBoundingClientRect();
    const b = box?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const k = localScale(el);
    return { position, left: (r.left - b.left - (box?.clientLeft ?? 0)) / k, top: (r.top - b.top - (box?.clientTop ?? 0)) / k, width: r.width / k, height: r.height / k };
  };
  /* ── the ops ── */
  const ops = {
    cuePlayers() { return editor()?.cuePreviews?.() ?? true; },
    /** The layer under a point: the smallest (Alt: the next one under `cycleFrom`); groups stand for their layers. */
    hit({ x, y, cycleFrom, includeLocked, from, enter, detail }) {
      const c = pageAt(x, y, Boolean(includeLocked), nodeOf(cycleFrom) ?? nodeOf(from));
      if (!c || c.kind !== 'page' || !c.win) return null;
      const p = matrixOf(c).inverse().transformPoint(new DOMPoint(x, y));
      const all = layersAt(c, p.x, p.y, Boolean(includeLocked));
      let current = nodeOf(from);
      if (enter && current) current = current.firstElementChild;
      const cycle = nodeOf(cycleFrom);
      let hit;
      if (!cycle || all.length < 2) hit = all[0] && (cycle || all[0].el === current || !backdrop(c, all[0])) ? liftToGroup(all[0], current) : null;
      else hit = all[(all.findIndex((h) => h.el === cycle) + 1) % all.length] ?? all[0];
      if (!hit) return null;
      if (detail) return describe(c, hit.el, hit.kind);
      const rect = hit.rect ?? rectOf(hit.el);
      return outline(c, { el: hit.el, rect, frame: hit.frame ?? frameOf(hit.el, rect) });
    },
    /** A layer again, by handle, else by its clip and selector (after the page was drawn anew). */
    /** `any`: a layer that paints nothing itself (a Layers panel group) is taken as a box. */
    layer(ref) {
      const found = layerOf(ref);
      if (!found) return null;
      return describe(found.c, found.el, kindOf(found.el) ?? (isGroup(found.el) || ref.any ? 'box' : null));
    },
    layers({ refs }) { return refs.map((ref) => { const found = layerOf(ref); return found ? describe(found.c, found.el) : null; }); },
    /**
     * The outermost layers wholly inside a stage box (a marquee): not locked, not faded out, not under a pixel. `all`:
     * every one of them, those inside others too (the words in a box drawn to point at).
     */
    box({ x, y, w, h, all }) {
      const out = [];
      for (const c of shown()) {
        if (c.kind !== 'page' || !c.win) continue;
        const M = matrixOf(c);
        const inside = layersOf(c.win.document).filter((el) => {
          if (!(kindOf(el) || isGroup(el))) return false;
          const r = mapRect(M, rectOf(el));
          if (r.width < 1 || r.height < 1) return false;
          if (r.left < x || r.top < y || r.left + r.width > x + w || r.top + r.height > y + h) return false;
          return !invisible(el) && !lockedOf(c, el);
        });
        for (const el of inside) if (all || !inside.some((other) => other !== el && other.contains(el))) out.push(describe(c, el));
      }
      return out.filter(Boolean);
    },
    /** What the snapping of a layer move can catch: the stage, and up to 80 other visible layers of its page. */
    snaps({ handle }) {
      const el = nodeOf(handle);
      const c = el && clipOfNode(el);
      const out = [{ x: 0, y: 0, w: document.body.offsetWidth, h: document.body.offsetHeight }];
      if (!el || !c) return out;
      const M = matrixOf(c);
      for (const other of layersOf(c.win.document)) {
        if (out.length > 80) break;
        if (other === el || other.contains(el) || el.contains(other)) continue;
        const r = other.getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || invisible(other)) continue;
        const m = mapRect(M, r);
        out.push({ x: m.left, y: m.top, w: m.width, h: m.height });
      }
      return out;
    },
    /** The picture clips: whether each is on screen now, and its box on the stage. */
    clips() {
      const on = new Set(shown());
      return clips().filter((c) => c.el && c.kind !== 'sound').map((c) => {
        const r = mapRect(matrixOf(c), { left: 0, top: 0, width: c.w, height: c.h });
        return { id: c.id, visible: on.has(c), x: r.left, y: r.top, w: r.width, h: r.height };
      });
    },
    /**
     * The caption cues on the picture now (top track first): each one's box as laid out (`box`) and where its words
     * are drawn (`text`), stage px.
     */
    captions() {
      const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
      return (hooks()?.captions?.() ?? []).map(({ el, ...cue }) => ({ ...cue, box: rect(el), text: rect(el.querySelector('.cue-text, [data-subtitle-text]') ?? el) }));
    },
    /** Caption track `src` shown as `text` (its whole file) says, not written yet: an inspector's value as it is dragged. Null: as its file is. */
    async captionDraft({ src, text }) { await editor()?.captionDraft?.(String(src), typeof text === 'string' ? text : null); return true; },
    vision({ id }) { return hooks()?.vision?.(id) ?? { phase: 'idle' }; },
    /** Where video clip `id`'s processed copy stands (its grade, its steadying): timeline.mjs stage.processed. */
    processed({ id }) { return hooks()?.processed?.(id) ?? null; },
    visionPreview(args) { hooks()?.visionPreview?.(args); },
    async visionClear() { await hooks()?.visionClear?.(); return true; },
    visionRetry({ id }) { hooks()?.visionRetry?.(id); },
    visionPortrait({ id }) { return hooks()?.visionPortrait?.(id) ?? { faceDetected: false, thumbnail: null }; },
    /**
     * Where the picture of footage or a still is in its clip's box, in parts of the box (`object-fit`,
     * `object-position`), and which way its own axes point on the stage (a mirrored clip's, back).
     */
    pictureIn({ id }) {
      const c = clips().find((one) => one.id === id), el = c?.el;
      const nw = el?.videoWidth || el?.naturalWidth, nh = el?.videoHeight || el?.naturalHeight;
      if (!nw || !nh || !(c.w > 0 && c.h > 0)) return null;
      const css = getComputedStyle(el), M = matrixOf(c);
      const contain = Math.min(c.w / nw, c.h / nh), k = css.objectFit === 'cover' ? Math.max(c.w / nw, c.h / nh)
        : css.objectFit === 'none' ? 1 : css.objectFit === 'scale-down' ? Math.min(1, contain) : contain;
      const [w, h] = css.objectFit === 'fill' ? [c.w, c.h] : [nw * k, nh * k];
      const [px = '50%', py = '50%'] = css.objectPosition.split(' ');
      const at = (value, room) => (value.endsWith('%') ? (parseFloat(value) / 100) * room : parseFloat(value) || 0);
      return { x: at(px, c.w - w) / c.w, y: at(py, c.h - h) / c.h, w: w / c.w, h: h / c.h, across: [M.a, M.b], down: [M.c, M.d] };
    },
    /**
     * Clip `id` (a video, a page, a still) shown graded as the inspector has it, not written yet: `draft` its grade's files (film-folder
     * paths, in order) with `texts`, those it changed, in place of theirs; `{ written: true }` its grade as written now,
     * the draft kept until that is ready; null as written.
     */
    grade({ id, draft }) { hooks()?.grade?.(id, draft ?? null); return true; },
    /** How much of clip `id`'s picture layer `layer` of its color works on, white on black in place of the picture; null: the picture again. */
    colorView({ id, layer }) { hooks()?.colorView?.(id, layer ?? null); return true; },
    /** How far finding the people in clip `id`'s picture is, for a layer of its color that works on them (`retry`: again, after it failed). */
    colorPeople({ id, retry }) { return hooks()?.colorPeople?.(id, Boolean(retry)) ?? { phase: 'idle' }; },
    /** Clip `id`'s picture as it is on screen, small, for the scopes, unless it is still the one named `since` (timeline.mjs stage.scope). */
    scope({ id, since }) { return hooks()?.scope?.(id, since ?? null) ?? null; },
    /** Every graded clip shown as it is, its color grade left off (`off`), or graded again (`split`: right of that share of the picture only): a before and after. */
    compare({ off, split }) { hooks()?.compare?.(Boolean(off), typeof split === "number" ? split : null); return true; },
    /** Sample in picture coordinates. `time` is the requested timeline second, currentTime the decoded source second. */
    async sampleColorFrame({ id, maxSide = 384, purpose = 'final', time = null } = {}) {
      try {
        const list = clips();
        const c = id ? list.find((x) => x.id === id) : list.find((x) => x.el && x.el.tagName === 'VIDEO') || list[0];
        if (!c || !c.el) return { error: 'no clip element on stage' };
        const el = c.el;
        let src = null, kind = '', sw = 0, sh = 0;
        const original = purpose === 'original';
        if (original && c.gradedSrc) return { error: 'original frame not decoded' };
        if (el.seeking || !c.shown) return { error: 'clip not ready' };
        const surface = original ? null : el.hasAttribute('data-film-vision-source') ? 'vision'
          : el.hasAttribute('data-film-lut-source') ? 'lut' : null;
        if (surface) {
          src = document.querySelector(`canvas[data-film-${surface}="${CSS.escape(c.id)}"]`);
          if (!src?.width || !src.height) return { error: 'processed frame not ready' };
          kind = `live-${surface}-canvas`; sw = src.width; sh = src.height;
        } else if (el.tagName === 'VIDEO') {
          if (el.readyState < 2 || !el.videoWidth) return { error: 'video not decoded yet' };
          src = el; kind = 'video-element'; sw = el.videoWidth; sh = el.videoHeight;
        } else if (el.tagName === 'CANVAS' && el.width > 0) {
          src = el; kind = 'canvas-element'; sw = el.width; sh = el.height;
        } else if (el.tagName === 'IMG' && el.complete && el.naturalWidth > 0) {
          src = el; kind = 'still-element'; sw = el.naturalWidth; sh = el.naturalHeight;
        } else {
          return { error: 'clip element not a decodable picture: ' + String(el.tagName) };
        }
        const cap = Math.max(64, Math.min(1024, Number(maxSide) || 384));
        const scale = Math.min(1, cap / Math.max(sw, sh));
        const tw = Math.max(2, Math.round(sw * scale)), th = Math.max(2, Math.round(sh * scale));
        const currentTime = typeof el.currentTime === 'number' ? el.currentTime : null;
        const cv = document.createElement('canvas');
        if (cv.width !== tw || cv.height !== th) { cv.width = tw; cv.height = th; }
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.clearRect(0, 0, tw, th);
        ctx.drawImage(src, 0, 0, tw, th);
        // drawImage omits CSS filters. Replay the visible surface's grade and finish in display order.
        const processing = { lut: surface === 'lut', vision: surface === 'vision', copy: !!c.gradedSrc,
          lighter: false, grade: false, finish: false, css: false };
        if (!original) {
          const style = getComputedStyle(src).filter;
          const filters = [...style.matchAll(/url\(["']?[^#)]*#(of-(lighter|grade-\d+|finish-\d+))["']?\)/g)]
            .filter(m => purpose !== 'picker' || !m[2].startsWith('finish-')).map(m => document.getElementById(m[1]));
          // drawImage reads the video's encoded values. For display samples apply the same
          // compensation as a canvas drawn from this clip. A graded canvas already carries it.
          if (kind === 'video-element' && c.lighter && (purpose === 'final' || purpose === 'reference')) {
            filters.unshift(document.getElementById('of-lighter'));
          }
          if (filters.some(f => !f)) return { error: 'filter not ready' };
          processing.lighter = filters.some(f => f.id === 'of-lighter');
          processing.grade = filters.some(f => f.id.startsWith('of-grade-'));
          processing.finish = filters.some(f => f.id.startsWith('of-finish-'));
          if (filters.length) {
            // The picker and the reference use source coordinates. The finish mask uses the fitted picture in the clip box.
            const box = ops.pictureIn({ id: c.id });
            const x = box ? box.x * c.w : 0, y = box ? box.y * c.h : 0;
            const w = box ? box.w * c.w : c.w || tw, h = box ? box.h * c.h : c.h || th;
            const defs = filters.map(f => new XMLSerializer().serializeToString(f)).join('');
            const image = filters.reduce((content, f) => `<g filter="url(#${f.id})">${content}</g>`,
              `<image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="none" href="${cv.toDataURL()}"/>`);
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${tw}" height="${th}" viewBox="${x} ${y} ${w} ${h}" preserveAspectRatio="none"><defs>${defs}</defs>${image}</svg>`;
            const frame = new Image();
            frame.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
            await frame.decode();
            ctx.clearRect(0, 0, tw, th);
            ctx.drawImage(frame, 0, 0);
          }
          // The clip's own CSS functions follow the generated SVG filters (timeline.filtersOn).
          const css = style.replace(/url\([^)]*\)/g, '').trim();
          const outer = purpose === 'final' || purpose === 'reference' ? getComputedStyle(document.body).filter : 'none';
          processing.css = purpose !== 'picker' && !!css && css !== 'none';
          if (processing.css || outer !== 'none') {
            ctx.filter = [processing.css && css, outer !== 'none' && outer].filter(Boolean).join(' ');
            ctx.globalCompositeOperation = 'copy';
            ctx.drawImage(cv, 0, 0);
          }
        }
        const data = ctx.getImageData(0, 0, tw, th).data;
        let binary = '';
        for (let i = 0; i < data.length; i += 0x8000) {
          const end = Math.min(data.length, i + 0x8000);
          let chunk = '';
          for (let j = i; j < end; j++) chunk += String.fromCharCode(data[j]);
          binary += chunk;
        }
        const matrix = matrixOf(c);
        const placed = mapRect(matrix, { left: 0, top: 0, width: c.w, height: c.h });
        const placement = {
          basis: [matrix.a * c.w, matrix.b * c.w, matrix.c * c.h, matrix.d * c.h, matrix.e, matrix.f],
          box: { x: placed.left, y: placed.top, w: placed.width, h: placed.height },
          picture: ops.pictureIn({ id: c.id }),
        };
        return { width: tw, height: th, channels: 4, dataBase64: btoa(binary), source: kind, currentTime,
          clipId: c.id, time, purpose, processing, baking: Boolean(c.baking || c.settling), placement };
      } catch (err) { return { error: String(err && err.message ? err.message : err) }; }
    },
    /** Color files (film-folder paths) changed on disk: the clips they grade drawn through them again. */
    regraded({ paths }) { hooks()?.regraded?.(paths); return true; },
    /**
     * Show cues of a caption track moved by (dx, dy) stage px and scaled by `k` about their middle, not kept yet (`ids`
     * null: every one; none of them: in place again).
     */
    captionShift({ track, ids, dx, dy, k }) {
      for (const cue of hooks()?.captions?.() ?? []) {
        if (cue.track !== track || (ids && !ids.includes(cue.id))) continue;
        cue.el.style.translate = dx || dy ? `${dx}px ${dy}px` : '';
        cue.el.style.scale = k && k !== 1 ? String(k) : '';
        /* a cue in a region is held to its box: shown whole while it is dragged out of it */
        const region = cue.el.closest('.cue-region');
        if (region) region.style.overflow = dx || dy || (k && k !== 1) ? 'visible' : '';
      }
      return true;
    },
    /** `pictures`: a video or a still only (a page is clicked by its layers; what is under its empty parts is found). */
    clipAt({ x, y, pictures }) { return clipAt(x, y, Boolean(pictures))?.id ?? null; },
    /** Show a clip placed in a box not kept yet (null: in its own again). */
    /* `vars`: its page's variables shown with it, in the same frame (a line of words grown taller, its words as large).
       `root`: the same set on the page itself, not as a draft (a draft shows the clip's overrides again, and would put
       back the words of a line being typed in) */
    place({ clip, box, size, vars, root }) {
      const c = vars || root ? clipById(clip) : null;
      if (vars && c?.kind === 'page') draft(c, { at: ':root' }, { style: vars });
      if (root && c?.win) for (const [k, v] of Object.entries(root)) c.win.document.documentElement.style.setProperty(k, String(v));
      hooks()?.place(clip, box ?? null, size ?? null);
      return true;
    },
    /**
     * Show a page clip with `overrides` instead of its own (an inspector's edit measured before it is written), until
     * its own change (written: see updated) or this is called with null.
     */
    show({ clip, overrides }) {
      const c = clipById(clip);
      if (!c) return false;
      if (Array.isArray(overrides)) shownWith.set(clip, JSON.stringify(c.overrides ?? [])); else shownWith.delete(clip);
      editor()?.preview(clip, Array.isArray(overrides) ? overrides : null);
      return true;
    },
    /** An element of a clip shown now, as its page lays it out (no transform counted): its size, and its font's. */
    /* `natural` (a line of words' box): also its size with nothing wrapped (`nw` × `nh`), how its words stand and the
       room its page keeps around them (see unwrapped), and how tall a box is made for it at its page's width (`tall`) */
    measure({ clip, at, natural }) {
      const c = clipById(clip);
      let el = null;
      try { el = c?.win?.document?.querySelector(String(at)) ?? null; } catch { /* not a selector */ }
      if (!el || !c?.win) return null;
      const out = { w: el.offsetWidth, h: el.offsetHeight, font: parseFloat(c.win.getComputedStyle(el).fontSize) || 0 };
      if (natural) { const n = unwrapped(el); Object.assign(out, n, { tall: tallAt(el, c.win.innerWidth, n) }); }
      return out;
    },
    /**
     * A line of words shown with `overrides` (see show; none given: as it is shown now), its box fitted to them at once
     * (fitTyped). Answers the box's size and place; null where it cannot be.
     */
    async fitWords({ clip, overrides, fit }) {
      const c = clipById(clip);
      if (!c?.win || !fit || editing) return null;
      if (Array.isArray(overrides)) ops.show({ clip, overrides });
      /* the page lays its words out as they change (its own observers), before the picture is drawn again */
      await null;
      return fitTyped({ c, fit: { ...fit } });
    },
    /** Show a clip in CSS of its own not kept yet (null: its own again). */
    look({ clip, css }) { hooks()?.look?.(clip, typeof css === 'string' ? css : null); return true; },
    /** Show a layer's move / scale / turn; with `center` (stage px), its offset keeps its center there. */
    paint({ handle, g, center }) {
      const el = nodeOf(handle);
      const c = el && clipOfNode(el);
      if (!el || !c) return null;
      let out = g;
      if (center) {
        const p = matrixOf(c).inverse().transformPoint(new DOMPoint(center.x, center.y));
        out = paintAround(el, c, g, { x: p.x, y: p.y });
      } else paint(el, c, g);
      return { g: out, ...placed(el, c) };
    },
    paintMany({ items }) {
      return items.map(({ handle, g }) => {
        const el = nodeOf(handle);
        const c = el && clipOfNode(el);
        if (!el || !c) return null;
        paint(el, c, g);
        return placed(el, c);
      });
    },
    /** The inspector's live tweaks of a layer (named by clip and selector): style keys, words, geometry. */
    tweak({ clip, at, n, patch }) {
      const c = clipById(clip);
      if (!c || c.kind !== 'page') return false;
      const target = n ? { at, n } : { at };
      if (!patch.style && typeof patch.text !== 'string') { draft(c, target, patch); return true; }
      /* restyled or retyped, held in place (holdFor): the hold shown before gives way to this one */
      const style = patch.style ?? {};
      const hold = holdFor(c, target, style, typeof patch.text === 'string' ? patch.text : undefined);
      const shown = drafts.get(c.id)?.items.get(draftKey(target))?.patch.style;
      if (shown) for (const k of HOLD_KEYS) if (!(k in style)) delete shown[k];
      draft(c, target, { ...patch, style: { ...style, ...hold } });
      return true;
    },
    /**
     * What goes with an edit of a line that has blocks written inside it (`patch` null: its override taken away): the
     * edit shown, the overrides of the layers inside it that keep them where they were and as they looked, to be
     * written with it ([] for any other layer).
     */
    riders({ clip, at, n, patch }) {
      const c = clipById(clip);
      const target = n ? { at, n } : { at };
      const el = c?.win ? matches(c.win.document, target)[0] : null;
      if (!c || !el || !mixedText(el)) return [];
      draft(c, target, patch ?? null);
      const out = [];
      for (const item of drafts.get(c.id)?.items.values() ?? []) {
        const inner = matches(c.win.document, item.target)[0];
        if (inner && inner !== el && el.contains(inner) && item.patch) out.push({ ...item.target, patch: item.patch });
      }
      return out;
    },
    /** What keeps the other layers in place when this style (and these words) is kept for the layer at `at` (holdFor). */
    hold({ clip, at, n, style, text }) {
      const c = clipById(clip);
      return c?.kind === 'page' ? holdFor(c, n ? { at, n } : { at }, style ?? {}, typeof text === 'string' ? text : undefined) : {};
    },
    /**
     * The inspector's scale / turn of a layer about a pivot (a corner of its box, or its center): the offset that keeps
     * that point in place, shown.
     */
    pivot({ clip, at, n, base, patch, pivot }) {
      const c = clipById(clip);
      const el = c?.win ? matches(c.win.document, { at, n })[0] : null;
      if (!el || !c) return null;
      const b = { t: base.t ?? [0, 0], s: pair(base.s), r: base.r ?? 0 };
      paint(el, c, b);
      const f0 = measureFrame(el, b.s, totalTurn(el));
      const next = pair(patch.s ?? base.s);
      const center = pivotCenter(f0, { w: (f0.w * next[0]) / b.s[0], h: (f0.h * next[1]) / b.s[1] }, pivot);
      return paintAround(el, c, { t: patch.t ?? b.t, s: next, r: patch.r ?? b.r }, center).t;
    },
    /**
     * The person's changes inside pages whose element the page no longer has: per page clip with changes (or only
     * `clip`), the selectors (`at`) of the lost ones. A change is lost when its page is drawn, no frame drawn so far
     * found its element and the page does not have it now either (an element a page makes only at some moments is
     * not lost once a frame found it).
     */
    lostOverrides({ clip } = {}) {
      return clips()
        .filter((c) => c.kind === 'page' && c.win && c.drawn && c.overrides?.length && (clip == null || c.id === clip))
        .map((c) => ({
          clip: c.id,
          lost: c.overrides.filter((o, i) => o?.at && !c.found?.[i] && !matches(c.win.document, o).length).map((o) => o.at),
        }));
    },
    /**
     * Which of `targets` (selectors with their match, as overrides and component properties name a layer) name only
     * layers that are, or are inside, the layers `of` of clip `clip`: what deleting those leaves pointing at nothing.
     * One answer per target; a target that finds nothing is not one of them.
     */
    within({ clip, of, targets }) {
      const c = clipById(clip);
      const doc = c?.kind === 'page' ? c.win?.document : null;
      if (!doc) return null;
      const gone = (of ?? []).flatMap((o) => matches(doc, o));
      return (targets ?? []).map((o) => {
        const found = o?.at ? matches(doc, o) : [];
        return found.length > 0 && found.every((el) => gone.some((g) => g.contains(el)));
      });
    },
    /**
     * What writing a copy of the layers `of` of clip `clip` into their page needs (the editor's lib/layer-paste), per
     * layer: a selector naming it alone, its tag, id, classes and words as its page has them (the clip's changes of
     * words undone: to find it in the page's file), where it is laid out, the clip's changes of it and of the layers
     * in it, in order, each with where it is in the layer (element by element, from it), and how it looks now
     * (snapshotOf). Null for a layer not found. (The page's rules of its ids are afterCopy's `looks`, as any rule it
     * gets and its copy does not.)
     */
    layerSource({ clip, of }) {
      const c = clipById(clip);
      const doc = c?.kind === 'page' ? c.win?.document : null;
      if (!doc) return null;
      return (of ?? []).map((o) => {
        const el = matches(doc, o)[0];
        if (!el) return null;
        const at = selectorOf(el);
        const tweaks = [];
        for (const t of c.overrides ?? []) {
          if (t.at === undefined) continue;
          const { at: _at, n: _n, lock: _lock, ...tweak } = t;
          if (!Object.keys(tweak).length) continue;
          for (const m of matches(doc, t)) if (el.contains(m)) tweaks.push({ path: pathIn(el, m), tag: m.localName, ...tweak });
        }
        return {
          at: matches(doc, { at }).length === 1 ? at : null,
          tag: el.localName,
          id: el.id || null,
          classes: [...el.classList],
          text: pageWords(c, el).replace(/\s+/g, ' ').trim().slice(0, 200),
          place: layoutOf(el),
          tweaks,
          snapshot: snapshotOf(el),
        };
      });
    },
    /**
     * Copies of the layers `of` of clip `clip` written into its page as lib/layer-paste writes them, tried there and
     * taken away again. Per layer, where its copy goes among the elements beside it (`after`: the index of the one it
     * goes after, -1 first; `siblings`: their tags): right after it, unless the page's CSS would then draw what is
     * beside it otherwise (`:nth-child`, `:last-child`, `+` …), else the nearest place where it draws nothing
     * otherwise (after it first, then before it). Per override of the clip, the selector naming what it finds now
     * when it would find other elements once they are there (null: the same). Per layer, what the page's rules give
     * it and not its copy there, and the copy and not it (`looks`: element by element, from it, rules for the copy,
     * each with the weight, at-rules and stylesheet of the page's rule it answers), so the copy looks as it does.
     */
    afterCopy({ clip, of }) {
      const c = clipById(clip);
      const doc = c?.kind === 'page' ? c.win?.document : null;
      const els = doc ? (of ?? []).map((o) => matches(doc, o)[0] ?? null) : [];
      if (!doc || !els.length || els.some((el) => !el)) return null;
      const list = c.overrides ?? [];
      const before = list.map((o) => (o.at === undefined ? null : matches(doc, o)));
      const view = doc.defaultView;
      const LOOKED = ['color', 'background-color', 'display', 'position', 'width', 'height', 'margin', 'font-size', 'opacity', 'transform', 'visibility', 'order', 'border-color'];
      const COPY = 'data-openfilm-copy';
      const looks = (parent) => [...parent.querySelectorAll(`:scope > :not([${COPY}]), :scope > :not([${COPY}]) *`)]
        .filter((x) => !x.closest(`[${COPY}]`))
        .map((x) => [...LOOKED.map((p) => view.getComputedStyle(x).getPropertyValue(p)), ...['::before', '::after'].map((pe) => view.getComputedStyle(x, pe).getPropertyValue('content'))].join('|')).join('\n');
      /* a copy as lib/layer-paste writes it: its ids new ones, and what in it names them too (`for`, `href="#…"`,
         `aria-*`, `url(#…)`) */
      const NAMES_IDS = ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'list', 'form', 'headers'];
      const copyOf = (el) => {
        const copy = el.cloneNode(true);
        copy.setAttribute(COPY, '');
        const all = [copy, ...copy.querySelectorAll('*')];
        const ids = new Set(all.map((n) => n.id).filter(Boolean));
        const renamed = (id) => (ids.has(id) ? `${id}-openfilm-copy` : id);
        for (const n of all) {
          if (n.id) n.id = renamed(n.id);
          for (const a of [...n.attributes]) {
            let v = a.value;
            if (NAMES_IDS.includes(a.name)) v = v.split(/\s+/).map(renamed).join(' ');
            else if ((a.name === 'href' || a.name === 'xlink:href') && v.startsWith('#')) v = `#${renamed(v.slice(1))}`;
            else v = v.replace(/url\((["']?)#([^"')]+)\1\)/g, (m, q, id) => `url(${q}#${renamed(id)}${q})`);
            if (v !== a.value) n.setAttribute(a.name, v);
          }
        }
        return copy;
      };
      const put = (copy, parent, after) => {
        const kids = [...parent.children].filter((x) => !x.hasAttribute(COPY));
        if (after < 0) parent.prepend(copy); else kids[after].after(copy);
      };
      const places = els.map((el) => {
        const parent = el.parentElement;
        const kids = [...parent.children].filter((x) => !x.hasAttribute(COPY));
        const own = kids.indexOf(el);
        const was = looks(parent);
        const tries = [own];
        for (let k = own + 1; k < kids.length && tries.length < 40; k++) tries.push(k);
        for (let k = own - 1; k >= -1 && tries.length < 80; k--) tries.push(k);
        const copy = copyOf(el);
        let after = own;
        for (const k of tries) {
          put(copy, parent, k);
          const same = looks(parent) === was;
          copy.remove();
          if (same) { after = k; break; }
        }
        return { after, siblings: kids.map((x) => x.localName) };
      });
      const copies = els.map((el, i) => {
        const copy = copyOf(el);
        put(copy, el.parentElement, places[i].after);
        return copy;
      });
      /* what the page's CSS draws otherwise on a copy where it goes (a :first-child, a p + p): its original's, element
         by element, to be written on it. Not where it is and how big (the paste places it), nor what its new ids lose
         (their rules are said again of them) */
      /* what the page's rules give an element where it is and not its copy where it goes (a :first-child), and what
         they give the copy there and not it (a p + p), element by element. The first said again of the copy as the rule
         says it (`var()`, `currentColor`, an animation stay what they are); the second answered, property by property,
         by what the element's own rules say (none: `unset`, so it inherits). Each with its rule's weight, at-rules and
         stylesheet, for a rule of the copy's that the cascade weighs as that one */
      /* each rule's parts with the pseudo-element they end in apart (`::before`, `::marker` …: what an element's own
         match cannot say), so a rule of an element's pseudo-element is weighed as the element's, and said again of
         the copy's same pseudo-element */
      const PSEUDO = /(?:::[\w-]+(?:\([^)]*\))?|:(?:before|after|first-line|first-letter)(?![\w-]))+$/i;
      const rules = styleRules(doc).map((r, order) => ({
        ...r,
        order,
        split: r.parts.map((part) => {
          const m = PSEUDO.exec(part);
          return m ? { part, base: part.slice(0, m.index).trim() || '*', pseudo: m[0] } : { part, base: part, pseudo: '' };
        }),
      }));
      const pseudosOf = (r) => [...new Set(r.split.map((x) => x.pseudo))];
      const found = (r, el, pseudo) => r.split.filter((x) => x.pseudo === pseudo && matchesAny(el, [x.base]));
      /* the element part's weight: the pseudo-element is written again after the copy's selector, and weighs there */
      const weightOf = (r, el, pseudo) => found(r, el, pseudo).map((x) => specificityOf(x.base))
        .reduce((m, x) => ((x[0] - m[0] || x[1] - m[1] || x[2] - m[2]) > 0 ? x : m), [0, 0, 0]);
      const heavier = (x, y) => (x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);
      const looksOf = (el, copy) => {
        const from = [el, ...el.querySelectorAll('*')];
        const to = [copy, ...copy.querySelectorAll('*')];
        return from.flatMap((src, k) => {
          const out = to[k];
          if (!out || out.localName !== src.localName) return [];
          const said = [];
          for (const r of rules) {
            for (const pseudo of pseudosOf(r)) {
              const mine = found(r, src, pseudo).length > 0;
              const its = found(r, out, pseudo).length > 0;
              if (mine && !its) said.push({ sheet: r.sheet, within: r.within, pseudo, weight: weightOf(r, src, pseudo), decls: declsOf(r.style) });
              if (its && !mine) {
                const own = rules.filter((x) => found(x, src, pseudo).length);
                const decls = [];
                for (let i = 0; i < r.style.length; i++) {
                  const p = r.style[i];
                  /* its own winning rule for it: !important first, then the heavier, then the later */
                  const by = own.filter((x) => x.style.getPropertyValue(p)).sort((x, y) => (
                    (x.style.getPropertyPriority(p) === 'important') - (y.style.getPropertyPriority(p) === 'important')
                    || heavier(weightOf(x, src, pseudo), weightOf(y, src, pseudo)) || x.order - y.order
                  )).at(-1);
                  const priority = by?.style.getPropertyPriority(p) === 'important' ? ' !important' : '';
                  decls.push([p, by ? `${by.style.getPropertyValue(p)}${priority}` : 'unset']);
                }
                said.push({ sheet: r.sheet, within: r.within, pseudo, weight: weightOf(r, out, pseudo), decls });
              }
            }
          }
          return said.length ? [{ path: pathIn(el, src), rules: said }] : [];
        });
      };
      try {
        /* read with the copies' own new ids: a rule naming an original's id (`#a`, `:not(#a)`) is one more rule it
           gets and the copy not, or the other way */
        const looks = els.map((el, i) => looksOf(el, copies[i]));
        const moved = list.map((o, i) => {
          const was = before[i];
          if (!was) return null;
          /* the copies are elements of the page once written: what finds them too finds others */
          const now = matches(doc, o);
          if (now.length === was.length && now.every((n, k) => n === was[k])) return null;
          return was.length ? was.map((n) => selectorOf(n)).join(', ') : null;
        });
        return { places, moved, looks };
      } finally {
        for (const copy of copies) copy.remove();
      }
    },
    /** Stop showing what was not kept on a clip (a refused edit, a cancelled drag). */
    release({ clip }) { release(clip); return true; },
    /**
     * Bring a layer to the front of what it overlaps, or send it to the back of it — whatever part
     * of the page the other layer is in. A z-index orders only siblings, so for each layer it overlaps the order is
     * set where the two meet: on the two branches under their nearest common ancestor, the branch it is in is given a
     * z-index past the other's (with position: relative where it has none, which moves nothing). Sent back, a common
     * ancestor that is no stacking context is made one (isolation), or a negative z-index would go behind its
     * background. Answers the edits (an override target and its style) and, when there is nothing to do, why:
     * 'alone' (it overlaps nothing), 'already' (it is in front / at the back already), 'blocked' (a branch cannot be
     * given a position without moving what is placed inside it).
     */
    arrange({ handle, to }) {
      const el = nodeOf(handle);
      const c = el && clipOfNode(el);
      if (!el || !c) return null;
      const doc = el.ownerDocument;
      const front = to === 'front';
      const others = [];
      seeingAll(doc, () => {
        for (const o of layersOf(doc)) {
          if (o === el || o.contains(el) || el.contains(o) || invisible(o) || !kindOf(o)) continue;
          const above = drawnOver(o, el);
          if (above != null) others.push({ o, above });
        }
      });
      if (!others.length) return { edits: [], reason: 'alone' };
      const todo = others.filter((x) => (front ? x.above : !x.above));
      if (!todo.length) return { edits: [], reason: 'already' };
      /** per branch to restack: the z-index it needs */
      const want = new Map();
      const isolate = new Set();
      for (const { o } of todo) {
        let lca = el.parentElement;
        while (lca && !lca.contains(o)) lca = lca.parentElement;
        if (!lca) continue;
        const branch = (x) => { let n = x; while (n.parentElement !== lca) n = n.parentElement; return n; };
        const a = branch(el);
        const b = branch(o);
        const z = front ? Math.max(zOf(b) ?? 0, 0) + 1 : Math.min(zOf(b) ?? 0, 0) - 1;
        const prev = want.get(a);
        want.set(a, prev == null ? z : front ? Math.max(prev, z) : Math.min(prev, z));
        if (!front && !stackingContext(lca)) isolate.add(lca);
      }
      const edits = [];
      for (const [a, z] of want) {
        const needs = !placedIn(a);
        if (needs && unsafe(a)) return { edits: [], reason: 'blocked' };
        const now = zOf(a);
        if (now != null && (front ? now >= z : now <= z)) continue;
        edits.push({ target: targetOf(a), style: { zIndex: z, ...(needs ? { position: 'relative' } : {}) } });
      }
      for (const lca of isolate) edits.push({ target: targetOf(lca), style: { isolation: 'isolate' } });
      if (!edits.length) return { edits: [], reason: 'already' };
      const kept = steady(c, edits, () => seeingAll(doc, () => todo.every(({ o }) => drawnOver(front ? el : o, front ? o : el) !== false)));
      return kept ? { edits: kept, reason: null } : { edits: [], reason: 'blocked' };
    },
    /**
     * The layers of the picture clips shown now, the top clip first; a page's as a tree, each level in the order it
     * is drawn, the one on top first (the Layers panel). See rowsOf.
     */
    tree() {
      return shown().map((c) => ({ clip: c.id, kind: c.kind, layers: c.kind === 'page' && c.win?.document?.body ? rowsOf(c) : [] }));
    },
    /**
     * How long a shape layer's stroke is (its longest path, in its own units): what drawing it on runs along
     * (the motion timeline's Trim). Null: no path in it.
     */
    strokeLength({ handle }) {
      const el = nodeOf(handle);
      if (!el) return null;
      const shapes = [el, ...el.querySelectorAll('*')].filter((n) => typeof n.getTotalLength === 'function');
      const lengths = shapes.map((n) => { try { return n.getTotalLength(); } catch { return 0; } }).filter((n) => n > 0);
      return lengths.length ? Math.ceil(Math.max(...lengths)) : null;
    },
    /** The elements' own sizes (px, before any transform): what a mask of one is drawn in (the motion timeline). */
    sizes({ handles }) {
      return (handles ?? []).map((handle) => {
        const el = nodeOf(handle);
        if (!el) return null;
        if (el.offsetWidth || el.offsetHeight) return { w: el.offsetWidth, h: el.offsetHeight };
        try { const b = el.getBBox?.(); if (b?.width || b?.height) return { w: b.width, h: b.height }; } catch { /* not drawn */ }
        return null;
      });
    },
    /**
     * Restack siblings in the order a person put them in (the Layers panel): `order` the handles of the elements
     * under one parent, the top one first, `moved` the one that was moved. Only the moved one is given a z-index when
     * a z-index between its new neighbors puts it there; else all of them are numbered, bottom to top. Answers the
     * edits as arrange does, reason 'blocked' when they would move something, 'already' when the order is the page's.
     */
    restack({ order, moved }) {
      const items = (order ?? []).map(nodeOf);
      const m = nodeOf(moved);
      const parentEl = m?.parentElement;
      const c = m && clipOfNode(m);
      if (!c || !parentEl || items.some((x) => !x || x.parentElement !== parentEl) || !items.includes(m)) return null;
      const want = [...items].reverse();
      const now = siblingOrder(items);
      if (now.every((x, i) => x === want[i])) return { edits: [], reason: 'already' };
      const at = want.indexOf(m);
      const below = want[at - 1] ?? null;
      const above = want[at + 1] ?? null;
      /* where m would be drawn with z-index z (it is given a position where it has none) */
      const keyWith = (z) => [z, z < 0 ? 0 : z === 0 ? 1 : 2];
      const before = (ka, a, kb, b) => (ka[0] - kb[0] || ka[1] - kb[1] || (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)) < 0;
      /* m given a z-index is drawn all at once; its neighbors are drawn as far as what is in them reaches */
      const memo = new Map();
      const lowN = below && reachOf(below, memo);
      const highN = above && reachOf(above, memo);
      const fits = (z) => (!lowN || before(paintKey(lowN), lowN, keyWith(z), m)) && (!highN || before(keyWith(z), m, paintKey(highN), highN));
      const lo = lowN ? paintKey(lowN)[0] : (highN ? paintKey(highN)[0] - 1 : 0);
      const hi = highN ? paintKey(highN)[0] : lo + 1;
      /* the others keep their order among themselves: only m moves, by the first z-index that works (positive first:
         a z-index of 0 ties with the positioned layers, and a negative one needs its parent isolated) */
      const rest = want.filter((x) => x !== m);
      const others = now.filter((x) => x !== m);
      const sole = rest.every((x, i) => x === others[i])
        ? [...new Set([lo + 1, lo, hi, hi - 1, lo - 1, hi + 1])].filter(fits).sort((a, b) => (a <= 0) - (b <= 0) || Math.abs(a) - Math.abs(b))
        : [];
      const editsOf = (plan) => {
        const edits = [];
        for (const [node, z] of plan) {
          const needs = !placedIn(node);
          if (needs && unsafe(node)) return null;
          if (!needs && zOf(node) === z) continue;
          edits.push({ target: targetOf(node), style: { zIndex: z, ...(needs ? { position: 'relative' } : {}) } });
        }
        if (plan.some(([, z]) => z < 0) && !stackingContext(parentEl)) edits.push({ target: targetOf(parentEl), style: { isolation: 'isolate' } });
        /* drawn as wanted: by the model, and where two of them overlap, by what the page's hit tests find */
        return steady(c, edits, () => siblingOrder(items).every((x, i) => x === want[i])
          && seeingAll(parentEl.ownerDocument, () => want.every((lower, i) => want.slice(i + 1).every((upper) => drawnOver(upper, lower) !== false))));
      };
      let kept = null;
      for (const z of sole) if (!kept) kept = editsOf([[m, z]]);
      kept ??= editsOf(want.map((x, i) => [x, i + 1]));
      return kept ? { edits: kept, reason: null } : { edits: [], reason: 'blocked' };
    },
    textStart: startText,
    textFinish({ commit }) { finishText(Boolean(commit)); return true; },
    /* the line being typed in is a line of words whose box follows its words (fitTyped); null: no more */
    textFit({ fit }) { return fitFrom(fit); },
    /**
     * What a page clip shows that it can change without opening the page (its properties are made of these): the CSS
     * custom properties its stylesheets set on `:root` (or `html`), each with its value now; its words, each layer of
     * text with its selector and its words now; and its pictures, each <img> and each box painted with one image, with
     * the address drawn now. Null when the clip is not a page on the picture now.
     */
    controls({ clip }) {
      const c = clipById(clip);
      const doc = c?.kind === 'page' ? c.win?.document : null;
      if (!doc?.documentElement || !doc.body) return null;
      const names = new Set();
      const root = /^(?::root|html)$/i;
      const read = (rules) => {
        for (const rule of rules ?? []) {
          if (names.size >= CONTROLS) return;
          if (rule.cssRules && !rule.selectorText) { read(rule.cssRules); continue; }
          if (!rule.selectorText || !rule.selectorText.split(',').some((sel) => root.test(sel.trim()))) continue;
          for (const prop of rule.style) if (prop.startsWith('--')) names.add(prop);
        }
      };
      for (const sheet of doc.styleSheets) {
        try { read(sheet.cssRules); } catch { /* a stylesheet from elsewhere: not readable */ }
      }
      const now = c.win.getComputedStyle(doc.documentElement);
      const vars = [...names].slice(0, CONTROLS).map((name) => ({ name, value: now.getPropertyValue(name).trim() }));
      const texts = [];
      for (const el of layersOf(doc)) {
        if (texts.length >= CONTROLS) break;
        if (kindOf(el) !== 'text' || isSvgText(el) || el.closest('svg')) continue;
        const value = textOf(el);
        if (!value) continue;
        const { at, n } = locOf(el);
        texts.push({ at, ...(n ? { n } : {}), label: el.id ? nameOf(el) : '', value });
      }
      const images = [];
      for (const el of layersOf(doc)) {
        if (images.length >= CONTROLS) break;
        if (el.closest('svg')) continue;
        const img = el.localName.toLowerCase() === 'img';
        const painted = img ? null : /^url\("?([^"]*)"?\)$/.exec(css(el).backgroundImage);
        const src = img ? el.currentSrc || el.src : painted?.[1] ?? '';
        if (!src) continue;
        const { at, n } = locOf(el);
        images.push({ at, ...(n ? { n } : {}), label: el.id ? nameOf(el) : (img && el.alt) || '', kind: img ? 'img' : 'bg', src });
      }
      return { vars, texts, images, page: c.win.location.href };
    },
  };

  /*
   * What a drag shows (a layer moved, a clip placed, a value dragged) is answered once the picture has drawn it. The
   * editor asks the next step only after the answer, and draws its outline from it: answered at once, a page slow to
   * draw had the outline run ahead of the picture, and each step's work kept it from drawing. Hidden (no frames
   * drawn), it answers soon anyway.
   */
  const SHOWN_OPS = new Set(['paint', 'paintMany', 'place', 'look', 'tweak', 'fitWords', 'captionDraft']);
  const drawn = () => new Promise((done) => {
    const late = setTimeout(done, 250);
    /* the frame's callbacks run before it is drawn; a task after them runs once it is */
    requestAnimationFrame(() => setTimeout(() => { clearTimeout(late); done(); }, 0));
  });

  window.addEventListener('message', async (e) => {
    if (e.origin !== EDITOR || e.source !== parent || e.data?.source !== 'openfilm-studio' || e.data.type !== 'stage') return;
    const { seq, op, ...args } = e.data;
    const fn = Object.hasOwn(ops, op) ? ops[op] : null;
    let result = null;
    try {
      if (window.film) await window.film.ready;
      listenAll();
      /* the line being typed was drawn anew (an undo, the page rewritten): what was typed is kept, the box closes */
      if (editing && !editing.el.isConnected) finishText(true);
      result = fn ? (await fn(args)) ?? null : null;
    } catch (error) {
      post({ type: 'stage', seq, result: null, error: String(error?.message ?? error) });
      return;
    }
    if (SHOWN_OPS.has(op)) await drawn();
    post({ type: 'stage', seq, result });
  });
})();
