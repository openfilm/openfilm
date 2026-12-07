import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { closeTabOrWindow, keepWindowOnClose, quitAfterStudio } from './window-lifecycle.mjs';

class Window extends EventEmitter {
  visible = true;
  destroyed = false;
  fullScreen = false;
  fullScreenRequests = [];
  hide() { this.visible = false; }
  minimize() { this.minimized = true; }
  show() { this.visible = true; }
  isDestroyed() { return this.destroyed; }
  isFullScreen() { return this.fullScreen; }
  setFullScreen(value) { this.fullScreenRequests.push(value); }
  leaveFullScreen() { this.fullScreen = false; this.emit('leave-full-screen'); }
  close() {
    let prevented = false;
    this.emit('close', { preventDefault() { prevented = true; } });
    if (!prevented) { this.destroyed = true; this.emit('closed'); }
  }
}

test('macOS close preserves the window and sessions for activation, but explicit quit still closes it', () => {
  const win = new Window();
  let quitting = false, saved = 0, closed = 0;
  win.on('closed', () => closed++);
  keepWindowOnClose(win, { mac: true, isQuitting: () => quitting, save: () => saved++ });
  win.close();
  assert.equal(win.visible, false);
  assert.equal(win.destroyed, false);
  assert.equal(closed, 0, 'the closed handler must not quit the app or discard its views');
  assert.equal(saved, 1);
  win.show();
  assert.equal(win.visible, true, 'Dock activation can show the retained window');
  win.close();
  assert.equal(win.destroyed, false, 'closing again after activation also keeps the window');
  quitting = true;
  win.close();
  assert.equal(win.destroyed, true, 'Quit must not be intercepted as another hide');
  assert.equal(closed, 1);
  assert.equal(saved, 3);
});

test('macOS full-screen close leaves its Space before hiding, even when close is pressed twice', () => {
  const win = new Window();
  win.fullScreen = true;
  keepWindowOnClose(win, { mac: true, isQuitting: () => false, save: () => {} });
  win.close();
  win.close();
  assert.equal(win.visible, true, 'keep drawing the window throughout the native full-screen transition');
  assert.equal(win.destroyed, false);
  assert.deepEqual(win.fullScreenRequests, [false]);
  win.leaveFullScreen();
  assert.equal(win.visible, false);
  assert.equal(win.destroyed, false, 'its pages and agent sessions remain available for Dock activation');
});

test('Dock activation during a full-screen close keeps the window visible after the transition', () => {
  const win = new Window();
  win.fullScreen = true;
  const cancelClose = keepWindowOnClose(win, { mac: true, isQuitting: () => false, save: () => {} });
  win.close();
  cancelClose();
  win.show();
  win.leaveFullScreen();
  assert.equal(win.visible, true);
  assert.equal(win.listenerCount('leave-full-screen'), 0);
  win.close();
  assert.equal(win.visible, false, 'a later close still works');
});

test('explicit Quit during a pending full-screen close proceeds without a late hide', () => {
  const win = new Window();
  win.fullScreen = true;
  let quitting = false;
  keepWindowOnClose(win, { mac: true, isQuitting: () => quitting, save: () => {} });
  win.close();
  quitting = true;
  win.close();
  assert.equal(win.destroyed, true);
  assert.equal(win.listenerCount('leave-full-screen'), 0);
  win.leaveFullScreen();
  assert.equal(win.visible, true, 'the deferred close must not act on the destroyed window');
});

test('Windows and Linux window close still follows the existing quit path', () => {
  const win = new Window();
  let saved = 0;
  keepWindowOnClose(win, { mac: false, isQuitting: () => false, save: () => saved++ });
  win.close();
  assert.equal(win.destroyed, true);
  assert.equal(saved, 1);
});

test('Windows minimizes while Studio is busy and closes normally when idle', async () => {
  const win = new Window();
  const ready = Promise.withResolvers();
  let checks = 0;
  keepWindowOnClose(win, { mac: false, isQuitting: () => false, save: () => {},
    shouldMinimize: () => ++checks === 1 ? ready.promise : false });
  win.close();
  win.close();
  assert.equal(win.destroyed, false, 'the window stays open while Studio answers');
  ready.resolve(true);
  await new Promise(setImmediate);
  assert.equal(checks, 1);
  assert.equal(win.minimized, true);
  assert.equal(win.destroyed, false);
  win.close();
  await new Promise(setImmediate);
  assert.equal(win.destroyed, true);
});

test('Windows: × puts the window in the notification area while its mark is there, and Quit still closes it', async () => {
  const win = new Window();
  let quitting = false, told = 0, minimizeAsked = 0, inTray = true;
  keepWindowOnClose(win, { mac: false, isQuitting: () => quitting, save: () => {}, toTray: () => inTray, onTray: () => told++,
    shouldMinimize: () => { minimizeAsked++; return false; } });
  win.close();
  assert.equal(win.destroyed, false);
  assert.equal(win.visible, false, 'hidden, not quit');
  assert.equal(told, 1);
  assert.equal(minimizeAsked, 0, 'busy or not, it goes to the notification area');
  win.show();
  /* turned off in Settings (or no mark made): the old way */
  inTray = false;
  win.close();
  await new Promise(setImmediate);
  assert.equal(minimizeAsked, 1);
  assert.equal(win.destroyed, true, 'idle: closed, as before');
  /* Quit (the menu, the mark's menu, the computer shutting down) */
  inTray = true;
  quitting = true;
  const quitWin = new Window();
  keepWindowOnClose(quitWin, { mac: false, isQuitting: () => quitting, save: () => {}, toTray: () => inTray, onTray: () => told++ });
  quitWin.close();
  assert.equal(quitWin.destroyed, true);
  assert.equal(told, 1);
});

for (const platform of ['darwin', 'win32', 'linux']) {
  test(`Close Tab on ${platform} closes a project, and only macOS closes an empty window`, () => {
    const win = new Window(), closed = [];
    const mac = platform === 'darwin';
    keepWindowOnClose(win, { mac, isQuitting: () => false, save: () => {} });
    closeTabOrWindow(win, { mac, activeId: 'project', closeTab: (id) => closed.push(id) });
    assert.deepEqual(closed, ['project']);
    assert.equal(win.visible, true);
    closeTabOrWindow(win, { mac, activeId: null, closeTab: (id) => closed.push(id) });
    assert.equal(win.visible, !mac);
    assert.equal(win.destroyed, false, 'Ctrl-W must not exit Windows/Linux from the projects page');
    assert.deepEqual(closed, ['project']);
  });
}

for (const phase of ['Studio starting', 'Studio startup failed']) {
  test(`explicit Quit closes macOS window while ${phase}`, () => {
    const win = new Window();
    let quitting = false, agentsClosed = 0;
    keepWindowOnClose(win, { mac: true, isQuitting: () => quitting, save: () => {} });
    quitAfterStudio({ preventDefault() { assert.fail('without Studio, Quit must proceed'); } }, {
      quitting, markQuitting: () => { quitting = true; }, studio: null,
      closeAgents: () => agentsClosed++, quit: () => assert.fail('no second Quit needed'),
    });
    win.close();
    assert.equal(quitting, true);
    assert.equal(win.destroyed, true);
    assert.equal(agentsClosed, 1);
  });
}

for (const fail of [false, true]) {
  test(`Quit waits for Studio then re-enters without another shutdown, failure=${fail}`, async () => {
    const win = new Window();
    let quitting = false, stopped = 0, resolve, reject;
    const done = new Promise((yes, no) => { resolve = yes; reject = no; });
    const studio = { quit: () => { stopped++; return done; } };
    keepWindowOnClose(win, { mac: true, isQuitting: () => quitting, save: () => {} });
    let prevented = false;
    const options = () => ({
      quitting, markQuitting: () => { quitting = true; }, studio, closeAgents: () => {},
      quit: () => {
        quitAfterStudio({ preventDefault() { assert.fail('second Quit must proceed'); } }, options());
        win.close();
      },
    });
    quitAfterStudio({ preventDefault() { prevented = true; } }, options());
    assert.equal(prevented, true);
    assert.equal(quitting, true);
    assert.equal(win.destroyed, false);
    if (fail) reject(new Error('Studio already stopped')); else resolve();
    await done.catch(() => {});
    assert.equal(win.destroyed, true);
    assert.equal(stopped, 1);
  });
}

test('Windows × asks before the notification area while not said for good: kept running, quit, or left as it was', async () => {
  const run = async (choice) => {
    const win = new Window();
    let asked = 0, quit = 0, tray = 0, answer;
    keepWindowOnClose(win, {
      mac: false, isQuitting: () => false, save: () => {}, toTray: () => true, onTray: () => tray++, quit: () => quit++,
      chooseOnClose: () => { asked++; return new Promise((resolve) => { answer = resolve; }); },
    });
    win.close();
    win.close();
    assert.equal(asked, 1, 'asked once while the question is open');
    assert.equal(win.visible, true, 'nothing happens before the answer');
    answer(choice);
    await new Promise((resolve) => setTimeout(resolve, 0));
    return { visible: win.visible, destroyed: win.destroyed, quit, tray };
  };
  assert.deepEqual(await run('tray'), { visible: false, destroyed: false, quit: 0, tray: 1 });
  assert.deepEqual(await run('quit'), { visible: true, destroyed: false, quit: 1, tray: 0 });
  assert.deepEqual(await run('stay'), { visible: true, destroyed: false, quit: 0, tray: 0 });
  /* said for good: straight to the notification area */
  const win = new Window();
  let tray = 0;
  keepWindowOnClose(win, { mac: false, isQuitting: () => false, save: () => {}, toTray: () => true, onTray: () => tray++, chooseOnClose: () => null });
  win.close();
  assert.deepEqual([win.visible, tray], [false, 1]);
});
