/**
 * One retry per minute for an unexpected renderer exit. After an OOM, even one reload
 * can immediately recreate the same pressure, so wait for a human decision instead.
 * Keep this state in the main process, per web contents, across renderer replacements.
 */
export function watchRenderer(contents, { quitting, onExit, onPause, now = Date.now }) {
  let lastCrash = -Infinity;
  let timer = null;
  let paused = false;
  let restarting = false;
  let newAddress = null;
  const blocked = () => paused || restarting || timer !== null;
  const cancel = () => {
    clearTimeout(timer);
    timer = null;
  };
  function retry() {
    cancel();
    if (quitting() || contents.isDestroyed()) return;
    paused = false;
    if (newAddress) {
      void contents.loadURL(newAddress).catch(() => {});
      newAddress = null;
    } else contents.reload();
  }
  contents.once('destroyed', cancel);
  contents.on('render-process-gone', (_event, details) => {
    const expected = restarting;
    restarting = false;
    cancel();
    if (quitting() || details.reason === 'clean-exit' || contents.isDestroyed()) return;
    onExit(details);
    if (paused) return;
    const oom = details.reason === 'oom';
    if (oom || (!expected && now() - lastCrash < 60_000)) {
      paused = true;
      onPause(oom);
      return;
    }
    if (!expected) lastCrash = now();
    timer = setTimeout(retry, 500);
  });
  return {
    blocked,
    // A Studio restart changes its address. Never let that restart bypass the recovery dialog.
    studioMoved(url) {
      newAddress = url;
      if (!blocked()) retry();
    },
    // An intentional replacement for an unresponsive page has its own cooldown.
    expectRestart: () => { restarting = true; },
    retry,
  };
}
