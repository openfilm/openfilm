import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';
import { showWorkbench } from 'openfilm/testing/show-workbench';

async function withBoard(nodes, run, setup) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-canvas-warm-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Board');
    await mkdir(join(root, '.openfilm'), { recursive: true });
    await setup?.(root);
    await writeFile(join(root, 'page.html'), '<body style="background:#234"><script>window.film={duration:3,frame(){}}</script>');
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [{ clips: [{ id: 'page', src: 'page.html', time: [0, 3] }] }] }));
    const board = JSON.stringify({ nodes, edges: [] });
    const file = join(root, '.openfilm', 'canvas.json');
    await writeFile(file, board);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    const page = await context.newPage();
    /* the CI's Mac runner, on its three cores, can take past 8 s after a load to hold the top bar still for a press */
    page.setDefaultTimeout(20_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await run({ page, url: `${studio.origin}/projects/${project.id}?key=${studio.key}`, path: `/api/plugins/canvas/projects/${project.id}/boards/main`, file, board });
    } catch (error) {
      console.error(await page.evaluate(() => ({
        ready: document.querySelector('[data-studio-canvas]')?.getAttribute('data-canvas-ready'),
        mode: document.querySelector('[data-work-mode]')?.getAttribute('data-work-mode'),
        loading: document.querySelector('[data-canvas-loading]')?.textContent,
      })), errors);
      throw error;
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test('an open video node picks up a service sign-in without reloading the canvas', { timeout: 120_000 }, async () => {
  await withBoard([{ id: 'video', x: 0, y: 0, make: 'video', prompt: 'A camera moves toward the sea.' }], async ({ page, url }) => {
    let status = 'disconnected';
    /* a model OpenFilm's credits run, named by its maker and its id there (Studio's catalog) */
    const model = 'volcengine/seedance-fast';
    const name = 'Seedance 2.0 Fast';
    await page.context().route((requestUrl) => requestUrl.pathname.startsWith('/api/providers'), async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/providers/openfilm/sign-in' && route.request().method() === 'POST') status = 'waiting';
      const connected = status === 'connected';
      await route.fulfill({ json: {
        providers: [{ id: 'openfilm', name: 'OpenFilm', verbs: ['video'], models: { video: [{ id: model, name }] },
          source: connected ? 'file' : null, signIn: true, account: null, keysUrl: '', pricingUrl: '', env: '', envKey: false, last4: null }],
        catalog: { video: [{ key: model, name, maker: 'volcengine', recommended: true, ways: [{ via: 'openfilm', model, pays: 'credits', ready: connected }] }] },
        defaults: { video: { key: model, via: connected ? 'openfilm' : null, model, chosen: false } },
        use: { video: connected ? 'openfilm' : null }, model: { video: connected ? model : null }, custom: [],
        signingIn: { provider: status === 'waiting' ? 'openfilm' : null, error: null, errorFor: null }, librarySearch: null,
      } });
    });
    const openNode = async (tab) => {
      await tab.goto(url);
      await tab.locator('[data-work-mode]').waitFor();
      await showWorkbench(tab, 'canvas');
      await tab.locator('[data-studio-canvas][data-canvas-ready="1"]').waitFor();
      await tab.getByTestId('rf__node-video').click();
      await tab.getByRole('button', { name: 'Connect a service', exact: true }).waitFor();
    };
    await openNode(page);
    const other = await page.context().newPage();
    other.setDefaultTimeout(20_000);
    try {
      await openNode(other);
      await page.getByRole('button', { name: 'Connect a service', exact: true }).click();
      /* the model menu lists it under OpenFilm, not connected yet: choosing it opens Settings › Services on OpenFilm's card */
      const line = page.locator(`[data-model="openfilm|${model}"]`);
      assert.match(await line.textContent(), /Seedance 2\.0 Fast/);
      await line.click();
      const settings = page.getByRole('dialog', { name: 'Services', exact: true });
      const provider = page.getByRole('dialog', { name: 'OpenFilm', exact: true });
      await provider.getByRole('button', { name: 'Connect', exact: true }).click();
      await provider.getByText('Finish signing in in your browser…').waitFor();
      await provider.getByRole('button', { name: 'Done', exact: true }).click();
      await settings.getByRole('button', { name: 'Done', exact: true }).click();
      status = 'connected';
      // The modal is gone before the external browser finishes. Both canvases are already open.
      for (const tab of [page, other]) {
        await tab.getByRole('button', { name: /^Seedance 2\.0 Fast/ }).waitFor();
        assert.equal(await tab.locator('[data-model-tag="video"] [data-model-brand="bytedance"]').count(), 1);
        assert.equal(await tab.getByRole('button', { name: 'Connect a service', exact: true }).count(), 0);
        assert.equal(await tab.getByPlaceholder(/^Describe how the camera moves/).inputValue(), 'A camera moves toward the sea.');
      }
    } finally {
      await other.close();
    }
  });
});

/** A signed-in account and one other service that could be connected. */
function signedInVideo(status) {
  const pending = status === 'loading' || status === 'unavailable';
  const model = 'test/test-video', name = 'Test video';
  const ready = status === 'ready';
  return {
    providers: [
      { id: 'openfilm', name: 'OpenFilm', source: 'file', signIn: true, account: 'test@example.test', keysUrl: '',
        ...(pending ? { verbs: [], models: {}, modelsStatus: status } : { verbs: ['video'], models: { video: [{ id: model, name }] } }) },
      { id: 'google', name: 'Google', source: null, verbs: ['video'], models: { video: [{ id: 'other', name: 'Other video' }] } },
    ],
    catalog: { video: [
      ...(pending ? [] : [{ key: model, name, maker: 'test', ways: [{ via: 'openfilm', model, pays: 'credits', ready: true }] }]),
      { key: 'google/other', name: 'Other video', maker: 'google', ways: [{ via: 'google', model: 'other', pays: 'key', ready: false }] },
    ] },
    defaults: { video: status === 'off' ? { off: true } : pending ? null : { key: model, via: 'openfilm', model, chosen: true } },
    use: { video: ready ? 'openfilm' : null }, model: { video: ready ? model : null }, custom: [],
    signingIn: { provider: null, error: null, errorFor: null }, librarySearch: null,
  };
}

test('a signed-in canvas shows a missing catalog and recovers without reconnecting or leaving the board', { timeout: 120_000 }, async () => {
  await withBoard([{ id: 'video', x: 0, y: 0, make: 'video', prompt: 'A sailboat.' }], async ({ page, url }) => {
    let status = 'loading';
    await page.context().route('**/api/providers', (route) => route.fulfill({ json: signedInVideo(status) }));
    await page.goto(url);
    await page.locator('[data-work-mode]').waitFor();
    await showWorkbench(page, 'canvas');
    await page.getByTestId('rf__node-video').click();
    const make = page.getByRole('button', { name: 'Make', exact: true });
    await page.getByRole('button', { name: 'Loading models…' }).waitFor();
    assert.equal(await make.isDisabled(), true);
    status = 'unavailable';
    await page.getByRole('button', { name: 'Models unavailable', exact: true }).click();
    await page.locator('[data-connect="google"]').waitFor();
    await page.getByRole('button', { name: 'OpenFilm · Models unavailable' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Connect a service', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Models unavailable', exact: true }).click();
    status = 'ready';
    await page.getByRole('button', { name: 'Test video', exact: true }).waitFor();
    assert.equal(await make.isEnabled(), true);
    assert.equal(await page.getByPlaceholder(/^Describe how the camera moves/).inputValue(), 'A sailboat.');
  });
});

test('the OpenFilm card retries its catalog from Canvas without asking for a new sign-in', { timeout: 120_000 }, async () => {
  await withBoard([{ id: 'video', x: 0, y: 0, make: 'video', prompt: 'A sailboat.' }], async ({ page, url }) => {
    let status = 'unavailable';
    const posts = [];
    await page.route('**/api/providers**', (route) => {
      const request = route.request();
      if (request.method() === 'POST') {
        const path = new URL(request.url()).pathname;
        posts.push(path);
        if (path === '/api/providers/openfilm/refresh') status = 'ready';
      }
      return route.fulfill({ json: signedInVideo(status) });
    });
    await page.goto(url);
    await page.locator('[data-work-mode]').waitFor();
    await showWorkbench(page, 'canvas');
    await page.getByTestId('rf__node-video').click();
    await page.getByRole('button', { name: 'Models unavailable', exact: true }).click();
    await page.getByRole('button', { name: 'OpenFilm · Models unavailable' }).click();
    const card = page.getByRole('dialog', { name: 'OpenFilm', exact: true });
    await card.getByText(/Connected · test@example.test/).waitFor();
    assert.equal(await card.getByText('—', { exact: true }).count(), 0);
    await card.getByRole('button', { name: 'Retry', exact: true }).click();
    await card.getByText('Test video', { exact: true }).waitFor();
    assert.deepEqual(posts, ['/api/providers/openfilm/refresh']);
    await card.getByRole('button', { name: 'Done', exact: true }).click();
    await page.getByRole('dialog', { name: 'Services', exact: true }).getByRole('button', { name: 'Done', exact: true }).click();
    await page.getByRole('button', { name: 'Test video', exact: true }).waitFor();
  });
});

test('a disabled kind opens Services to choose a default and cannot run with a remembered node model', { timeout: 120_000 }, async () => {
  await withBoard([{ id: 'video', x: 0, y: 0, make: 'video', via: 'openfilm', model: 'test/test-video', prompt: 'A sailboat.' }], async ({ page, url }) => {
    const requests = [];
    let status = 'off';
    await page.context().route('**/api/providers', (route) => route.fulfill({ json: signedInVideo(status) }));
    await page.context().route('**/api/get', (route) => { requests.push('make'); return route.abort(); });
    await page.context().route('**/api/providers/use', (route) => {
      requests.push(route.request().postDataJSON());
      status = 'ready';
      return route.fulfill({ json: signedInVideo(status) });
    });
    await page.goto(url);
    await page.locator('[data-work-mode]').waitFor();
    await showWorkbench(page, 'canvas');
    await page.getByTestId('rf__node-video').click();
    const off = page.getByRole('button', { name: 'Off · Choose a default model' });
    await off.waitFor();
    const make = page.getByRole('button', { name: 'Make', exact: true });
    assert.equal(await make.isDisabled(), true);
    await page.getByPlaceholder(/^Describe how the camera moves/).press('Control+Enter');
    await off.click();
    const settings = page.getByRole('dialog', { name: 'Services', exact: true });
    await settings.locator('[data-model-tag="video"]').click();
    assert.deepEqual(requests, []);
    await page.locator('[data-model="openfilm|test/test-video"]').click();
    await settings.locator('[data-model-tag="video"]').getByText('Test video').waitFor();
    await settings.getByRole('button', { name: 'Done', exact: true }).click();
    await page.getByRole('button', { name: 'Test video', exact: true }).waitFor();
    assert.equal(await make.isEnabled(), true);
    assert.deepEqual(requests, [{ verb: 'video', key: 'test/test-video', via: 'openfilm' }]);
  });
});

test('new videos keep the ratio picked while the canvas stays open, including their generation requests', { timeout: 120_000 }, async () => {
  await withBoard([{ id: 'video', x: 0, y: 0, make: 'video', prompt: 'A camera moves toward the sea.' }], async ({ page, url, file }) => {
    const requests = [];
    await page.context().route('**/api/providers', (route) => route.fulfill({ json: {
      providers: [{ id: 'openfilm', name: 'OpenFilm', verbs: ['video'], source: 'file',
        models: { video: [{ id: 'test/test-video', name: 'Test video', spec: { ratios: ['16:9', '9:16', '1:1'], frames: false, refs: 0 } }] } }],
      catalog: { video: [{ key: 'test/test-video', name: 'Test video', maker: 'test', recommended: true,
        ways: [{ via: 'openfilm', model: 'test/test-video', pays: 'credits', ready: true, spec: { ratios: ['16:9', '9:16', '1:1'], frames: false, refs: 0 } }] }] },
      defaults: { video: { key: 'test/test-video', via: 'openfilm', model: 'test/test-video', chosen: true } },
      use: { video: 'openfilm' }, model: { video: 'test/test-video' }, custom: [],
      signingIn: { provider: null, error: null, errorFor: null }, librarySearch: null,
    } }));
    await page.context().route('**/api/get', async (route) => {
      requests.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: true, text: JSON.stringify({ src: 'assets/test-video.mp4' }) } });
    });
    await page.goto(url);
    await page.locator('[data-work-mode="cut"]').waitFor();
    await showWorkbench(page, 'canvas');
    await page.locator('[data-studio-canvas][data-canvas-ready="1"]').waitFor();
    await page.getByTestId('rf__node-video').click();
    const spec = (ratio) => page.getByRole('button', { name: new RegExp(`^${ratio} ·`) });
    const pickRatio = async (from, to) => {
      await spec(from).click();
      await page.getByRole('button', { name: to, exact: true }).click();
      await spec(to).click();
    };
    const make = async (ratio) => {
      await spec(ratio).waitFor();
      const response = page.waitForResponse('**/api/get');
      await page.getByRole('button', { name: 'Make', exact: true }).click();
      await response;
      await page.getByRole('button', { name: 'Make', exact: true }).waitFor();
      assert.equal(requests.at(-1).args['aspect-ratio'], ratio);
    };
    const addVideo = async () => {
      /* the toolbar at the board's foot adds a node of each kind with one click */
      await page.getByRole('button', { name: 'Video', exact: true }).click();
      const selected = page.locator('.react-flow__node-make.selected');
      await selected.waitFor();
      await page.getByPlaceholder(/^Describe how the camera moves/).fill('Another shot of the sea.');
      return selected.getAttribute('data-id');
    };
    await pickRatio('16:9', '9:16');
    await make('9:16');
    await make('9:16');
    const second = await addVideo();
    await make('9:16');
    await pickRatio('9:16', '1:1');
    const kept = page.waitForResponse((response) => {
      const request = response.request();
      if (!response.ok() || request.method() !== 'PUT' || !new URL(request.url()).pathname.endsWith('/boards/main')) return false;
      const videos = request.postDataJSON().nodes.filter((n) => n.make === 'video');
      return videos.length === 3 && videos.find((n) => n.id === 'video')?.opts?.ratio === '9:16'
        && videos.filter((n) => n.opts?.ratio === '1:1').length === 2;
    });
    const third = await addVideo();
    await make('1:1');
    await kept;
    const doc = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(doc.nodes.find((n) => n.id === 'video').opts.ratio, '9:16', 'later picks leave earlier videos unchanged');
    assert.equal(doc.nodes.find((n) => n.id === second).opts.ratio, '1:1');
    assert.equal(doc.nodes.find((n) => n.id === third).opts.ratio, '1:1');
    assert.deepEqual(requests.map((r) => r.args['aspect-ratio']), ['9:16', '9:16', '9:16', '1:1']);
  });
});

test('the edit warms a fitted hidden canvas without writing it; the first switch reuses that board', { timeout: 120_000 }, async () => {
  /* Overlap forces the display layout to change, so warming cannot silently save that change. */
  const nodes = ['One', 'Two'].map((text, i) => ({ id: `n${i}`, x: 0, y: 0, w: 350, h: 200, text }));
  await withBoard(nodes, async ({ page, url, path, file, board }) => {
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.workspace.page.v1', JSON.stringify({ assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 380, libraryHeight: 280, chatWidth: 420 }));
    });
    const requests = [];
    page.on('request', (r) => { if (new URL(r.url()).pathname === path) requests.push(r.method()); });
    await page.goto(url);
    await page.locator('[data-work-mode="cut"]').waitFor({ state: 'visible' });
    await page.locator('.react-flow__node').first().waitFor({ state: 'attached' });
    await page.waitForFunction(() => document.querySelector('[data-studio-canvas]')?.dataset.canvasReady === '1');
    await page.waitForTimeout(800); // past the normal autosave delay
    assert.deepEqual(requests, ['GET'], 'only reads the current board, with no warm-up writes');
    assert.equal(await readFile(file, 'utf8'), board);
    assert.equal(await page.locator('[data-work-mode="cut"]').count(), 1, 'still on the edit');
    assert.equal(await page.locator('.react-flow__node').evaluateAll((list) => list.some((el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))), false);
    const viewport = page.locator('[data-studio-canvas] .react-flow__viewport');
    const fitted = await viewport.getAttribute('style');
    const frame = page.locator('[data-viewer-picture] iframe').first();
    await frame.waitFor({ state: 'visible' });
    const size = await frame.evaluate((el) => el.getBoundingClientRect().width);
    await page.evaluate(() => {
      window.__editTimeline = document.querySelector('[data-workspace-timeline]');
      window.__editFrame = document.querySelector('[data-viewer-picture] iframe');
    });
    await showWorkbench(page, 'canvas');
    assert.equal(await frame.evaluate((el) => el.getBoundingClientRect().width), size, 'the hidden editor keeps its own size');
    await page.waitForTimeout(800);
    assert.equal(await page.evaluate(() => window.__editTimeline === document.querySelector('[data-workspace-timeline]')
      && window.__editFrame === document.querySelector('[data-viewer-picture] iframe')), true, 'timeline and preview stay mounted');
    assert.equal(await page.locator('[data-canvas-loading]').count(), 0, 'the first switch is already prepared');
    assert.equal(await page.locator('.react-flow__node').count(), 2);
    assert.equal(await viewport.getAttribute('style'), fitted, 'no first-open refit');
    await showWorkbench(page, 'cut');
    await showWorkbench(page, 'canvas');
    assert.equal(await viewport.getAttribute('style'), fitted, 'switching back also preserves the view');
    await page.waitForTimeout(800); // opening or changing layouts must stay clean past the autosave window too
    assert.equal(await readFile(file, 'utf8'), board);
    assert.deepEqual(requests, ['GET'], 'no second load on switching');
  });
});

test('switching to Chat pauses the kept canvas, including late playback and the trim dialog', {
  timeout: 90_000, skip: spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0,
}, async () => {
  const nodes = [{ id: 'sound', x: 0, y: 0, path: 'assets/tone.wav' }, { id: 'clip', x: 540, y: 0, path: 'assets/clip.webm' }];
  await withBoard(nodes, async ({ page, url }) => {
    await page.addInitScript(() => {
      if (window.top !== window) return;
      const state = { projectId: location.pathname.split('/')[2], current: 'c1', sessions: [] };
      localStorage.setItem('openfilm.mode', 'studio');
      localStorage.setItem(`openfilm.workbench:${state.projectId}:c1`, 'canvas');
      window.openfilmHost = { version: 1, conversations: {
        get: () => state, subscribe: () => () => {}, list: async () => state, open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {},
      } };
    });
    await page.goto(url);
    const canvas = page.locator('[data-studio-canvas][data-canvas-ready="1"]');
    const mode = async (next) => {
      await page.evaluate(value => {
        localStorage.setItem('openfilm.mode', value);
        window.dispatchEvent(new StorageEvent('storage', { key: 'openfilm.mode', newValue: value }));
      }, next);
      await (next === 'chat' ? page.locator('[data-screening-controls]') : canvas).waitFor();
    };
    await canvas.waitFor();
    await canvas.locator('[data-sound-card] button').click();
    const clip = page.getByTestId('rf__node-clip');
    await clip.click();
    await clip.getByRole('button', { name: 'View full screen' }).click();
    const playing = '[data-sound-card] audio, [data-studio-canvas] video[controls]';
    await page.waitForFunction(selector => {
      const media = [...document.querySelectorAll(selector)];
      return media.length === 2 && media.every(el => !el.paused && el.currentTime > 0);
    }, playing);
    await mode('chat');
    assert.deepEqual(await page.locator(playing).evaluateAll(all => all.map(el => el.paused)), [true, true]);
    await canvas.locator('audio').evaluate(el => { void el.play().catch(() => {}); });
    await page.waitForFunction(() => document.querySelector('[data-sound-card] audio').paused);
    await mode('studio');
    await page.keyboard.press('Escape');
    await clip.getByRole('button', { name: 'Trim', exact: true }).click();
    const trim = page.getByRole('dialog', { name: 'Trim' });
    await trim.locator('video').click();
    await page.waitForFunction(() => document.querySelector('[role="dialog"] video')?.currentTime > 0);
    await mode('chat');
    await trim.waitFor({ state: 'hidden' });
    await mode('studio');
    assert.equal(await trim.locator('video').evaluate(el => el.paused && el.currentTime > 0), true);
  }, async root => {
    const assets = join(root, 'assets');
    await mkdir(assets, { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=160x90:r=10:d=30', '-c:v', 'libvpx', join(assets, 'clip.webm')]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono:d=30', join(assets, 'tone.wav')]);
  });
});

test('opening before warm-up shows a canvas loading surface until an empty board is ready', { timeout: 120_000 }, async () => {
  await withBoard([], async ({ page, url, path }) => {
    /* Do not run optional idle work: exercise the immediate first click, on a slow connection. */
    await page.addInitScript(() => {
      window.requestIdleCallback = () => 1;
      window.cancelIdleCallback = () => {};
    });
    let release;
    const hold = new Promise((done) => { release = done; });
    await page.route(`**${path}`, async (route) => { await hold; await route.continue(); });
    try {
      await page.goto(url);
      // Test the first click while the board request is held, independently of frame scheduling on the runner.
      await page.locator('[data-work-mode="cut"]').waitFor();
      await showWorkbench(page, 'canvas', { dispatch: true });
      const loading = page.locator('[data-canvas-loading]');
      await loading.waitFor({ state: 'visible' });
      assert.equal(await loading.getAttribute('aria-busy'), 'true');
      assert.notEqual(await loading.evaluate((el) => getComputedStyle(el).backgroundImage), 'none');
      release();
      await page.waitForFunction(() => document.querySelector('[data-studio-canvas]')?.dataset.canvasReady === '1');
      await loading.waitFor({ state: 'detached' });
      assert.equal(await page.locator('[data-work-mode="canvas"]').count(), 1);
    } finally { release(); }
  });
});

test('a failed optional canvas preload leaves the edit usable', { timeout: 120_000 }, async () => {
  await withBoard([], async ({ page, url }) => {
    /* the canvas's code is its workbench's module (built as workbench-canvas), loaded as it is warmed */
    const warming = page.waitForRequest((request) => /\/assets\/workbench-canvas-[^/]+\.js$/.test(new URL(request.url()).pathname));
    await page.route('**/assets/workbench-canvas-*.js', (route) => route.abort());
    await page.goto(url);
    await page.locator('[data-work-mode="cut"]').waitFor({ state: 'visible' });
    await warming;
    await page.waitForTimeout(1800); // also cover the old delayed preload's unhandled rejection
    assert.equal(await page.locator('[data-work-mode="cut"]').isVisible(), true);
    assert.equal(await page.locator('[data-studio-canvas]').count(), 0);
  });
});
