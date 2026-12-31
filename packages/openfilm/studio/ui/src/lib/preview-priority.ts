/** Seek bursts share one hold. Even continuous skimming gives the media queue a turn every few seconds. */
const SEEK_SETTLE = 450;
const MAX_HOLD = 3000;
const MEDIA_TURN = 350;

/** A proxy reload rebuilds the whole player. Collect completions and leave time for that player to settle. */
const COLLECT_COPIES = 800;
const RELOAD_INTERVAL = 5000;

export function previewPriority(hold: () => () => void, reload: (reason?: 'proxy') => void) {
  let front = false;
  let release: (() => void) | undefined;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let quietAt = 0, limit = 0, resumeAt = 0;
  let reloadTimer: ReturnType<typeof setTimeout> | undefined;
  let pending = false, reloadAt = 0;

  function endHold() {
    clearTimeout(holdTimer);
    release?.();
    release = undefined;
  }

  function finishSeek() {
    const now = Date.now();
    const remaining = Math.min(quietAt, limit) - now;
    if (remaining > 0) {
      holdTimer = setTimeout(finishSeek, remaining);
      return;
    }
    if (quietAt >= limit) resumeAt = now + MEDIA_TURN;
    endHold();
  }

  function seek() {
    if (!front) return;
    const now = Date.now();
    quietAt = now + SEEK_SETTLE;
    if (release || now < resumeAt) return;
    release = hold();
    limit = now + MAX_HOLD;
    holdTimer = setTimeout(finishSeek, SEEK_SETTLE);
  }

  function refresh(urgent: boolean) {
    clearTimeout(reloadTimer);
    pending = false;
    reloadAt = Date.now() + RELOAD_INTERVAL;
    reload(urgent ? undefined : 'proxy');
  }

  function whenQuiet() {
    const wait = Math.max(quietAt, reloadAt) - Date.now();
    if (wait > 0) reloadTimer = setTimeout(whenQuiet, wait);
    else refresh(false);
  }

  function proxyReady(blocked: boolean) {
    if (blocked) refresh(true);
    else if (!pending) {
      pending = true;
      reloadTimer = setTimeout(whenQuiet, COLLECT_COPIES);
    }
  }

  /** Only the front page owns the player. Retain a queued refresh until its own player is in front again. */
  function activate() {
    front = true;
    if (pending) reloadTimer = setTimeout(whenQuiet, COLLECT_COPIES);
    return () => {
      front = false;
      endHold();
      quietAt = resumeAt = 0;
      clearTimeout(reloadTimer);
    };
  }
  return { activate, seek, proxyReady };
}
