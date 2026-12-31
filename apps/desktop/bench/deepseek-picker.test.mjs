import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import shellConfig from '../shell/vite.config.ts';

test('DeepSeek labels track the selected model and confirmed festival state in both languages', { timeout: 60_000 }, async t => {
  const server = await createServer({
    ...shellConfig, configFile: false, envFile: false, root: fileURLToPath(new URL('..', import.meta.url)),
    define: { 'import.meta.env.VITE_OPENFILM_FESTIVAL_2027': '"1"', 'import.meta.env.VITE_OPENFILM_FESTIVAL_PREVIEW': '"0"' },
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'error',
    plugins: [...shellConfig.plugins, {
      name: 'deepseek-picker',
      configureServer(app) {
        app.middlewares.use('/deepseek-picker', (_req, res, next) => {
          res.setHeader('content-type', 'text/html');
          void app.transformIndexHtml('/deepseek-picker', '<!doctype html><html data-theme="dark"><body><div id="root"></div><script type="module" src="/bench/deepseek-picker.tsx"></script></body></html>')
            .then(html => res.end(html), next);
        });
      },
    }],
  });
  t.after(() => server.close());
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  for (const locale of ['zh-CN', 'en']) {
    const page = await browser.newPage({ viewport: { width: 880, height: 640 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(6000);
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.addInitScript(() => {
      const startsAt = Date.parse('2026-12-30T00:00:00+08:00');
      window.statusFixture = { enabled: true, startsAt, now: startsAt + 60000, freeChat: true };
      window.openfilmHost = { festivalStatus: async () => window.statusFixture };
    });
    await page.goto(origin + '/deepseek-picker?' + locale);
    const label = locale === 'en' ? 'Free' : '畅享创作';
    const button = page.locator('[data-home-agent]');
    const tag = button.getByText(label, { exact: true });
    await tag.waitFor();
    for (const width of [352, 880]) {
      await page.setViewportSize({ width, height: 640 });
      assert.ok(await button.evaluate(el => {
        const name = el.querySelector('.of-chat-offer-model');
        const arrow = el.querySelector('svg:last-child');
        return name.clientWidth >= 56 && name.scrollWidth <= name.clientWidth
          && name.clientHeight <= el.clientHeight && arrow.clientWidth >= 12 && el.scrollWidth <= el.clientWidth;
      }), 'name and selector stay visible at ' + width + 'px');
    }
    for (const id of ['home', 'editor', 'writing', 'media']) {
      assert.equal(await page.locator('[data-picker=' + id + '] .of-chat-offer').count(), id === 'media' ? 0 : 1);
    }
    /* beside a film the chat can be narrow: the name stays whole on its one line, the effort gives way first, then the mark */
    const line = page.locator('[data-picker=editor] [data-model-line]');
    const shown = async width => {
      await page.locator('[data-picker=editor]').evaluate((el, w) => { el.style.cssText = `display:flex;width:${w}px`; }, width);
      return line.evaluate(el => {
        const room = el.getBoundingClientRect(), inside = one => one.getBoundingClientRect().bottom <= room.bottom + 1;
        const [name, mark, effort] = el.children, words = name.lastElementChild;
        return { tall: room.height, whole: words.scrollWidth <= words.clientWidth && words.clientHeight <= 18, mark: inside(mark), effort: inside(effort),
          held: el.closest('button').getBoundingClientRect().width <= el.closest('[data-picker]').getBoundingClientRect().width };
      });
    };
    assert.deepEqual(await shown(400), { tall: 18, whole: true, mark: true, effort: true, held: true });
    assert.deepEqual(await shown(locale === 'en' ? 215 : 238), { tall: 18, whole: true, mark: true, effort: false, held: true });
    assert.deepEqual(await shown(175), { tall: 18, whole: true, mark: false, effort: false, held: true });
    assert.deepEqual(await shown(120), { tall: 18, whole: false, mark: false, effort: false, held: true });
    await button.click();
    await page.locator('[data-agent-option=model]').hover();
    const other = page.getByRole('button', { name: 'Other model' });
    await other.waitFor();
    /* the mark says it all: nothing opens over the menu */
    await other.locator('..').getByText('DeepSeek V4.1 Flash', { exact: true }).hover();
    await page.waitForTimeout(700);
    assert.equal(await page.getByRole('tooltip').count(), 0);
    assert.equal(await other.locator('.of-chat-offer').count(), 0);
    assert.equal(await other.locator('..').getByText(label, { exact: true }).count(), 1);
    await other.click();
    await tag.waitFor({ state: 'hidden' });
    await other.locator('..').getByText('DeepSeek V4.1 Flash', { exact: true }).click();
    await tag.waitFor();
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      window.statusFixture.freeChat = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await tag.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.of-chat-offer').count(), 0);
    await page.close();
  }
});
