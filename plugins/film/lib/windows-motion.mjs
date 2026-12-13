// @ts-check
// A CSS-only page can have long holds, a clock quantized by steps(), or
// a small moving iframe. The browser owns animation sampling in every case.
import { EMPTY_PAGE_FRAME, inspect } from './metal-pages.mjs';
import { HOST_FLAG, PagePlanningTimeout, watchPagePlanning } from './host.mjs';
import { pageEvents, timing } from './windows-pages.mjs';

/** @typedef {{x:number, y:number, width:number, height:number}} Box */

/** Runs inside the stage after the first seek. Only a checked, no-op
 * page script may use this. Playwright serializes the function on its own.
 * @param {number[]} times */
async function motion(times) {
  const host = /** @type {any} */ (window);
  const clips = () => /** @type {any[]} */ (host.__filmEditor.stage.clips()).filter(c => c.el?.style.visibility === 'visible');
  const [clip, ...more] = clips();
  if (!clip || more.length || !clip.win || clip.kind !== 'page') return null;
  const win = clip.win, doc = /** @type {Document} */ (win.document);
  const animations = doc.getAnimations();
  if (!animations.length || animations.length > 32) return null;
  const box = clip.el.getBoundingClientRect();
  const area = { x: box.x, y: box.y, width: box.width, height: box.height };
  // The iframe clips descendants to its viewport. Do not crop through
  // a filter, backdrop, perspective or other non-local effect on the host.
  let tileable = box.width * box.height <= innerWidth * innerHeight / 4;
  for (let el = clip.el; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (style.backgroundImage !== 'none') tileable = false;
    if (style.filter !== 'none' || style.backdropFilter !== 'none' || style.mixBlendMode !== 'normal'
      || style.perspective !== 'none' || style.transformStyle === 'preserve-3d') return null;
  }
  const tracks = [];
  for (const animation of animations) {
    if (!(animation instanceof win.CSSAnimation) || animation.playState !== 'paused'
        || animation.timeline !== doc.timeline) return null;
    const effect = /** @type {KeyframeEffect} */ (animation.effect);
    const target = effect.target;
    if (!target || effect.pseudoElement) return null;
    const keys = effect.getKeyframes();
    if (!keys.length || effect.composite !== 'replace' || keys.some(k => !['auto', 'replace'].includes(k.composite))) return null;
    const properties = [...new Set(keys.flatMap(k => Object.keys(k)))].filter(k =>
      !['offset', 'computedOffset', 'easing', 'composite'].includes(k));
    if (!properties.length || properties.some(k => !['opacity','translate','scale','rotate','transform'].includes(k))) return null;
    const stepped = keys.length >= 2 && keys.slice(0, -1).every(k => /^steps\(|^step-(?:start|end)$/.test(k.easing));
    tracks.push({ animation, effect, target, properties, stepped });
  }
  const geometry = { area, width: innerWidth, height: innerHeight };
  // Read the reference clock for every animation. A paused animation,
  // a trimmed page and a reversed clip can have different local times.
  /** @type {string[]} */
  const states = [];
  const poses = [];
  let changes = 0;
  for (const t of times) {
    host.__filmPlanningTime = t;
    host.filmHost.time(t, 0);
    await host.film.frame(t, { sample: 0, samples: 1 });
    host.filmHost.settle(t);
    const active = clips();
    const actual = doc.getAnimations();
    if (active.length !== 1 || active[0] !== clip || clip.win?.document !== doc || win.filmHost.frameRequested
      || actual.length !== tracks.length || tracks.some(({ animation, effect }, i) =>
        actual[i] !== animation || animation.effect !== effect || animation.playState !== 'paused')) return null;
    const sample = actual.map(animation => animation.currentTime);
    if (sample.some(t => typeof t !== 'number' || !Number.isFinite(t))) return null;
    poses.push(/** @type {number[]} */ (sample));
    const state = tracks.map(({ effect, target, properties, stepped }) => {
      const timing = effect.getComputedTiming();
      const style = win.getComputedStyle(target);
      // A steps() segment can have constant paint at many different
      // progress values. Never quantize a continuously varying effect.
      return [timing.currentIteration, stepped ? null : timing.progress, ...properties.map(k => style.getPropertyValue(k))];
    });
    const key = JSON.stringify(state);
    if (!tileable && key !== states.at(-1) && ++changes > Math.min(16, times.length / 4)) return null;
    states.push(key);
  }
  return { ...geometry, keys: states, poses, tileable };
}

/** Include a full JPEG block around the iframe and align the readback to
 * chroma blocks. Keep tiny margins in the patch instead of stacking slivers.
 * @param {Box} area @param {number} width @param {number} height */
export function patchBox(area, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width % 2 || height % 2
      || ![area.x, area.y, area.width, area.height].every(Number.isFinite) || area.width <= 0 || area.height <= 0) return null;
  const x = Math.max(0, (Math.floor(area.x / 16) - 1) * 16);
  const y = Math.max(0, (Math.floor(area.y / 16) - 1) * 16);
  const right = Math.min(width, (Math.ceil((area.x + area.width) / 16) + 1) * 16);
  const bottom = Math.min(height, (Math.ceil((area.y + area.height) / 16) + 1) * 16);
  const w = right - x, h = bottom - y;
  if (w < 32 || h < 32 || w * h > 0.45 * width * height) return null;
  return { x, y, width: w, height: h };
}

/** @param {string[]} keys @param {number} a @param {string[]} ids */
export function runsOf(keys, a, ids) {
  const runs = [];
  for (let i = 0; i < keys.length; i++) {
    if (i && keys[i] === keys[i-1]) runs[runs.length - 1].count++;
    else runs.push({ first: a + i, count: 1, ids });
    if (runs.length > 16) return null;
  }
  return runs.length && runs.length * 4 <= keys.length ? runs : null;
}

/** @param {import('./host.mjs').FilmPage} film @param {number} a @param {number} b
 * @param {(f:number)=>number} time @param {(t:number)=>Promise<void>} seek @param {AbortSignal} [signal] */
export async function planMotion(film, a, b, time, seek, signal) {
  if (b - a < 8 || b - a > 240 || film.scale !== 1 || film.externalRequests.size || film.problems.length) return null;
  try {
    const read = /** @template T @param {Promise<T>} work */ (work) => watchPagePlanning(film.page, work);
    const clips = await read(film.page.evaluate(timing));
    const events = clips && pageEvents(clips, a, b, time);
    if (!events || events.length !== 1 || events[0].ids.length !== 1) return null;
    const ids = events[0].ids;
    signal?.throwIfAborted();
    await seek(time(a));
    const check = () => read(film.page.evaluate(inspect,
      { ids, host: HOST_FLAG, empty: EMPTY_PAGE_FRAME.source, whole: true, cssClock: true }));
    const before = await check();
    if (!before?.key) return null;
    const plan = await read(film.page.evaluate(motion, Array.from({ length: b - a }, (_,i) => time(a + i))));
    signal?.throwIfAborted();
    if (!plan || plan.width !== film.meta.width || plan.height !== film.meta.height
        || (await check())?.key !== before.key || film.externalRequests.size || film.problems.length) return null;
    const runs = plan.keys && runsOf(plan.keys, a, ids);
    if (runs) return { runs };
    const region = plan.tileable && patchBox(plan.area, plan.width, plan.height);
    return region ? { region, width: plan.width, height: plan.height, poses: plan.poses } : null;
  } catch (error) {
    signal?.throwIfAborted();
    // An unresponsive stage may still be seeking. Never start drawing
    // the fallback on that same document concurrently.
    if (error instanceof PagePlanningTimeout) throw error;
    return null;
  }
}

/** Reconstruct the original raster from a static JPEG and the clipped
 * JPEG stream. Stack planes without a resize, RGB blend or range change.
 * @param {Box} region @param {number} width @param {number} height @param {number} count
 * @param {{num:number,den:number}} rate @param {string} pix @param {string} layout */
export function patchGraph(region, width, height, count, rate, pix, layout) {
  const { x, y, width: w, height: h } = region;
  /** @type {string[]} */
  const strips = [];
  const filters = [];
  const strip = (/** @type {number} */ left, /** @type {number} */ top, /** @type {number} */ sw, /** @type {number} */ sh) => {
    if (!sw || !sh) return '';
    const i = strips.length;
    strips.push('[s' + i + ']');
    filters.push('[s' + i + ']crop=' + [sw,sh,left,top].join(':') + '[p' + i + ']');
    return '[p' + i + ']';
  };
  const middle = [strip(0,y,x,h), '[tile]', strip(x+w,y,width-x-w,h)].filter(Boolean);
  if (middle.length > 1) filters.push(middle.join('') + 'hstack=inputs=' + middle.length + ':shortest=1[row]');
  const rows = [strip(0,0,width,y), middle.length > 1 ? '[row]' : '[tile]', strip(0,y+h,width,height-y-h)].filter(Boolean);
  if (rows.length > 1) filters.push(rows.join('') + 'vstack=inputs=' + rows.length + ':shortest=1[stage]');
  const clock = 'settb=expr=' + rate.den + '/' + rate.num + ',setpts=N';
  filters.unshift('[0:v]untile=' + layout + ',trim=end_frame=' + count + ',' + clock + '[tile]',
    '[1:v]loop=loop=' + (count - 1) + ':size=1:start=0,' + clock + ',split=' + strips.length + strips.join(''));
  filters.push((rows.length > 1 ? '[stage]' : '[row]') + pix + '[delivered]');
  return filters.join(';');
}
