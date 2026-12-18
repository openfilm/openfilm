// @ts-check
import { watchPagePlanning } from './host.mjs';

/** Runs inside the stage after the first seek. Only a checked, no-op
 * page script may use this. Playwright serializes the function on its own.
 * @param {{times:number[], overlay?:boolean}} options */
export async function sampleMotion({ times, overlay = false }) {
  const host = /** @type {any} */ (window);
  const clips = () => /** @type {any[]} */ (host.__filmEditor.stage.clips()).filter(c => c.el?.style.visibility === 'visible');
  const [clip, ...more] = clips();
  if (!clip || more.length || !clip.win || clip.kind !== 'page') return null;
  if (overlay) {
    if (document.fonts.status !== 'loaded') return null;
    // pagesAlone hides footage but its paused scale or opacity animation is
    // still listed. Only the native compositor draws that video.
    let hidden;
    for (const animation of document.getAnimations()) {
      const effect = animation.effect;
      if (!(animation instanceof CSSAnimation) || animation.playState !== 'paused'
          || !(effect instanceof KeyframeEffect) || effect.pseudoElement) return null;
      const target = effect.target;
      hidden ??= new Set(/** @type {any[]} */ (host.__filmEditor.stage.clips())
        .filter(c => c.kind === 'video' && c.hidden).map(c => c.el));
      if (!(target instanceof HTMLVideoElement) || !hidden.has(target) || getComputedStyle(target).visibility !== 'hidden') return null;
    }
  }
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
    // A finished effect without forward fill disappears from getAnimations().
    // The host would lose it before it seeks back to draw the earlier frames.
    if (overlay && !['both', 'forwards'].includes(effect.getTiming().fill ?? 'auto')) return null;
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
      // On transparent overlays only skip paint during the delay or after
      // the effect finishes. Rounding of a transform's CSS string can mask
      // tiny changes during the animation. Keep those frames independent.
      if (overlay) {
        const t = timing.localTime, delay = timing.delay ?? 0;
        const phase = typeof t !== 'number' || !Number.isFinite(t) ? states.length
          : t < delay ? 'before'
          : t >= delay + Number(timing.activeDuration) ? 'after' : states.length;
        return [phase, timing.currentIteration, timing.progress, ...properties.map(k => style.getPropertyValue(k))];
      }
      // A steps() segment can have constant paint at many different
      // progress values. Never quantize a continuously varying effect.
      return [timing.currentIteration, stepped ? null : timing.progress, ...properties.map(k => style.getPropertyValue(k))];
    });
    const key = JSON.stringify(state);
    if (!overlay && !tileable && key !== states.at(-1) && ++changes > Math.min(16, times.length / 4)) return null;
    states.push(key);
  }
  return { ...geometry, keys: states, poses, tileable };
}

/**
 * A single page covers this window, the video is hidden and the first
 * transparent picture has already been captured. Sample the actual CSS
 * clocks at every subsequent output tick without a screenshot or paint wait.
 * A true entry repeats the preceding PNG. Never reuse across windows.
 *
 * @param {import('./host.mjs').FilmPage} tab @param {number} a @param {number} b
 * @param {(f:number)=>number} at @param {AbortSignal | undefined} signal
 * @param {()=>Promise<{key:string|null}|null>} inspectCSS
 */
export async function overlayHolds(tab, a, b, at, signal, inspectCSS) {
  if (b - a < 4 || b - a > 64 || tab.externalRequests.size || tab.problems.length) return null;
  signal?.throwIfAborted();
  // Only an empty frame() with no independent sources of motion qualifies.
  const before = await inspectCSS();
  if (!before?.key) return null;
  const times = Array.from({ length: b - a }, (_, i) => at(a + i));
  const sample = await watchPagePlanning(tab.page, tab.page.evaluate(sampleMotion, { times, overlay: true }));
  signal?.throwIfAborted();
  if (!sample || sample.keys.length !== times.length || (await inspectCSS())?.key !== before.key
    || tab.externalRequests.size || tab.problems.length) return null;
  const holds = sample.keys.map((key, i, keys) => i > 0 && key === keys[i - 1]);
  return holds.includes(true) ? holds : null;
}
