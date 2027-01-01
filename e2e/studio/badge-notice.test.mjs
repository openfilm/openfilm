/** The title bar holds a new badge until the person opens or dismisses the notice. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { bundleFestival } from './festival-shell.mjs';

const shell = `
  import {createRoot} from 'react-dom/client';
  import {KeepsakeNotice, KeepsakeSlot} from '../KeepsakeNotice';
  window.owner = 'one';
  window.inbox = {badges:[], cards:[]};
  window.asked = [];
  window.open = url => { window.asked.push('opened ' + url); };
  window.fetch = async (path, init) => {
    window.asked.push(path + ' ' + init.headers['x-openfilm-account']);
    if (init.method === 'PUT') {
      window.receipt = JSON.parse(init.body);
      return Response.json({ok:true});
    }
    if (path === '/api/community/badges/inbox') return Response.json(window.inbox);
    if (window.art) return new Response(await window.art(path));
    throw new Error('No artwork here');
  };
  document.body.style.margin = 0;
  createRoot(document.body.appendChild(document.createElement('main'))).render(<>
    <div data-bar="" style={{display:'flex',gap:20,height:40,alignItems:'center'}}>
      <span style={{flex:1}} /><KeepsakeSlot /><button data-end="">Share</button>
    </div>
    <div data-project="" hidden><KeepsakeSlot at="editor" /></div>
    <input />
    <KeepsakeNotice />
  </>);
`;
const stubs = {
  '@/lib/community-live': 'export const onCommunityChange = tell => { window.tell = tell; return () => {}; };',
  '@/lib/providers': 'export const useOpenFilmAccount = () => {};',
};

test('an unclicked notice stays across title bars, input and time until explicitly closed', async t => {
  const browser = await chromium.launch({ headless:true });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline:true, reducedMotion:'reduce' });
  await page.clock.install();
  await page.addScriptTag({ content:await bundleFestival(shell, stubs) });
  await page.waitForFunction(() => window.asked.length > 0 && document.querySelector('.of-inbox-root'));
  assert.deepEqual(await page.evaluate(() => window.asked), ['/api/community/badges/inbox one']);
  const buttons = () => page.locator('.of-inbox-root button:visible').count();
  assert.equal(await buttons(), 0);
  // The bar is as it would be without the slot: one gap between the space and its last button, none more.
  const space = () => page.evaluate(() => document.querySelector('[data-end]').getBoundingClientRect().left - document.querySelector('[data-bar] > span').getBoundingClientRect().right);
  assert.equal(await space(), 20);

  await page.evaluate(() => {
    window.inbox = {
      badges:[{id:'cut1', earnedAt:'2026-12-30T08:00:00Z', unrevealed:true}],
      cards:[{id:'cut1', grade:1, source:0, en:['First cut','A first cut.'], zh:['第一剪','第一次剪辑。']}],
    };
    window.tell({change:'badges'});
  });
  const notice = page.locator('.of-inbox-note');
  await notice.waitFor({ state:'visible', timeout:15000 });
  assert.match(await notice.innerText(), /First cut/);
  assert.ok(await space() > 60, 'the notice has a place of its own');
  await page.clock.fastForward(8000);
  assert.ok(await notice.isVisible(), 'no timeout');
  await page.locator('[data-end]').click();
  await page.locator('input').fill('Editing a title');
  await page.keyboard.press('Escape');
  assert.ok(await notice.isVisible(), 'other controls do not dismiss the notice');
  await page.evaluate(() => {
    window.inbox.badges.push({id:'cut2', earnedAt:'2026-12-30T07:00:00Z', unrevealed:true});
    window.inbox.cards.push({id:'cut2', grade:1, en:['Second cut','Another cut.']});
    window.tell({change:'badges'});
  });
  await notice.getByText(/2 new/).waitFor({ timeout:3000 });
  assert.match(await notice.innerText(), /First cut/, 'a second receipt updates the visible batch while typing');
  await page.evaluate(() => {
    document.querySelector('[data-bar]').style.display = 'none';
    document.querySelector('[data-project]').hidden = false;
  });
  await page.locator('[data-project] .of-inbox-note').waitFor({ timeout:2000 });
  await page.evaluate(() => {
    document.querySelector('[data-project]').hidden = true;
    document.querySelector('[data-bar]').style.display = 'flex';
  });
  await page.locator('[data-bar] .of-inbox-hide').click();
  await page.clock.fastForward(2000);
  assert.equal(await buttons(), 0);
  assert.equal(await space(), 20);
  assert.equal(await page.evaluate(() => window.receipt), undefined, 'closing does not reveal the badge');
  assert.ok(!(await page.evaluate(() => window.asked)).some(one => one.startsWith('opened')), 'no page of the website is opened');
});

test('another project restores the pending notice even with a focused composer and shares its dismissal', async t => {
  const browser = await chromium.launch({ headless:true });
  t.after(() => browser.close());
  const context = await browser.newContext({ reducedMotion:'reduce' });
  await context.route('https://studio.test/**', route => route.fulfill({ contentType:'text/html', body:'<!doctype html><body></body>' }));
  const content = await bundleFestival(shell, stubs);
  const project = async name => {
    const page = await context.newPage();
    await page.goto('https://studio.test/' + name);
    await page.addScriptTag({ content });
    await page.waitForFunction(() => window.asked.length);
    if (name === 'second') await page.locator('input').focus();
    await page.evaluate(() => {
      window.inbox = {
        badges:[{id:'cut1', earnedAt:'2026-12-30T08:00:00Z', unrevealed:true}],
        cards:[{id:'cut1', grade:1, en:['First cut','A first cut.']}],
      };
      window.tell({change:'badges'});
    });
    await page.locator('.of-inbox-note').waitFor({ timeout:5000 });
    return page;
  };
  const first = await project('first');
  const second = await project('second');
  assert.ok(await first.locator('.of-inbox-note').isVisible());
  assert.ok(await second.locator('input').evaluate(el => el === document.activeElement));
  await second.locator('.of-inbox-hide').click();
  await first.locator('.of-inbox-note').waitFor({state:'hidden', timeout:2000});
  assert.equal(await first.evaluate(() => window.receipt), undefined);
  assert.equal(await second.evaluate(() => window.receipt), undefined);
});

test('the notice lends its thumbnail to the reveal, but only the full portrait can mark it seen', async t => {
  const browser = await chromium.launch({ headless:true });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline:true, reducedMotion:'reduce' });
  await page.addScriptTag({ content:await bundleFestival(shell, stubs) });
  await page.waitForFunction(() => window.asked.length);
  await page.evaluate(() => {
    const image = size => {
      const art = new OffscreenCanvas(size, size);
      art.getContext('2d').fillRect(0, 0, size, size);
      return art.convertToBlob();
    };
    window.art = file => {
      if (file.endsWith('blue-sm.webp')) return image(96);
      if (file.endsWith('blue.webp')) return new Promise(done => { window.finish = () => done(image(768)); });
      throw Error('No reverse or model');
    };
    window.inbox = {
      badges:[{id:'blue', earnedAt:'2026-12-30T08:00:00Z', unrevealed:true}],
      cards:[{id:'blue', grade:2, en:['Blue sky','An open sky.']}],
    };
    window.tell({change:'badges'});
  });
  await page.locator('.of-inbox-mini').waitFor();
  await page.evaluate(() => window.tell({change:'badges'}));
  await page.waitForFunction(() => window.asked.filter(path => path.includes('/inbox')).length === 3);
  const artwork = () => page.evaluate(() => window.asked.filter(path => path.includes('/art/')));
  assert.deepEqual(await artwork(), ['/api/community/badges/art/blue-sm.webp one']);
  await page.locator('.of-inbox-open').click();
  assert.equal(await page.locator('.of-inbox-note').isVisible(), false);
  const front = page.locator('.ou-object img:visible');
  assert.equal(await front.evaluate(img => img.naturalWidth), 96);
  // The title is painted on the animation frame after the thumbnail has loaded.
  assert.equal(await page.locator('.ou-title:not(:empty)').innerText(), 'Blue sky');
  assert.equal(await page.evaluate(() => window.receipt), undefined);
  await page.evaluate(() => window.finish());
  await page.waitForFunction(() => window.receipt);
  assert.deepEqual(await page.evaluate(() => window.receipt), {ids:['blue']});
  assert.equal(await front.evaluate(img => img.naturalWidth), 768);
  assert.equal(await page.locator('.ou-next').isVisible(), false, 'refreshing did not duplicate the badge');
  assert.equal((await artwork()).length, 4);
});
