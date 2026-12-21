import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import shellConfig from '../shell/vite.config.ts';

async function withSettings(run) {
  const server = await createServer({
    ...shellConfig, configFile: false, root: fileURLToPath(new URL('..', import.meta.url)),
    server: { host: '127.0.0.1', port: 0 }, logLevel: 'error',
    plugins: [...shellConfig.plugins, {
      name: 'agent-sign-in-ui-fixture',
      configureServer(app) {
        app.middlewares.use('/agent-sign-in-ui', (_req, res, next) => {
          res.setHeader('content-type', 'text/html');
          void app.transformIndexHtml('/agent-sign-in-ui', '<!doctype html><html><body><div id="root"></div><script type="module" src="/bench/agent-sign-in.tsx"></script></body></html>')
            .then((html) => res.end(html), next);
        });
      },
    }],
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ headless: true });
    await run(browser, `http://127.0.0.1:${server.httpServer.address().port}/agent-sign-in-ui`);
  } finally {
    await browser?.close();
    await server.close();
  }
}

test('Settings allows cancelling sign-in and restores the login button on terminal-close updates', { timeout: 60_000 }, async () => {
  await withSettings(async (browser, url) => {
    for (const locale of ['en', 'zh-CN']) {
      const page = await browser.newPage({ viewport: { width: 960, height: 440 } });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript((locale) => {
        localStorage.setItem('openfilm.language', locale);
        let agents = [{ id: 'qwen', name: 'Qwen Code', shown: true, status: 'waiting' }];
        const listeners = new Set();
        const calls = { cancel: 0, connect: 0, disconnect: 0 };
        const publish = (status) => {
          agents = [{ ...agents[0], status }];
          for (const listener of listeners) listener(agents);
        };
        window.openfilmHost = { version: 1, agents: {
          list: async () => agents,
          connect: async () => { calls.connect++; publish('waiting'); return { ok: true }; },
          cancelSignIn: async () => { calls.cancel++; publish('sign-in'); return { ok: true }; },
          disconnect: async () => { calls.disconnect++; publish('off'); },
          setShown: async () => {},
          onChange: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
        } };
        window.agentSignInUiFixture = { closed: () => publish('sign-in'), calls };
      }, locale);
      await page.goto(url);
      const cancel = page.getByRole('button', { name: locale === 'en' ? 'Cancel' : '取消', exact: true });
      const login = page.getByRole('button', { name: locale === 'en' ? 'Connect' : '连接', exact: true });
      await cancel.click();
      await login.waitFor();
      assert.equal(await login.isEnabled(), true);
      assert.deepEqual(await page.evaluate(() => window.agentSignInUiFixture.calls), { cancel: 1, connect: 0, disconnect: 0 });
      await login.click();
      await cancel.waitFor();
      await page.evaluate(() => window.agentSignInUiFixture.closed());
      await login.waitFor();
      assert.equal(await login.isEnabled(), true, 'terminal-close state updates restore an enabled login button');
      assert.equal(await cancel.count(), 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
  });
});

test('Settings refreshes a ready Codex account and ignores a previous account’s late usage response', { timeout: 60_000 }, async () => {
  await withSettings(async (browser, url) => {
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      let revision = 0;
      const listeners = new Set();
      const list = () => [{ id: 'codex', name: 'Codex', shown: true, status: 'ready', configurationRevision: revision,
        account: revision === 3 ? { method: 'chatgpt', email: 'dana@example.test' }
          : { method: revision < 3 ? 'chatgpt' : 'api-key' } }];
      const reconnect = async () => {
        revision++;
        for (const listener of listeners) listener(list());
        return list();
      };
      window.openfilmHost = { version: 1, agents: {
        list: async () => list(),
        onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        refresh: reconnect,
        connect: reconnect,
        usage: async (_id, fresh) => {
          // The last response deliberately belongs to a different user than the one in the roster.
          const index = fresh ? Math.min(revision, 2) : 0;
          const email = ['alice', 'bob', 'carol'][index] + '@example.test';
          const result = { account: { email }, windows: [{ kind: 'five_hour', usedPercent: [11, 88, 33][index] }] };
          if (window.holdUsage) await new Promise((resolve) => { window.releaseUsage = resolve; });
          return result;
        },
      } };
    });
    await page.goto(url);
    const meter = (used) => page.locator(`[role="progressbar"][aria-valuenow="${used}"]`);
    const refresh = page.getByRole('button', { name: 'Refresh connections' });
    await meter(11).waitFor();
    await page.getByText('a•••e@example.test').waitFor();
    assert.doesNotMatch(await page.content(), /alice@example\.test/);
    await page.evaluate(() => {
      window.holdUsage = true;
      window.dispatchEvent(new Event('focus'));
      window.holdUsage = false;
    });
    await refresh.click();
    await meter(88).waitFor();
    await page.evaluate(() => {
      window.releaseUsage();
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    assert.equal(await meter(88).count(), 1);
    assert.equal(await page.getByText('b•••@example.test').count(), 1);
    await page.getByRole('button', { name: 'Switch account' }).click();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await meter(33).waitFor();
    await page.getByText('c•••l@example.test').waitFor();
    await refresh.click();
    await page.getByText('d•••a@example.test').waitFor();
    await page.getByText('Reading what is left of the plan…').waitFor({ state: 'hidden' });
    assert.equal(await page.getByRole('progressbar').count(), 0, 'never pair Dana with Carol’s usage');
    await refresh.click();
    await page.getByText('API key', { exact: true }).waitFor();
    assert.equal(await page.getByRole('progressbar').count(), 0);
    assert.doesNotMatch(await page.locator('body').innerText(), /@example\.test/);
  });
});
