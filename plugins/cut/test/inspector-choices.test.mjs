// What the inspector offers to choose from, each choice one step to undo: another transition in the place of the one
// picked, as long as it is (a dip gives way with its fades, a dissolve with its overlap), and none; the one picked put
// on every cut of its track, with what rides on the shots; a caption track's
// words coming one by one at a click, words with no times of their own timed by their length in the same step; a filter
// on a track of its own is known by its name, the library having a later version of it than the film.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { gradeFilter } from '@openfilm/film/page';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const cut = (id, name, over) => ({
  id: `transition/${id}`, cid: `transition/${id}`, cat: 'transition', group: 'openfilm/transitions-basic', by: 'openfilm', name: { en: name }, tags: [], place: 'cut', durationMs: 600, ...over,
});
const half = (way, body) => ({ name: `motion-cut-${way}-push-left`, body, secs: 0.6, ease: 'ease-in-out' });
const place = (version) => `community/v1/filter/natural-v${version}-${String(version).repeat(64)}`;
const LIBRARY = { version: 1, groups: {}, packs: [], items: [
  cut('dissolve', 'Cross dissolve', { kind: 'fade', fade: 'dissolve' }),
  cut('dip-black', 'Dip to black', { kind: 'fade', fade: 'dip-black' }),
  cut('move-push-left', 'Push left', { kind: 'motion', lap: true, motion: { in: half('in', 'from { translate: 100% 0 } to { translate: 0 0 }'), out: half('out', 'from { translate: 0 0 } to { translate: -100% 0 }') } }),
  { id: place(2), cid: 'filter/natural', cat: 'filter', group: 'openfilm/filters-basic', by: 'openfilm', name: { en: 'Natural' }, tags: [], kind: 'look', grade: { sat: 1.4 } },
] };
const page = (color) => `<!doctype html><body style="margin:0;background:${color}"><script>window.film={duration:4,frame(){}}</script></body>`;

test('the inspector changes a transition in its place and brings a caption\'s words one by one, one step each', { timeout: 180_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-inspector-choices-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Choices');
    await mkdir(root, { recursive: true });
    await Promise.all([writeFile(join(root, 'a.html'), page('#204060')), writeFile(join(root, 'b.html'), page('#602040')),
      writeFile(join(root, 'en.vtt'), 'WEBVTT\n\nc1\n00:00:01.000 --> 00:00:03.000\nfour words said here\n')]);
    const path = join(root, 'film.html');
    /* a dip to black at the cut: each side fades for half of it */
    const layer = `saved/openfilm/${place(1).replaceAll('/', '-')}`;
    await mkdir(join(root, layer), { recursive: true });
    await writeFile(join(root, layer, 'layer.html'), page('transparent'));
    await writeFile(path, filmHtml({ stage: { w: 640, h: 360 }, tracks: [
      { clips: [{ id: 'look', src: `${layer}/layer.html`, at: 5, time: [0, 2], style: `backdrop-filter: ${gradeFilter(place(1), { sat: 1.2 }, 0.8)}` }] },
      { clips: [], captions: { src: 'en.vtt', kind: 'captions', label: 'English', srclang: 'en' } },
      { clips: [{ id: 'a', src: 'a.html', time: [0, 4], overrides: [{ fade: [0, 0.3] }] }, { id: 'b', src: 'b.html', at: 4, time: [0, 4], overrides: [{ fade: [0.3, 0] }] }] },
    ] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const view = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    view.setDefaultTimeout(30_000);
    const errors = [];
    view.on('pageerror', (e) => errors.push(e.message));
    await view.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
    await view.route('**/api/library', (route) => route.fulfill({ json: LIBRARY }));
    const film = async () => readFilmFile(await readFile(path, 'utf8')).value;
    const clips = async () => (await film()).tracks.flatMap((track) => track.clips).filter((c) => c.id !== 'look');
    const until = async (check, what) => {
      for (const end = Date.now() + 15_000; Date.now() < end;) { if (await check()) return; await view.waitForTimeout(100); }
      assert.fail(`${what}: ${JSON.stringify(await clips())}`);
    };
    await view.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const drawn = (kind) => view.locator(`[data-timeline] [data-transition="${kind}"]`);
    await drawn('dip-black').click();

    /* the library's pack is added from here, then what it has is offered */
    const card = (id) => view.locator(`[data-section="transition"] [data-transition-card="transition/${id}"]`);
    await view.locator('[data-add-transitions]').click();
    await card('dissolve').waitFor();
    assert.equal(await card('dip-black').getAttribute('data-on'), '', 'the one there is lit');
    await card('dissolve').locator('button').click();
    await drawn('dissolve').waitFor();
    await until(async () => (await clips()).length === 3, 'the incoming shot laps over the outgoing one');
    const dissolved = await clips();
    assert.equal(dissolved.find((c) => c.id === 'a').overrides, undefined, 'the dip\'s fade is gone from the outgoing shot');
    assert.deepEqual(dissolved.find((c) => c.id === 'b').overrides, [{ fade: [0.6, 0] }], 'as long as the dip was');
    await until(async () => (await card('dissolve').getAttribute('data-on')) === '', 'the new one is lit, its panel still there');

    await card('move-push-left').locator('button').click();
    await drawn('move').waitFor();
    await until(async () => (await clips()).some((c) => /motion-cut-in-push-left/.test(c.style ?? '')), 'the incoming shot is pushed in');
    await until(async () => (await card('move-push-left').getAttribute('data-on')) === '', 'a move is lit by its name');
    await view.keyboard.press('ControlOrMeta+z');
    await drawn('dissolve').waitFor();
    await until(async () => !(await clips()).some((c) => /motion-cut/.test(c.style ?? '')), 'one undo brings the dissolve back');

    await view.locator('[data-transition-remove] button').click();
    await until(async () => (await clips()).length === 2, 'none: the shot is whole again');
    assert.equal(await view.locator('[data-timeline] [data-transition]').count(), 0);

    /* the captions' words: no times of their own */
    const words = () => readFile(join(root, 'en.vtt'), 'utf8');
    const caption = view.locator('[data-block-kind="caption"]').first();
    const at = await caption.boundingBox();
    await view.mouse.click(at.x + 20, at.y + at.height / 2);
    const panel = view.locator('[data-inspector-panel]');
    await panel.getByRole('tab', { name: 'Motion', exact: true }).click();
    await panel.locator('[data-word-effect="color"] button').click();
    await until(async () => /::cue\(:past\)/.test(await words()), 'the words light as they are said');
    assert.match(await words(), /four <00:00:01\.\d+>/, 'timed by their length, in the same step');
    await view.keyboard.press('ControlOrMeta+z');
    await until(async () => !/::cue|<00:00/.test(await words()), 'one undo takes both off');

    /* the filter layer: its name and how strong it is */
    await view.locator('[data-timeline] [data-block-id^="layer#"]').first().click();
    await view.getByRole('tab', { name: 'Picture', exact: true }).click();
    const layerPart = view.locator('[data-section="filter-layer"]');
    await layerPart.getByText('Natural', { exact: true }).waitFor();
    const strength = layerPart.getByRole('textbox');
    assert.match(await strength.inputValue(), /^80/);
    await strength.fill('40');
    await strength.press('Enter');
    const graded = async () => decodeURIComponent((await film()).tracks.flatMap((track) => track.clips).find((c) => c.id === 'look')?.style ?? '');
    await until(async () => (await graded()).includes(`data-look='${place(2)} 0.4'`), 'its strength is written');
    assert.equal(await view.getByText('A change from outside Studio').count(), 0, 'what the person took off themselves is not said to be undone');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('the transition picked goes on every cut of its track in one step, and what rides on the shots stays on them', { timeout: 180_000 }, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-transition-all-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true });
  });
  const root = join(process.env.OPENFILM_LIBRARY, 'Every cut');
  await mkdir(root, { recursive: true });
  await Promise.all(['a', 'b', 'c', 'd', 'title'].map((name, i) => writeFile(join(root, `${name}.html`), page(['#204060', '#602040', '#406020', '#404040', 'transparent'][i]))));
  const path = join(root, 'film.html');
  /* four shots with a dip at the first cut, and a title over the last one */
  await writeFile(path, filmHtml({ stage: { w: 640, h: 360 }, tracks: [
    { clips: [{ id: 'title', src: 'title.html', at: 13, time: [0, 2] }] },
    { clips: [
      { id: 'a', src: 'a.html', time: [0, 4], overrides: [{ fade: [0, 0.3] }] }, { id: 'b', src: 'b.html', at: 4, time: [0, 4], overrides: [{ fade: [0.3, 0] }] },
      { id: 'c', src: 'c.html', at: 8, time: [0, 4] }, { id: 'd', src: 'd.html', at: 12, time: [0, 4] },
    ] },
  ] }));
  const project = await openProject(root);
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const view = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
  view.setDefaultTimeout(30_000);
  const errors = [];
  view.on('pageerror', (e) => errors.push(e.message));
  await view.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
  await view.route('**/api/library', (route) => route.fulfill({ json: LIBRARY }));
  const text = () => readFile(path, 'utf8');
  const clips = async () => readFilmFile(await text()).value.tracks.flatMap((track) => track.clips);
  const at = async (id) => (await clips()).find((c) => c.id === id)?.at ?? 0;
  const until = async (check, what) => {
    for (const end = Date.now() + 30_000; Date.now() < end;) { if (await check()) return; await view.waitForTimeout(100); }
    assert.fail(`${what}: ${JSON.stringify(await clips())}`);
  };
  await view.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  const drawn = (kind) => view.locator(`[data-timeline] [data-transition="${kind}"]`);
  await drawn('dip-black').click({ timeout: 60_000 });
  const start = await clips();

  await view.locator('[data-transition-all]').click();
  await until(async () => (await drawn('dip-black').count()) === 3, 'a dip at each cut');
  const fades = async () => JSON.stringify(Object.fromEntries((await clips()).map((c) => [c.id, c.overrides?.[0]?.fade ?? null])));
  await until(async () => await fades() === JSON.stringify({ title: null, a: [0, 0.3], b: [0.3, 0.3], c: [0.3, 0.3], d: [0.3, 0] }), 'each shot fades on the side of a cut');
  assert.equal(await at('title'), 13, 'a dip moves nothing');

  /* a dissolve in the place of the one picked, then on them all: each cut closes up by its overlap, the title with its shot */
  await view.locator('[data-add-transitions]').click();
  await view.locator('[data-section="transition"] [data-transition-card="transition/dissolve"] button').click();
  await until(async () => (await drawn('dissolve').count()) === 1, 'the one picked is a dissolve');
  await until(async () => await at('title') === 12.4, 'the title went with its shot');
  const one = await clips();
  await view.locator('[data-transition-all]').click();
  await until(async () => (await drawn('dissolve').count()) === 3, 'a dissolve at each cut');
  assert.equal(await drawn('dip-black').count(), 0);
  await until(async () => await at('title') === 11.2, 'and it goes along with each cut before it');
  /* every step undone in one */
  await view.keyboard.press('ControlOrMeta+z');
  await until(async () => JSON.stringify(await clips()) === JSON.stringify(one), 'all of them undone at once');
  await view.keyboard.press('ControlOrMeta+z');
  await view.keyboard.press('ControlOrMeta+z');
  await until(async () => JSON.stringify(await clips()) === JSON.stringify(start), 'as it was at first');
  assert.deepEqual(errors, []);
});
