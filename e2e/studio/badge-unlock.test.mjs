/** Release each asset separately so a slow model cannot hide behind a fast local connection. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { bundleFestival } from './festival-shell.mjs';

const shell = `
  import '../library/badges/unlock.css';
  import {openUnlock} from '../library/badges/unlock.js';
  window.reads = [];
  window.pending = {};
  window.seen = [];
  const art = (file, signal) => new Promise((resolve, reject) => {
    window.reads.push(file);
    window.pending[file] = {
      signal, reject,
      release(size) {
        const canvas = new OffscreenCanvas(size, size);
        canvas.getContext('2d').fillRect(0, 0, size, size);
        return canvas.convertToBlob().then(resolve);
      },
    };
    signal.addEventListener('abort', () => reject(signal.reason), {once:true});
  });
  window.show = (...ids) => {
    const items = ids.map(id => ({
      badge:{ id, earnedAt:'2026-12-30T00:00:00Z', unrevealed:true },
      card:{ id, grade:id === 'mystery' ? 6 : 2, en:['Badge ' + id, 'A keepsake.'] },
    }));
    openUnlock({ items, art, onReveal(id) {
      const image = document.querySelector('.ou-object img:not([hidden])');
      window.seen.push([id, image?.naturalWidth, document.querySelector('.ou-title').innerText]);
    }});
  };
`;

async function setup(t, reducedMotion) {
  const browser = await chromium.launch({ headless:true });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline:true, reducedMotion });
  page.setDefaultTimeout(3000);
  await page.addScriptTag({ content:await bundleFestival(shell) });
  return page;
}

test('the front earns a receipt before the back or mesh arrives, and replay reuses it', async t => {
  const page = await setup(t, 'reduce');
  const width = () => page.locator('.ou-object img:visible').evaluate(img => img.naturalWidth);
  await page.evaluate(() => window.show('one'));
  await page.evaluate(() => window.pending['one.webp'].release(128));
  await page.waitForFunction(() => window.seen.length);
  assert.deepEqual(await page.evaluate(() => window.seen), [['one', 128, 'Badge one']]);
  assert.equal(await page.locator('.ou-status').isVisible(), false);
  await page.evaluate(() => window.pending['one-back.webp'].release(96));
  await page.locator('.ou-object').click();
  assert.equal(await width(), 96);
  await page.locator('.ou-again').click();
  await page.locator('.ou-actions:not([inert])').waitFor();
  assert.equal(await width(), 128);
  assert.equal(await page.evaluate(() => window.seen.length), 1);
  assert.deepEqual(await page.evaluate(() => window.reads.sort()), ['one-back.webp', 'one.glb', 'one.webp']);
  assert.equal(await page.evaluate(() => window.pending['one.glb'].signal.aborted), false);
  await page.locator('.ou-close').click();
  assert.equal(await page.evaluate(() => window.pending['one.glb'].signal.aborted), true);
});

test('a failed front and a surprise closed before reveal both stay unread', async t => {
  const page = await setup(t, 'no-preference');
  await page.evaluate(() => window.show('missing', 'mystery'));
  await page.evaluate(() => window.pending['missing.webp'].reject(new Error('Offline')));
  await page.locator('.ou-retry').waitFor();
  assert.equal(await page.evaluate(() => window.pending['missing.glb'].signal.aborted), true);
  await page.locator('.ou-next').click();
  await page.locator('.ou-seal').waitFor();
  const dialog = page.getByRole('dialog');
  assert.doesNotMatch(await dialog.innerText(), /mystery/);
  assert.doesNotMatch(await dialog.getAttribute('aria-label'), /mystery/);
  await page.locator('.ou-close').click();
  assert.equal(await page.evaluate(() => window.pending['mystery.webp'].signal.aborted), true);
  assert.deepEqual(await page.evaluate(() => window.seen), []);
});

test('a batch looks two portraits ahead without revealing them, reusing ready and pending requests', async t => {
  const page = await setup(t, 'reduce');
  const fronts = () => page.evaluate(() => window.reads.filter(file => /^[a-z]+\.webp$/.test(file)).sort());
  const next = page.locator('.ou-next');
  await page.evaluate(() => window.show('one', 'mystery', 'three', 'four'));
  await page.evaluate(() => window.pending['one.webp'].release(100));
  await page.waitForFunction(() => window.seen.length && window.pending['mystery.webp'] && window.pending['three.webp']);
  await page.evaluate(() => window.pending['mystery.webp'].release(120));
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.deepEqual(await fronts(), ['mystery.webp', 'one.webp', 'three.webp']);
  const dialog = page.getByRole('dialog');
  assert.doesNotMatch(await dialog.innerText(), /mystery/);
  assert.doesNotMatch(await dialog.getAttribute('aria-label'), /mystery/);
  assert.equal(await dialog.locator('img:visible').evaluate(img => img.naturalWidth), 100);
  assert.deepEqual(await page.evaluate(() => window.seen), [['one', 100, 'Badge one']]);

  await next.click();
  await page.waitForFunction(() => window.seen.length === 2 && window.pending['four.webp']);
  await next.click();
  await page.evaluate(() => window.pending['three.webp'].release(140));
  await page.waitForFunction(() => window.seen.length === 3);
  assert.deepEqual(await fronts(), ['four.webp', 'mystery.webp', 'one.webp', 'three.webp']);
  assert.deepEqual(await page.evaluate(() => window.seen.slice(1)), [
    ['mystery', 120, 'Badge mystery'], ['three', 140, 'Badge three'],
  ]);
  assert.equal(await page.evaluate(() => window.pending['four.webp'].signal.aborted), false);
  await page.locator('.ou-close').click();
  assert.equal(await page.evaluate(() => window.pending['four.webp'].signal.aborted), true);
});

test('a failed read ahead gets one fresh attempt when the owner reaches that badge', async t => {
  const page = await setup(t, 'reduce');
  await page.evaluate(() => window.show('one', 'two'));
  await page.evaluate(() => {
    window.pending['one.webp'].release(100);
    window.pending['two.webp'].reject(new Error('Offline'));
  });
  await page.waitForFunction(() => window.seen.length === 1);
  await page.locator('.ou-next').click();
  await page.waitForFunction(() => window.reads.filter(file => file === 'two.webp').length === 2);
  await page.evaluate(() => window.pending['two.webp'].release(120));
  await page.waitForFunction(() => window.seen.length === 2);
  assert.deepEqual(await page.evaluate(() => window.seen[1]), ['two', 120, 'Badge two']);
});
