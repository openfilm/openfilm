// Compile the current computed styles. One unsupported property rejects
// the group so the ordinary per-track path can still play it.
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const luma = [0.213, 0.715, 0.072];
const hue = [-0.213, -0.715, 0.928, 0.143, 0.14, -0.283, -0.787, 0.715, 0.072];
const sepia = [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131];
const gray = [0.2126, 0.7152, 0.0722];

function valid(ok) {
  if (!ok) throw RangeError("Unsupported native scene");
}
function bounded(v, min, max) {
  valid(v >= min && v <= max);
  return v;
}

// CSS Filter Effects 1. Operations compose in CSS order. The final
// column carries the RGB bias. Retain the HDR headroom.
function filters(css) {
  let m = identity;
  if (css === "none") return m;
  valid(css.length <= 512);
  for (const token of css.split(/\s+/)) {
    const [, name, arg, unit] = /^([a-z-]+)\((-?[\d.]+)(deg)?\)$/.exec(token);
    const n = Number(arg);
    valid(
      Number.isFinite(n) &&
        (name === "hue-rotate") === Boolean(unit) &&
        (unit || n >= 0)
    );
    const a = (n * Math.PI) / 180,
      s = Math.sin(a),
      c = Math.cos(a);
    const f = identity.slice();
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const pos = i * 4 + j,
          d = identity[pos];
        switch (name) {
          case "brightness":
          case "contrast":
            f[pos] = d * n;
            break;
          case "saturate":
            f[pos] = luma[j] + n * (d - luma[j]);
            break;
          case "hue-rotate":
            f[pos] = luma[j] + c * (d - luma[j]) + s * hue[3 * i + j];
            break;
          case "sepia":
          case "grayscale":
            f[pos] =
              d +
              Math.min(1, n) *
                ((name === "sepia" ? sepia[3 * i + j] : gray[j]) - d);
            break;
          default:
            valid(false);
        }
      }
      if (name === "contrast") f[4 * i + 3] = (1 - n) * 0.5;
    }
    const next = identity.slice();
    for (let i = 0; i < 12; i++) {
      const row = i & ~3,
        col = i % 4;
      next[i] =
        f[row] * m[col] +
        f[row + 1] * m[col + 4] +
        f[row + 2] * m[col + 8] +
        f[row + 3] * m[col + 12];
    }
    m = next;
  }
  valid(m.every((n) => Math.abs(n) <= 16));
  return m;
}

function px(text) {
  valid(text.endsWith("px"));
  return Number(text.slice(0, -2));
}
function point(text, w, h) {
  const values = text.trim().split(/\s+/);
  valid(values.length === 2);
  return values.map((s, i) => {
    if (s.endsWith("%")) return bounded(Number(s.slice(0, -1)) / 100, -8, 8);
    const size = i ? h : w;
    valid(size > 0);
    return bounded(px(s) / size, -8, 8);
  });
}

function clip(layer, css) {
  if (css === "none") return;
  valid(css.length <= 512);
  const [, shape, args] = /^(ellipse|polygon)\(([^()]*)\)$/.exec(css);
  const xy = (s) => point(s, layer[2], layer[3]);
  if (shape === "ellipse") {
    const [r, center = "50% 50%"] = args.split(" at ");
    const radius = xy(r);
    valid(radius.every((n) => n >= 0.0001));
    layer[26] = 1;
    layer.set([...xy(center), ...radius], 40);
    return;
  }
  const vertices = args.split(",").map(xy),
    n = vertices.length;
  valid(n >= 3 && n <= 8);
  // Reject self-intersections and nonconvex paths. Every vertex must
  // be on the same side of every oriented edge.
  let side;
  for (let i = 0; i < n; i++) {
    const [x, y] = vertices[i],
      [u, v] = vertices[(i + 1) % n];
    for (let k = 2; k < n; k++) {
      const [a, b] = vertices[(i + k) % n];
      const sign = Math.sign((u - x) * (b - y) - (v - y) * (a - x));
      side ??= sign;
      valid(sign !== 0 && side === sign);
    }
  }
  layer[26] = 2;
  layer[27] = n;
  layer.set(vertices.flat(), 44);
}

function mask(layer, css) {
  if (css.maskImage === "none") return;
  valid(
    css.maskImage.length <= 1024 &&
      ["alpha", "match-source"].includes(css.maskMode) &&
      ["repeat", "no-repeat"].includes(css.maskRepeat) &&
      css.maskSize === "auto" &&
      css.maskPosition === "0% 0%" &&
      css.maskComposite === "add" &&
      css.maskOrigin === "border-box" &&
      css.maskClip === "border-box"
  );
  const [, type, args] = /^(linear|radial)-gradient\((.*)\)$/.exec(
    css.maskImage
  );
  // Only computed rgb()/rgba() stops are supported. Commas inside colors
  // do not separate stops. No luminance masks, URL resources or mask lists.
  const list = args.split(/,\s*(?![^()]*\))/);
  if (type === "linear") {
    const directions = {
      "0deg": [0.5, 1, 0.5, 0],
      "90deg": [0, 0.5, 1, 0.5],
      "180deg": [0.5, 0, 0.5, 1],
      "270deg": [1, 0.5, 0, 0.5],
    };
    const direction = list[0].endsWith("deg") ? list.shift() : "180deg";
    valid(Object.hasOwn(directions, direction));
    layer[25] = 1;
    layer.set(directions[direction], 28);
  } else {
    // Default ellipse at center, sized to its farthest corner.
    if (["ellipse", "ellipse at 50% 50%", "at 50% 50%"].includes(list[0]))
      list.shift();
    layer[25] = 2;
    layer.set([0.5, 0.5, Math.SQRT1_2, Math.SQRT1_2], 28);
  }
  valid(list.length >= 2 && list.length <= 4);
  const stops = list.map((entry, i) => {
    const [, alpha = "1", percent] =
      /^rgba?\(\d+,\s*\d+,\s*\d+(?:,\s*([\d.]+))?\)(?:\s+([\d.]+)%)?$/.exec(
        entry
      );
    const progress =
      percent !== undefined
        ? Number(percent) / 100
        : i === 0
        ? 0
        : i === list.length - 1
        ? 1
        : NaN;
    return [bounded(progress, 0, 1), bounded(Number(alpha), 0, 1)];
  });
  // Extend edge colors and split ramps without changing the gradient.
  if (stops[0][0] > 0) stops.unshift([0, stops[0][1]]);
  if (stops.at(-1)[0] < 1) stops.push([1, stops.at(-1)[1]]);
  valid(stops.length <= 4);
  while (stops.length < 4) {
    const [[x, a], [y, b]] = stops;
    stops.splice(1, 0, [(x + y) / 2, (a + b) / 2]);
  }
  for (const [i, [x, a]] of stops.entries()) {
    layer[32 + i] = x;
    layer[36 + i] = a;
    valid(!i || layer[32 + i] - layer[31 + i] >= 1e-6);
  }
}

function videoLayer({ c, index }, css, i) {
  valid(
    c.kind === "video" &&
      c.seen &&
      c.shown &&
      c.el.style.visibility === "visible" &&
      (c.el.hasAttribute("data-film-stream-source") ||
        css.visibility === "visible") &&
      !c.moves &&
      !c.anim &&
      !c.fade &&
      !c.faded &&
      !c.graded &&
      !c.liveLut &&
      !c.preview &&
      !c.draft &&
      !c.el.getAnimations().length &&
      !c.el.controls &&
      index.width === 3840 &&
      index.height === 2160 &&
      [0, 90, 180, 270].includes(index.rotation)
  );
  valid(
    css.position === "absolute" &&
      css.display === "block" &&
      css.objectFit === "cover" &&
      css.backgroundColor === "rgba(0, 0, 0, 0)" &&
      css.backgroundImage === "none" &&
      css.margin === "0px" &&
      css.padding === "0px" &&
      css.borderWidth === "0px" &&
      css.borderRadius === "0px" &&
      css.outlineStyle === "none" &&
      css.boxShadow === "none" &&
      css.clip === "auto" &&
      css.backdropFilter === "none" &&
      css.translate === "none" &&
      css.rotate === "none" &&
      css.scale === "none" &&
      css.offsetPath === "none" &&
      css.zoom === "1" &&
      css.imageRendering === "auto" &&
      (css.webkitBoxReflect ?? "none") === "none" &&
      (css.objectViewBox ?? "none") === "none" &&
      (css.contentVisibility ?? "visible") === "visible" &&
      ["normal", "screen"].includes(css.mixBlendMode)
  );
  // Timeline placement is normally represented by a CSS translation.
  let x = px(css.left),
    y = px(css.top);
  if (css.transform !== "none") {
    const [, dx, dy] = /^matrix\(1, 0, 0, 1, (-?[\d.]+), (-?[\d.]+)\)$/.exec(
      css.transform
    );
    x += Number(dx);
    y += Number(dy);
  }
  const layer = new Float32Array(64);
  const [u, v] = point(css.objectPosition);
  layer.set([
    bounded(x, -32768, 32768),
    bounded(y, -32768, 32768),
    bounded(px(css.width), 1, 16384),
    bounded(px(css.height), 1, 16384),
    bounded(u, 0, 1),
    bounded(v, 0, 1),
    index.rotation,
    bounded(Number(css.opacity), 0, 1),
  ]);
  layer.set(filters(css.filter), 8);
  layer[24] = Number(css.mixBlendMode === "screen");
  clip(layer, css.clipPath);
  mask(layer, css);
  layer[60] = i;
  return Array.from(layer);
}

// These paint nothing of their own or of a child while they are hidden.
const REPLACED = new Set(["video", "img", "iframe", "canvas"]);
// And these nothing at all: a sound, and the file of a caption track, whose
// words have a layer of their own beside it.
const SILENT = new Set(["audio", "track"]);

// getComputedStyle returns a live declaration. Cache the structure, never
// resolved values: CSSOM edits, animations and inspector changes must be
// seen even when there was no DOM mutation. A seek can add a video and
// validate the scene again in the same task, before observer delivery.
const structures = new WeakMap();
function structure(doc, style) {
  const { body, defaultView } = doc;
  let entry = structures.get(body);
  if (!entry && defaultView.MutationObserver) {
    const invalidate = (records) => {
      for (const { target } of records)
        if (target === body || target.parentElement === body) {
          entry.layout = null;
          return;
        }
    };
    const observer = new defaultView.MutationObserver(invalidate);
    observer.observe(body, { childList: true, subtree: true });
    entry = { observer, invalidate };
    structures.set(body, entry);
  }
  if (entry?.layout) {
    entry.invalidate(entry.observer.takeRecords());
    if (entry.layout) return entry.layout;
  }
  const roots = [];
  const clips = [];
  for (const el of body.children) {
    const section = el.localName === "section";
    roots.push({ el, css: style(el), section });
    if (section) {
      for (const clip of el.children) {
        if (SILENT.has(clip.localName)) continue;
        clips.push({
          el: clip,
          css: style(clip),
          media: REPLACED.has(clip.localName),
        });
      }
    }
  }
  const layout = { roots, clips };
  if (entry) entry.layout = layout;
  return layout;
}

// A single opaque output can replace a stack only above black.
// Higher DOM overlays (e.g. SVG labels) remain independent. Re-read styles
// on every request so inspector changes never reuse a stale scene.
// The other shots of a track are in the document too, out of sight. Only one
// that is on at the moment drawn (`on`, its elements) has a say in it, as if it
// were in sight: the timeline shows it once the picture is composed, or once
// its own player has taken over from the surface it was on.
export function scenePlan(batch, on, complete = false) {
  try {
    if (batch.length < 3 || batch.length > 6) return null;
    const doc = batch[0][0].c.el.ownerDocument;
    const style = (el) => doc.defaultView.getComputedStyle(el);
    const body = style(doc.body);
    if (
      body.width !== "3840px" ||
      body.height !== "2160px" ||
      body.position !== "relative" ||
      body.backgroundColor !== "rgb(0, 0, 0)" ||
      body.backgroundImage !== "none" ||
      body.padding !== "0px" ||
      body.borderWidth !== "0px"
    )
      return null;
    const replaced = new Set();
    const rows = batch
      .map(([lane], i) => {
        const el = lane.c.el;
        valid(
          !replaced.has(el) &&
            (!complete || on?.has(el)) &&
            el.parentElement?.localName === "section" &&
            el.parentElement.parentElement === doc.body
        );
        replaced.add(el);
        if (lane.video) replaced.add(lane.video);
        if (lane.back?.video) replaced.add(lane.back.video);
        const css = style(el),
          z = Number(css.zIndex);
        valid(Number.isInteger(z) && z > 0);
        return { z, layer: videoLayer(lane, css, i) };
      })
      .sort((a, b) => a.z - b.z);
    if (new Set(rows.map((r) => r.z)).size !== rows.length) return null;
    const above = rows.at(-1).z;
    const { roots, clips } = structure(doc, style);
    for (const { el, css, section } of roots) {
      if (section) {
        if (css.display !== "contents") return null;
      } else if (
        !(el.localName === "video" && el.hasAttribute("data-film-composite")) &&
        css.display !== "none" &&
        css.visibility !== "hidden"
      )
        return null;
    }
    for (const { el, css, media } of clips) {
      if (replaced.has(el)) continue;
      // A simultaneous replacement can retire the old composite only if
      // every active video already has its place in the new picture.
      if (complete && el.localName === "video" && on.has(el)) return null;
      if (
        media &&
        (css.visibility === "hidden" || css.display === "none") &&
        !on?.has(el)
      )
        continue;
      if (!(Number(css.zIndex) > above && css.position === "absolute"))
        return null;
    }
    return rows.map((r) => r.layer);
  } catch {
    return null;
  }
}
