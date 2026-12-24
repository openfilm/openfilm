// Run once per revision or pass the previous plugins/browser/ui.js as a local file.
// This renders the real workbench in Chromium without opening any external website.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { serialize } from 'node:v8';
import { launch } from '../../../plugins/film/lib/host.mjs';
import { browserUpdates } from '../src/browser-updates.mjs';

// An open start page, downloads in progress and changing background titles.
// Count V8-serialized payloads for one mounted window. This is a byte estimate,
// not network traffic or a measurement of Electron's transport overhead.
function trace() {
  const icon = (n) => {
    const dots = Array.from({ length: 24 }, (_, i) =>
      `<circle cx="${i * 7 % 48}" cy="${(i * 9 + n) % 48}" r="6" fill="hsl(${n * i} 55% 60%)"/>`).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48">${dots}</svg>`;
    return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
  };
  let state = {
    projectId: 'bench', active: '0', downloads: [],
    tabs: Array.from({ length: 12 }, (_, i) => ({
      id: String(i), title: 'Page ' + i, icon: i ? icon(i) : null,
      address: i ? { state: 'secure', host: 'example.org', text: 'https://example.org/' + i } : { state: 'none', text: '', host: '' },
    })),
    bookmarks: Array.from({ length: 36 }, (_, i) => ({ url: 'https://example.org/mark/' + i, title: 'Mark ' + i, icon: icon(20 + i) })),
  };
  const changes = [], snapshots = [];
  const view = { mainFrame: {}, send: (_channel, message) => changes.push(message) };
  const feed = browserUpdates(() => state);
  feed.watch('bench', view, 'changes');
  const initial = changes.shift();
  for (let n = 1; n <= 60; n++) {
    state = n % 3 === 0
      ? { ...state, tabs: state.tabs.map((tab, i) => i === 1 + n % 11 ? { ...tab, title: 'Update ' + n } : tab) }
      : { ...state, downloads: [{ id: 'd', name: 'movie.mov', received: n, total: 60, state: 'progressing' }] };
    snapshots.push(state);
    feed.tell('bench', [view]);
  }
  const bytes = (items) => items.reduce((sum, item) => sum + serialize(item).byteLength, 0);
  assert.equal(changes.length, snapshots.length);
  assert.ok(bytes(changes) < bytes(snapshots) / 10);
  console.log('60 updates, excluding initial snapshot', { fullBytes: bytes(snapshots), incrementalBytes: bytes(changes) });
  return { initial, changes, snapshots };
}

const { initial, changes, snapshots } = trace();
const browser = await launch();
try {
  for (const file of [...process.argv.slice(2), new URL('../../../plugins/browser/ui.js', import.meta.url)]) {
    const page = await browser.newPage();
    const stats = await page.evaluate(async (source) => {
      const { default: Browser } = await import(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
      const tabs = Array.from({ length: 12 }, (_, i) => ({ id: String(i), title: 'Tab ' + i,
        address: { state: 'secure', host: 'example.org', text: 'https://example.org/' + i }, canOpenWith: true }));
      const state = { active: '0', tabs, downloads: [] };
      const places = [];
      let receive;
      globalThis.openfilmNative = { browser: { state: async () => state, onState: (fn) => { receive = fn; return () => {}; },
        onFocusAddress: () => () => {}, place: (bounds) => places.push(bounds), openWith() {} } };
      customElements.define('of-browser', Browser);
      const view = document.createElement('of-browser');
      view.style.cssText = 'display:block;width:1000px;height:700px';
      let scans = 0;
      const covered = view.covered.bind(view);
      view.covered = (r) => { scans++; return covered(r); };
      document.body.appendChild(view);
      const wait = (ms) => new Promise((done) => setTimeout(done, ms));
      await wait(220);
      const start = scans;
      await wait(2000);
      const idle = scans - start;
      const root = view.shadowRoot;
      const tab = root.querySelector('.tab');
      const button = tab.querySelector('button');
      button.focus();
      const timing = [];
      const draw = view.draw.bind(view);
      let paints = 0, spent = 0;
      view.draw = (...args) => { const t = performance.now(); draw(...args); paints++; spent += performance.now() - t; };
      for (let round = 0; round < 7; round++) {
        spent = 0;
        const t = performance.now();
        for (let received = 1; received <= 100; received++) {
          receive({ ...state, downloads: [{ name: 'clip.mp4', state: 'progressing', received, total: 100 }] });
        }
        const sync = performance.now() - t, synchronousDrawing = spent;
        await new Promise(requestAnimationFrame);
        timing.push(sync + spent - synchronousDrawing);
      }
      const kept = root.querySelector('.tab') === tab && root.activeElement === button;
      const updated = root.querySelector('.downloads').textContent.includes('100%');
      const draws = paints;
      receive({ ...state, tabs: tabs.map((tab, i) => i === 3 ? { ...tab, title: 'Changed' } : tab) });
      await new Promise(requestAnimationFrame);
      const titleKept = root.activeElement === button && root.querySelectorAll('.title')[3].textContent === 'Changed';
      receive(state);
      receive({ ...state, active: '1' });
      await new Promise(requestAnimationFrame);
      const switched = root.querySelector('[aria-selected="true"]').dataset.tab === '1';
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      dialog.style.cssText = 'position:fixed;left:45px;top:150px;width:100px;height:90px;background:white;z-index:50';
      document.body.appendChild(dialog);
      await wait(160);
      const hidden = places.at(-1) === null;
      dialog.remove();
      await wait(160);
      const restored = Boolean(places.at(-1)?.width);
      view.remove();
      const detached = scans;
      await wait(550);
      return { idle, draws, updated, titleKept, updateMedianMs: timing.sort((a, b) => a - b)[3], kept, switched, hidden, restored, stopped: scans === detached };
    }, readFileSync(file, 'utf8'));
    console.log(typeof file === 'string' ? 'reference' : 'current', JSON.stringify(stats));
    for (const check of ['updated', 'switched', 'hidden', 'restored', 'stopped']) assert.ok(stats[check], check);
    if (typeof file !== 'string') { assert.ok(stats.kept && stats.titleKept); assert.equal(stats.draws, 7); }
    const work = await page.evaluate(async ({ initial, messages, expected, incremental }) => {
      let receive;
      const subscribe = (fn) => { receive = fn; return () => {}; };
      globalThis.openfilmNative = { browser: { onState: subscribe, onUpdates: subscribe, state: async () => initial,
        onFocusAddress: () => () => {}, place() {} } };
      const view = document.createElement('of-browser');
      view.style.cssText = 'display:block;width:1000px;height:700px';
      document.body.appendChild(view);
      receive(initial);
      const frame = () => new Promise(requestAnimationFrame);
      await frame();
      await frame();
      const paint = view.draw.bind(view), tabs = view.drawTabs?.bind(view);
      let spent = 0, tabPasses = 0;
      view.draw = (...args) => { const start = performance.now(); paint(...args); spent += performance.now() - start; };
      if (tabs) view.drawTabs = (...args) => { tabPasses++; tabs(...args); };
      const times = [];
      for (const message of messages) {
        const start = performance.now();
        receive(message);
        spent += performance.now() - start;
        await frame();
        times.push(spent);
        spent = 0;
      }
      const matched = ['tabs', 'bookmarks', 'downloads'].every((key) => JSON.stringify(view.shown[key]) === JSON.stringify(expected[key]));
      const tiles = view.shadowRoot.querySelectorAll('.mark').length;
      const result = { tabPasses, matched, tiles, updateMs: times.reduce((a, b) => a + b, 0), medianMs: times.sort((a, b) => a - b)[29] };
      if (incremental) {
        // Several messages can arrive before the animation frame. A tab switch
        // must consume the pending title/icon/download changes synchronously.
        const delta = { projectId: 'bench', partial: true, active: '0' };
        receive({ ...delta, tabs: [{ id: '1', title: 'Pending' }, '0'] });
        receive({ ...delta, downloads: [], bookmarks: [initial.bookmarks[2].url] });
        receive({ ...delta, active: '1' });
        await frame();
        result.merged = view.tab.title === 'Pending' && view.tab.icon === initial.tabs[1].icon
          && view.shown.bookmarks[0].icon === initial.bookmarks[2].icon && view.shown.downloads.length === 0
          && view.shadowRoot.querySelector('[aria-selected="true"] .title').textContent === 'Pending';
      }
      view.remove();
      return result;
    }, { initial, messages: typeof file === 'string' ? snapshots : changes, expected: snapshots.at(-1), incremental: typeof file !== 'string' });
    console.log(typeof file === 'string' ? 'reference multi-tab' : 'current multi-tab', JSON.stringify(work));
    assert.ok(work.matched);
    assert.equal(work.tiles, 36);
    if (typeof file !== 'string') { assert.equal(work.tabPasses, 20); assert.ok(work.merged); }
    await page.close();
  }
} finally {
  await browser.close();
}
