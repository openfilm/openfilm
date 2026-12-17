/** Switch native pages without exposing the empty window between their frames. No Electron dependency. */
export function createPagePresentation({ prepare, resume, present, discard, fallback = null, canKeep = () => true, onError = () => {} }) {
  const pages = new Map();
  const retired = new Set();
  let current = null;
  let wanted = null;
  let request = 0;

  function remove(id) {
    const page = pages.get(id);
    pages.delete(id);
    retired.delete(id);
    if (page) discard(id, page.view);
  }
  function ensure(id) {
    let page = pages.get(id);
    if (page) return page;
    const prepared = prepare(id);
    page = { view: prepared.view, loaded: false, ready: null };
    pages.set(id, page);
    page.ready = Promise.resolve(prepared.ready).then(() => { page.loaded = true; }, (error) => {
      if (pages.get(id) === page) remove(id);
      throw error;
    });
    // A preloaded page may never be shown. Its failure must still be handled.
    void page.ready.catch(() => {});
    return page;
  }
  function commit(id, page, ticket) {
    if (ticket !== request || wanted !== id || retired.has(id) || pages.get(id) !== page) return false;
    present(id, page.view);
    current = id;
    for (const old of [...retired]) if (old !== id) remove(old);
    return true;
  }
  function failed(id, ticket, error) {
    // Closing a loading tab destroys its view and rejects loadURL. It is not a failed destination.
    if (ticket !== request || wanted !== id || retired.has(id)) return Promise.resolve(false);
    const currentPage = pages.get(current);
    const retained = currentPage && !retired.has(current) && canKeep(currentPage.view);
    if (retained) wanted = current;
    onError(error, id, retained ? current : null);
    if (retained) return Promise.resolve(false);
    if (fallback == null || id === fallback) return Promise.resolve(false);
    return show(fallback).then(() => false);
  }
  function show(id) {
    wanted = id;
    const ticket = ++request;
    let page;
    try { page = ensure(id); } catch (error) { return failed(id, ticket, error); }
    // Returning to the current page cancels a pending switch without disturbing its native surface.
    if (page.loaded && current === id && !retired.has(id)) return Promise.resolve(true);
    // A hidden native view may have lost its compositor surface, even though its document is loaded. Resume it
    // underneath the outgoing page, and wait for its new frame before exposing it.
    if (page.loaded && !resume) return Promise.resolve(commit(id, page, ticket));
    const ready = page.loaded
      ? (page.resuming ??= Promise.resolve().then(() => resume(id, page.view)).finally(() => { page.resuming = null; }))
      : page.ready;
    return ready.then(() => commit(id, page, ticket), (error) => failed(id, ticket, error));
  }
  return {
    currentId: () => current,
    wantedId: () => wanted,
    show,
    warm(id) { return ensure(id).ready.then(() => true, () => false); },
    retire(id) {
      retired.add(id);
      // The outgoing page remains until its replacement is presented.
      if (id !== current) remove(id);
    },
    drop(id) {
      if (id === current || id === wanted) return false;
      remove(id);
      return true;
    },
  };
}

/** Bound the document load and, where the native view needs it, wait for a paint before showing it. */
export async function preparePage(contents, url, { loadTimeoutMs = 15_000, waitForPaint = true, ...frameOptions } = {}) {
  let timer;
  try {
    await Promise.race([
      contents.loadURL(url),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Page loading timed out'));
          if (!contents.isDestroyed()) contents.stop();
        }, loadTimeoutMs);
      }),
    ]);
  } finally { clearTimeout(timer); }
  if (contents.isDestroyed()) throw new Error('Page closed while loading');
  if (waitForPaint) await paintPage(contents, frameOptions);
}

/**
 * Wait for the editor's DOM and a refreshed compositor frame, for new documents and resumed native views alike. True
 * when the compositor gave its frame in time (or cannot be asked), false when it did not.
 */
export async function paintPage(contents, { paintTimeoutMs = 500, readySelector = null, readyTimeoutMs = 15_000, answered = () => {} } = {}) {
  let timer;
  const timeout = readySelector ? readyTimeoutMs : paintTimeoutMs;
  try {
    const asked = contents.executeJavaScript(`(${waitForPageFrame.toString()})(${timeout}, ${JSON.stringify(readySelector)})`);
    /* `answered`: the page ran the check, however late, and whatever it found (keepPainted: one that runs nothing hangs) */
    void Promise.resolve(asked).then(() => answered(), () => answered());
    const painted = await Promise.race([
      asked,
      // Also bound the host-side wait if the renderer stops responding before it can run its timer.
      new Promise((resolve) => { timer = setTimeout(() => resolve(false), timeout); }),
    ]);
    if (readySelector && !painted) throw new Error('Editor did not become ready');
    // capturePage can return the last submitted bitmap while the renderer is stuck.
    if (!painted) return false;
  } finally { clearTimeout(timer); }
  if (contents.isDestroyed()) throw new Error('Page closed while painting');
  // requestAnimationFrame runs before paint. A tiny capture also waits for Chromium's submitted surface, without
  // retaining a full-window bitmap or showing the destination over the outgoing page.
  let captured = true;
  if (contents.capturePage) {
    try {
      captured = await Promise.race([
        // A covered view can reject with UnknownVizError. As with a timeout, check it again once raised.
        contents.capturePage({ x: 0, y: 0, width: 1, height: 1 }, { stayHidden: true }).then(image => !image.isEmpty(), () => false),
        new Promise(resolve => { timer = setTimeout(() => resolve(false), paintTimeoutMs); }),
      ]);
    } finally { clearTimeout(timer); }
    if (contents.isDestroyed()) throw new Error('Page closed while capturing its frame');
  }
  return captured;
}

/**
 * A page just raised shows a picture. One whose compositor gives no frame, a hidden view's surface lost while the
 * computer was short of memory (Windows raises a loaded tab at once: PIC, 2026-12-02, a black window that answered
 * nothing until the app was restarted), is asked to draw again, then loaded anew; each said in the log. `visible`:
 * whether the page is still the one shown in a window in front (a window covered or minimized draws nothing, rightly).
 * Says what was done: 'painted', 'redrawn', 'reloaded', 'restarted', or 'left' (no longer shown, nothing done).
 * `redraw`: how it is asked to draw again (Windows: resurface). `restart`: for a page that ran nothing it was asked, in
 * either check, which hangs: loaded again it would hang the same, in the process it hangs in, so that ends and another
 * loads it (the app's restartPage; false: it was not, and it is loaded again).
 */
export async function keepPainted(contents, { visible = () => true, firstMs = 2_000, againMs = 4_000, readySelector = null, log = () => {}, redraw = () => contents.invalidate?.(), restart = null } = {}) {
  let answers = 0;
  const answered = () => { answers++; };
  const frame = async (ms) => {
    if (contents.isDestroyed()) return false;
    try {
      return await paintPage(contents, { paintTimeoutMs: ms, readySelector, readyTimeoutMs: ms, answered });
    } catch {
      // A live view can reject a capture when it has lost its surface. Treat it like a missing frame.
      return false;
    }
  };
  if (await frame(firstMs)) return 'painted';
  if (!visible() || contents.isDestroyed()) return 'left';
  log('page: raised without a frame; asked to draw again\n');
  redraw();
  if (await frame(againMs)) return 'redrawn';
  if (!visible() || contents.isDestroyed() || contents.isLoadingMainFrame?.()) return 'left';
  if (!answers && restart?.()) return 'restarted';
  log('page: still no frame; loaded again\n');
  contents.reload();
  return 'reloaded';
}

/** The checks of each page running now (keepPaintedOnce). */
const checking = new WeakMap();

/** keepPainted, one check at a time for a page: one asked while another runs is that one. */
export function keepPaintedOnce(contents, options) {
  let running = checking.get(contents);
  if (!running) {
    running = keepPainted(contents, options).finally(() => checking.delete(contents));
    checking.set(contents, running);
  }
  return running;
}

/**
 * Windows whose page may have lost what it drew into (the GPU process gone, the window back from the Dock, the computer
 * awake or unlocked, a screen added or taken away), each checked for a picture once it is in front: at once when it
 * is, else when it next takes the focus. A window behind or minimized draws nothing, rightly, and is not checked
 * until then. A Mac user's window on 0.5.5 went black now and then, and nothing in the log said why (2026-12-10).
 * `check(window, why)` does the checking (keepPaintedOnce on the page it shows).
 */
export function createPictureChecks({ check }) {
  const pending = new WeakMap();
  const run = (w) => {
    const why = pending.get(w);
    if (why === undefined) return false;
    if (w.isDestroyed()) { pending.delete(w); return false; }
    if (!w.isVisible() || w.isMinimized() || !w.isFocused()) return false;
    pending.delete(w);
    check(w, why);
    return true;
  };
  return {
    /** These windows' pages are to be checked, for `why` (said in the log if one shows nothing). */
    suspect(windows, why) {
      for (const w of windows) {
        if (!w || w.isDestroyed()) continue;
        if (!pending.has(w)) pending.set(w, why);
        run(w);
      }
    },
    /** A window took the focus: its page checked if it was to be. */
    focused: run,
  };
}

/** Runs inside the loaded page. A hidden/throttled renderer may not produce animation frames. */
export function waitForPageFrame(timeoutMs, readySelector = null) {
  return new Promise((resolve) => {
    let frame, count = 0;
    const finish = (painted) => { clearTimeout(timer); cancelAnimationFrame(frame); resolve(painted); };
    const timer = setTimeout(() => finish(false), timeoutMs);
    const tick = () => {
      if (readySelector && !document.querySelector(readySelector)) count = 0;
      else if (++count === 2) { finish(true); return; }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  });
}

/**
 * A view given a new surface to draw into, whatever it showed. Windows can go on showing a view's background, dark,
 * in place of the page it holds (#676: a black window, left so until the app was restarted). Its height made a pixel
 * less and given back makes its compositor take a new surface, which the page draws into anew; the page is not hidden
 * for it (what plays in a page hidden pauses).
 * @param {{ getBounds: () => { x: number, y: number, width: number, height: number }, setBounds: (b: { x: number, y: number, width: number, height: number }) => void, webContents: { invalidate?: () => void, isDestroyed: () => boolean } }} view
 */
export function resurface(view) {
  if (view.webContents.isDestroyed()) return;
  const bounds = view.getBounds();
  if (bounds.width > 0 && bounds.height > 1) {
    view.setBounds({ ...bounds, height: bounds.height - 1 });
    view.setBounds(bounds);
  }
  view.webContents.invalidate?.();
}

/** Show and raise the replacement before hiding any previously visible page. */
export function revealPage(parent, target, pages) {
  target.setVisible(true);
  parent.addChildView(target);
  for (const page of pages) if (page !== target) page.setVisible(false);
  target.webContents.focus();
}

/** Native views remember their old hover target while hidden. Refresh it at the real cursor before painting. */
export function syncPagePointer(contents, cursor, bounds) {
  const x = Math.round(cursor.x - bounds.x), y = Math.round(cursor.y - bounds.y);
  contents.sendInputEvent({
    type: x >= 0 && y >= 0 && x < bounds.width && y < bounds.height ? 'mouseMove' : 'mouseLeave',
    x, y, globalX: cursor.x, globalY: cursor.y,
  });
}
