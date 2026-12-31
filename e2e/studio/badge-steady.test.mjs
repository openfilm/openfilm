/** Opening a badge, and going from one to the next, frame by frame: nothing is empty and nothing jumps. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { bundleFestival } from './festival-shell.mjs';

const shell = `
  import '../library/badges/gallery.css';
  import {mountCollection} from '../library/badges/gallery.js';
  const ids = Array.from({length:30}, (_, i) => 'b' + i);
  const wait = ms => new Promise(done => setTimeout(done, ms));
  // The small picture is quick, the large one late, and there is no mesh.
  window.media = async file => {
    if (file.endsWith('.glb')) throw new Error('No mesh here');
    const size = file.includes('-sm') ? 168 : 768;
    await wait(size === 168 ? 20 : 350);
    const canvas = new OffscreenCanvas(size, size), at = canvas.getContext('2d');
    at.fillStyle = '#c93';
    at.arc(size / 2, size / 2, size * .47, 0, 7);
    at.fill();
    return canvas.convertToBlob();
  };
  window.data = {
    pinned:ids.slice(0, 12), hiddenRemaining:0,
    badges:ids.map((id, i) => ({id, earnedAt:new Date(Date.UTC(2026, 11, 1) - i * 1000).toISOString()})),
    // Captions of one, two and three lines.
    cards:ids.map((id, i) => ({id, grade:i % 5 + 1, source:0, zh:['徽章' + i, '说明文字。'.repeat(1 + i % 3 * 5)], en:['Badge ' + i, 'Words. '.repeat(1 + i % 3 * 8)]})),
  };
  document.body.style.cssText = 'margin:0;height:900px';
  mountCollection(document.body.appendChild(document.createElement('main')), {
    locale:'zh-CN', owner:true, read:async () => window.data, media:(...args) => window.media(...args),
  });
  // Each frame from the press on, until ms have passed.
  window.watch = async (press, ms) => {
    const box = (dialog, name) => {
      const at = dialog.querySelector(name)?.getBoundingClientRect();
      return at && [at.left, at.top, at.width, at.height];
    };
    const rows = [], from = performance.now();
    document.querySelector(press).click();
    while (performance.now() - from < ms) {
      await new Promise(requestAnimationFrame);
      const dialog = document.querySelector('.of-dialog[open]');
      if (!dialog) continue;
      const {left, top, width, height} = dialog.getBoundingClientRect();
      const art = dialog.querySelector('.of-object .of-art');
      rows.push({frame:[left, top, width, height], medal:box(dialog, '.of-object'), name:box(dialog, '.of-name'), picture:art?.naturalWidth ?? 0, reel:dialog.querySelector('.of-reel')?.scrollLeft});
    }
    return rows;
  };
`;
const next = '.of-rail > .of-round:last-child', before = '.of-rail > .of-round:first-child';
const spread = (rows, key) => Math.max(...rows[0][key].map((_, i) => Math.max(...rows.map(row => row[key][i])) - Math.min(...rows.map(row => row[key][i]))));

test('a badge is in its place with its picture from the first frame, and the next one takes that place', async t => {
  const browser = await chromium.launch({ headless:true });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline:true, viewport:{ width:1280, height:860 } });
  await page.addScriptTag({ content:await bundleFestival(shell) });
  await page.waitForFunction(() => [...document.querySelectorAll('.of-pin img')].filter(img => img.naturalWidth).length >= 12);
  const watch = (press, ms = 550) => page.evaluate(([press, ms]) => window.watch(press, ms), [press, ms]);

  const opened = await watch('.of-pin');
  assert.ok(opened.length > 5);
  assert.ok(opened.every(row => row.picture > 0), 'never an empty stage');
  assert.equal(opened.at(-1).picture, 768, 'the large picture takes over');
  assert.ok(spread(opened, 'medal') <= 6, 'only the short arrival of the whole window: ' + spread(opened, 'medal'));
  const still = opened.at(-1);

  for (const press of [next, next, next, before]) {
    const rows = await watch(press, 450);
    assert.ok(rows.every(row => row.picture > 0), 'never an empty stage');
    for (const key of ['frame', 'medal', 'name']) assert.ok(spread(rows, key) < 1, key + ' stays: ' + spread(rows, key));
    assert.ok(rows.every(row => row.medal.every((n, i) => Math.abs(n - still.medal[i]) < 1)), 'where the one before was');
    assert.ok(rows.every(row => Math.abs(row.reel - rows[0].reel) < 1), 'the row below does not move for one in sight');
  }

  // From the list of all to one piece: what is inside is in its place while the frame changes its size.
  await page.locator('.of-close').click();
  await watch('.of-link', 400);
  const from = await watch('.of-open', 500);
  assert.ok(from.every(row => row.picture > 0));
  for (const key of ['medal', 'name']) assert.ok(spread(from, key) < 1, key + ' stays: ' + spread(from, key));
  assert.ok(from.length > 5 && from.slice(1).every((row, i) => row.frame[2] >= from[i].frame[2] - 1), 'the frame only grows');
});
