// Run once per revision or pass the previous plugins/browser/ui.js as a local file.
// This renders the real workbench in Chromium without opening any external website.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch } from '../../../plugins/film/lib/host.mjs';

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
      view.draw = () => { const t = performance.now(); draw(); paints++; spent += performance.now() - t; };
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
    await page.close();
  }
} finally {
  await browser.close();
}
