/** The home banner uses the actual status clock, links, labels and container queries. */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { bundleFestival } from './festival-shell.mjs';

const start = Date.parse('2026-12-31T23:59:00+08:00');
const end = Date.parse('2027-01-11T00:00:00+08:00');
const live = { enabled:true, startsAt:start - 3600000, freeChat:true, sale:true };
let browser, script;
before(async () => {
  script = await bundleFestival(`
    import { createRoot } from 'react-dom/client';
    import { FestivalBanner } from './FestivalPerks';
    import { useFestival } from './campaign';
    function Home() {
      const state = useFestival();
      return <><FestivalBanner dressed={{tone:'dark'}}/><output>{[state.visible, state.freeChat, state.sale].join(' ')}</output></>;
    }
    const root = createRoot(document.querySelector('main'));
    window.view = page => root.render(page === 'home' ? <Home/> : <div data-page={page}>{page}</div>);
    window.view('home');
  `, {
    '@/i18n': 'export const useLanguage=()=>window.lang;',
    '@/lib/host': 'export const studioHost={festivalStatus:async()=>{ window.checks++; return window.statusReply; }};',
    '@/lib/plugins-window': 'export const openPlugins=args=>window.links.push(args.line),closePlugins=()=>{};',
    '../Tooltip': 'export const Tooltip=({children})=>children;',
    './GuestCatalog': 'export default ()=>null;',
    './WishBox': 'export const WishBox=()=>null;',
  });
  browser = await chromium.launch();
});
after(async () => browser?.close());

async function home(t, lang = 'zh-CN') {
  const page = await browser.newPage({offline:true, viewport:{width:1760, height:300}});
  t.after(() => page.close());
  page.setDefaultTimeout(3000);
  await page.clock.setFixedTime(start);
  await page.setContent('<style>body{margin:0;background:#10191e}button{border:0;background:none;font-family:system-ui}output{display:none}</style><main></main>');
  await page.evaluate(lang => { window.owner = 'fixture'; window.lang = lang; window.links = []; window.checks = 0; }, lang);
  await page.addScriptTag({content:script});
  async function update(now, flags = live) {
    await page.clock.setFixedTime(now);
    await page.evaluate(async reply => {
      window.statusReply = reply;
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, flags && { ...flags, now });
  }
  const state = () => page.locator('output').textContent();
  const button = name => page.getByRole('button', { name });
  return {page, update, state, button, nav:page.getByRole('navigation')};
}

test('a missed startup check retries promptly and focus rechecks the actual offer flags', async t => {
  const {page, button, state} = await home(t);
  await button(/DeepSeek.*待确认/).waitFor();
  assert.equal(await state(), 'false false false');
  assert.ok(await button(/DeepSeek.*待确认/).isDisabled());
  assert.ok(await button(/折扣.*待确认/).isDisabled());
  await page.evaluate(value => { window.statusReply = value; }, {...live, now:start});
  await button('全部活动').waitFor({timeout:5000});
  assert.equal(await page.evaluate(() => window.checks), 2);
  await page.evaluate(() => {
    window.statusReply.sale = false;
    window.dispatchEvent(new Event('focus'));
  });
  assert.ok(await button(/折扣.*暂不可用/).isDisabled());
  assert.ok(await button(/DeepSeek/).isEnabled());
});

test('the two offers and their destinations survive midnight and end at the Beijing cutoff', async t => {
  const {page, button, update, nav} = await home(t);
  await update(start, null);
  assert.ok(await button('重试').isEnabled());
  await update(start);
  await button(/DeepSeek/).click();
  await button(/月付 88 折/).click();
  await button('收起横幅').click();
  await update(start + 1000);
  assert.equal(await nav.count(), 0);
  await update(start + 60000);
  await button(/DeepSeek/).click();
  await update(end - 1000);
  await button(/月付 88 折/).click();
  assert.deepEqual(await page.evaluate(() => window.links), ['activity:ny27-free','activity:ny27-sale','activity:ny27-free','activity:ny27-sale']);
  await update(end);
  assert.equal(await nav.count(), 0);
});

test('first contact can be retried manually, but a shutdown or an out-of-season clock stays hidden', async t => {
  const {page, update, button, state, nav} = await home(t);
  await update(Date.parse('2026-12-29T23:59:59+08:00'), null);
  assert.equal(await nav.count(), 0);
  await update(end, null);
  assert.equal(await nav.count(), 0);
  await update(start, null);
  assert.match(await nav.innerText(), /连接失败/);
  await page.evaluate(value => { window.statusReply = value; }, {...live, now:start});
  await button('重试').click();
  await button('全部活动').waitFor();
  assert.equal(await state(), 'true true true');
  assert.deepEqual(await page.evaluate(() => window.links), []);
  await update(start, {...live,enabled:false});
  await update(start, null);
  assert.equal(await nav.count(), 0);
});

test('a stale banner keeps both labels without restoring eligibility or reopening the catalog', async t => {
  const {page, update, button, nav, state} = await home(t);
  await update(start);
  await update(start + 60000, null);
  await update(start + 7*60000, null);
  assert.equal(await state(), 'true false false');
  assert.ok(await button(/DeepSeek.*待确认/).isDisabled());
  assert.ok(await button(/折.*待确认/).isDisabled());
  await update(start + 32*60000, null);
  assert.equal(await state(), 'false false false');
  assert.equal(await nav.count(), 1);
  assert.ok(await button(/DeepSeek.*待确认/).isDisabled());
  assert.ok(await button(/折.*待确认/).isDisabled());
  assert.equal(await button('全部活动').count(), 0);
  await update(start + 33*60000);
  assert.equal(await state(), 'true true true');
  assert.ok(await button(/DeepSeek/).isEnabled());
  assert.ok(await button(/月付/).isEnabled());
  await update(start + 34*60000, {...live, freeChat:false});
  assert.ok(await button(/DeepSeek.*暂不可用/).isDisabled());
  assert.ok(await button(/月付/).isEnabled());
  await update(start + 35*60000, {...live, sale:false});
  assert.ok(await button(/DeepSeek/).isEnabled());
  assert.ok(await button(/折扣.*暂不可用/).isDisabled());
  await update(start + 36*60000, {...live, enabled:false});
  assert.equal(await nav.count(), 0);
  await update(start + 37*60000, null);
  assert.equal(await nav.count(), 0);
  await update(end - 60*60000);
  await update(end - 50*60000, null);
  await update(end - 1000, null);
  assert.equal(await nav.count(), 1);
  await update(end, null);
  assert.equal(await nav.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.links), []);
});

test('the first failed check after sleep cannot renew a stale entitlement', async t => {
  const {update, button, state} = await home(t);
  await update(start);
  await update(start + 31*60000, null);
  assert.equal(await state(), 'false false false');
  assert.ok(await button(/DeepSeek.*待确认/).isDisabled());
  assert.ok(await button(/折扣.*待确认/).isDisabled());
});

for (const lang of ['zh-CN', 'en']) test('the home banner keeps both offers inside the available width in ' + lang, async t => {
  const {page, update, nav, button} = await home(t, lang);
  for (const flags of [null, live]) {
    await update(start + 60000, flags);
    for (const width of [1760, 1240, 1200, 1135, 1060, 935, 880, 815, 750, 730, 700, 650, 640, 600, 540, 500]) {
      await page.setViewportSize({width,height:300});
      const layout = await nav.evaluate(el => {
        const box = el.getBoundingClientRect(), bar = el.parentElement.getBoundingClientRect();
        return { fits:box.left >= bar.left - 1 && box.right <= bar.right + 1, width:box.width, available:bar.width };
      });
      assert.ok(layout.fits, JSON.stringify(layout));
      assert.ok(await button(/DeepSeek/).isVisible(), 'DeepSeek at ' + width);
      assert.ok(await button(/88 折|12% off|折扣待确认|discounts unconfirmed/).isVisible(), 'subscription at ' + width);
      if (!flags) assert.ok(await button(/重试|Retry/).isVisible(), 'retry at ' + width);
    }
  }
});

test('dismissing the banner persists across navigation, windows, and reloads within a phase, and reappears on the next phase', async t => {
  const context = await browser.newContext({ offline: true, viewport: { width: 1760, height: 300 } });
  t.after(() => context.close());

  async function openOriginHome(now) {
    const page = await context.newPage();
    t.after(() => page.close());
    page.setDefaultTimeout(3000);
    await page.clock.setFixedTime(now);
    await page.route('https://festival-banner.test/**', route => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><style>body{margin:0;background:#10191e}button{border:0;background:none;font-family:system-ui}output{display:none}</style><main></main>',
    }));
    await page.goto('https://festival-banner.test/');
    await page.evaluate(reply => {
      window.owner = 'fixture';
      window.lang = 'zh-CN';
      window.links = [];
      window.checks = 0;
      window.statusReply = reply;
    }, { ...live, now });
    await page.addScriptTag({ content: script });
    return {
      page,
      nav: page.getByRole('navigation'),
      button: name => page.getByRole('button', { name }),
      state: () => page.locator('output').textContent(),
      async update(nextNow) {
        await page.clock.setFixedTime(nextNow);
        await page.evaluate(async reply => {
          window.statusReply = reply;
          document.dispatchEvent(new Event('visibilitychange'));
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }, { ...live, now: nextNow });
      },
    };
  }

  const first = await openOriginHome(start);
  const second = await openOriginHome(start);
  await first.button('收起横幅').waitFor();
  await second.button('收起横幅').waitFor();

  // Dismissing in one window hides the banner in the other window via the storage event.
  await first.button('收起横幅').click();
  await first.nav.waitFor({ state: 'detached' });
  await second.nav.waitFor({ state: 'detached' });

  // Navigating away unmounts Home/FestivalBanner; returning in the same phase keeps it hidden.
  await first.page.evaluate(() => window.view('projects'));
  await first.page.locator('[data-page="projects"]').waitFor();
  await first.page.evaluate(() => window.view('home'));
  await first.page.waitForFunction(() => document.querySelector('output')?.textContent === 'true true true');
  assert.equal(await first.nav.count(), 0);

  // A fresh page in the same phase also keeps the banner hidden.
  const reopenedEarly = await openOriginHome(start + 1000);
  await reopenedEarly.page.waitForFunction(() => document.querySelector('output')?.textContent === 'true true true');
  assert.equal(await reopenedEarly.nav.count(), 0);
  assert.equal(await reopenedEarly.page.evaluate(() => localStorage.getItem('ny27.banner.dismissed')), 'early');

  // Crossing Beijing midnight into the open phase shows the banner again once.
  const openAt = start + 60000;
  await first.update(openAt);
  await first.button('收起横幅').waitFor();
  await first.button('收起横幅').click();
  await first.nav.waitFor({ state: 'detached' });

  await first.page.evaluate(() => window.view('projects'));
  await first.page.locator('[data-page="projects"]').waitFor();
  await first.page.evaluate(() => window.view('home'));
  await first.page.waitForFunction(() => document.querySelector('output')?.textContent === 'true true true');
  assert.equal(await first.nav.count(), 0);

  const reopenedOpen = await openOriginHome(openAt + 1000);
  await reopenedOpen.page.waitForFunction(() => document.querySelector('output')?.textContent === 'true true true');
  assert.equal(await reopenedOpen.nav.count(), 0);
  assert.equal(await reopenedOpen.page.evaluate(() => localStorage.getItem('ny27.banner.dismissed')), 'open');
});
