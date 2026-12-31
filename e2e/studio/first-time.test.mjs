/* First launch in the desktop window. Browser fixtures cover the agent handshake without starting an
   agent or signing in, the workspace choice, and saved guides from earlier versions. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { FIRST_SIZE } from '../../apps/desktop/src/first-window.mjs';
import { AGENT_DEFINITIONS, AGENT_IDS } from '../../apps/desktop/src/agent-definitions.mjs';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { writePrefs } from '../../packages/openfilm/studio/server/prefs.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';
import { signedInDesktop } from './community-account.mjs';

const skip = spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'no ffmpeg';
const DIRS = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE'];
const PATIENCE = Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000;

async function until(is, what) {
  const end = Date.now() + PATIENCE;
  do {
    if (await Promise.resolve(is()).catch(() => false)) return;
    await new Promise((done) => setTimeout(done, 60));
  } while (Date.now() < end);
  assert.fail(`not so: ${what}`);
}

/** A project with nothing in it, open in the app: for the first time, or by someone who used it before (`used`). */
async function withApp({
  used = false, signedIn = false, titlebar = { inset: 72 }, home = false, festival = false,
  guide = null, agents = true, modes = true, seenVersion = null, locale = 'en-US', guideSeen,
}, run) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-first-time-'));
  const at = (...path) => join(scratch, ...path);
  const kept = new Map(DIRS.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of DIRS) process.env[`OPENFILM_${name}`] = at(name.toLowerCase());
  let studio, browser;
  try {
    if (seenVersion) writePrefs({ seenVersion });
    const root = at('library/First film');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360', '-frames:v', '1', '-update', '1', join(root, 'assets/one.jpg')]);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--ignore-connections-limit=127.0.0.1'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale, reducedMotion: 'reduce' });
    page.setDefaultTimeout(PATIENCE);
    /* Pin the season so the home animations don't depend on the day the test runs. */
    await page.clock.setSystemTime(new Date('2026-11-12T12:00:00'));
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(({ used, titlebar, festival, guide, agents, modes, guideSeen, roster }) => {
      if (window.top !== window) return;
      Object.defineProperty(navigator, 'platform', { get: () => titlebar.insetRight ? 'Win32' : 'MacIntel' });
      if (!sessionStorage.getItem('begun')) {
        sessionStorage.setItem('begun', '1');
        localStorage.setItem('openfilm.project-sidebar.docked', '1');
        if (used) localStorage.setItem('openfilm.plugins', '{}');
        if (guide) localStorage.setItem('openfilm.first-time', JSON.stringify(guide));
      }
      const none = { current: null, sessions: [] };
      const heard = new Set();
      window.agents = roster;
      window.agentIs = (id, status) => { window.agents = window.agents.map((one) => (one.id === id ? { ...one, status } : one)); for (const fn of heard) fn(window.agents); };
      window.worksWith = [];
      window.agentReads = 0;
      window.signIns = [];
      window.sizes = [];
      window.saw = [];
      window.festivalStatus = { enabled: festival, now: Date.parse('2027-01-03T08:30Z'), startsAt: Date.parse('2026-12-29T16:00Z'), freeChat: true, sale: true };
      window.openfilmHost = {
        version: 1, name: 'Test', titlebar,
        festivalStatus: async () => window.festivalStatus,
        composer: (given) => { window.testDraft = given.draft; return given.children ?? null; },
        manyConnections: true, ask: () => {}, folders: { pick: async () => null, pathOf: () => '' },
        firstTime: {
          pick: (id) => window.worksWith.push(id),
          ...(guideSeen !== undefined && { seen: guideSeen, saw: (version) => window.saw.push(version) }),
          window: (small) => { if (small !== window.sizes.at(-1)) window.sizes.push(small); },
        },
        agents: {
          list: async () => { window.agentReads++; return window.agents; },
          onChange: (fn) => { heard.add(fn); return () => heard.delete(fn); },
          connect: async (id) => { window.signIns.push(id); window.agentIs(id, 'waiting'); return { ok: true }; },
          cancelSignIn: async (id) => { window.signIns.push(`not ${id}`); window.agentIs(id, 'sign-in'); },
        },
        conversations: { get: () => null, subscribe: () => () => {}, list: async () => none, listMany: async (ids) => Object.fromEntries(ids.map((id) => [id, none])), open: async () => {}, setTitleSlot: () => {}, newChat: () => {} },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {} },
      };
      if (!agents) delete window.openfilmHost.agents;
      if (!modes) delete window.openfilmHost.conversations;
    }, { used, titlebar, festival, guide, agents, modes, guideSeen, roster: AGENT_IDS.map(id => ({
      id, name: AGENT_DEFINITIONS[id].name, shown: ['openfilm', 'claude', 'codex', 'byok', 'cursor'].includes(id),
      status: ({ codex: 'sign-in', claude: 'ready', openfilm: 'sign-in', cursor: 'missing', byok: 'key' })[id] ?? 'off',
      ...(id === 'cursor' && { install: 'https://cursor.example/' }),
      ...(id === 'byok' && { byok: { models: [] } }),
    })) });
    if (signedIn) await signedInDesktop(page);
    await page.goto(`${studio.origin}/${home ? '' : 'projects/' + project.id}?key=${studio.key}`);
    if (!home) await page.locator('[data-navigation-page="library"]').waitFor();
    const scene = page.locator('[role="dialog"][data-first]');
    const step = (name) => page.locator(`[data-first="${name}"]`).waitFor();
    const line = (deed) => page.locator(`[data-first-do="${deed}"]`);
    const openAgent = async () => {
      await step('welcome');
      await scene.locator('[data-first-go]').click();
      await step('agent');
    };
    await run({ page, root, at, project, step, line, openAgent, scene, list: page.locator('[data-first-list]') });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of kept) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

const actionPosition = button => button.evaluate(el => {
  const { right, bottom, height } = el.getBoundingClientRect();
  return { right, bottom, height };
});

test('the welcome page preloads assistants and keeps the footer in place across all three steps', { skip, timeout: 120_000 }, async () => {
  await withApp({ home: true }, async ({ page, openAgent, step, scene }) => {
    await page.setViewportSize(FIRST_SIZE);
    await step('welcome');
    await page.waitForFunction(() => window.agentReads > 0);
    const reads = await page.evaluate(() => {
      window.agentIs('codex', 'ready');
      return window.agentReads;
    });
    const go = scene.locator('[data-first-go]');
    const next = async () => [await actionPosition(go), await go.locator('svg').boundingBox()];
    const start = await next();
    const startWidth = (await go.boundingBox()).width;
    await openAgent();
    assert.equal(await go.textContent(), 'Use Codex');
    assert.ok((await go.boundingBox()).width > startWidth, 'the button grows to fit its label');
    assert.deepEqual(await next(), start);
    const back = await scene.locator('[data-first-back]').boundingBox();
    await go.click();
    await step('way');
    assert.equal(await scene.locator('h1').textContent(), 'Choose how to create');
    assert.deepEqual(await next(), start);
    assert.deepEqual(await scene.locator('[data-first-back]').boundingBox(), back);
    await scene.locator('[data-first-back]').click();
    await step('agent');
    assert.equal(await go.textContent(), 'Use Codex');
    assert.equal(await page.evaluate(() => window.agentReads), reads);
  });
});

test('opening the chooser during discovery never offers an interim agent to confirm', { skip, timeout: 120_000 }, async () => {
  await withApp({ home: true }, async ({ page, openAgent, step, scene }) => {
    await step('welcome');
    await page.evaluate(() => window.agentIs('codex', 'checking'));
    await openAgent();
    const go = scene.locator('[data-first-go]');
    assert.equal(await go.isDisabled(), true);
    assert.equal(await scene.locator('[data-first-agent][aria-checked=true]').count(), 0);
    const box = await actionPosition(go);
    const all = () => scene.locator('[data-first-agent]').evaluateAll(tiles => tiles.map(tile => tile.dataset.firstAgent));
    const before = await all();
    assert.deepEqual([...before].sort(), [...AGENT_IDS].sort(), 'even disabled and uninstalled assistants are present during discovery');
    await page.evaluate(() => window.agentIs('codex', 'ready'));
    await scene.locator('[data-first-agent="codex"][aria-checked=true]').waitFor();
    assert.equal(await go.textContent(), 'Use Codex');
    assert.deepEqual(await actionPosition(go), box);
    assert.deepEqual(await all(), before);
    assert.deepEqual(await page.evaluate(() => [...window.worksWith, ...window.signIns]), []);
  });
});

test('the welcome flow prefers the first ready local agent until a manual choice', { skip, timeout: 120_000 }, async () => {
  await withApp({ home: true }, async ({ page, openAgent, step, scene }) => {
    await step('welcome');
    await page.evaluate(() => window.agentIs('openfilm', 'ready'));
    await openAgent();
    const selected = id => scene.locator(`[data-first-agent="${id}"][aria-checked="true"]`).waitFor();
    await selected('claude');
    await page.evaluate(() => window.agentIs('codex', 'ready'));
    await selected('codex');
    await page.evaluate(() => { window.agentIs('codex', 'off'); window.agentIs('claude', 'off'); });
    await selected('openfilm');
    await page.evaluate(() => window.agentIs('cursor', 'ready'));
    await selected('cursor');
    await scene.locator('[data-first-agent="openfilm"]').click();
    await page.evaluate(() => window.agentIs('codex', 'ready'));
    await selected('openfilm');
    await page.keyboard.press('Enter');
    await step('way');
    assert.deepEqual(await page.evaluate(() => window.worksWith), ['openfilm']);
  });
});

test('the welcome flow follows system appearance live and honors a saved theme', { skip, timeout: 120_000 }, async () => {
  await withApp({ home: true }, async ({ page, step, scene, openAgent }) => {
    await step('welcome');
    const system = async colorScheme => {
      await page.emulateMedia({ colorScheme });
      await page.locator(`html[data-theme-mode="system"][data-theme="${colorScheme}"]`).waitFor();
    };
    assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.theme')), null);
    const cover = scene.locator('[data-first-hello]');
    await system('light');
    const day = await cover.evaluate(el => getComputedStyle(el).color);
    await system('dark');
    assert.notEqual(await cover.evaluate(el => getComputedStyle(el).color), day);
    await openAgent();
    const colors = () => scene.evaluate(dialog => {
      const icon = id => getComputedStyle(dialog.querySelector(`[data-first-agent="${id}"] svg`)).fill;
      return {
        background: getComputedStyle(dialog.firstElementChild, '::before').backgroundImage,
        codex: icon('codex'), cursor: icon('cursor'),
      };
    });
    const dark = await colors();
    await system('light');
    const light = await colors();
    assert.notEqual(light.background, dark.background);
    assert.equal(light.codex, light.cursor);
    assert.equal(dark.codex, dark.cursor);
    assert.notEqual(light.codex, dark.codex);
    await scene.locator('[data-first-later]').click();
    await scene.locator('[data-first-preview] img[src*="-light-"]:visible').waitFor();
    await system('dark');
    await scene.locator('[data-first-preview] img[src*="-dark-"]:visible').waitFor();
    await page.evaluate(() => localStorage.setItem('openfilm.theme', 'light'));
    await page.reload();
    await step('way');
    await page.locator('html[data-theme-mode="light"][data-theme="light"]').waitFor();
    await scene.locator('[data-first-preview] img[src*="-light-"]:visible').waitFor();
  });
});

test('Return opens the agent chooser and Escape goes back one page at a time without committing changes', { skip, timeout: 120_000 }, async () => {
  await withApp({ home: true }, async ({ page, step, scene, list }) => {
    await step('welcome');
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-first-go')), true);
    assert.equal(await page.evaluate(() => document.getElementById('root').inert), true);
    assert.equal(await scene.locator('[data-first-demo], [data-first-season], [data-first-open], a').count(), 0);
    assert.equal(await scene.locator('[data-first-hello] h1').innerText(), 'OpenFilm');
    const horizontal = await scene.locator('[data-first-hello] h1').evaluate(async heading => {
      await document.fonts.ready;
      const mark = heading.querySelector('svg').getBoundingClientRect();
      const word = document.createRange();
      word.selectNodeContents(heading.lastChild);
      const label = word.getBoundingClientRect();
      return mark.right < label.left && mark.top < label.top + label.height / 2 && mark.bottom > label.top + label.height / 2;
    });
    assert.ok(horizontal, 'The logo sits to the left of the OpenFilm wordmark');
    assert.equal(await scene.getByRole('heading', { name: 'Welcome to OpenFilm' }).count(), 1);
    assert.equal(await scene.locator('[data-first-hello] p').innerText(), 'Create your first film with AI');
    await page.keyboard.press('Enter');
    await step('agent');
    assert.equal(await scene.locator('[data-first-dot], [data-first-open], [data-first-demo]').count(), 0);
    await scene.locator('[data-first-later]').click();
    await step('way');
    await scene.locator('[data-first-way="studio"]').click();
    await page.keyboard.press('Escape');
    await step('agent');
    assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.mode')), 'chat');
    await page.keyboard.press('Escape');
    await step('welcome');
    await scene.locator('[data-first-go]:focus').waitFor();
    await page.keyboard.press('Escape');
    await scene.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.getElementById('root').inert), false);
    assert.deepEqual(await page.evaluate(() => [...window.worksWith, ...window.signIns]), []);
    assert.equal(await list.count(), 0);
    await page.reload();
    await page.locator('[data-chat-home-page]').waitFor();
    assert.equal(await scene.count() + await list.count(), 0);
  });
});

test('the welcome screen follows the system language unless a language was chosen in settings', { skip, timeout: 120_000 }, async () => {
  await withApp({ home: true, locale: 'zh-CN' }, async ({ page, step, scene }) => {
    await step('welcome');
    const slogan = scene.locator('[data-first-hello] p');
    assert.equal(await slogan.innerText(), '用 AI 创作你的第一部影片');
    assert.equal(await scene.getByRole('button').count(), 1, 'only Start is shown outside the festival');
    assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.language')), null);
    await page.evaluate(() => localStorage.setItem('openfilm.language', 'en'));
    await page.reload();
    await step('welcome');
    assert.equal(await slogan.innerText(), 'Create your first film with AI');
  });
});

/* Check the last region over each point, including the original app's title bars under the modal. */
async function checkHandle(page) {
  const modes = await page.evaluate(() => {
    const row = document.querySelector('[data-first-drag]').getBoundingClientRect();
    const regions = [...document.querySelectorAll('*')].flatMap(el => {
      const style = getComputedStyle(el);
      const mode = style.appRegion || style.webkitAppRegion;
      if (!['drag', 'no-drag'].includes(mode) || style.visibility === 'hidden') return [];
      return [{ mode, box: el.getBoundingClientRect() }];
    });
    const at = (x, y) => regions.findLast(({ box }) => x >= box.left && x < box.right && y >= box.top && y < box.bottom)?.mode;
    const controls = [...document.querySelectorAll('[data-first] :is(button, a, input)')].filter(el => el.offsetWidth).map(el => el.getBoundingClientRect());
    return {
      top: row.top, height: row.height,
      drag: [96, 152, 270, innerWidth / 2, innerWidth - 150].every(x => at(x, 20) === 'drag' && at(x, 42) === 'drag'),
      overlaps: controls.some(box => box.top < row.bottom || at(box.left + box.width / 2, box.top + box.height / 2) === 'drag'),
    };
  });
  assert.equal(modes.top, 0);
  assert.ok(modes.height >= 44);
  assert.equal(modes.drag, true);
  assert.equal(modes.overlaps, false);
}

test('the title bar stays draggable through AI and workspace selection on both desktop layouts', { skip, timeout: 120_000 }, async () => {
  for (const titlebar of [{ inset: 72 }, { inset: 0, insetRight: 138 }]) {
    await withApp({ titlebar }, async ({ page, step, openAgent, scene, list }) => {
      await page.setViewportSize(FIRST_SIZE);
      await step('welcome');
      await checkHandle(page);
      await openAgent();
      await scene.locator('[data-first-agent="claude"][aria-checked="true"]').waitFor();
      const tiles = await scene.locator('[data-first-agent]').evaluateAll(all => all.map(button => getComputedStyle(button).background));
      assert.equal(new Set(tiles).size, 1, 'the OpenFilm mark shares the other tiles’ surface');
      await checkHandle(page);
      const pinned = ['openfilm', 'codex', 'claude', 'byok', 'antigravity', 'deepseek'];
      assert.deepEqual(await scene.locator('[data-first-agent]').evaluateAll(all => all.map(one => one.dataset.firstAgent)),
        [...pinned, ...AGENT_IDS.filter(id => !pinned.includes(id))], 'installation and sign-in status do not reorder the choices');
      assert.deepEqual(await page.evaluate(() => window.worksWith), []);
      await page.keyboard.press('Enter');
      await step('way');
      assert.deepEqual(await page.evaluate(() => window.worksWith), ['claude']);
      assert.deepEqual(await page.evaluate(() => window.signIns), []);
      await checkHandle(page);
      assert.equal(await scene.locator('[data-first-way="chat"]').getAttribute('aria-checked'), 'true');
      assert.equal(await scene.locator('[data-first-look], [data-first-dot]').count(), 0);
      const checkPreview = async mode => {
        const shot = scene.locator(`div[data-first-preview="${mode}"]`);
        const picture = shot.locator('img:visible');
        await picture.evaluate(image => image.decode());
        assert.equal(await shot.locator('img').count(), 2);
        assert.equal(await shot.locator('img[hidden]').count(), 1);
        assert.match(await picture.getAttribute('src'), new RegExp(`/en-(light|dark)-${mode}(-[\\w-]+)?\\.webp`));
        assert.deepEqual(await picture.evaluate(image => [image.naturalWidth, image.naturalHeight]), [2400, 1280]);
        assert.ok(await shot.evaluate(el =>
          !el.closest('button, [role="button"], [aria-pressed]') && !getComputedStyle(el).cursor.startsWith('zoom-') &&
          !el.querySelector('button, [role="button"], [tabindex]') && el.tabIndex === -1
        ), 'the preview has no zoom control or tab stop');
        assert.equal(await shot.locator('video').evaluate(video => getComputedStyle(video).opacity), '0',
          'reduced motion shows the same still in both workspaces');
        const box = await picture.boundingBox();
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        assert.equal(await shot.evaluate(el => el.contains(document.activeElement)), false);
        assert.deepEqual(await picture.boundingBox(), box, 'clicking the preview leaves its size and position unchanged');
      };
      await checkPreview('chat');
      await scene.locator('[data-first-way="chat"]').press('ArrowRight');
      await scene.locator('[data-first-way="studio"][aria-checked="true"]').waitFor();
      await checkPreview('studio');
      assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.mode')), 'chat', 'previewing Studio keeps Chat active');
      assert.deepEqual(await page.evaluate(() => window.sizes), [true]);
      await scene.locator('[data-first-go]').press('Enter');
      await scene.waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.mode')), 'studio');
      assert.deepEqual(await page.evaluate(() => window.sizes), [true, false]);
      assert.equal(await list.count(), 0);
      await page.reload();
      await page.locator('[data-navigation-page="library"]').waitFor();
      assert.equal(await scene.count() + await list.count(), 0);
      assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.mode')), 'studio');
    });
  }
});

test('the workspace stays covered and release notes wait until the desktop restores its bounds', { skip, timeout: 120_000 }, async () => {
  await withApp({ home: true, seenVersion: '0.0.1' }, async ({ page, scene, openAgent }) => {
    const notes = page.locator('#whats-new-title');
    await page.setViewportSize(FIRST_SIZE);
    await scene.waitFor();
    assert.equal(await notes.count(), 0);
    await openAgent();
    await scene.locator('[data-first-later]').click();
    await scene.locator('[data-first-way="studio"]').click();
    await page.evaluate(() => {
      window.openfilmHost.firstTime.window = small => {
        window.sizes.push(small);
        return new Promise(resolve => { window.didRestore = resolve; });
      };
    });
    await scene.locator('[data-first-go]').click();
    await page.setViewportSize({ width: 1280, height: 800 });
    const during = await scene.evaluate(dialog => ({
      inert: !!dialog.closest('[inert]'), covered: !!document.querySelector('[data-desktop-home]')?.closest('[inert]'),
      width: dialog.parentElement.offsetWidth, height: dialog.parentElement.offsetHeight, mode: localStorage.getItem('openfilm.mode'),
    }));
    assert.deepEqual(during, { inert: true, covered: true, ...FIRST_SIZE, mode: 'studio' });
    assert.equal(await notes.count(), 0);
    await page.evaluate(() => window.didRestore());
    await scene.waitFor({ state: 'detached' });
    await notes.waitFor();
    assert.equal(await page.locator('[data-desktop-home]').evaluate(home => !!home.closest('[inert]')), false);
    assert.deepEqual(await page.evaluate(() => window.sizes), [true, false]);
  });
});

test('the last preview holds through resize and dissolves only once the workspace is ready', { skip, timeout: 120_000 }, async () => {
  await withApp({ home: true, guide: { step: 'way' } }, async ({ page, scene }) => {
    await page.setViewportSize(FIRST_SIZE);
    await scene.waitFor();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => {
      window.openfilmHost.firstTime.window = (_, layer) => {
        layer.dataset.firstExpanding = '';
        layer.style.setProperty('--first-left', '125px');
        layer.style.setProperty('--first-top', '80px');
        return new Promise(resolve => { window.didRestore = resolve; });
      };
    });
    await scene.locator('[data-first-go]').click();
    await page.setViewportSize({ width: 1280, height: 800 });
    const held = await scene.evaluate(dialog => {
      const sheet = dialog.parentElement;
      return [sheet.inert, sheet.offsetLeft, sheet.offsetTop, sheet.getAnimations().length, getComputedStyle(sheet).opacity];
    });
    assert.deepEqual(held, [true, 125, 80, 0, '1']);
    const transition = await scene.evaluate(async dialog => {
      const sheet = dialog.parentElement;
      const layer = sheet.parentElement;
      window.didRestore();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const fade = layer.getAnimations()[0];
      const depart = sheet.getAnimations()[0];
      for (const animation of [fade, depart]) {
        animation.pause();
        animation.currentTime = fade.effect.getTiming().duration / 2;
      }
      const result = {
        preview: Number(getComputedStyle(sheet).opacity), cover: Number(getComputedStyle(layer).opacity),
        inert: !!document.querySelector('[data-desktop-home]').closest('[inert]'),
      };
      for (const animation of [fade, depart]) animation.play();
      return result;
    });
    assert.ok(transition.preview < transition.cover && transition.cover > 0 && transition.cover < 1);
    assert.ok(transition.inert);
    await scene.waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-desktop-home]').evaluate(home => !!home.closest('[inert]')), false);
  });
});

test('a silent shot carries across the two previews once without playback controls', { skip, timeout: 120_000 }, async () => {
  await withApp({ home: true }, async ({ page, scene, openAgent }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await openAgent();
    await scene.locator('[data-first-later]').click();
    const clip = scene.locator('[data-first-preview] video');
    await clip.waitFor();
    await page.waitForFunction(() => document.querySelector('[data-first-preview] video')?.currentTime > 0);
    const player = await clip.elementHandle();
    assert.ok(await player.evaluate(v => v.muted && !v.controls && !v.loop));
    await scene.locator('[data-first-way="studio"]').click();
    assert.ok(await player.evaluate(v => v.isConnected && v.closest('[data-first-preview]').dataset.firstPreview === 'studio'));
    await page.waitForFunction(v => v.ended && getComputedStyle(v).opacity === '0', player);
    assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.mode')), 'chat');
  });
});

test('looking up an uninstalled agent never selects it, and choosing later skips login and opens an empty workspace', { skip, timeout: 120_000 }, async () => {
  await withApp({ home: true }, async ({ page, step, scene, openAgent, list }) => {
    await openAgent();
    await page.evaluate(() => { window.open = url => { window.opened = url; return null; }; });
    await scene.locator('[data-first-agent="cursor"]').click();
    assert.equal(await page.evaluate(() => window.opened), undefined);
    await scene.locator('[data-first-go]').click();
    assert.equal(await page.evaluate(() => window.opened), 'https://cursor.example/');
    await step('agent');
    await scene.locator('[data-first-later]').click();
    await step('way');
    await scene.locator('[data-first-back]').click();
    await step('agent');
    await scene.locator('[data-first-back]').click();
    await step('welcome');
    await openAgent();
    await scene.locator('[data-first-later]').click();
    await step('way');
    await scene.locator('[data-first-go]').click();
    await scene.waitFor({ state: 'detached' });
    await page.locator('[data-chat-home-page]').waitFor();
    assert.deepEqual(await page.evaluate(() => [...window.worksWith, ...window.signIns]), []);
    assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.mode')), 'chat');
    assert.equal(await page.locator('[data-chat-home-composer] [data-held-file]').count(), 0);
    assert.equal(await page.evaluate(() => window.testDraft?.text ?? ''), '');
    assert.equal(await list.count(), 0);
  });
});

test('the desktop host can omit either chooser without trapping a new user', { skip, timeout: 120_000 }, async () => {
  await withApp({ home: true, agents: false }, async ({ step, scene }) => {
    await step('welcome');
    await scene.locator('[data-first-go]').click();
    await step('way');
    await scene.locator('[data-first-back]').click();
    await step('welcome');
    await scene.locator('[data-first-go]').click();
    await step('way');
    await scene.locator('[data-first-go]').click();
    await scene.waitFor({ state: 'detached' });
  });
  await withApp({ home: true, modes: false }, async ({ openAgent, scene }) => {
    await openAgent();
    await scene.locator('[data-first-later]').click();
    await scene.waitFor({ state: 'detached' });
  });
});

test('the festival flower spins only while hovering the button and pauses in place on exit', {
  skip: skip || (process.env.VITE_OPENFILM_FESTIVAL_2027 !== '1' && 'requires a studio build with the 2027 festival'), timeout: 120_000,
}, async () => {
  await withApp({ home: true, festival: true, seenVersion: '0.0.1' }, async ({ page, scene }) => {
    const entry = scene.locator('[data-first-season]');
    const flower = entry.locator('svg');
    await entry.hover();
    assert.equal(await flower.evaluate(el => el.getAnimations().length), 0);
    await page.mouse.move(5, 5);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await entry.hover();
    const spin = await flower.evaluateHandle(el => el.getAnimations()[0]);
    await page.waitForFunction(a => a.currentTime > 0 && a.effect.getTiming().iterations === Infinity, spin);
    await page.mouse.move(5, 5);
    assert.equal(await flower.evaluate(el => getComputedStyle(el).animationPlayState), 'paused');
    const stopped = await spin.evaluate(async a => { await a.ready; return a.currentTime; });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await spin.evaluate(a => a.currentTime), stopped);
    await entry.hover();
    await page.waitForFunction(({ a, stopped }) => a.currentTime > stopped, { a: spin, stopped });
    await entry.click();
    await scene.locator('[data-first-season-page]').waitFor();
    assert.equal(await page.locator('#whats-new-title').count(), 0);
  });
});

test('the New Year festival calendar follows Beijing dates, previews activities and restores focus on return', {
  skip: skip || (process.env.VITE_OPENFILM_FESTIVAL_2027 !== '1' && 'requires a studio build with the 2027 festival'), timeout: 120_000,
}, async () => {
  await withApp({ home: true, festival: true }, async ({ page, step, scene }) => {
    await page.setViewportSize(FIRST_SIZE);
    await step('welcome');
    const entry = scene.locator('[data-first-season]');
    const day = (date) => scene.locator(`button[data-season-day="${date}"]`);
    const selected = async (date) => {
      await scene.locator(`[data-season-day="${date}"][aria-pressed="true"]:focus`).waitFor();
      assert.equal(await scene.locator('[data-season-day][aria-pressed="true"]').count(), 1);
    };
    const days = scene.locator('button[data-season-day]:enabled:visible');
    const all = scene.locator('[data-season-all]');
    const activities = scene.locator('[data-season-thing]:visible');
    const shown = async (key) => {
      await scene.locator(`[data-season-shown="${key}"]`).waitFor();
      assert.equal(await activities.count(), 0);
      assert.equal(await scene.locator('[data-first-go], [data-season-shown] :is(button, a):not([data-season-preview])').count(), 0);
    };
    const refresh = (patch) => page.evaluate(patch => {
      Object.assign(window.festivalStatus, patch);
      document.dispatchEvent(new Event('visibilitychange'));
    }, patch);

    await entry.click();
    await selected('2027-01-03');
    await shown('free');
    assert.equal(await scene.locator('article h2').innerText(), 'Create Freely with DeepSeek');
    assert.match(await scene.locator('article p').innerText(), /cut footage or edit captions/);
    assert.equal(await scene.locator('[data-festival-cover=free] span').filter({ hasText: 'DeepSeek' }).locator('svg path').count(), 1);
    assert.match(await scene.locator('article dl').innerText(), /Unlimited free chat/);
    assert.equal(await days.count(), 12);
    await checkHandle(page);
    await page.keyboard.press('ArrowLeft');
    await selected('2027-01-02');
    await shown('whale');
    assert.match(await scene.locator('[data-festival-cover=whale] img').getAttribute('src'), /whale.*\.webp/);
    const preview = scene.locator('[data-season-preview]');
    const clip = preview.locator('video');
    assert.equal(await clip.evaluate(el => el.paused && !el.autoplay), true);
    assert.match(await preview.getAttribute('aria-label'), /First Solo Flight/);
    await preview.click();
    await page.waitForFunction(() => document.querySelector('[data-season-preview] video')?.currentTime > 0);
    assert.ok(await clip.evaluate(el => !el.muted && el.volume > 0 && el.captureStream().getAudioTracks().length > 0),
      'the guide plays the comparison with its original sound');
    await preview.click();
    assert.equal(await clip.evaluate(el => el.paused && Math.abs(el.duration - 6) < .05), true);
    const pool = await scene.locator('article dl').innerText();
    assert.ok(pool.includes('$1,200 Apple Gift Cards + 350,000 credits'));
    assert.ok(pool.includes('$5,000 Apple Gift Cards + 1 million credits'));
    const player = await clip.elementHandle();
    await preview.click();
    await page.waitForFunction(video => !video.paused, player);
    await day('2027-01-02').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await preview.count(), 0);
    await page.waitForFunction(video => video.paused, player);
    await selected('2027-01-03');
    await page.keyboard.press('Home');
    await selected('2026-12-30');
    await shown('ideas');
    await page.keyboard.press('End');
    await selected('2027-01-10');
    await page.keyboard.press('Escape');
    await scene.locator('[data-first-season]:focus').waitFor();

    await entry.click();
    await selected('2027-01-03');
    await day('2027-01-01').click();
    await shown('film');
    await all.click();
    await activities.first().waitFor();
    assert.equal(await activities.count(), 12);
    assert.equal(await scene.locator('[data-season-shown]:visible').count(), 0);
    await scene.locator('[data-season-thing="sale"]').click();
    await shown('sale');
    const tickets = scene.locator('[data-offer="sale"] > span');
    assert.equal(await tickets.count(), 2);
    assert.match(await tickets.first().innerText(), /Monthly[\s\S]*12%/);
    assert.match(await tickets.last().innerText(), /Annual[\s\S]*25%/);
    await refresh({ sale: false });
    await shown('film');
    assert.equal(await day('2027-01-01').getAttribute('aria-pressed'), 'true');
    await all.click();
    await activities.first().waitFor();
    assert.equal(await activities.count(), 10);
    assert.equal(await scene.locator('[data-season-thing="sale"], [data-season-thing="thanks"]').count(), 0);
    await day('2027-01-02').click();
    await shown('whale');

    await refresh({ startsAt: Date.parse('2026-12-31T00:00:00+08:00') });
    await day('2026-12-30').waitFor({ state: 'detached' });
    assert.equal(await days.count(), 11);
    await day('2026-12-31').click();
    await page.keyboard.press('End');
    await selected('2027-01-10');
    await page.keyboard.press('Home');
    await selected('2026-12-31');
    await refresh({ enabled: false });
    await scene.locator('[data-first-hello]').waitFor();
    assert.equal(await entry.count(), 0);
    await refresh({ enabled: true });
    await entry.click();
    await selected('2027-01-03');
    await scene.locator('[data-first-back]').click();
    await scene.locator('[data-first-season]:focus').waitFor();
    assert.deepEqual(await page.evaluate(() => [...window.worksWith, ...window.signIns]), []);
  });
});

test('signed-in festival navigation keeps the confirmed event instead of flashing the regular events list', {
  skip: skip || ((process.env.VITE_OPENFILM_FESTIVAL_2027 !== '1' || process.env.VITE_OPENFILM_FESTIVAL_PREVIEW === '1') && 'requires the live festival build'), timeout: 120_000,
}, async () => {
  await withApp({ home: true, used: true, signedIn: true, festival: true }, async ({ page }) => {
    await page.locator('[data-chat-home-page] nav[aria-label="OpenFilm 1.0 · New Year Film Festival"] button').first().click();
    const community = page.locator('[data-community-page]');
    const hub = community.locator('[data-festival-phase]');
    await hub.waitFor();
    // Keep a real refresh in flight while CommunityBoundary replaces the page.
    await page.evaluate(() => {
      window.festivalChecks = 0;
      window.openfilmHost.festivalStatus = () => new Promise(resolve => {
        window.festivalChecks++;
        window.answerFestival = resolve;
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const crumbs = community.locator('[data-community-bar] nav:visible');
    const regular = community.getByRole('heading', { name: 'Creator events' });
    for (const [id, title] of [['whale', 'Vibe Creative Challenge'], ['free', 'Create Freely with DeepSeek']]) {
      await hub.locator(`[data-event="${id}"]`).click();
      const detail = community.locator(`[data-festival-detail="${id}"]`);
      await detail.or(regular).first().waitFor();
      assert.equal(await crumbs.locator('[aria-current=page]').innerText(), title);
      assert.equal(await regular.count(), 0);
      assert.ok(await detail.isVisible());
      await crumbs.getByRole('button', { name: 'Events', exact: true }).click();
      await hub.waitFor();
    }
    assert.equal(await page.evaluate(() => window.festivalChecks), 1, 'navigation keeps the original refresh');
    await page.evaluate(() => window.answerFestival({ ...window.festivalStatus, enabled: false }));
    await regular.waitFor();
  });
});

test('the activity center shares the calendar posters and preserves the film frame in both views', {
  skip: skip || (process.env.VITE_OPENFILM_FESTIVAL_2027 !== '1' && 'requires a studio build with the 2027 festival'), timeout: 120_000,
}, async () => {
  await withApp({ home: true, festival: true }, async ({ page, step, scene }) => {
    await step('welcome');
    await scene.locator('[data-first-season]').click();
    await scene.locator('[data-season-day="2027-01-02"]').click();
    const poster = await scene.locator('[data-festival-cover=whale] img').getAttribute('src');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await scene.waitFor({ state: 'detached' });
    await page.locator('[data-chat-home-page] nav[aria-label="OpenFilm 1.0 · New Year Film Festival"] button').first().click();
    const hub = page.locator('[data-festival-phase]:visible').last();
    await hub.waitFor();
    assert.equal(await hub.locator('[data-festival-cover=whale] img').getAttribute('src'), poster);
    assert.equal(await hub.locator('[data-offer=sale] > span').count(), 2);
    const perks = hub.locator('[data-band=perks] [data-event]');
    assert.deepEqual(await perks.evaluateAll(cards => cards.map(card => card.dataset.event)), ['free', 'sale', 'thanks', 'red']);
    await hub.locator('[data-event=whale]').click();
    await page.locator('[data-festival-detail=whale]').getByRole('button', { name: /First Solo Flight/ }).click();
    const dialog = page.locator('dialog[aria-label="First Solo Flight"]');
    const movie = dialog.locator('video');
    const toggle = dialog.getByRole('button', { name: 'Clay comparison' });
    await until(() => movie.evaluate(el => el.currentTime > 0), 'comparison plays');
    await movie.evaluate(el => { el.pause(); el.currentTime = 1.0625; });
    const sameFrame = (split) => movie.evaluate((el, compare) =>
      el.currentSrc.endsWith(compare ? '.webm' : '.mp4') && el.paused && !el.seeking &&
      !el.muted && Math.abs(el.currentTime - 1.0625) < 1 / 48, split);
    await until(() => sameFrame(true), 'comparison is paused on the cover frame');
    await toggle.click();
    await until(() => sameFrame(false), 'the original opens at the same frame');
    await toggle.click();
    await until(() => sameFrame(true), 'the split screen restores the same frame');
  });
});

test('retry a failed sign-in request and leave the API key form with Escape', { skip, timeout: 120_000 }, async () => {
  await withApp({}, async ({ page, openAgent, step, scene }) => {
    let attempts = 0;
    await page.route('**/api/providers/openfilm/sign-in', route => route.fulfill({ status: 503, json: { error: 'Unavailable ' + ++attempts } }));
    await openAgent();
    await scene.locator('[data-first-agent="openfilm"]').click();
    for (const n of [1, 2]) {
      await scene.locator('[data-first-go]').click();
      await scene.getByRole('alert').filter({ hasText: 'Unavailable ' + n }).waitFor();
    }
    await scene.locator('[data-first-agent="byok"]').click();
    await scene.locator('[data-first-go]').click();
    await scene.locator('[data-first-form] input:focus').waitFor();
    const advanced = scene.locator('[data-first-form] details');
    assert.equal(await advanced.getAttribute('open'), null);
    await advanced.locator('summary').click();
    await advanced.locator('input[inputmode="numeric"]').waitFor();
    await page.keyboard.press('Escape');
    await scene.locator('[data-first-go]:focus').waitFor();
    await page.keyboard.press('Escape');
    await step('welcome');
  });
});

test('an agent that needs a sign-in is waited for and goes on by itself; stopped or refused, one can pick again', { skip, timeout: 120_000 }, async () => {
  await withApp({}, async ({ page, openAgent, step, scene }) => {
    await openAgent();
    await page.locator('[data-first-agent="codex"]').click();
    assert.deepEqual(await page.evaluate(() => [...window.worksWith, ...window.signIns]), []);
    await page.locator('[data-first-go]').click();
    await page.locator('[data-first-stop]').click();
    await page.locator('[data-first-go]:focus').waitFor();
    assert.deepEqual(await page.evaluate(() => window.signIns), ['codex', 'not codex']);
    /* over without a sign-in: said */
    await page.locator('[data-first-go]').click();
    await page.locator('[data-first-stop]').waitFor();
    await page.evaluate(() => window.agentIs('codex', 'sign-in'));
    await page.locator('[data-first] [role="alert"]').waitFor();
    /* and with one: on by itself, with the one signed in to */
    await page.locator('[data-first-go]').click();
    await page.locator('[data-first-stop]').waitFor();
    await page.evaluate(() => window.agentIs('codex', 'ready'));
    await step('way');
    assert.deepEqual(await page.evaluate(() => window.worksWith), ['codex']);
    await scene.locator('[data-first-go]').click();
    await scene.waitFor({ state: 'detached' });
  });
});

test('an older guide resumes at the matching choice and preserves the previous checklist', { skip, timeout: 120_000 }, async () => {
  const guide = { step: 'media', done: [], shut: false, told: [], point: null };
  await withApp({ used: true, guide }, async ({ page, root, at, step, scene, list, line }) => {
    await step('way');
    await scene.locator('[data-first-way="studio"][aria-checked="true"]').waitFor();
    await scene.locator('[data-first-go]').click();
    await scene.waitFor({ state: 'detached' });
    await line('put').click();
    await page.locator('[data-library-samples]').click();
    await page.locator('[data-library-body] [data-thing]').nth(11).waitFor();
    assert.equal((await readdir(at('saved/Sample photos'))).filter((name) => name.endsWith('.jpg')).length, 12);
    await page.locator('[data-first-do="put"][data-done]').waitFor();
    /* no film yet: what is to come first is pointed at, and a press anywhere takes the words away */
    await line('save').click();
    const tip = page.locator('[data-first-tip]');
    await page.locator('[data-first-tip="before"]').waitFor();
    await page.locator('[data-library-head], [data-library-body]').first().click({ position: { x: 40, y: 4 } });
    await tip.waitFor({ state: 'detached' });
    /* a film with something in it, however that came about */
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [{ clips: [{ id: 'one', src: 'assets/one.jpg', at: 0, time: [0, 3] }] }] }));
    await page.locator('[data-first-do="make"][data-done]').waitFor();
    await line('save').click();
    await page.locator('[data-first-tip="save"]').waitFor();
    await page.keyboard.press('Escape');
    await tip.waitFor({ state: 'detached' });
    /* folded, and put away for good */
    await page.locator('[data-first-fold]').click();
    await page.locator('[data-first-list][data-shut]').waitFor();
    await page.locator('[data-first-fold]').hover();
    await page.locator('[data-first-away]').click();
    await list.waitFor({ state: 'detached' });
  });
});

test('the welcome gone through is told to the app, and does not come back at an address whose storage is empty', { skip, timeout: 120_000 }, async () => {
  await withApp({ home: true, guideSeen: 0 }, async ({ page, step, scene, openAgent }) => {
    await openAgent();
    assert.deepEqual(await page.evaluate(() => window.saw), [], 'half way through is not through');
    await scene.locator('[data-first-later]').click();
    await step('way');
    await scene.locator('[data-first-go]').click();
    await scene.waitFor({ state: 'detached' });
    assert.deepEqual(await page.evaluate(() => window.saw), [1]);
  });
  for (const guide of [null, { step: 'agent', done: null, shut: false, told: [], point: null }]) {
    await withApp({ home: true, guideSeen: 1, guide }, async ({ page, scene }) => {
      await page.locator('[data-chat-home-page]').waitFor();
      await page.waitForTimeout(400);
      assert.equal(await scene.count(), 0);
    });
  }
});

test('a returning user sees the guide only on request in a preview build', { skip, timeout: 120_000 }, async () => {
  await withApp({ used: true, signedIn: true, festival: true }, async ({ page, scene, list, step }) => {
    await page.waitForTimeout(400);
    assert.equal(await scene.count() + await list.count(), 0);
    await page.locator('[data-sidebar-account]').click();
    await page.locator('[data-account-row]').first().waitFor();
    const replay = page.locator('[data-account-row="first"]');
    if (process.env.VITE_OPENFILM_FIRST_PREVIEW !== '1') {
      assert.equal(await replay.count(), 0, 'the preview shortcut stays out of the regular account menu');
      return;
    }
    await replay.click();
    await step('welcome');
    if (process.env.VITE_OPENFILM_FESTIVAL_2027 === '1') {
      await scene.locator('[data-first-season]').click();
      await scene.locator('[data-first-season-page]').waitFor();
      await page.keyboard.press('Escape');
      await scene.locator('[data-first-season]:focus').waitFor();
    }
    await page.keyboard.press('Escape');
    await scene.waitFor({ state: 'detached' });
    assert.equal(await list.count(), 0, 'replaying the welcome screen leaves the checklist dismissed');
  });
});

test('release notes keep each tab in place and close without dismissing Settings', { skip, timeout: 120_000 }, async () => {
  const { RELEASE } = await import('../../packages/openfilm/studio/ui/src/lib/whats-new.ts');
  const { readPrefs } = await import('../../packages/openfilm/studio/server/prefs.mjs');
  await withApp({ home: true, used: true, seenVersion: '0.0.1' }, async ({ page }) => {
    const dialog = page.locator('[role="dialog"][aria-labelledby="whats-new-title"]');
    await dialog.waitFor();
    await page.setViewportSize({ width: 375, height: 540 });
    const tabs = dialog.getByRole('tab');
    const panel = dialog.getByRole('tabpanel');
    const groups = ['new', 'improved', 'fixed'].map(kind => RELEASE.notes.en.filter(note => note.kind === kind)).filter(items => items.length);
    assert.equal(await tabs.count(), groups.length);
    const foot = dialog.locator('footer button');
    const position = await actionPosition(foot);
    await tabs.first().focus();
    for (const [i, items] of groups.entries()) {
      if (i) await page.keyboard.press('ArrowRight');
      assert.equal(await tabs.nth(i).getAttribute('aria-selected'), 'true');
      assert.equal(await tabs.nth(i).locator('small').textContent(), String(items.length));
      assert.deepEqual(await panel.locator('li p').allTextContents(), items.map(item => item.text));
      assert.equal(await panel.evaluate(el => el.scrollTop), 0);
      await panel.evaluate(el => { el.scrollTop = el.scrollHeight; });
      assert.deepEqual(await actionPosition(foot), position);
    }
    await page.keyboard.press('Home');
    assert.ok(await panel.evaluate(el => el.scrollTop + el.clientHeight >= el.scrollHeight - 1));
    assert.ok(await dialog.evaluate(el => el.scrollWidth === el.clientWidth && el.getBoundingClientRect().bottom <= innerHeight));
    assert.equal(readPrefs().seenVersion, '0.0.1');
    await foot.click();
    await until(() => readPrefs().seenVersion === RELEASE.version, 'closing the notes marks this version seen');

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('openfilm:open-settings', { detail: 'general' })));
    const link = page.getByRole('button', { name: 'What’s new in this version' });
    await link.click();
    await dialog.waitFor();
    assert.equal(await panel.evaluate(el => el.scrollTop), 0);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.ok(await link.evaluate(el => document.activeElement === el));
  });
});
