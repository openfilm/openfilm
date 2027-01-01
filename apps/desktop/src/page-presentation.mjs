/** Switch native pages without exposing the empty window between their frames. No Electron dependency. */
export function createPagePresentation({
  prepare, resume, present, discard, fallback = null, canKeep = () => true, keepOnError = () => false,
  onError = () => {}, onAbandoned = () => {},
}) {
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
    if (page && !page.stale) return page;
    const prepared = prepare(id);
    page = { view: prepared.view, loaded: false, stale: false, ready: null };
    pages.set(id, page);
    page.ready = Promise.resolve(prepared.ready).then(() => { page.loaded = true; }, (error) => {
      if (pages.get(id) === page) {
        if (!retired.has(id) && keepOnError(id, page.view)) {
          page.loaded = false;
          page.stale = true;
        } else {
          remove(id);
        }
      }
      throw error;
    });
    // A preloaded page may never be shown. Its failure must still be handled.
    void page.ready.catch(() => {});
    return page;
  }
  function commit(id, page, ticket) {
    if (ticket !== request || wanted !== id || retired.has(id) || page.stale || pages.get(id) !== page) return false;
    present(id, page.view);
    current = id;
    for (const old of [...retired]) if (old !== id) remove(old);
    return true;
  }
  function failed(id, ticket, error) {
    // Closing a loading tab destroys its view and rejects loadURL. It is not a failed destination.
    if (ticket !== request || wanted !== id || retired.has(id)) {
      onAbandoned(id);
      return Promise.resolve(false);
    }
    const currentPage = pages.get(current);
    const retained = currentPage && !currentPage.stale && !retired.has(current) && canKeep(currentPage.view);
    wanted = retained ? current : (fallback ?? null);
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
    /** Forget readiness of a cached view without discarding it, so the next show reloads the same WebContents. */
    release(id) {
      if (id === current || id === wanted) return false;
      const page = pages.get(id);
      if (!page) return false;
      page.loaded = false;
      page.stale = true;
      retired.delete(id);
      return true;
    },
  };
}

/** Selector satisfied once the destination project's top bar, slow-read screen or error page has mounted. */
export function projectReadySelector(projectId) {
  const id = JSON.stringify(String(projectId ?? ''));
  return `[data-project-navigation-ready=${id}], [data-page-ready=${id}], [data-page-ready="error"]`;
}

/** Whether a tab has live work whose owning WebContents must not be silently destroyed. */
export function isTabBusy(tab) {
  return Boolean(tab && (tab.working || tab.asking || tab.generating || tab.exporting != null));
}

/**
 * Target-aware monotonic open intents: reserves tokens at the user gesture before async renderer/host prechecks,
 * coalesces rapid clicks on the same project, invalidates queued opens of a project once that round fails, and
 * preserves already-started opens targeting a different healthy project.
 */
export function createOpenIntents() {
  let seq = 0;
  let latestSeq = 0;
  let latestTarget = null;
  const failedAt = new Map();
  return {
    begin(target = null) {
      const intent = ++seq;
      latestSeq = intent;
      latestTarget = target;
      return intent;
    },
    advance(target = null) {
      latestSeq = ++seq;
      latestTarget = target;
      return latestSeq;
    },
    latest: () => latestSeq,
    noteFailure(target = null) {
      const failureSeq = ++seq;
      if (target) failedAt.set(target, failureSeq);
      return { failureSeq, latestSnapshot: latestSeq };
    },
    claim(intent, target) {
      if (!Number.isInteger(intent) || intent <= 0 || intent > latestSeq) return false;
      const failed = failedAt.get(target) ?? 0;
      if (intent <= failed) return false;
      return intent === latestSeq || (latestTarget === target && latestSeq > failed);
    },
  };
}

/**
 * Coordinate tab opens, conversation opens, failure recovery sheets and unshown-tab rollbacks without Electron
 * dependencies, keeping busy WebContents alive across Safe Mode retries and HOME escapes.
 */
export function createTabNavigation({
  home = 'home',
  intents = createOpenIntents(),
  canNavigate = () => true,
  canShowDialog = () => true,
  isQuitting = () => false,
  getTabs = () => null,
  getPresentation = () => null,
  ensurePresentation = () => getPresentation(),
  getView = () => undefined,
  makeView = (id) => id,
  isViewAlive = () => true,
  isViewCrashed = () => false,
  destroyDeadView = () => {},
  deliveryTimeoutMs = 60_000,
  makeDeliveryId = null,
  isPreviewPaused = () => false,
  pausePreview = () => {},
  clearPreviewPaused = () => {},
  dropView = () => {},
  onTabRetired = () => {},
  warmHome = () => {},
  tellTabs = () => {},
  getWords,
  showDialog,
  log = () => {},
}) {
  let activeDialog = null;
  let deliverySeq = 0;
  const lastAcceptedByProject = new Map();
  const pendingFirstByProject = new Set();
  const pendingDeliveries = new Map();
  const acceptedViews = new Set();

  function dismissDialogForOther(nextId) {
    if (activeDialog && activeDialog.id !== nextId) activeDialog.controller.abort();
  }

  function acquireView(id) {
    let existing = getView(id);
    if (existing !== undefined && !isViewAlive(existing)) {
      destroyDeadView(id);
      existing = undefined;
    }
    return existing ?? makeView(id);
  }

  function keepViewOnError(id, view) {
    return id !== home && (isTabBusy(getTabs()?.get(id)) || acceptedViews.has(view)) && isViewAlive(view);
  }

  function beginDelivery(tabId) {
    const deliveryId = makeDeliveryId ? makeDeliveryId() : `d${++deliverySeq}`;
    let settled = false;
    let accepted = false;
    let acceptedView;
    let timer = null;
    let resolveReady = () => {};
    const ready = new Promise((resolve) => { resolveReady = resolve; });
    const finish = (ok) => {
      if (settled) return false;
      settled = true;
      if (timer) { clearTimeout(timer); timer = null; }
      pendingDeliveries.delete(deliveryId);
      accepted = Boolean(ok);
      if (accepted) {
        acceptedView = getView(tabId);
        if (acceptedView !== undefined) acceptedViews.add(acceptedView);
        getTabs()?.markPresented(tabId);
      }
      resolveReady(accepted);
      return accepted;
    };
    pendingDeliveries.set(deliveryId, { tabId, finish });
    return {
      deliveryId,
      isSettled: () => settled,
      isAccepted: () => accepted,
      fail: () => finish(false),
      wait() {
        if (settled) return Promise.resolve(accepted);
        if (!timer) timer = setTimeout(() => finish(false), deliveryTimeoutMs);
        return ready;
      },
      cleanup() {
        if (timer) { clearTimeout(timer); timer = null; }
        pendingDeliveries.delete(deliveryId);
        if (acceptedView !== undefined) {
          acceptedViews.delete(acceptedView);
          acceptedView = undefined;
        }
      },
    };
  }

  function claimDelivery(deliveryId, senderMatchesTab, ok = true) {
    if (typeof deliveryId !== 'string' || !deliveryId || !senderMatchesTab) return false;
    const pending = pendingDeliveries.get(deliveryId);
    if (!pending) return false;
    const allowed = typeof senderMatchesTab === 'function' ? senderMatchesTab(pending.tabId) : senderMatchesTab === pending.tabId;
    if (!allowed) return false;
    return pending.finish(ok !== false);
  }

  function createPresentation({ prepareReady, resume, canKeep = isViewAlive, afterPresent = () => {}, discard }) {
    return createPagePresentation({
      fallback: home,
      prepare(id) {
        const view = acquireView(id);
        return { view, ready: prepareReady(id, view) };
      },
      resume,
      canKeep,
      keepOnError: keepViewOnError,
      present(id, view) {
        if (!canShowDialog()) return;
        afterPresent(id, view, () => onPresent(id));
      },
      discard,
      onError: reportPageFailure,
      onAbandoned: abandonUnshownTab,
    });
  }

  function abandonUnshownTab(id) {
    const tabs = getTabs();
    const pages = getPresentation();
    if (!tabs || id === home) return false;
    if (pages?.currentId() === id || pages?.wantedId() === id) return false;
    const tab = tabs.get(id);
    if (!tab || !tabs.abandon(id)) return false;
    clearPreviewPaused(tab);
    dropView(id);
    tellTabs();
    return true;
  }

  function onPresent(id) {
    const tabs = getTabs();
    if (id !== home) tabs?.markPresented(id);
    tabs?.activate(id === home ? null : id);
    tellTabs();
  }

  function showPage(id, { target = null } = {}) {
    if (!canNavigate()) return Promise.resolve(false);
    const tabs = getTabs();
    const projectTarget = target ?? (id === home ? home : tabs?.get(id)?.projectId ?? null);
    intents.advance(projectTarget);
    dismissDialogForOther(id);
    // A crash during a cached page's resume can leave it marked as loaded. Once it is
    // neither current nor pending, discard the dead view before attempting another open.
    if (isViewCrashed(id)) dropView(id);
    return ensurePresentation().show(id).then((shown) => {
      if (shown && id !== home) warmHome();
      return shown;
    });
  }

  function showTab(id, options) {
    const tabs = getTabs();
    if (!tabs || !tabs.activate(id)) return undefined;
    const shown = showPage(id, options);
    tellTabs();
    return shown;
  }

  function newTab(projectId, withoutPreview = false, intent = undefined) {
    const tabs = getTabs();
    if (!tabs || typeof projectId !== 'string' || !projectId) return false;
    const token = intent !== undefined ? intent : intents.begin(projectId);
    if (intent !== undefined && !intents.claim(token, projectId)) return false;
    const tab = tabs.open({ projectId });
    if (withoutPreview) pausePreview(tab, projectId);
    void showTab(tab.id, { target: projectId });
    return true;
  }

  async function openConversation({ projectId, sessionId, intent, hasMessage = false }, { resolveProject, onTarget }) {
    const tabs = getTabs();
    if (!tabs || typeof projectId !== 'string' || !projectId || (sessionId !== null && typeof sessionId !== 'string')) return false;
    const token = intent !== undefined ? intent : intents.begin(projectId);
    if (!hasMessage && (token < (lastAcceptedByProject.get(projectId) ?? 0) || !intents.claim(token, projectId))) return false;
    const project = await resolveProject(projectId);
    const currentTabs = getTabs();
    if (!currentTabs) return false;
    const accepted = lastAcceptedByProject.get(project.id) ?? 0;
    const stillWanted = intents.claim(token, project.id) || intents.claim(token, projectId);
    if (!hasMessage && (token < accepted || !stillWanted)) return false;
    const prevActive = currentTabs.activeId();
    const target = currentTabs.open({ projectId: project.id, title: project.name });
    if (!stillWanted) currentTabs.activate(prevActive);
    if (!hasMessage && sessionId === null && pendingFirstByProject.has(project.id)) {
      const shown = await showTab(target.id, { target: project.id });
      return Boolean(shown && getTabs()?.activeId() === target.id);
    }
    if (hasMessage) {
      pendingFirstByProject.add(project.id);
      lastAcceptedByProject.set(project.id, Math.max(accepted, token));
    } else {
      lastAcceptedByProject.set(project.id, token);
    }
    const showTarget = () => {
      if (!hasMessage || stillWanted) return showTab(target.id, { target: project.id });
      tellTabs();
      return ensurePresentation().warm(target.id).then((warmed) => {
        if (!warmed) abandonUnshownTab(target.id);
        return false;
      });
    };
    try {
      return await onTarget(
        target,
        project,
        showTarget,
        () => hasMessage || lastAcceptedByProject.get(project.id) === token,
      );
    } finally {
      if (hasMessage) pendingFirstByProject.delete(project.id);
    }
  }

  function leaveToProjects(self) {
    const tabs = getTabs();
    const tab = tabs && self ? tabs.get(self) : null;
    if (!tab) return false;
    if (!isTabBusy(tab)) {
      tabs.close(self, { keepOnSidebar: true });
      tabs.activate(null);
      clearPreviewPaused(tab);
      ensurePresentation().retire(self);
      onTabRetired(tab.projectId);
      void showPage(home, { target: home });
      tellTabs();
    } else {
      tabs.activate(null);
      tellTabs();
      void showPage(home, { target: home });
    }
    return true;
  }

  function reportTab(self, { title, exporting, exportStage, generating, gone, toProjects } = {}, onProjectGone = () => {}) {
    const tabs = getTabs();
    if (!tabs) return { ok: false };
    if (gone === true) {
      const tab = tabs.get(self);
      if (tab) onProjectGone(tab);
      return { ok: true };
    }
    if (toProjects === true) {
      leaveToProjects(self);
      return { ok: true };
    }
    tabs.report(self, {
      ...(typeof title === 'string' ? { title: title.slice(0, 200) } : {}),
      ...(exporting !== undefined ? { exporting: Number.isFinite(exporting) ? exporting : null } : {}),
      ...(exportStage !== undefined ? { exportStage: typeof exportStage === 'string' ? exportStage.slice(0, 120) : null } : {}),
      ...(typeof generating === 'boolean' ? { generating } : {}),
    });
    tellTabs();
    return { ok: true };
  }

  function reportPageFailure(error, id, retained) {
    if (isQuitting() || !canShowDialog()) {
      if (id !== home) abandonUnshownTab(id);
      return;
    }
    log(`page: could not prepare replacement (${String(error?.message ?? error).replace(/key=[^&\s)]+/g, 'key=…')})\n`);
    const tabs = getTabs();
    tabs?.activate(retained && retained !== home ? retained : null);
    tellTabs();
    const tab = id !== home ? tabs?.get(id) ?? null : null;
    const project = tab?.projectId ?? null;
    const { latestSnapshot } = intents.noteFailure(project ?? (id === home ? home : null));
    // A native message is visible even if the editor has stopped processing events.
    // If Projects also fails, expose a way to retry even when there is no usable page.
    if (id === home && !retained) {
      if (activeDialog) activeDialog.controller.abort();
    } else if (activeDialog) {
      if (id !== home) abandonUnshownTab(id);
      return;
    }
    const controller = new AbortController();
    const dialogEntry = { controller, id };
    activeDialog = dialogEntry;
    const retry = id === home && !retained;
    const safe = Boolean(project && tab && !isPreviewPaused(tab));
    if (id !== home && !safe) abandonUnshownTab(id);
    const { title, message, detail, tryAgain, dismiss, safeLabel } = getWords();
    const buttons = safe ? [safeLabel, dismiss] : retry ? [tryAgain, dismiss] : [dismiss];
    const cancelId = safe || retry ? 1 : 0;
    void Promise.resolve().then(() => showDialog({
      type: 'warning', title, message, detail, signal: controller.signal, buttons, defaultId: 0, cancelId,
    })).then(({ response }) => {
      const fresh = !controller.signal.aborted && !isQuitting() && intents.latest() === latestSnapshot;
      const liveTab = id !== home ? getTabs()?.get(id) ?? null : null;
      if (safe && response === 0 && fresh && liveTab && project) {
        if (isTabBusy(liveTab)) getPresentation()?.release(id);
        else dropView(id);
        newTab(project, true);
        return;
      }
      if (id !== home) abandonUnshownTab(id);
      if (retry && response === 0 && fresh) {
        const presentation = getPresentation();
        if (presentation?.wantedId() === home && presentation.currentId() !== home) void showPage(home, { target: home });
      }
    }).catch((err) => {
      if (id !== home) abandonUnshownTab(id);
      log(`page: could not show recovery dialog (${err?.message ?? err})\n`);
    }).finally(() => {
      if (activeDialog === dialogEntry) activeDialog = null;
    });
  }

  return {
    intents,
    beginOpen: (projectId = null) => intents.begin(typeof projectId === 'string' && projectId ? projectId : null),
    beginDelivery,
    claimDelivery,
    acquireView,
    keepViewOnError,
    createPresentation,
    abandonUnshownTab,
    onPresent,
    showPage,
    showTab,
    newTab,
    openConversation,
    leaveToProjects,
    reportTab,
    reportPageFailure,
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
