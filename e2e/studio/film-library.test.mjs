/* The Library beside a film (studio/ui components/film-library), over the conversation in the desktop app: a thing pressed
   is tried on the film at once, put in with one press and taken out with one, held over the picture and let go of there,
   or said to the AI. In a browser, with what the app would give the page made up, and a Community of the tests' own. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '../../plugins/film/lib/film-doc.mjs';
import { names, officialPacks, published, serveCommunity, thing as madeUp, useFakeCommunity } from '../../packages/openfilm/studio/fake-community.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const skip = spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'no ffmpeg';
const DIRS = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
/* each its own picture: those nearly the same are one heap in the Library */
const picture = (at, source, size = '640x360') => ffmpeg('-f', 'lavfi', '-i', `${source}=size=${size}`, '-frames:v', '1', '-update', '1', at);
const PICTURES = ['testsrc2', 'mandelbrot', 'smptebars'];
const tone = (at, secs, hz) => ffmpeg('-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${secs}`, '-c:a', 'aac', '-b:a', '48k', at);

/** Something is so before long; told what when it is not. */
async function until(is, what, ms = Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000) {
  const end = Date.now() + ms;
  let got;
  do {
    got = await Promise.resolve(is()).catch((error) => { got = error; return null; });
    if (got) return got;
    await new Promise((done) => setTimeout(done, 60));
  } while (Date.now() < end);
  return assert.fail(`not so: ${typeof what === 'function' ? await what() : what}`);
}

/**
 * A film of three stills with captions (`empty`: nothing in it yet), beside it the Library: a few files of the person's
 * own, and what the made-up Community has. `connectors`: those the app is signed in to, or knows of; `send`: what the
 * Community sends in its own time, or not at all (fake-community.mjs).
 */
async function withFilm({ mode = 'studio', empty = false, connectors = [], send, before = async () => {} }, run) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-film-library-'));
  const at = (...path) => join(scratch, ...path);
  const kept = new Map(DIRS.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of DIRS) process.env[`OPENFILM_${name}`] = at(name.toLowerCase());
  let studio, browser, community, restore;
  try {
    const packs = officialPacks();
    tone(at('song.m4a'), 12, 330);
    /* one song among them that can really be heard, with the wave drawn of it */
    ffmpeg('-i', at('song.m4a'), '-filter_complex', 'showwavespic=s=480x64:colors=white', '-frames:v', '1', '-update', '1', at('song.png'));
    packs.find((pack) => pack.id === 'openfilm/music-everyday').items.push(madeUp('music/morning', { name: names('Morning'), tags: ['calm'], durationMs: 12_000 },
      { 'community-music-morning.m4a': await readFile(at('song.m4a')), 'waves/community-music-morning.png': await readFile(at('song.png')) }));
    community = await serveCommunity({ pub: published(packs), send });
    restore = useFakeCommunity(community.url, at('community'));
    await mkdir(at('saved/Harbour'), { recursive: true });
    for (const [i, name] of ['boats', 'gulls', 'ropes'].entries()) picture(at('saved/Harbour', `${name}.jpg`), PICTURES[i]);
    tone(at('saved/Harbour/talk.m4a'), 4, 220);
    await writeFile(at('saved/Harbour/notes.txt'), 'What to film at the harbour.\n');
    const root = at('library/Sea film');
    await mkdir(join(root, 'assets'), { recursive: true });
    if (!empty) {
      for (const [i, name] of ['one', 'two', 'three'].entries()) picture(join(root, 'assets', `${name}.jpg`), PICTURES[2 - i], '1280x720');
      await mkdir(join(root, 'captions'), { recursive: true });
      await writeFile(join(root, 'captions/en.vtt'), 'WEBVTT\n\n1\n00:00:00.500 --> 00:00:02.500\nThe harbour in the morning\n\n2\n00:00:03.500 --> 00:00:05.500\nNobody is up yet\n');
      await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [
        { clips: [], captions: { src: 'captions/en.vtt', kind: 'captions', srclang: 'en', label: 'English' } },
        { clips: ['one', 'two', 'three'].map((name, i) => ({ id: name, src: `assets/${name}.jpg`, at: i * 3, time: [0, 3], style: 'object-fit: cover' })) },
      ] }));
    }
    await before(at);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required', '--ignore-connections-limit=127.0.0.1'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(({ mode, connectors }) => {
      if (window.top !== window) return;
      Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' });
      for (const [key, value] of [['openfilm.mode', mode], ['openfilm.language', 'en'], ['openfilm.project-sidebar.docked', '1']]) if (!localStorage.getItem(key)) localStorage.setItem(key, value);
      const none = { current: null, sessions: [] };
      window.told = [];
      window.named = [];
      window.asked = [];
      /* the conversation's column, as wide as the app has it at first; what one writes in covers its foot */
      const panel = { open: true, preferredWidth: 420, side: 'left', libraryDock: 'chat', assets: false };
      const now = () => ({ open: panel.open, width: panel.preferredWidth, preferredWidth: panel.preferredWidth, side: panel.side, libraryDock: panel.libraryDock, assets: { open: panel.assets, bottom: 110 } });
      const heard = new Set();
      const say = () => { for (const fn of [...heard]) fn(now()); };
      window.openLibrary = (open) => { panel.assets = open; say(); };
      const joined = new Set();
      const say2 = () => { for (const fn of [...joined]) fn(window.services); };
      window.services = connectors.map((one) => ({ connected: false, signingIn: false, expired: false, tools: [], ...one }));
      const service = (id, more) => { const had = window.services.find((one) => one.id === id); window.services = [...window.services.filter((one) => one.id !== id), { id, connected: false, signingIn: false, expired: false, tools: [], ...had, ...more }]; say2(); };
      window.openfilmHost = {
        version: 1, name: 'Test', manyConnections: true, ask: () => {}, folders: { pick: async () => null, pathOf: () => '' },
        refer: (reference) => { window.told.push(reference); },
        useSkill: (skill) => { window.named.push(skill); },
        panel: {
          label: 'Chat', get open() { return now().open; }, get width() { return now().width; }, get preferredWidth() { return panel.preferredWidth; }, get side() { return panel.side; }, get libraryDock() { return panel.libraryDock; },
          get assets() { return now().assets; },
          setOpen: (open) => { panel.open = open; say(); }, setAssetsOpen: (open) => window.openLibrary(open), setWidth: (width) => { panel.preferredWidth = width; say(); },
          setBounds: () => {}, setAssetsTop: () => {}, setPlacement: (next) => { Object.assign(panel, next); say(); }, onChange: (fn) => { heard.add(fn); return () => heard.delete(fn); },
        },
        conversations: { get: () => null, subscribe: () => () => {}, list: async () => none, listMany: async (ids) => Object.fromEntries(ids.map((id) => [id, none])), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {} },
        connectors: {
          list: async () => window.services, onChange: (fn) => { joined.add(fn); return () => joined.delete(fn); },
          connect: async (id, values) => {
            window.asked.push([id, values ?? null]);
            if (window.join === 'key' && !values) return { ok: false, needsKey: true, title: id, asks: [{ name: 'key', title: { en: 'Your key' }, description: { en: 'From your account.' }, required: true, sensitive: true }] };
            service(id, { signingIn: true, error: undefined });
            await new Promise((done) => setTimeout(done, 200));
            if (window.join === 'fail') { service(id, { signingIn: false, error: 'it did not answer' }); return { ok: false, error: 'it did not answer' }; }
            service(id, { signingIn: false, connected: true });
            return { ok: true };
          },
          cancel: async (id) => service(id, { signingIn: false }), disconnect: async (id) => { service(id, { connected: false }); return { ok: true }; },
        },
      };
    }, { mode, connectors });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator(mode === 'chat' ? '[data-workspace-library]' : '[data-timeline]').first().waitFor({ state: 'attached' });
    const room = page.locator('[data-film-library]');
    const body = room.locator('[data-library-body]');
    const open = async () => { await until(async () => { await page.evaluate(() => window.openLibrary(true)); return page.locator('[data-film-library][data-shown]').count(); }, 'the Library opens'); };
    const row = (id) => page.locator(`[data-film-kind="${id}"]`).first();
    const kind = async (id) => {
      await row(id).click();
      await page.locator(`[data-film-kind="${id}"][aria-current]`).waitFor();
    };
    const film = () => readFile(join(root, 'film.html'), 'utf8').catch(() => '');
    const said = page.locator('[data-film-library] [data-library-said]');
    /* what ＋ at a thing's corner does */
    const put = async (at) => { await at.hover(); await at.locator('[data-act="put"]').click(); };
    /** a file looked at by itself, in the film's place */
    const view = page.locator('[data-source-preview]');
    const go = () => run({
      page, root, at, project, room, body, open, row, kind, film, said, put, view,
      /** a thing of the kind shown, by its name */
      thing: (name) => body.locator(`[data-thing][aria-label="${name}"]`).first(),
      /** what the film consists of: its clips, track by track from the top */
      clips: async () => (readFilmFile(await film()).value?.tracks ?? []).map((track) => track.clips.map((clip) => `${clip.id}@${clip.at ?? 0}`)),
      assets: async () => (await readdir(join(root, 'assets')).catch(() => [])).sort(),
    });
    try { await go(); } catch (error) {
      if (process.env.OPENFILM_TEST_OUTPUT) await page.screenshot({ path: join(process.env.OPENFILM_TEST_OUTPUT, 'film-library-failure.png') });
      throw error;
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    restore?.();
    await community?.close();
    for (const [name, value] of kept) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** Pressed, moved a little (a drag begins), and held there. */
async function carry(page, from, [x, y]) {
  await from.scrollIntoViewIfNeeded();
  const box = await from.boundingBox();
  const middle = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(...middle);
  await page.mouse.down();
  await page.mouse.move(middle[0] - 10, middle[1] + 6, { steps: 3 });
  await page.mouse.move(x, y, { steps: 8 });
  await page.mouse.move(x + 1, y);
}
/** Let go of there: told of one more move before, as a hand does. */
async function letGo(page, [x, y]) { await page.mouse.move(x, y); await page.mouse.up(); }
/** A place on the film's picture, by its share of it, once the picture stands where it is (it has no size until it is laid out). */
async function onPicture(page, x, y) {
  const measure = async () => JSON.stringify(await page.locator('.stage-box .stage').first().boundingBox());
  let was = '';
  const box = JSON.parse(await until(async () => { const now = await measure(); const still = now === was && JSON.parse(now)?.width > 0; was = now; await page.waitForTimeout(80); return still && now; }, 'the picture stands'));
  return [box.x + box.width * x, box.y + box.height * y];
}

/* what is in the project, one's files and subjects, then the materials as the sidebar has them */
const KINDS = ['film', 'files', 'role', 'template', 'text', 'music', 'sound', 'sticker', 'effect', 'transition', 'filter'];
const kindsOf = (page) => page.locator('[data-film-kind]').evaluateAll((all) => all.map((one) => one.dataset.filmKind));

test('the Library opens over the conversation: what is in the project first, then the same kinds; the whole of it is a press away, and it closes again', { skip, timeout: 120_000 }, async () => {
  await withFilm({}, async ({ page, room, open, kind, row }) => {
    await open();
    assert.deepEqual(await kindsOf(page), KINDS);
    assert.equal(await row('film').getAttribute('aria-current'), 'page', 'it opens at what is in the project');
    /* it lies over the conversation's column, and what one writes in stays under it */
    const [column, whole] = [await room.boundingBox(), page.viewportSize()];
    assert.ok(Math.abs(column.width - 420) < 4, `as wide as the conversation: ${column.width}`);
    assert.ok(column.y + column.height <= whole.height + 1);
    /* laid out as an editor's: the kinds over all of it, what the kind comes in down the left, the search and the things at the right; all on one ground */
    const box = (name) => room.locator(name).first().boundingBox();
    await kind('filter');
    const [bar, rail, finder, things] = [await box('[data-film-list]'), await box('[data-library-rail]'), await box('[data-library-finder]'), await box('[data-library-body]')];
    assert.ok(bar.y + bar.height <= rail.y + 1 && rail.x + rail.width <= finder.x && finder.y + finder.height <= things.y + 8, JSON.stringify({ bar, rail, finder, things }));
    const ground = (name) => room.locator(name).first().evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.deepEqual([await ground('[data-library-rail]'), await ground('[data-film-list]')], ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'], 'no ground of its own that would end where the composer begins');
    /* to add to them is the Library's own page's */
    assert.equal(await room.locator('[data-library-add]').count(), 0);
    /* the one shown is lit, with no line under it; more than fits is a press away */
    const lit = await row('filter').evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el, '::after').content]);
    assert.notEqual(lit[0], await row('text').evaluate((el) => getComputedStyle(el).color));
    assert.equal(lit[1], 'none');
    await room.locator('[data-film-further]').click();
    await until(async () => { const one = await row('film').boundingBox(); return one && one.x >= column.x; }, 'back at the first');
    /* it opens at once, without a movement */
    assert.deepEqual(await room.evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    /* brands are among the subjects */
    await kind('role');
    await room.locator('[data-chip="brand"]').click();
    await room.locator('[data-library-subject="brand"]').first().waitFor();
    assert.equal(await row('role').getAttribute('aria-current'), 'page');
    await room.locator('[data-chip="person"]').click();
    await room.locator('[data-library-subject="person"]').first().waitFor();
    await kind('sticker');
    await page.locator('[data-film-whole]').click();
    await page.locator('[data-library-kind-shown="sticker"]').first().waitFor();
  });
  await withFilm({ mode: 'chat' }, async ({ page, open }) => {
    await open();
    assert.deepEqual(await kindsOf(page), KINDS, 'the same in Chat');
    /* the way back stands over the composer, which is the conversation's (apps/desktop/chat) */
    assert.equal(await page.locator('[data-film-close]').count(), 0);
    await page.locator('[data-film-library]').focus();
    await page.keyboard.press('Escape');
    await page.locator('[data-film-library][data-shown]').waitFor({ state: 'detached' });
  });
});

for (const mode of ['studio', 'chat']) {
  test(`${mode}: one press tries a thing on the film, nothing is written; one more puts it in, and ⌘Z takes it out again`, { skip, timeout: 240_000 }, async () => {
    await withFilm({ mode }, async ({ page, open, row, kind, film, thing, put, said }) => {
      const was = await film();
      await open();
      for (const [id, name, tried, written] of [
        ['filter', 'Warm film', 'filter', /filter/], ['sticker', 'Heart', 'sticker', /heart\.html/], ['text', 'Neon', 'text', /text-text/],
        ['effect', 'Snow', 'effect', /snow\.html/], ['transition', 'Glitch', 'transition', /glitch\.html/], ['music', 'Morning', 'music', /community-music-morning\.m4a/],
      ]) {
        await kind(id);
        await thing(name).click();
        await page.locator(`[data-film-tried="${tried}"]`).waitFor({ state: 'attached' });
        assert.equal(await film(), was, `${name}: only seen`);
        await put(thing(name));
        await until(async () => written.test(await film()), `${name} is in the film`);
        await said.filter({ hasText: name }).first().waitFor();
        assert.equal(await page.locator('[data-film-tried]').count(), 0, `${name}: nothing is tried any more`);
        await page.keyboard.press('Meta+z');
        await until(async () => (await film()) === was, `${name} is out again`);
      }
      /* a photo of one's own is looked at by itself; put in, it is copied into the film's files, and goes after a shot */
      await kind('files');
      await thing('boats.jpg').click();
      await page.locator('[data-source-preview="image"]').waitFor();
      await put(thing('boats.jpg'));
      await until(async () => /boats/.test(await film()), 'the photo is in the film');
      const value = readFilmFile(await film()).value;
      assert.ok(value.tracks.at(-1).clips.map((clip) => clip.src.split('/').pop()).indexOf('boats.jpg') > 0, 'after a shot, among them');
      /* what is said of it stands clear of the kinds */
      const [line, kinds] = [await said.filter({ hasText: 'boats' }).first().boundingBox(), await row('files').boundingBox()];
      assert.ok(line.y > kinds.y + kinds.height, 'the kinds can be pressed under it');
    });
  });
}

test('the words typed over the titles go into the film with one', { skip, timeout: 120_000 }, async () => {
  await withFilm({}, async ({ room, open, kind, film, thing, put }) => {
    await open();
    await kind('text');
    await room.locator('input[data-library-words]').first().fill('The first day at sea');
    await thing('Neon').click();
    await put(thing('Neon'));
    await until(async () => /The first day at sea/.test(await film()), 'one\'s own words are in the film');
  });
});

for (const mode of ['studio', 'chat']) {
  test(`${mode}: held over the picture a thing is seen there, and is said where it goes; let go of, it is put there; carried away, nothing is left`, { skip, timeout: 240_000 }, async () => {
    await withFilm({ mode }, async ({ page, open, kind, film, thing, said, clips }) => {
      const was = await film();
      await open();
      const drop = page.locator('[data-film-drop]');
      await kind('sticker');
      const place = await onPicture(page, 0.75, 0.3);
      await carry(page, thing('Heart'), place);
      await page.locator('[data-film-drop="over"]').waitFor();
      assert.equal(await film(), was);
      await letGo(page, place);
      await until(async () => /heart\.html/.test(await film()), 'the sticker is in the film');
      const heart = readFilmFile(await film()).value.tracks.flatMap((track) => track.clips).find((clip) => /heart/.test(clip.src));
      assert.ok(Math.abs(heart.box.x + heart.box.w / 2 - 1280 * 0.75) < 20 && Math.abs(heart.box.y + heart.box.h / 2 - 720 * 0.3) < 20, `its middle is where it was let go of: ${JSON.stringify(heart)} at ${place}`);
      await drop.waitFor({ state: 'detached' });
      await page.keyboard.press('Meta+z');
      await until(async () => (await film()) === was, 'the sticker is out again');
      /* carried over it and away (what was put in may have opened its settings beside the picture) */
      await carry(page, thing('Heart'), await onPicture(page, 0.75, 0.3));
      await page.locator('[data-film-drop="over"]').waitFor();
      await letGo(page, [1100, 18]);
      await drop.waitFor({ state: 'detached' });
      await page.waitForTimeout(500);
      assert.equal(await film(), was);
      assert.equal(await page.locator('[data-film-tried]').count(), 0);
      /* several, one of them a document: those a film takes go in one after another, in the order they were picked */
      await kind('files');
      const of = (name, ending = '.jpg') => thing(`${name}${ending}`);
      await of('ropes').click();
      await of('notes', '.txt').click({ modifiers: ['Meta'] });
      await of('gulls').click({ modifiers: ['Meta'] });
      const middle = await onPicture(page, 0.5, 0.5);
      await carry(page, of('gulls'), middle);
      await until(async () => /2/.test(await drop.innerText()), 'how many of them the film takes is said');
      await letGo(page, middle);
      await until(async () => /ropes/.test(await film()) && /gulls/.test(await film()), 'both photos are in the film');
      await until(async () => (await clips()).at(-1).map((clip) => clip.split('@')[0]).join() === 'one,ropes,gulls,two,three', async () => JSON.stringify(await clips()));
      await said.filter({ hasText: '1' }).first().waitFor();
    });
  });
}

test('let go of on Chat\'s strip, or on Studio\'s timeline, a thing goes there; several one after another', { skip, timeout: 240_000 }, async () => {
  await withFilm({ mode: 'chat' }, async ({ page, open, kind, film, thing, clips }) => {
    const was = await film();
    await open();
    await kind('sticker');
    const strip = await page.locator('[role="slider"][aria-label="film"]').first().boundingBox();
    const there = [strip.x + strip.width * 0.8, strip.y + strip.height / 2];
    await carry(page, thing('Heart'), there);
    await page.locator('[data-film-place]').first().waitFor({ state: 'attached' });
    assert.equal(await film(), was, 'where it would go is only shown');
    await letGo(page, there);
    await until(async () => (await clips()).flat().some((clip) => /heart@6$/.test(clip)), async () => `over the third shot: ${JSON.stringify(await clips())}`);
  });
  await withFilm({}, async ({ page, open, kind, thing, clips }) => {
    await open();
    await kind('files');
    await thing('ropes.jpg').click();
    await thing('boats.jpg').click({ modifiers: ['Meta'] });
    const blocks = page.locator('[data-timeline] [data-block-id]');
    const last = (await until(async () => { const all = await blocks.evaluateAll((els) => els.map((el) => { const { x, y, width, height } = el.getBoundingClientRect(); return { x, y, width, height }; })); return all.length >= 5 && all; }, 'the shots and the captions')).sort((a, b) => b.y - a.y || b.x - a.x)[0];
    const there = [last.x + last.width + 60, last.y + last.height / 2];
    await carry(page, thing('boats.jpg'), there);
    await page.waitForTimeout(300);
    await letGo(page, there);
    await until(async () => (await clips()).at(-1).map((clip) => clip.split('@')[0]).join() === 'one,two,three,ropes,boats', async () => JSON.stringify(await clips()));
  });
});

test('a caption to be read aloud opens the voices with its words waiting; the one picked says them where the caption is', { skip, timeout: 150_000 }, async () => {
  await withFilm({}, async ({ page, root, room, film, thing, put }) => {
    const asked = [];
    await page.route('**/api/providers', (route) => route.fulfill({ json: { providers: [{ id: 'openfilm', source: 'account', models: { tts: [{ id: 'elevenlabs/demo' }] } }] } }));
    await page.route('**/api/library/voices', (route) => route.fulfill({ json: { version: 1, providers: [{ id: 'elevenlabs', name: 'ElevenLabs', models: [] }], voices: [
      { provider: 'elevenlabs', id: 'rose', name: 'Rose voice', gender: 'f', language: 'en', tags: [], sample: null },
    ] } }));
    await page.route('**/api/get', async (route) => {
      asked.push(route.request().postDataJSON());
      tone(join(root, 'assets/said.m4a'), 1, 440);
      await route.fulfill({ json: { ok: true, text: JSON.stringify({ src: 'assets/said.m4a', dur: 1 }) } });
    });
    await page.reload();
    await page.locator('[data-block-id="cue:captions/en.vtt#2"]').click();
    const inspector = page.locator('[data-workspace-inspector]');
    await inspector.getByRole('tab', { name: 'Text', exact: true }).click();
    await inspector.locator('[data-words-read-aloud]').click();
    await page.locator('[data-film-library][data-shown]').waitFor();
    await room.locator('[data-words-to-speak]').getByText('Nobody is up yet', { exact: true }).waitFor();
    await thing('Rose voice').waitFor();
    assert.equal(await room.locator('[data-film-kind="voice"]').count(), 0, 'reading a caption opens the voices without adding a sidebar row');
    await put(thing('Rose voice'));
    const dialog = page.getByRole('dialog').filter({ hasText: 'Rose voice' });
    await dialog.locator('textarea').waitFor();
    assert.equal(await dialog.locator('textarea').inputValue(), 'Nobody is up yet');
    await dialog.getByRole('button', { name: /^Generate/ }).click();
    await dialog.locator('audio').waitFor();
    assert.deepEqual([asked[0].args.text, asked[0].args.voice], ['Nobody is up yet', 'rose']);
    await dialog.getByRole('button', { name: /^Add/ }).click();
    await until(async () => /said\.m4a/.test(await film()), 'the reading is on the film');
    assert.match((await film()).match(/<audio[^>]*said\.m4a[^>]*>/)[0], /at="3\.5"/, 'where the caption is, not at the playhead');
    /* they are read, and wait no more */
    await room.locator('[data-words-to-speak]').waitFor({ state: 'detached' });
  });
});

test('what one kept is in Mine of its kind; something heard is shown large by its wave, which a press goes along', { skip, timeout: 150_000 }, async () => {
  await withFilm({}, async ({ page, room, body, open, kind, film, thing, put }) => {
    await page.evaluate(() => { localStorage.setItem('openfilm.captionPresets', JSON.stringify([{ id: 'yellow', vars: { '--color': '#ffe04d', '--weight': '800' } }])); window.dispatchEvent(new Event('openfilm.captionPresets')); });
    await open();
    await kind('text');
    await room.locator('[data-chip="mine"]').click();
    await put(body.locator('[data-thing^="i:kept-look/yellow"], [data-library-kept] [data-thing]').first());
    await until(async () => /ffe04d/.test(await film()), 'words in the look one kept are in the film');
    await kind('music');
    await thing('Morning').dblclick();
    const large = page.locator('[data-asset-viewer]');
    const wave = large.locator('[data-viewer-wave]');
    await wave.waitFor();
    const heard = () => large.locator('audio').evaluate((audio) => ({ at: audio.currentTime, paused: audio.paused, long: audio.duration }));
    await until(async () => (await heard()).long > 11, 'it is there to be heard');
    const box = await wave.boundingBox();
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
    await until(async () => { const { at } = await heard(); return at > 5 && at < 9; }, async () => JSON.stringify(await heard()));
    const { paused } = await heard();
    await page.keyboard.press('Space');
    await until(async () => (await heard()).paused !== paused, 'Space plays it, and stops it');
    await page.keyboard.press('Escape');
    await large.waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-film-library][data-shown]').count(), 1, 'the Library is still there');
  });
});

test('a film with nothing in it begins with what is put in; several go one after another, and a look has nothing to go over', { skip, timeout: 180_000 }, async () => {
  await withFilm({ mode: 'chat', empty: true }, async ({ page, open, kind, film, thing, clips, put, said }) => {
    await open();
    await kind('filter');
    await thing('Warm film').click();
    await said.filter({ hasText: /picture in first/ }).first().waitFor();
    await kind('files');
    await thing('gulls.jpg').click();
    await thing('boats.jpg').click({ modifiers: ['Meta'] });
    await thing('ropes.jpg').click({ modifiers: ['Meta'] });
    /* on one of them: all */
    await put(thing('gulls.jpg'));
    await until(async () => ['gulls', 'boats', 'ropes'].every(async (name) => (await film()).includes(name)), 'all three are in');
    await until(async () => (await clips()).at(-1)?.length === 3, async () => JSON.stringify(await clips()));
    const all = readFilmFile(await film()).value.tracks.flatMap((track) => track.clips);
    assert.deepEqual(all.map((clip) => clip.src.split('/').pop()), ['gulls.jpg', 'boats.jpg', 'ropes.jpg']);
    assert.ok((all[1].at ?? 0) > 0 && all[2].at > all[1].at, `one after another: ${JSON.stringify(await clips())}`);
  });
});

test('the first picture put on an empty film gives it its shape, in the same step: with a press, held over the picture, or several on the timeline', { skip, timeout: 240_000 }, async () => {
  const before = async (at) => picture(at('saved/Harbour/tower.jpg'), 'testsrc', '360x640');
  const shapeOf = (html) => { const stage = readFilmFile(html).value?.stage; return stage && `${stage.w}x${stage.h}`; };
  await withFilm({ mode: 'chat', empty: true, before }, async ({ page, project, open, kind, film, thing, clips, put, said }) => {
    /* pressed while the film is still being read, the project being there: it goes in as soon as the film is */
    let read = () => {};
    const waits = new Promise((done) => { read = done; });
    let asked = 0;
    await page.route(`**/api/projects/${project.id}`, async (route) => { asked += 1; if (asked > 1) await waits; await route.continue(); });
    await page.reload();
    await open();
    await kind('files');
    await put(thing('tower.jpg'));
    assert.equal(await film(), '', 'there is no film to put it in yet');
    read();
    await until(async () => /tower/.test(await film()), 'the press puts it in');
    assert.equal(shapeOf(await film()), '1080x1920');
    await said.getByRole('button').first().click();
    await until(async () => !/tower/.test(await film()), 'it is out again');
    assert.equal(shapeOf(await film()), '1920x1080', 'and the film as it was, in one step');
    /* a wide one after it leaves the shape that is */
    const there = await onPicture(page, 0.5, 0.5);
    await carry(page, thing('tower.jpg'), there);
    await page.locator('[data-film-drop]').waitFor();
    await letGo(page, there);
    await until(async () => /tower/.test(await film()), 'let go of over the picture, it is put in');
    await put(thing('boats.jpg'));
    await until(async () => (await clips()).flat().length === 2, async () => JSON.stringify(await clips()));
    assert.equal(shapeOf(await film()), '1080x1920');
  });
  await withFilm({ empty: true, before }, async ({ page, open, kind, film, thing, clips }) => {
    await open();
    await kind('files');
    await thing('tower.jpg').click();
    await thing('boats.jpg').click({ modifiers: ['Meta'] });
    const lanes = await page.locator('[data-timeline]').boundingBox();
    const there = [lanes.x + lanes.width / 2, lanes.y + lanes.height / 2];
    await carry(page, thing('boats.jpg'), there);
    await page.waitForTimeout(300);
    await letGo(page, there);
    await until(async () => (await clips()).flat().length === 2, async () => JSON.stringify(await clips()));
    assert.equal(shapeOf(await film()), '1080x1920');
  });
});

test('said to the AI: a thing becomes a tag that says what it is and how to use it, and the project is left as it is', { skip, timeout: 150_000 }, async () => {
  await withFilm({}, async ({ page, open, kind, film, thing, assets, put, view, said }) => {
    const [was, had] = [await film(), await assets()];
    await open();
    const told = async (n) => until(() => page.evaluate((count) => (window.told.length >= count ? window.told.slice() : null), n), `${n} tags`);
    await kind('filter');
    const tell = async (at) => { await at.click({ button: 'right' }); await page.locator('.of-menu').getByRole('menuitem', { name: 'Tell the AI' }).click(); };
    await tell(thing('Warm film'));
    const [filter] = await told(1);
    assert.equal(filter.label, 'Warm film');
    assert.match(filter.facts, /--take library:\S*warm-film/);
    await kind('music');
    await tell(thing('Morning'));
    assert.match((await told(2))[1].facts, /--take/);
    await kind('files');
    /* what a film does not take is read beside, and the mark at its corner says it to the AI */
    await thing('notes.txt').click();
    await view.getByText('What to film at the harbour.').waitFor();
    assert.equal(await said.filter({ hasText: 'notes' }).count(), 0, 'nothing is wrong with it');
    await put(thing('notes.txt'));
    assert.match((await told(3))[2].facts, /notes\.txt/);
    assert.equal(await film(), was);
    assert.deepEqual((await assets()).filter((name) => !had.includes(name) && !/notes/.test(name)), [], 'what was only pointed at is not taken into the project');
  });
});

for (const mode of ['chat', 'studio']) {
  test(`${mode}: Space previews the selected file in Assets and controls the film again after leaving Assets`, { skip, timeout: 120_000 }, async () => {
    await withFilm({ mode }, async ({ page }) => {
      const bar = page.locator(mode === 'chat' ? '[data-screening-controls]' : '[data-project-player]');
      const play = bar.locator('button[aria-label="Play"]');
      const pause = bar.locator('button[aria-label="Pause"]');
      await bar.filter({ hasText: /0:09/ }).waitFor();
      await page.keyboard.press('Space');
      await pause.waitFor();
      await page.locator('[data-navigation-page="library"]').click();
      const assets = page.locator('[data-library-page]');
      const photo = assets.locator('[data-thing="f:saved/Harbour/boats.jpg"]');
      await play.waitFor({ state: 'attached' });
      await assets.locator('[data-library-body]').press('Space');
      assert.equal(await page.locator('[data-asset-viewer]').count(), 0, 'no selection');
      assert.equal(await pause.count(), 0);
      const search = assets.locator('[data-library-search]');
      await search.press('Space');
      assert.equal(await search.inputValue(), ' ');
      await search.fill('');
      await photo.click();
      const viewer = page.locator('[data-asset-viewer="saved/Harbour/boats.jpg"]');
      await page.keyboard.down('Space');
      await until(async () => await viewer.count() || await pause.count(), 'Space was handled');
      assert.equal(await pause.count(), 0, 'the project behind Assets must stay paused');
      await viewer.waitFor();
      await page.keyboard.down('Space');
      await page.keyboard.up('Space');
      assert.equal(await viewer.isVisible(), true, 'holding Space keeps the preview open');
      await page.keyboard.press('Space');
      await viewer.waitFor({ state: 'detached' });
      await assets.locator('[data-thing="f:saved/Harbour/talk.m4a"]').click();
      await page.keyboard.press('Space');
      const audio = page.locator('[data-asset-viewer="saved/Harbour/talk.m4a"] [data-viewer-sound]');
      await audio.waitFor();
      assert.equal(await pause.count(), 0);
      await page.keyboard.press('Escape');
      await audio.waitFor({ state: 'detached' });
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await assets.waitFor({ state: 'detached' });
      await page.keyboard.press('Space');
      await pause.waitFor();
      await page.keyboard.press('Space');
      await play.waitFor();
    });
  });

  test(`${mode}: Space in the file library beside a project previews the file, including when the source monitor is open`, { skip, timeout: 120_000 }, async () => {
    const before = at => ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=10:duration=20', '-pix_fmt', 'yuv420p', at('saved/Harbour/sail.mp4'));
    await withFilm({ mode, before }, async ({ page, open, kind, thing, view }) => {
      await open();
      await kind('files');
      await thing('boats.jpg').click();
      await view.waitFor();
      await page.keyboard.press('Space');
      const viewer = page.locator('[data-asset-viewer="saved/Harbour/boats.jpg"]');
      await viewer.waitFor();
      await page.keyboard.press('Space');
      await viewer.waitFor({ state: 'detached' });
      await thing('sail.mp4').click();
      await view.locator('video').waitFor();
      await page.keyboard.press('Space');
      const clip = page.locator('[data-asset-viewer="saved/Harbour/sail.mp4"] [data-viewer-clip] video');
      await clip.waitFor();
      await until(() => clip.evaluate(video => !video.paused), 'the selected video plays in the preview');
      await page.keyboard.press('Space');
      await until(() => clip.evaluate(video => video.paused), 'only the preview pauses');
      await page.keyboard.press('Escape');
      await clip.waitFor({ state: 'detached' });
      assert.equal(await page.locator('[data-screening-controls], [data-project-player]').locator('[aria-label="Pause"]').count(), 0);
      assert.equal(await page.locator('[data-film-library][data-shown]').count(), 1);
    });
  });
}

test('the library keys: the arrows go from one thing to the next, ⌘F looks for one, Escape steps back and closes', { skip, timeout: 150_000 }, async () => {
  await withFilm({}, async ({ page, room, open, kind, body, film }) => {
    const was = await film();
    await open();
    await kind('filter');
    await body.locator('[data-thing]').first().click();
    const picked = () => body.locator('[data-thing][data-picked]').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')));
    const first = await until(async () => (await picked())[0], 'one is picked');
    await page.keyboard.press('ArrowRight');
    const next = await until(async () => { const [now] = await picked(); return now !== first && now; }, 'the next one');
    assert.notEqual(next, first);
    await page.keyboard.press('Enter');
    await until(async () => (await film()) !== was, 'Enter puts it in');
    await page.keyboard.press('Meta+z');
    await until(async () => (await film()) === was, 'and ⌘Z takes it out');
    await page.keyboard.press('Meta+f');
    const field = room.locator('[data-library-search]').first();
    await until(() => field.evaluate((el) => el === document.activeElement), 'the search has the keyboard');
    await page.keyboard.type('cool');
    await until(async () => (await body.locator('[data-thing]').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')))).includes('Cool night'), 'it is found');
    await page.keyboard.press('Escape');
    await until(async () => (await field.inputValue()) === '', 'the words go first');
    for (let i = 0; i < 3 && await page.locator('[data-film-library][data-shown]').count(); i += 1) { await page.keyboard.press('Escape'); await page.waitForTimeout(150); }
    await page.locator('[data-film-library][data-shown]').waitFor({ state: 'detached' });
  });
});

test('leaving Cut for Chat stops a playing source video and gives Space to Screening', { skip, timeout: 90_000 }, async () => {
  const before = (at) => ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=15:duration=30', '-c:v', 'libx264', at('library/Sea film/assets/source.mp4'));
  await withFilm({ before }, async ({ page, room, open, kind, view }) => {
    await open();
    await kind('film');
    await room.locator('[data-media-key$="source.mp4"]').click();
    const video = await view.locator('video').elementHandle();
    await page.waitForFunction(el => !el.paused && el.currentTime > 0, video);
    await page.locator('[data-app-mode-option="chat"]').click();
    const controls = page.locator('[data-screening-controls]');
    await controls.getByText('/ 0:09', { exact: true }).waitFor();
    await page.waitForFunction(el => el.paused, video);
    /* The sidebar keeps its own keyboard shortcuts until focus leaves it. */
    await page.locator('[data-app-mode-option="chat"]').blur();
    await page.keyboard.press('Space');
    await controls.getByRole('button', { name: 'Pause', exact: true }).waitFor();
    assert.equal(await video.evaluate(el => el.paused), true);
  });
});

test('imported: what is in the project, by kind, with what the film has marked; one pressed is seen by itself in the film\'s place, a press beside it brings the film back, and its ＋ puts it in; a look is taken out from its menu', { skip, timeout: 240_000 }, async () => {
  const more = async (at) => { picture(at('library/Sea film/assets/four.jpg'), 'rgbtestsrc', '1280x720'); tone(at('library/Sea film/assets/waves.m4a'), 3, 200); };
  for (const mode of ['chat', 'studio']) await withFilm({ mode, before: more }, async ({ page, room, open, kind, film, thing, put, said, view }) => {
    await open();
    await kind('film');
    const files = room.locator('[data-media-key]');
    await until(async () => (await files.count()) >= 5, 'the project\'s files');
    await until(async () => (await room.locator('[data-media-added]').count()) === 3, async () => `those in the film say so: ${await room.locator('[data-media-added]').count()}`);
    /* all in one pane as wide as the panel: nothing beside it to sort them by, and the one search is its own */
    const wide = async (at) => Math.round((await room.locator(at).first().boundingBox()).width);
    assert.equal(await room.locator('[data-library-rail]').count(), 0);
    assert.ok(await wide('[data-film-import]') > await wide('[data-film-list]') - 24);
    /* its line has what brings something in, as pictures or as a list, which of them, in what order, and a new folder */
    const line = room.locator('[data-browser-toolbar]'), search = line.locator('input:not([type="file"])');
    for (const name of ['Import media', 'Show', 'Sort', 'New folder']) await line.getByRole('button', { name, exact: true }).waitFor();
    await line.getByRole('button', { name: 'Show', exact: true }).click();
    await page.locator('.of-menu').getByText('Audio').click();
    await until(async () => (await files.count()) === 1, 'the sound alone');
    await line.getByRole('button', { name: 'Show', exact: true }).click();
    await page.locator('.of-menu').getByRole('menuitem', { name: /^All/ }).or(page.locator('.of-menu').getByRole('menuitemradio', { name: /^All/ })).or(page.locator('.of-menu').getByRole('menuitemcheckbox', { name: /^All/ })).first().click();
    await until(async () => (await files.count()) >= 5, 'all of them again');
    await room.locator('[data-film-import]').focus();
    await page.keyboard.press('ControlOrMeta+f');
    await until(() => search.evaluate((el) => el === document.activeElement), 'its search is written in');
    await search.fill('two');
    await until(async () => (await files.count()) === 1, 'only the one looked for');
    await search.fill('');
    await until(async () => (await files.count()) >= 5, 'and all again');
    /* one of them: seen, and nothing written; then put in, and out again as a step of the film's */
    const was = await film();
    const four = room.locator('[data-media-key$="four.jpg"]');
    await four.click();
    await page.locator('[data-source-preview="image"]').waitFor();
    assert.deepEqual([await film(), await page.locator('[data-film-tried]').count()], [was, 0], 'only seen, by itself');
    const pane = await room.locator('[data-browser-scroll]').boundingBox();
    await page.mouse.click(pane.x + pane.width / 2, pane.y + pane.height - 20);
    await view.waitFor({ state: 'detached' });
    if (mode === 'chat') {
      /* a sound of it is heard once, from its start; Escape brings the film back and leaves the Library open */
      await room.locator('[data-media-key$="waves.m4a"]').click();
      const heard = () => view.locator('audio').evaluate((audio) => [audio.loop, audio.ended]);
      await until(async () => (await heard())[1], async () => `it ends: ${await heard()}`);
      assert.deepEqual(await heard(), [false, true]);
      await page.keyboard.press('Escape');
      await view.waitFor({ state: 'detached' });
      assert.equal(await page.locator('[data-film-library][data-shown]').count(), 1);
      /* pressed beside the picture */
      await four.click();
      const shown = await view.boundingBox();
      await page.mouse.click(shown.x + 6, shown.y + 60);
      await view.waitFor({ state: 'detached' });
      await room.locator('[data-media-key][data-selected]').waitFor({ state: 'detached' });
      await four.click();
      await put(four);
      await until(async () => /four\.jpg/.test(await film()), 'it is in the film');
      await said.filter({ hasText: 'four.jpg' }).first().waitFor();
      await until(async () => (await room.locator('[data-media-added]').count()) === 4, 'and says so');
      await view.waitFor({ state: 'detached' });
      await said.getByRole('button', { name: 'Undo' }).click();
      await until(async () => !/four\.jpg/.test(await film()), 'out again');
    } else {
      await put(four);
      await until(async () => /four\.jpg/.test(await film()), 'it is in the film');
      await page.keyboard.press('Meta+z');
      await until(async () => !/four\.jpg/.test(await film()), 'out again');
    }
    /* a look over the film: out of it again from its menu */
    await kind('filter');
    await put(thing('Cool night'));
    await until(async () => /filter/.test(await film()), 'the filter is in');
    await thing('Cool night').click({ button: 'right' });
    await page.locator('.of-menu').getByRole('menuitem', { name: /take it out/i }).click();
    await until(async () => !/cool-night|filter/.test(await film()), 'it is taken out');
  });
});

test('imported: the files of another project are reached from what brings something in; one used is copied into this project, and the way back is at its name', { skip, timeout: 240_000 }, async () => {
  const before = async (at) => {
    await mkdir(at('library/Wedding/assets'), { recursive: true });
    picture(at('library/Wedding/assets/rings.jpg'), 'mandelbrot');
    await openProject(at('library/Wedding'));
  };
  for (const mode of ['chat', 'studio']) await withFilm({ mode, before }, async ({ page, room, open, kind, film, assets }) => {
    await open();
    await kind('film');
    const files = room.locator('[data-media-key]'), bring = room.locator('[data-browser-toolbar]').getByRole('button', { name: 'Import media', exact: true });
    await until(async () => (await files.count()) >= 3, 'the project\'s files');
    const own = await files.count();
    await until(async () => {
      await bring.click();
      if (await page.locator('.of-menu').getByText('Files of another project').count()) return true;
      await page.keyboard.press('Escape');
      return false;
    }, 'the other projects are in the menu');
    await page.locator('.of-menu').getByText('Files of another project').hover();
    await page.locator('.of-menu').getByText('Wedding', { exact: true }).click();
    await until(async () => (await files.count()) === 1, 'that project\'s one file');
    assert.equal(await bring.count(), 0, 'nothing is brought into it from here');
    const [was, there] = [await film(), await assets()];
    await files.first().click({ button: 'right' });
    await page.locator('.of-menu [role="menuitem"]').first().click();
    await until(async () => (await assets()).length === there.length + 1, 'copied into this one');
    await until(async () => (await film()) !== was, 'and put into the film');
    await room.locator('[data-library-back]').click();
    await until(async () => (await files.count()) === own + 1, 'this project\'s again, with the one brought in');
  });
});

test('beside a film too a file library is renamed in its own row, among the libraries to choose from', { skip, timeout: 120_000 }, async () => {
  await withFilm({}, async ({ page, room, open, kind }) => {
    const space = (edit) => page.evaluate((edit) => fetch('/api/saved/spaces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(edit) }).then((r) => r.status), edit);
    assert.equal(await space({ action: 'create', name: 'Pacific' }), 200);
    await page.reload();
    await open();
    await kind('files');
    await room.locator('[data-space-picker]').click();
    const box = page.locator('[data-space-dialog]');
    const rows = box.locator('[data-space-id]');
    const name = box.locator('input[data-name-in-place]');
    await rows.nth(1).waitFor();
    const rename = async (said) => { await rows.filter({ hasText: said }).hover(); await rows.filter({ hasText: said }).locator('xpath=following-sibling::button').click(); await name.waitFor(); };
    await rename('Pacific');
    assert.equal(await name.inputValue(), 'Pacific');
    /* Esc is the name's, and leaves the libraries open */
    await name.fill('Not this');
    await name.press('Escape');
    await name.waitFor({ state: 'detached' });
    assert.equal(await box.count(), 1);
    assert.match(await rows.allInnerTexts().then((all) => all.join()), /Pacific/);
    await rename('Pacific');
    await name.fill('Atlantic');
    await name.press('Enter');
    await rows.filter({ hasText: 'Atlantic' }).waitFor();
    assert.equal(await rows.count(), 2);
    /* a press on the search beside it keeps what is typed */
    await rename('Atlantic');
    await name.fill('Baltic');
    await box.locator('input').first().click();
    await rows.filter({ hasText: 'Baltic' }).waitFor();
    assert.equal(await name.count(), 0);
  });
});

test('a Library search finds saved files and leaves out tools', { skip, timeout: 120_000 }, async () => {
  await withFilm({}, async ({ room, open, kind, thing }) => {
    await open();
    await kind('files');
    await room.locator('[data-library-search]').first().fill('notes');
    await room.locator('[data-library-web]').first().waitFor();
    await thing('notes.txt').waitFor();
    assert.equal(await room.locator('[data-library-service], [data-thing^="k:"], [data-thing^="voice:"], [data-thing^="o:"]').count(), 0);
  });
});

test('a direct request for connectors still allows signing in, providing a key and referring to a service in chat', { skip, timeout: 180_000 }, async () => {
  await withFilm({}, async ({ page, room, open, project }) => {
    await open();
    /* The same request another project sends through lib/library-reveal. */
    await page.evaluate((project) => {
      const key = 'openfilm.library.reveal';
      const newValue = JSON.stringify({ project, revealed: { category: 'connector' }, at: Date.now() });
      localStorage.setItem(key, newValue);
      window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
    }, project.id);
    await room.locator('[data-library-services]').first().waitFor();
    assert.equal(await room.locator('[data-film-kind="connector"]').count(), 0);
    const service = (id) => room.locator(`[data-library-service="${id}"]`).first();
    const search = room.locator('[data-library-search]').first();
    /* one connected now: turned on, then signed in to; from then on it is said to the AI */
    await search.fill('dropbox');
    await service('dropbox').locator('[data-service-connect]').click();
    await page.locator('[data-library-service="dropbox"][data-joined]').first().waitFor();
    assert.deepEqual(await page.evaluate(() => window.asked), [['dropbox', null]]);
    assert.ok((await page.evaluate(async () => (await (await fetch('/api/plugins')).json()).plugins.find((one) => one.id === 'dropbox').on)), 'its plugin is on');
    await service('dropbox').locator('[data-service-tell]').click();
    assert.match((await until(() => page.evaluate(() => window.told.at(-1) ?? null), 'its tag')).facts, /openfilm dropbox/);
    /* one that could not be is said in its row, and can be tried again */
    await page.evaluate(() => { window.join = 'fail'; });
    await search.fill('figma');
    await service('figma').locator('[data-service-connect]').click();
    await until(async () => /did not answer/.test(await service('figma').innerText()), 'why it is not connected');
    /* its own page, and back */
    await service('figma').click({ position: { x: 40, y: 16 } });
    await room.locator('[data-library-service-page]').waitFor();
    await room.locator('[data-library-back]').click();
    await room.locator('[data-library-service-page]').waitFor({ state: 'detached' });
    /* a service that needs a key asks for it on the connectors page */
    await page.evaluate(() => { window.join = 'key'; });
    await search.fill('epidemic');
    await service('epidemic-sound').locator('[data-service-connect]').click();
    const dialog = page.locator('[role="dialog"]');
    await dialog.locator('input').first().fill('made up');
    await dialog.locator('button').last().click();
    await until(() => page.evaluate(() => JSON.stringify(window.asked.at(-1)) === '["epidemic-sound",{"key":"made up"}]'), 'the key is given on');
  });
});

test('from the Library\'s own page a look for this film opens the Library beside it, at that thing and tried on it', { skip, timeout: 120_000 }, async () => {
  await withFilm({}, async ({ page, room, film }) => {
    const was = await film();
    await page.locator('[data-navigation-page="library"]').click();
    const materials = page.locator('[data-library-list] [data-asset-section="materials"]');
    assert.equal(await materials.getAttribute('aria-expanded'), 'true');
    await page.locator('[data-library-list] [data-asset-kind="filter"]').click();
    await page.locator('[data-library-body] [data-thing][aria-label="Cool night"]').first().click();
    await page.locator('[data-library-put]').first().click();
    await page.locator('[data-film-library][data-shown]').waitFor();
    await room.locator('[data-thing][aria-label="Cool night"][data-picked]').first().waitFor();
    await page.locator('[data-film-tried="filter"]').waitFor({ state: 'attached' });
    assert.equal(await film(), was);
  });
});

test('what has to come first is said to be coming, and is not shown once it was let go of; what could not be got is asked for again by the same press', { skip, timeout: 120_000 }, async () => {
  const waiting = [];
  let broken = 0;
  const send = (body, res) => {
    if (String(body).includes('#fff8')) { waiting.push(() => res.end(body)); return true; }
    if (String(body).includes('♥') && !broken) { broken += 1; res.destroy(); return true; }
    if (['music calm-piano', 'sound rain'].includes(String(body))) { res.destroy(); return true; }
    return false;
  };
  await withFilm({ send }, async ({ page, open, kind, thing, film, said, put }) => {
    const was = await film();
    const tried = page.locator('[data-film-tried]');
    await open();
    await kind('effect');
    await thing('Snow').click();
    await page.locator('[data-film-tried][data-getting]').waitFor({ state: 'attached' });
    await page.locator('[data-film-tried-tag]').filter({ hasText: /Getting/ }).waitFor();
    await thing('Snow').click();
    await tried.waitFor({ state: 'detached' });
    await until(() => waiting.length, 'it was asked for');
    waiting.splice(0).forEach((go) => go());
    await page.waitForTimeout(700);
    assert.equal(await tried.count(), 0, 'come too late, it is not shown');
    await thing('Snow').click();
    await page.locator('[data-film-tried="effect"]:not([data-getting])').waitFor({ state: 'attached' });
    /* one that did not come */
    await kind('sticker');
    await thing('Heart').click();
    await said.filter({ hasText: '“Heart” could not be got' }).waitFor();
    await thing('Heart').click();
    await page.locator('[data-film-tried="sticker"]:not([data-getting])').waitFor({ state: 'attached' });
    assert.equal(await film(), was);
    await put(thing('Heart'));
    await until(async () => /heart/.test(await film()), 'it is in the film');
    /* a sound, heard by itself; a song, with the film */
    await kind('sound');
    await thing('Rain').click();
    await said.filter({ hasText: '“Rain” could not be got' }).waitFor();
    assert.equal(await thing('Rain').getAttribute('data-plays'), null);
    await tried.waitFor({ state: 'detached' });
    await kind('music');
    await thing('Calm piano').click();
    await said.filter({ hasText: '“Calm piano” could not be got' }).waitFor();
    assert.equal(await thing('Calm piano').getAttribute('data-plays'), null);
    await thing('Morning').click();
    await page.locator('[data-film-tried="music"]:not([data-getting])').waitFor({ state: 'attached' });
    await until(async () => (await thing('Morning').getAttribute('data-plays')) === 'playing', 'one that comes is heard with the film');
  });
});

const sendVoice = (page, project, one) => page.evaluate(({ project, one }) => {
  const key = 'openfilm.library.reveal';
  const newValue = JSON.stringify({ project, revealed: { category: 'voice', one }, at: Date.now() });
  localStorage.setItem(key, newValue);
  window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
}, { project: project.id, one });

test('a cloned voice sent from All models is selected in the project', { skip, timeout: 110_000 }, async () => {
  await withFilm({}, async ({ page, room, open, project }) => {
    await page.route('**/api/library/voices', route => route.fulfill({ json: { version: 1, providers: [], voices: [] } }));
    await page.route('**/api/voices', route => route.fulfill({ json: {
      services: [{ id: 'openfilm', name: 'OpenFilm', connected: true, models: [] }],
      voices: [{
        provider: 'openfilm', id: 'my:ready', uid: 'ready', name: 'ready', mine: true, kind: 'clone', available: true,
        status: 'ready', language: 'en', models: ['inworld/inworld-tts-2'], tags: [], sample: null, previewUrl: null,
      }],
    } }));
    await open();
    // The Tools page sends the voice key without a model under the default filter.
    await sendVoice(page, project, 'o:ready');
    const voice = room.locator('[data-thing="o:ready"]').first();
    await voice.waitFor();
    await until(() => voice.evaluate(el => el.hasAttribute('data-picked')), 'the project selects the requested clone', 5000);
  });
});

test('a voice in another language opens under All models and a search replaces the recorder', { skip, timeout: 110_000 }, async () => {
  await withFilm({}, async ({ page, room, open, project }) => {
    const voice = (id, language) => ({ provider: 'example', id, name: id, gender: 'f', language, tags: [], sample: null });
    await page.route('**/api/library/voices', route => route.fulfill({ json: {
      version: 1, providers: [{ id: 'example', name: 'Example', models: [] }],
      voices: [voice('Rose', 'en'), voice('Sol', 'es')],
    } }));
    await page.reload();
    await open();
    await sendVoice(page, project, 'voice:example/Sol');
    await room.locator('[data-thing="voice:example/Sol"][data-picked]').waitFor();
    await room.locator('[data-film-record]').click();
    const recorder = room.locator('[data-film-pane="record"]');
    await recorder.waitFor();
    await room.locator('input[data-library-search]').fill('Rose');
    await recorder.waitFor({ state: 'detached' });
    await room.locator('[data-thing="voice:example/Rose"]').waitFor();
    assert.equal(await room.locator('[data-thing="voice:example/Sol"]').count(), 0);
  });
});
