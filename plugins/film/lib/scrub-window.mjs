// A sparse proxy is for dragging only. Its byte ranges, clock and decoder belong to
// a second, muted element. The player responsible for playback and stills never
// changes src. An expired hint, failed load or stale draw falls back to that player.
import { followVideo } from './video-effects.mjs';

export function scrubWindows(url, sought) {
  const active = new Map();
  const windows = new Map();
  const unavailable = new Set();
  let style;
  function drop(c) {
    const state = active.get(c);
    if (!state) return;
    active.delete(c);
    state.stop.abort();
    c.el.removeAttribute('data-film-scrub-source');
    const v = state.video;
    v.remove();
    v.removeAttribute('src');
    v.load();
  }
  function update(hints) {
    windows.clear();
    unavailable.clear();
    if (!Array.isArray(hints)) hints = [];
    for (const hint of hints.slice(0, 48)) {
      const { path, from, to } = hint ?? {};
      if (typeof path !== 'string' || !Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from) continue;
      let key;
      try { key = url(path).pathname; } catch { continue; }
      if (!windows.has(key)) windows.set(key, []);
      windows.get(key).push({ from, to });
    }
    // A completed full proxy or a settings change can overtake a pending seek.
    for (const [c, state] of active) {
      const spans = windows.get(state.path);
      if (!spans?.some(({ from, to }) => state.key === from + ',' + to)) drop(c);
    }
  }
  function match(c, time, surface) {
    if (!windows.size || !c.awake || !c.el.muted || surface.videoWidth * surface.videoHeight <= 1920 * 1080) return null;
    const path = url(c.row.src);
    if (path.origin !== location.origin || path.protocol !== location.protocol) return null;
    const span = windows.get(path.pathname)?.find(({ from, to }) => from <= time && time < to);
    if (!span) return null;
    const key = span.from + ',' + span.to;
    if (unavailable.has(path.pathname + ':' + key)) return null;
    return { path, key, time, pixels: surface.videoWidth * surface.videoHeight };
  }
  async function seek(c, { path, key, time, pixels }, current) {
    let state = active.get(c);
    if (state?.key !== key || state.src !== path.href) {
      drop(c);
      if (active.size >= 6) return false;
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      const src = path.href;
      path.searchParams.set('of-scrub', '1');
      path.searchParams.set('of-time', key);
      path.searchParams.set('of-load', crypto.randomUUID());
      video.src = path.href;
      state = { key, src, path: path.pathname, video, stop: new AbortController() };
      active.set(c, state);
    }
    const { video, stop } = state;
    try {
      // The host adds up to 1 ms to currentTime. On a precise proxy clock
      // that can cross a packet boundary or make a good seek look stale.
      // Keep just the microsecond used for exact fractional-rate seeks.
      const nudge = window.filmHost?.seekNudge ?? 0;
      const target = time + Math.min(nudge, 1e-6);
      video.currentTime = target - nudge;
      const ok = await sought(video, 500, stop.signal);
      if (!current() || stop.signal.aborted) return false;
      if (ok && !video.error && video.readyState >= 2 && Math.abs(video.currentTime - target) < 1e-4 &&
          video.videoWidth * video.videoHeight < pixels) {
        if (!style) {
          style = document.head.appendChild(document.createElement('style'));
          style.textContent = 'video[data-film-scrub-source]{visibility:hidden!important}';
        }
        followVideo(c, video);
        if (!state.visible) c.el.setAttribute('data-film-scrub-source', '');
        state.visible = true;
        return true;
      }
    } catch { /* A disappearing file should not take the original picture with it. */ }
    if (active.get(c) === state && current()) {
      // Do not spend the seek deadline on the same missing copy at every pointer event.
      unavailable.add(path.pathname + ':' + key);
      drop(c);
    }
    return false;
  }
  function surface(c) {
    const state = active.get(c);
    return state?.visible ? state.video : null;
  }
  return { update, match, seek, surface, drop, get ready() { return windows.size > 0; } };
}
