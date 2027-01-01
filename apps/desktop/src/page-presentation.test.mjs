import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPagePresentation, createPictureChecks, createTabNavigation, keepPainted, keepPaintedOnce, paintPage, preparePage, projectReadySelector, resurface, revealPage, syncPagePointer, waitForPageFrame } from './page-presentation.mjs';
import { createTabs } from './tabs.mjs';
import { runInNewContext } from 'node:vm';

function fixture({ resume, canKeep } = {}) {
  const events = [], loads = new Map();
  const pages = createPagePresentation({
    fallback: 'home',
    resume,
    canKeep,
    prepare(id) {
      events.push(`prepare:${id}`);
      let resolve, reject;
      const ready = new Promise((yes, no) => { resolve = yes; reject = no; });
      loads.set(id, { resolve, reject });
      return { view: id, ready };
    },
    present: (id) => events.push(`present:${id}`),
    discard: (id) => events.push(`discard:${id}`),
    onError: () => events.push('error'),
  });
  async function show(id) { const showing = pages.show(id); loads.get(id).resolve(); assert.equal(await showing, true); }
  return { pages, events, loads, show };
}

test('resuming a page refreshes the hover target in content coordinates, including displays left of the main screen', () => {
  const events = [];
  const contents = { sendInputEvent: event => events.push(event) };
  const bounds = { x: -1600, y: 40, width: 1200, height: 800 };
  syncPagePointer(contents, { x: -1250, y: 56 }, bounds);
  assert.deepEqual(events[0], { type: 'mouseMove', x: 350, y: 16, globalX: -1250, globalY: 56 });
  syncPagePointer(contents, { x: -1601, y: 56 }, bounds);
  assert.equal(events[1].type, 'mouseLeave', 'a cursor outside the window clears the old hover target');
  syncPagePointer(contents, { x: -400, y: 56 }, bounds);
  assert.equal(events[2].type, 'mouseLeave', 'the right edge belongs outside the content');
});

test('closing a page retains its frame until the cold replacement is ready', async () => {
  const f = fixture();
  await f.show('front');
  f.pages.retire('front');
  const next = f.pages.show('next');
  assert.equal(f.pages.currentId(), 'front');
  assert.ok(!f.events.includes('discard:front'));
  f.loads.get('next').resolve();
  assert.equal(await next, true);
  assert.deepEqual(f.events.slice(-2), ['present:next', 'discard:front']);
});

test('warming never focuses a page; an already ready page is presented synchronously', async () => {
  const f = fixture();
  await f.show('front');
  const warming = f.pages.warm('home');
  f.loads.get('home').resolve(); await warming;
  assert.equal(f.pages.currentId(), 'front');
  assert.ok(!f.events.includes('present:home'));
  f.pages.retire('front');
  const shown = f.pages.show('home');
  assert.equal(f.pages.currentId(), 'home', 'no asynchronous gap for a painted background page');
  assert.deepEqual(f.events.slice(-2), ['present:home', 'discard:front']);
  assert.equal(await shown, true);
});

test('switching to a cached native page retains the outgoing frame until its compositor resumes', async () => {
  let finish;
  const f = fixture({ resume: () => new Promise(resolve => { finish = resolve; }) });
  await f.show('a'); await f.show('b');
  const before = f.events.length;
  const switching = f.pages.show('a');
  await Promise.resolve();
  assert.equal(f.pages.currentId(), 'b', 'a loaded document is not yet a restored native frame');
  assert.deepEqual(f.events.slice(before), [], 'the outgoing view stays in front');
  finish();
  assert.equal(await switching, true);
  assert.equal(f.pages.currentId(), 'a');
});

test('rapid cached-page switches expose only the latest refreshed frame', async () => {
  const frames = new Map();
  const f = fixture({ resume: id => new Promise(resolve => frames.set(id, resolve)) });
  await f.show('a'); await f.show('b'); await f.show('c');
  const before = f.events.length;
  const a = f.pages.show('a'); const b = f.pages.show('b');
  await Promise.resolve();
  frames.get('a')();
  assert.equal(await a, false);
  assert.equal(f.pages.currentId(), 'c');
  frames.get('b')();
  assert.equal(await b, true);
  assert.deepEqual(f.events.slice(before), ['present:b']);
});

test('returning to the current page cancels an in-flight cached switch without repainting the current view', async () => {
  let finish, resumes = 0;
  const f = fixture({ resume: () => { resumes++; return new Promise(resolve => { finish = resolve; }); } });
  await f.show('b'); await f.show('a');
  const b = f.pages.show('b'); const again = f.pages.show('b');
  await Promise.resolve();
  assert.equal(resumes, 1, 'repeated clicks share the same frame refresh');
  assert.equal(await f.pages.show('a'), true);
  finish();
  assert.equal(await b, false); assert.equal(await again, false);
  assert.equal(resumes, 1);
  assert.equal(f.pages.currentId(), 'a');
});

test('rapid closes cannot reveal a retired or superseded replacement', async () => {
  const f = fixture();
  await f.show('a');
  f.pages.retire('a');
  const b = f.pages.show('b');
  f.pages.retire('b');
  const c = f.pages.show('c');
  f.loads.get('b').resolve();
  assert.equal(await b, false);
  assert.equal(f.pages.currentId(), 'a');
  f.loads.get('c').resolve();
  assert.equal(await c, true);
  assert.ok(!f.events.includes('present:b'));
  assert.deepEqual(f.events.slice(-2), ['present:c', 'discard:a']);
});

test('an editor that never becomes ready keeps the current tab and can be retried', async () => {
  const f = fixture();
  await f.show('a');
  const failed = f.pages.show('b');
  f.loads.get('b').reject(new Error('Editor did not become ready'));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(f.pages.currentId(), 'a');
  assert.equal(f.pages.wantedId(), 'a');
  assert.equal(await failed, false);
  assert.deepEqual(f.events.slice(-2), ['discard:b', 'error']);
  await f.show('b');
  assert.equal(f.pages.currentId(), 'b');
});

test('an unresponsive current page gives way to the fallback when a replacement fails', async () => {
  const f = fixture({ canKeep: () => false });
  await f.show('a');
  const failed = f.pages.show('b');
  f.loads.get('b').reject(new Error('Page loading timed out'));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(f.pages.wantedId(), 'home');
  f.loads.get('home').resolve();
  assert.equal(await failed, false);
  assert.equal(f.pages.currentId(), 'home');
});

test('a failed replacement falls back to HOME before discarding the closed page', async () => {
  const f = fixture();
  await f.show('a'); f.pages.retire('a');
  const failed = f.pages.show('b');
  f.loads.get('b').reject(new Error('offline'));
  // Allow the failed load to request its fallback.
  await Promise.resolve(); await Promise.resolve();
  assert.equal(f.pages.currentId(), 'a');
  assert.ok(!f.events.includes('discard:a'));
  assert.equal(f.pages.wantedId(), 'home');
  f.loads.get('home').resolve();
  assert.equal(await failed, false);
  assert.equal(f.pages.currentId(), 'home');
  assert.deepEqual(f.events.slice(-2), ['present:home', 'discard:a']);
  assert.equal(f.events.filter((event) => event === 'error').length, 1);
});

test('an obsolete load rejection neither logs an error nor steals the latest destination', async () => {
  const f = fixture();
  await f.show('a'); f.pages.retire('a');
  const b = f.pages.show('b');
  f.pages.retire('b');
  const c = f.pages.show('c');
  f.loads.get('b').reject(new Error('view destroyed'));
  assert.equal(await b, false);
  assert.equal(f.pages.wantedId(), 'c');
  assert.ok(!f.events.includes('error'));
  assert.ok(!f.events.includes('prepare:home'));
  f.loads.get('c').resolve();
  assert.equal(await c, true);
  assert.equal(f.pages.currentId(), 'c');
});

test('a new request supersedes a pending HOME fallback', async () => {
  const f = fixture();
  await f.show('a'); f.pages.retire('a');
  const b = f.pages.show('b');
  f.loads.get('b').reject(new Error('offline'));
  await Promise.resolve(); await Promise.resolve();
  const c = f.pages.show('c');
  f.loads.get('home').resolve();
  assert.equal(await b, false);
  assert.equal(f.pages.currentId(), 'a');
  f.loads.get('c').resolve();
  assert.equal(await c, true);
  assert.equal(f.pages.currentId(), 'c');
});

test('idle cleanup never drops the visible frame or a requested replacement', async () => {
  const f = fixture();
  await f.show('a');
  const b = f.pages.show('b');
  assert.equal(f.pages.drop('a'), false);
  assert.equal(f.pages.drop('b'), false);
  f.loads.get('b').resolve(); await b;
  assert.equal(f.pages.drop('a'), true);
});

test('the native replacement is shown and raised before the outgoing page is hidden', () => {
  const events = [];
  let oldVisible = true, newVisible = false;
  const old = { setVisible: (visible) => { oldVisible = visible; assert.ok(newVisible); events.push('hide-old'); } };
  const target = { setVisible: (visible) => { newVisible = visible; assert.ok(oldVisible); events.push('show-new'); }, webContents: { focus: () => events.push('focus-new') } };
  revealPage({ addChildView: () => { assert.ok(newVisible && oldVisible); events.push('raise-new'); } }, target, [old, target]);
  assert.deepEqual(events, ['show-new', 'raise-new', 'hide-old', 'focus-new']);
});

test('idle neighbors are evicted even when they are the next close destination', async () => {
  const f = fixture();
  let clock = 0;
  const tabs = createTabs({ now: () => clock });
  const a = tabs.open({ projectId: 'a' });
  await f.show(a.id);
  const b = tabs.open({ projectId: 'b' });
  await f.show(b.id);
  clock = 10_000;
  for (const id of tabs.idle(5_000)) f.pages.drop(id);
  assert.ok(f.events.includes(`discard:${a.id}`));
  assert.equal(f.pages.currentId(), b.id);
});

test('a hung page load fails without presenting unloaded contents', async () => {
  const events = [];
  const contents = {
    loadURL: () => new Promise(() => {}),
    isDestroyed: () => false,
    stop: () => events.push('stop'),
    executeJavaScript: () => events.push('paint'),
  };
  await assert.rejects(preparePage(contents, 'https://studio.invalid/', { loadTimeoutMs: 5 }), /timed out/);
  assert.deepEqual(events, ['stop']);
});

test('a rejected load never waits for or presents a frame', async () => {
  const contents = {
    loadURL: () => Promise.reject(new Error('offline')),
    executeJavaScript: () => assert.fail('failed load must not paint'),
  };
  await assert.rejects(preparePage(contents, 'https://studio.invalid/'), /offline/);
});

test('a Windows view can open and switch back without a frame from the covered renderer', async () => {
  const events = [];
  const pages = createPagePresentation({
    prepare(id) {
      const contents = {
        loadURL: async () => { events.push(`load:${id}`); },
        isDestroyed: () => false,
        executeJavaScript: () => assert.fail('a covered Windows view need not run animation frames'),
      };
      return { view: contents, ready: preparePage(contents, 'https://studio.invalid/', { waitForPaint: false }) };
    },
    present: (id) => events.push(`show:${id}`),
    discard: () => assert.fail('switching keeps the other tabs open'),
  });
  assert.equal(await pages.show('a'), true);
  assert.equal(await pages.show('b'), true);
  const back = pages.show('a');
  assert.equal(pages.currentId(), 'a', 'a loaded tab is raised in the same turn');
  assert.equal(await back, true);
  assert.deepEqual(events, ['load:a', 'show:a', 'load:b', 'show:b', 'show:a']);
});

test('a successful load requests bounded paint readiness', async () => {
  const events = [];
  const contents = {
    async loadURL() { events.push('load'); },
    isDestroyed: () => false,
    async executeJavaScript(script) {
      events.push('paint');
      await runInNewContext(script, {
        setTimeout, clearTimeout,
        requestAnimationFrame: () => 1,
        cancelAnimationFrame: () => {},
      });
    },
  };
  await preparePage(contents, 'https://studio.invalid/', { paintTimeoutMs: 5 });
  assert.deepEqual(events, ['load', 'paint']);
});

test('two painted frames clear their fallback timer; timeout cancels the pending frame', async () => {
  function paintFixture() {
    let timeout, frame;
    const events = [];
    const promise = runInNewContext(`(${waitForPageFrame.toString()})(500)`, {
      setTimeout: (fn) => { timeout = fn; return 'timer'; },
      clearTimeout: (id) => events.push(`clear:${id}`),
      requestAnimationFrame: (fn) => { frame = fn; return 'frame'; },
      cancelAnimationFrame: (id) => events.push(`cancel:${id}`),
    });
    return { promise, events, tickFrame: () => frame(), tickTimeout: () => timeout() };
  }
  const painted = paintFixture();
  painted.tickFrame(); painted.tickFrame(); await painted.promise;
  assert.deepEqual(painted.events, ['clear:timer', 'cancel:frame']);
  const throttled = paintFixture();
  throttled.tickTimeout(); await throttled.promise;
  assert.deepEqual(throttled.events, ['clear:timer', 'cancel:frame']);
});

test('frame readiness waits for the destination tab strip before counting paint frames', async () => {
  let frame, ready = false;
  const promise = runInNewContext(`(${waitForPageFrame.toString()})(500, '[data-project-tab="next"]')`, {
    setTimeout, clearTimeout,
    requestAnimationFrame: callback => { frame = callback; return 1; },
    cancelAnimationFrame: () => {},
    document: { querySelector: () => ready ? {} : null },
  });
  let done = false;
  void promise.then(() => { done = true; });
  frame(); frame(); await Promise.resolve();
  assert.equal(done, false, 'initial loading frames must not replace the outgoing editor');
  ready = true;
  frame(); await Promise.resolve(); assert.equal(done, false);
  frame(); assert.equal(await promise, true);
});

test('native readiness includes a submitted compositor surface, with a bounded tiny capture', async () => {
  let submitted;
  const contents = {
    isDestroyed: () => false,
    async executeJavaScript() { return true; },
    capturePage(rect, options) {
      assert.deepEqual(rect, { x: 0, y: 0, width: 1, height: 1 });
      assert.equal(options.stayHidden, true);
      return new Promise(resolve => { submitted = resolve; });
    },
  };
  let done = false;
  const ready = paintPage(contents, { readySelector: '[data-titlebar]' }).then(() => { done = true; });
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.equal(done, false);
  submitted({ isEmpty: () => false }); await ready; assert.equal(done, true);
  await paintPage({ ...contents, capturePage: () => new Promise(() => {}) }, { paintTimeoutMs: 5 });
});

test('a compositor error under the outgoing view leaves the loaded page for its foreground check', async () => {
  const contents = {
    loadURL: async () => {},
    isDestroyed: () => false,
    executeJavaScript: async () => true,
    capturePage: async () => { throw new Error('UnknownVizError'); },
  };
  await preparePage(contents, 'https://studio.invalid/', { readySelector: '[data-titlebar]' });
  assert.equal(await paintPage(contents), false);
});

test('an editor that never mounts is not presented as a ready destination', async () => {
  await assert.rejects(paintPage({
    isDestroyed: () => false,
    executeJavaScript: () => new Promise(() => {}),
    capturePage: () => assert.fail('an unready editor must not be exposed'),
  }, { readySelector: '[data-titlebar]', readyTimeoutMs: 5 }), /did not become ready/);
});

test('a loaded but unresponsive renderer cannot leave the host waiting for frames forever', async () => {
  const contents = {
    async loadURL() {},
    isDestroyed: () => false,
    executeJavaScript: () => new Promise(() => {}),
  };
  await preparePage(contents, 'https://studio.invalid/', { paintTimeoutMs: 5 });
});

test('closing the last tab keeps its frame until cold HOME is ready', async () => {
  const f = fixture();
  await f.show('last');
  f.pages.retire('last');
  const home = f.pages.show('home');
  assert.equal(f.pages.currentId(), 'last');
  assert.ok(!f.events.includes('discard:last'));
  f.loads.get('home').resolve();
  assert.equal(await home, true);
  assert.deepEqual(f.events.slice(-2), ['present:home', 'discard:last']);
});

test('a page raised without a frame is asked to draw again, then loaded anew; one no longer in front is left alone', async () => {
  /* the compositor answers a capture after `frames` asks have gone unanswered (Infinity: never) */
  const page = (frames) => {
    const events = [];
    let asked = 0;
    const contents = {
      isDestroyed: () => false,
      async executeJavaScript() { return true; },
      capturePage: () => (asked++ >= frames ? Promise.resolve({ isEmpty: () => false }) : new Promise(() => {})),
      invalidate: () => events.push('invalidate'),
      reload: () => events.push('reload'),
    };
    return { contents, events };
  };
  const quick = { firstMs: 5, againMs: 5 };
  const fine = page(0);
  assert.equal(await keepPainted(fine.contents, quick), 'painted');
  assert.deepEqual(fine.events, []);
  const lost = page(1);
  const said = [];
  assert.equal(await keepPainted(lost.contents, { ...quick, log: (line) => said.push(line) }), 'redrawn');
  assert.deepEqual(lost.events, ['invalidate']);
  assert.equal(said.length, 1, 'said in the log');
  const dead = page(Infinity);
  assert.equal(await keepPainted(dead.contents, quick), 'reloaded');
  assert.deepEqual(dead.events, ['invalidate', 'reload']);
  const behind = page(Infinity);
  assert.equal(await keepPainted(behind.contents, { ...quick, visible: () => false }), 'left', 'a covered or minimized window draws nothing, rightly');
  assert.deepEqual(behind.events, []);
  assert.equal(await paintPage({ isDestroyed: () => false, executeJavaScript: async () => true, capturePage: () => new Promise(() => {}) }, { paintTimeoutMs: 5 }), false, 'no frame in time, said');
});

test('a page is checked once at a time: a check asked while one runs is that one', async () => {
  const events = [];
  const contents = {
    isDestroyed: () => false,
    async executeJavaScript() { return true; },
    capturePage: () => new Promise(() => {}),
    invalidate: () => events.push('invalidate'),
    reload: () => events.push('reload'),
  };
  const quick = { firstMs: 5, againMs: 5 };
  const [a, b] = [keepPaintedOnce(contents, quick), keepPaintedOnce(contents, quick)];
  assert.equal(a, b, 'the same check');
  assert.equal(await a, 'reloaded');
  assert.deepEqual(events, ['invalidate', 'reload'], 'drawn again and loaded anew once, not twice');
  assert.equal(await keepPaintedOnce(contents, quick), 'reloaded', 'a check after it has ended is a new one');
  assert.deepEqual(events, ['invalidate', 'reload', 'invalidate', 'reload']);
});

test('a window whose page may have lost its picture is checked once it is in front, and once', () => {
  const window = (state) => ({ visible: true, minimized: false, focused: false, destroyed: false, ...state,
    isVisible() { return this.visible; }, isMinimized() { return this.minimized; }, isFocused() { return this.focused; }, isDestroyed() { return this.destroyed; } });
  const checked = [];
  const checks = createPictureChecks({ check: (w, why) => checked.push([w.name, why]) });
  const front = window({ name: 'front', focused: true });
  const behind = window({ name: 'behind' });
  const docked = window({ name: 'docked', minimized: true });
  checks.suspect([front, behind, docked, null], 'GPU process gone');
  assert.deepEqual(checked, [['front', 'GPU process gone']], 'the window in front at once; one behind draws nothing, rightly');
  checks.suspect([front], 'computer awake');
  assert.deepEqual(checked, [['front', 'GPU process gone'], ['front', 'computer awake']], 'asked again, checked again');
  checks.suspect([behind], 'screen added');
  behind.focused = true;
  assert.equal(checks.focused(behind), true);
  assert.deepEqual(checked.at(-1), ['behind', 'GPU process gone'], 'the first reason is the one said');
  assert.equal(checks.focused(behind), false, 'once: focused again, not checked again');
  docked.focused = true;
  assert.equal(checks.focused(docked), false, 'a minimized window is not checked');
  docked.minimized = false;
  assert.equal(checks.focused(docked), true, 'restored and in front, it is');
  const gone = window({ name: 'gone' });
  checks.suspect([gone], 'GPU process gone');
  gone.destroyed = true;
  gone.focused = true;
  assert.equal(checks.focused(gone), false, 'a closed window is let go');
  assert.equal(checked.length, 4);
});

test('a cached bitmap cannot vouch for a conversation whose renderer stopped painting', async () => {
  let captures = 0;
  const contents = {
    isDestroyed: () => false,
    executeJavaScript: async () => false,
    capturePage: async () => { captures++; return { isEmpty: () => false }; },
  };
  assert.equal(await paintPage(contents), false);
  assert.equal(captures, 0);
});

test('a missing editor, empty native image or failed capture after a switch gets a fresh frame', async () => {
  for (const failure of ['unmounted', 'empty', 'rejected']) {
    const events = [];
    let mounted = true;
    const contents = {
      isDestroyed: () => false,
      executeJavaScript: async (script) => {
        if (failure === 'unmounted' && !events.length && script.includes('#root > *')) mounted = false;
        return mounted;
      },
      capturePage: async () => {
        if (failure === 'rejected' && !events.length) throw new Error('no compositor surface');
        return { isEmpty: () => failure === 'empty' && !events.length };
      },
      invalidate: () => { events.push('invalidate'); mounted = true; },
      reload: () => events.push('reload'),
    };
    assert.equal(await keepPainted(contents, { readySelector: '#root > *' }), 'redrawn', failure);
    assert.deepEqual(events, ['invalidate']);
  }
});

test('persistent capture errors reload only the live page still in front', async () => {
  for (const situation of ['front', 'switched', 'closed', 'navigating']) {
    const events = [];
    let attempts = 0;
    const contents = {
      isDestroyed: () => situation === 'closed' && attempts > 0,
      isLoadingMainFrame: () => situation === 'navigating',
      executeJavaScript: async () => true,
      capturePage: async () => { attempts++; throw new Error('no frame'); },
      invalidate: () => events.push('invalidate'),
      reload: () => events.push('reload'),
    };
    const result = await keepPainted(contents, { visible: () => situation !== 'switched' || attempts === 1 });
    assert.deepEqual(events, situation === 'front' ? ['invalidate', 'reload'] : situation === 'closed' ? [] : ['invalidate']);
    assert.equal(result, situation === 'front' ? 'reloaded' : 'left');
  }
});

test('a page that runs nothing it is asked is restarted, not loaded again in the process it hangs in (#676)', async () => {
  const quick = { firstMs: 5, againMs: 5 };
  /* `answers`: whether the page runs the check at all; it never gives a frame */
  const page = (answers) => {
    const events = [];
    const contents = {
      isDestroyed: () => false,
      executeJavaScript: () => (answers ? Promise.resolve(false) : new Promise(() => {})),
      capturePage: () => new Promise(() => {}),
      invalidate: () => events.push('invalidate'),
      reload: () => events.push('reload'),
    };
    return { contents, events };
  };
  const hung = page(false);
  assert.equal(await keepPainted(hung.contents, { ...quick, restart: () => { hung.events.push('restart'); return true; } }), 'restarted');
  assert.deepEqual(hung.events, ['invalidate', 'restart']);
  const again = page(false);
  assert.equal(await keepPainted(again.contents, { ...quick, restart: () => false }), 'reloaded', 'one restarted lately is loaded again');
  assert.deepEqual(again.events, ['invalidate', 'reload']);
  const alive = page(true);
  assert.equal(await keepPainted(alive.contents, { ...quick, restart: () => { alive.events.push('restart'); return true; } }), 'reloaded', 'a page that answers, with no frame, is only loaded again');
  assert.deepEqual(alive.events, ['invalidate', 'reload']);
  const plain = page(false);
  assert.equal(await keepPainted(plain.contents, quick), 'reloaded', 'with no way to restart it, loaded again');
});

test('a page asked to draw again is so as the app says (Windows: resurfaced), not only invalidated', async () => {
  const events = [];
  let asked = 0;
  const contents = {
    isDestroyed: () => false,
    executeJavaScript: async () => true,
    capturePage: () => (asked++ ? Promise.resolve({ isEmpty: () => false }) : new Promise(() => {})),
    invalidate: () => events.push('invalidate'),
    reload: () => events.push('reload'),
  };
  assert.equal(await keepPainted(contents, { firstMs: 5, againMs: 5, redraw: () => events.push('redraw') }), 'redrawn');
  assert.deepEqual(events, ['redraw']);
});

test('a page runs the check late or never: said apart from one that answers with no frame', async () => {
  let answered = 0;
  const late = Promise.withResolvers();
  assert.equal(await paintPage({ isDestroyed: () => false, executeJavaScript: () => late.promise }, { paintTimeoutMs: 5, answered: () => answered++ }), false);
  assert.equal(answered, 0);
  late.resolve(false);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(answered, 1, 'an answer after the wait still counts');
  assert.equal(await paintPage({ isDestroyed: () => false, executeJavaScript: () => Promise.reject(new Error('navigated')) }, { paintTimeoutMs: 5, answered: () => answered++ }).catch(() => 'threw'), 'threw');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(answered, 2, 'a page that navigated away answered');
});

test('a view resurfaced is made a pixel shorter and given its size back, then invalidated; never hidden', () => {
  const events = [];
  const view = (bounds, destroyed = false) => ({
    getBounds: () => bounds,
    setBounds: (b) => events.push(['bounds', b.height]),
    setVisible: (shown) => events.push(['visible', shown]),
    webContents: { isDestroyed: () => destroyed, invalidate: () => events.push(['invalidate']) },
  });
  resurface(view({ x: 0, y: 0, width: 1280, height: 800 }));
  assert.deepEqual(events, [['bounds', 799], ['bounds', 800], ['invalidate']]);
  events.length = 0;
  resurface(view({ x: 0, y: 0, width: 0, height: 0 }));
  assert.deepEqual(events, [['invalidate']], 'a view with no size is only invalidated');
  events.length = 0;
  resurface(view({ x: 0, y: 0, width: 1280, height: 800 }, true));
  assert.deepEqual(events, [], 'a closed page is left');
});

test('projectReadySelector accepts the tab project, sub-timeline/slow-read page markers and error screens (#1015)', async () => {
  const selector = projectReadySelector('sub-1');
  const check = async (attr, value) => {
    let frame;
    const promise = runInNewContext(`(${waitForPageFrame.toString()})(40, ${JSON.stringify(selector)})`, {
      setTimeout, clearTimeout,
      requestAnimationFrame: (fn) => { frame = fn; return 1; },
      cancelAnimationFrame: () => {},
      document: {
        querySelector: (s) => {
          for (const part of s.split(',').map((p) => p.trim())) {
            const m = /^\[([\w-]+)="([^"]+)"\]$/.exec(part);
            if (m && m[1] === attr && m[2] === value) return {};
          }
          return null;
        },
      },
    });
    frame(); frame();
    return promise;
  };
  assert.equal(await check('data-project-navigation-ready', 'sub-1'), true);
  assert.equal(await check('data-page-ready', 'sub-1'), true);
  assert.equal(await check('data-page-ready', 'error'), true);
  assert.equal(await check('data-page-ready', 'other-project'), false);
});

test('createTabNavigation bounds safe mode, preserves busy views across failed retries, orders conversations and drives real preload IPC (#1015)', async () => {
  const preloadSource = readFileSync(new URL('./preload.cjs', import.meta.url), 'utf8');
  const tick = () => new Promise((r) => setImmediate(r));
  const prompt131 = 'Create a moody neon night street montage with rhythmic cuts, ambient rain sound design, and subtle anamorphic flares at 24fps now!!';

  function harness({ canKeep } = {}) {
    const tabs = createTabs(), paused = new Set(), dialogs = [], loads = new Map(), views = new Map();
    const discarded = [], retiredProjects = [], selectedConversations = [], loadCallbacks = new Map();
    let viewSeq = 0, pages, currentSenderTab = null, native;
    const destroyView = (id, view = views.get(id)) => {
      if (!view) return;
      view.destroyed = true;
      for (const fn of view.onDestroyed) fn();
      discarded.push([id, view]);
      if (views.get(id) === view) views.delete(id);
    };
    const dropView = (id) => { if (pages) pages.drop(id); else destroyView(id); };
    const nav = createTabNavigation({
      home: 'home', deliveryTimeoutMs: 40, getTabs: () => tabs, getPresentation: () => pages, ensurePresentation: () => pages,
      getView: (id) => views.get(id),
      makeView: (id) => {
        const view = { id, instance: ++viewSeq, crashed: false, destroyed: false, loadedUp: false, onDestroyed: [], lastDeliveryId: null };
        views.set(id, view);
        return view;
      },
      isViewAlive: (v) => Boolean(v && !v.destroyed && !v.crashed),
      isViewCrashed: (id) => Boolean(views.get(id)?.crashed && !views.get(id)?.destroyed),
      destroyDeadView: (id) => destroyView(id),
      isPreviewPaused: (tab) => paused.has(tab), pausePreview: (tab) => paused.add(tab), clearPreviewPaused: (tab) => paused.delete(tab),
      dropView, onTabRetired: (projectId) => retiredProjects.push(projectId),
      getWords: () => ({ title: 'OpenFilm', message: 'Failed', detail: 'Retry.', tryAgain: 'Try Again', dismiss: 'OK', safeLabel: 'Open without preview' }),
      showDialog: (options) => new Promise((resolve) => {
        options.signal.addEventListener('abort', () => resolve({ response: options.cancelId }), { once: true });
        dialogs.push({ options, resolve });
      }),
    });
    pages = nav.createPresentation({
      canKeep: canKeep ?? ((v) => Boolean(v && !v.destroyed && !v.crashed)),
      resume: (id) => new Promise((resolve, reject) => { loads.set(`resume:${id}`, { resolve, reject }); }),
      prepareReady(id, view) {
        let resolve, reject;
        const ready = new Promise((yes, no) => { resolve = yes; reject = no; });
        const finishLoad = () => {
          view.loadedUp = true;
          const cbs = loadCallbacks.get(view) ?? [];
          loadCallbacks.delete(view);
          for (const cb of cbs) cb();
        };
        const acceptChat = (ok = true) => Boolean(view.lastDeliveryId && nav.claimDelivery(view.lastDeliveryId, id, ok));
        loads.set(id, { view, finishLoad, acceptChat, resolvePaint: () => resolve(), resolve: () => { finishLoad(); acceptChat(true); resolve(); }, reject });
        return ready;
      },
      afterPresent: (_id, _view, markTabPresented) => markTabPresented(),
      discard: (id, view) => destroyView(id, view),
    });
    const openConv = (opts, resolveProject = async (projectId) => ({ id: projectId, name: projectId })) => {
      const said = opts.sessionId === null && opts.message?.text ? opts.message.text : null;
      return nav.openConversation({ ...opts, hasMessage: Boolean(said) }, {
        resolveProject,
        onTarget: async (target, project, showTarget, isLatestConversation) => {
          const delivery = said ? nav.beginDelivery(target.id) : null;
          let tracked = null;
          const watchView = (v) => {
            if (!delivery || !v || tracked === v) return;
            tracked = v;
            v.lastDeliveryId = delivery.deliveryId;
            v.onDestroyed.push(() => delivery.fail());
          };
          try {
            const view = views.get(target.id);
            const up = Boolean(view?.loadedUp && !view.crashed && !view.destroyed);
            if (up) {
              watchView(view);
              if (!delivery || nav.claimDelivery(delivery.deliveryId, target.id, true)) {
                selectedConversations.push([project.id, opts.sessionId, 'up', ...(said ? [said] : [])]);
              }
            }
            let told = up;
            const tell = () => {
              const cur = views.get(target.id);
              if (told || !isLatestConversation() || !cur || cur.destroyed) return;
              told = true;
              watchView(cur);
              selectedConversations.push([project.id, opts.sessionId, 'cold', ...(said ? [said] : [])]);
            };
            const before = views.get(target.id), shown = showTarget(), made = !up ? views.get(target.id) : null;
            if (made && (!before || !made.loadedUp)) loadCallbacks.set(made, [...(loadCallbacks.get(made) ?? []), tell]);
            const ok = Boolean(await shown && tabs.activeId() === target.id);
            if (ok && !up) tell();
            if (!delivery) return ok;
            if (delivery.isSettled()) return delivery.isAccepted();
            const live = views.get(target.id);
            if (!told || !live || live.destroyed) return delivery.fail();
            return await delivery.wait();
          } finally { delivery?.cleanup(); }
        },
      });
    };
    const handlers = new Map([
      ['desktop:tabs:begin-open', (_ev, { projectId }) => nav.beginOpen(projectId)],
      ['desktop:tabs:new', (_ev, { projectId, withoutPreview, intent }) => ({ ok: nav.newTab(projectId, withoutPreview === true, intent) })],
      ['desktop:tabs:show', (_ev, { id }) => { void nav.showTab(String(id)); return { ok: true }; }],
      ['desktop:tabs:report', (_ev, payload) => nav.reportTab(currentSenderTab, payload)],
      ['desktop:conversations:open', (_ev, opts) => openConv(opts, opts._resolve)],
      ['desktop:conversations:claim', (_ev, { deliveryId, ok = true }) => nav.claimDelivery(deliveryId, currentSenderTab, ok !== false)],
    ]);
    runInNewContext(preloadSource, {
      process: { platform: process.platform, isMainFrame: true },
      require: () => ({
        contextBridge: { exposeInMainWorld: (_k, v) => { native = v; } },
        ipcRenderer: { invoke: (ch, opts) => handlers.get(ch)?.({}, opts ?? {}), send: () => {}, on: () => () => {}, removeListener: () => {} },
      }),
    });
    return { tabs, nav, paused, dialogs, loads, views, discarded, retiredProjects, selectedConversations, pages, openConv, native, setSenderTab: (id) => { currentSenderTab = id; } };
  }

  /* 1. Safe mode offered once (defaultId: 0); second failure offers only OK and rolls back unshown tab. */
  {
    const h = harness(), homeReady = h.nav.showPage('home');
    h.loads.get('home').resolve();
    await homeReady;
    assert.equal(h.nav.newTab('slow-hang'), true);
    const tabId = h.tabs.byProject('slow-hang').id;
    h.loads.get(tabId).reject(new Error('Editor did not become ready'));
    await tick();
    assert.equal(h.dialogs.length, 1);
    assert.equal(h.dialogs[0].options.defaultId, 0);
    assert.deepEqual(h.dialogs[0].options.buttons, ['Open without preview', 'OK']);
    assert.equal(h.tabs.activeId(), null);
    h.dialogs[0].resolve({ response: 0 });
    await tick();
    assert.equal(h.paused.has(h.tabs.get(tabId)), true);
    h.loads.get(tabId).reject(new Error('Editor did not become ready'));
    await tick();
    assert.equal(h.dialogs.length, 2);
    assert.deepEqual(h.dialogs[1].options.buttons, ['OK']);
    assert.equal(h.tabs.byProject('slow-hang'), null);
    h.dialogs[1].resolve({ response: 0 });
    await tick();
    assert.equal(h.dialogs.length, 2);
  }

  /* 2. Busy owners survive failed/superseded Safe Mode retries & leaveToProjects; explicit retirement discards; crashed views replace. */
  {
    const h = harness();
    h.nav.newTab('busy-proj');
    const busyId = h.tabs.byProject('busy-proj').id, initialBusyView = h.views.get(busyId);
    h.loads.get(busyId).resolve();
    await tick();
    h.tabs.setAgents(['busy-proj']);
    h.nav.newTab('idle-proj');
    const idleId = h.tabs.byProject('idle-proj').id, initialIdleView = h.views.get(idleId);
    h.loads.get(idleId).resolve();
    await tick();

    const resumingBusy = h.nav.showTab(busyId);
    await Promise.resolve();
    h.loads.get(`resume:${busyId}`).reject(new Error('Editor did not become ready'));
    await resumingBusy;
    await tick();
    const discardsBefore = h.discarded.length;
    h.dialogs[0].resolve({ response: 0 });
    await tick();
    assert.equal(h.views.get(busyId), initialBusyView);
    h.loads.get(busyId).reject(new Error('Page loading timed out'));
    await tick();
    assert.deepEqual(h.dialogs[1].options.buttons, ['OK']);
    assert.equal(h.discarded.length, discardsBefore);
    assert.equal(h.views.get(busyId), initialBusyView);
    h.dialogs[1].resolve({ response: 0 });
    await tick();

    const retryBusyAgain = h.nav.showTab(busyId);
    await Promise.resolve();
    assert.equal(h.loads.get(busyId).view, initialBusyView);
    h.nav.newTab('other-c');
    h.loads.get(h.tabs.byProject('other-c').id).resolve();
    await tick();
    h.loads.get(busyId).reject(new Error('Page loading timed out'));
    assert.equal(await retryBusyAgain, false);
    assert.equal(h.discarded.length, discardsBefore);

    const openBusyClean = h.nav.showTab(busyId);
    h.loads.get(busyId).resolve();
    assert.equal(await openBusyClean, true);
    h.setSenderTab(busyId);
    assert.deepEqual(await h.native.tabs.report({ toProjects: true }), { ok: true });
    h.loads.get('home').resolve();
    await tick();
    assert.equal(h.pages.currentId(), 'home');
    assert.equal(h.views.get(busyId), initialBusyView);
    assert.ok(h.tabs.get(busyId));

    h.pages.release(busyId);
    const failBeforeClose = h.nav.showTab(busyId);
    await Promise.resolve();
    h.loads.get(busyId).reject(new Error('Page loading timed out'));
    assert.equal(await failBeforeClose, false);
    h.dialogs.at(-1).resolve({ response: 0 });
    await tick();
    assert.equal(h.discarded.length, discardsBefore);
    h.tabs.setAgents([]);
    h.tabs.close(busyId, { keepOnSidebar: true });
    h.pages.retire(busyId);
    assert.ok(h.discarded.some(([id, v]) => id === busyId && v === initialBusyView));

    initialIdleView.crashed = true;
    const reopenCrashed = h.nav.showTab(idleId);
    await Promise.resolve();
    assert.ok(h.discarded.some(([id, v]) => id === idleId && v === initialIdleView));
    assert.notEqual(h.views.get(idleId), initialIdleView);
    h.loads.get(idleId).resolve();
    assert.equal(await reopenCrashed, true);

    h.setSenderTab(idleId);
    assert.deepEqual(await h.native.tabs.report({ toProjects: true }), { ok: true });
    await tick();
    assert.equal(h.tabs.get(idleId), null);
    assert.deepEqual(h.tabs.offSidebar(), []);
    assert.deepEqual(h.retiredProjects, ['idle-proj']);
  }

  /* 3. Intent forwarding, post-lookup dismissal, s1/s2 conversation ordering, and atomic first-message delivery claims. */
  {
    const h = harness(), homeReady = h.nav.showPage('home');
    h.loads.get('home').resolve();
    await homeReady;

    const [intentA1, intentA2, intentA3] = await Promise.all(['A', 'A', 'A'].map((p) => h.native.tabs.beginOpen(p)));
    const lookupA2Gate = Promise.withResolvers();
    let entered = false;
    const pendingA2 = h.openConv({ projectId: 'A', sessionId: 's1', intent: intentA2 }, async () => { entered = true; return lookupA2Gate.promise; });
    await Promise.resolve();
    assert.equal(entered, true);

    const firstOpen = h.native.conversations.open('A', null, undefined, intentA1);
    await tick();
    h.loads.get(h.tabs.byProject('A').id).reject(new Error('Editor did not become ready'));
    assert.equal(await firstOpen, false);
    await tick();
    h.dialogs[0].resolve({ response: 1 });
    await tick();
    assert.equal(h.tabs.byProject('A'), null);
    lookupA2Gate.resolve({ id: 'A', name: 'Project A' });
    assert.equal(await Promise.race([pendingA2, new Promise((_, rej) => setTimeout(() => rej(new Error('hung')), 250))]), false);
    assert.deepEqual(await h.native.tabs.open('A', intentA3), { ok: false });
    assert.equal(h.dialogs.length, 1);

    h.selectedConversations.length = 0;
    const tokS1 = await h.native.tabs.beginOpen('P'), tokS2 = await h.native.tabs.beginOpen('P');
    const s1Lookup = Promise.withResolvers();
    const openS1 = h.openConv({ projectId: 'P', sessionId: 's1', intent: tokS1 }, () => s1Lookup.promise);
    const openS2 = h.openConv({ projectId: 'P', sessionId: 's2', intent: tokS2 });
    await tick();
    h.loads.get(h.tabs.byProject('P').id).resolve();
    assert.equal(await openS2, true);
    s1Lookup.resolve({ id: 'P', name: 'Project P' });
    assert.equal(await openS1, false);
    assert.deepEqual(h.selectedConversations, [['P', 's2', 'cold']]);

    h.selectedConversations.length = 0;
    const openQ1 = h.openConv({ projectId: 'Q', sessionId: 'q-old', intent: await h.native.tabs.beginOpen('Q') });
    await tick();
    const openQ2 = h.openConv({ projectId: 'Q', sessionId: 'q-new', intent: await h.native.tabs.beginOpen('Q') });
    await tick();
    h.loads.get(h.tabs.byProject('Q').id).resolve();
    assert.deepEqual(await Promise.all([openQ1, openQ2]), [false, true]);
    assert.deepEqual(h.selectedConversations, [['Q', 'q-new', 'cold']]);

    /* Delayed lookup M1 while B is presented keeps B active/saved across both success and failure. */
    h.selectedConversations.length = 0;
    const m1Lookup = Promise.withResolvers();
    const sendM1 = h.openConv({ projectId: 'M1', sessionId: null, message: { text: prompt131 } }, () => m1Lookup.promise);
    const openBOther = h.native.conversations.open('B-other', 'sb', undefined, await h.native.tabs.beginOpen('B-other'));
    await tick();
    const tabBOther = h.tabs.byProject('B-other').id;
    h.loads.get(tabBOther).resolve();
    assert.equal(await openBOther, true);
    m1Lookup.resolve({ id: 'M1', name: 'M1' });
    await tick();
    const tabM1 = h.tabs.byProject('M1').id;
    assert.equal(h.tabs.activeId(), tabBOther);
    h.loads.get(tabM1).resolve();
    assert.equal(await sendM1, true);
    assert.equal(h.pages.currentId(), tabBOther);
    assert.equal(h.pages.wantedId(), tabBOther);
    assert.equal(h.tabs.activeId(), tabBOther);
    assert.equal(h.tabs.saved().tabs[h.tabs.saved().active]?.projectId, 'B-other');
    assert.deepEqual(h.selectedConversations.filter((c) => c[0] === 'M1'), [['M1', null, 'cold', prompt131]]);
    assert.equal(h.nav.abandonUnshownTab(tabM1), false);

    const m1FailLookup = Promise.withResolvers();
    const sendM1Fail = h.openConv({ projectId: 'M1-bg-fail', sessionId: null, message: { text: prompt131 } }, () => m1FailLookup.promise);
    await h.native.conversations.open('B-other', 'sb', undefined, await h.native.tabs.beginOpen('B-other'));
    m1FailLookup.resolve({ id: 'M1-bg-fail', name: 'M1 Fail' });
    await tick();
    const tabM1Fail = h.tabs.byProject('M1-bg-fail').id;
    h.loads.get(tabM1Fail).finishLoad();
    h.loads.get(tabM1Fail).reject(new Error('Editor did not become ready'));
    assert.equal(await sendM1Fail, false);
    assert.equal(h.tabs.byProject('M1-bg-fail'), null);
    assert.equal(h.tabs.activeId(), tabBOther);
    assert.equal(h.tabs.saved().tabs[h.tabs.saved().active]?.projectId, 'B-other');

    /* Re-clicking M2 while loading delivers once without empty trailing selection. */
    h.selectedConversations.length = 0;
    const sendM2 = h.native.conversations.open('M2', null, { text: prompt131 });
    await tick();
    const reclickM2 = h.native.conversations.open('M2', null, undefined, await h.native.tabs.beginOpen('M2'));
    await tick();
    h.loads.get(h.tabs.byProject('M2').id).resolve();
    assert.deepEqual(await Promise.all([sendM2, reclickM2]), [true, true]);
    assert.deepEqual(h.selectedConversations.filter((c) => c[0] === 'M2'), [['M2', null, 'cold', prompt131]]);

    /* Accepted delivery survives late paint timeout; unaccepted did-finish-load fails & rolls back; expiry & negative claim reject later claims. */
    const sendM3 = h.native.conversations.open('M3', null, { text: prompt131 });
    await tick();
    const tabM3 = h.tabs.byProject('M3').id, viewM3 = h.views.get(tabM3);
    h.loads.get(tabM3).finishLoad();
    h.loads.get(tabM3).acceptChat(true);
    h.loads.get(tabM3).reject(new Error('Editor did not become ready'));
    assert.equal(await sendM3, true);
    assert.equal(viewM3.destroyed, false);
    h.dialogs.at(-1).resolve({ response: 1 });
    await tick();
    assert.ok(h.tabs.get(tabM3));

    const dialogsBeforeM4 = h.dialogs.length;
    const sendM4 = h.native.conversations.open('M4-script-blocked', null, { text: prompt131 });
    await tick();
    const tabM4 = h.tabs.byProject('M4-script-blocked').id;
    h.loads.get(tabM4).finishLoad();
    h.loads.get(tabM4).reject(new Error('Editor did not become ready'));
    assert.equal(await sendM4, false);
    assert.equal(h.dialogs.length, dialogsBeforeM4 + 1);
    h.dialogs.at(-1).resolve({ response: 1 });
    await tick();
    assert.equal(h.tabs.byProject('M4-script-blocked'), null);

    const sendM5 = h.native.conversations.open('M5-expired', null, { text: prompt131 });
    await tick();
    const tabM5 = h.tabs.byProject('M5-expired').id;
    h.loads.get(tabM5).finishLoad();
    const m5Id = h.views.get(tabM5).lastDeliveryId;
    h.setSenderTab(tabBOther);
    assert.equal(await h.native.conversations.claim(m5Id, true), false);
    h.loads.get(tabM5).resolvePaint();
    assert.equal(await sendM5, false);
    h.setSenderTab(tabM5);
    assert.equal(await h.native.conversations.claim(m5Id, true), false);

    const sendM6 = h.native.conversations.open('M6-neg-claim', null, { text: prompt131 });
    await tick();
    const tabM6 = h.tabs.byProject('M6-neg-claim').id;
    h.loads.get(tabM6).finishLoad();
    const m6Id = h.views.get(tabM6).lastDeliveryId;
    h.setSenderTab(tabM6);
    assert.equal(await h.native.conversations.claim(m6Id, false), false);
    h.loads.get(tabM6).resolvePaint();
    assert.equal(await sendM6, false);
    assert.equal(await h.native.conversations.claim(m6Id, true), false);
  }

  /* 4. onAbandoned cleanup, presented idle resume survival, stale Safe callback, and stale HOME retry freshness. */
  {
    const h = harness(), homeReady = h.nav.showPage('home');
    h.loads.get('home').resolve();
    await homeReady;

    h.nav.newTab('cold-superseded');
    const coldA = h.tabs.byProject('cold-superseded').id;
    h.nav.newTab('healthy-b');
    const tabHealthyB = h.tabs.byProject('healthy-b').id;
    h.loads.get(tabHealthyB).resolve();
    await tick();
    h.loads.get(coldA).reject(new Error('Page loading timed out'));
    await tick();
    assert.equal(h.tabs.byProject('cold-superseded'), null);
    assert.equal(h.dialogs.length, 0);

    const backHome = h.nav.showPage('home');
    await Promise.resolve();
    h.loads.get('resume:home').resolve();
    await backHome;
    const resumeB = h.nav.showTab(tabHealthyB);
    await Promise.resolve();
    h.loads.get(`resume:${tabHealthyB}`).reject(new Error('Editor did not become ready'));
    assert.equal(await resumeB, false);
    await tick();
    h.dialogs[0].resolve({ response: 1 });
    await tick();
    assert.ok(h.tabs.get(tabHealthyB));

    h.nav.newTab('stale-safe-f');
    h.loads.get(h.tabs.byProject('stale-safe-f').id).reject(new Error('Editor did not become ready'));
    await tick();
    const safeDialogF = h.dialogs.at(-1), tokG = await h.native.tabs.beginOpen('next-g'), gLookup = Promise.withResolvers();
    const openG = h.openConv({ projectId: 'next-g', sessionId: null, intent: tokG }, () => gLookup.promise);
    safeDialogF.resolve({ response: 0 });
    await tick();
    assert.equal(h.tabs.byProject('stale-safe-f'), null);
    assert.equal(h.paused.size, 0);
    gLookup.resolve({ id: 'next-g', name: 'Next G' });
    await tick();
    h.loads.get(h.tabs.byProject('next-g').id).resolve();
    assert.equal(await openG, true);

    const h2 = harness({ canKeep: () => false });
    const home1 = h2.nav.showPage('home');
    h2.loads.get('home').reject(new Error('Page loading timed out'));
    await home1;
    await tick();
    h2.nav.newTab('B');
    const tabB = h2.tabs.byProject('B').id;
    h2.loads.get(tabB).resolve();
    await tick();
    h2.dialogs[0].resolve({ response: 0 });
    await tick();
    assert.equal(h2.pages.currentId(), tabB);

    const home2 = h2.nav.showPage('home');
    h2.loads.get('home').reject(new Error('Page loading timed out'));
    await home2;
    await tick();
    h2.nav.beginOpen('later-click');
    let homeReloaded = false;
    const origShow = h2.pages.show;
    h2.pages.show = (id) => { if (id === 'home') homeReloaded = true; return origShow(id); };
    h2.dialogs.at(-1).resolve({ response: 0 });
    await tick();
    assert.equal(homeReloaded, false);
  }
});
