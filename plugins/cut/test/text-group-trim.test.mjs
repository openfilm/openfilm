// Several texts selected on several tracks lengthen or shorten together (#674, a survey's "多轨道的文本选中后不能同时
// 拉长或缩短"): the end of one dragged takes the same end of every selected text with it by the same amount, the
// texts keeping where they are to each other; a page selected with them stays as it is; one undo puts all back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { readFilmFile } from '@openfilm/film';
import { readVtt } from 'openfilm/kernel/webvtt';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test('the selected texts on several tracks are trimmed together by one drag, a page selected with them stays, one undo (#674)', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-text-group-trim-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Texts');
    await mkdir(join(root, 'saved', 'openfilm', 'text-text'), { recursive: true });
    await cp(fileURLToPath(new URL('library/text/text/files/', import.meta.resolve('openfilm/package.json'))), join(root, 'saved', 'openfilm', 'text-text'), { recursive: true });
    await writeFile(join(root, 'bg.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film={frame(){}}</script></body>');
    await writeFile(join(root, 'captions.vtt'), 'WEBVTT\n\nc1\n00:00:00.500 --> 00:00:02.500\nA caption\n');
    const text = (id, at, length, words) => `<iframe id="${id}" src="saved/openfilm/text-text/text.html#t=0,${length}" at="${at}" size="600x100"
  style="left: 20px; top: 130px; width: 600px; height: 100px"
  overrides='${JSON.stringify([{ at: ':root', style: { '--clip-length': `${length}s` } }, { at: '.t', text: words }])}'></iframe>`;
    const path = join(root, 'film.html');
    await writeFile(path, `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=640, height=360"></head><body>
<section>${text('first', 0, 3, 'First')}</section>
<section>${text('second', 1, 3, 'Second')}</section>
<section><track kind="captions" src="captions.vtt" srclang="en" label="Captions"></section>
<section><iframe id="bg" src="bg.html#t=0,6"></iframe></section>
</body></html>
`);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.timeline.snap', '0');
      localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 400 } } } } }));
    });
    /** Each clip's [start, end] on the film, in seconds; the cue's as its file says. */
    const spans = async () => {
      const film = readFilmFile(await readFile(path, 'utf8')).value;
      const out = Object.fromEntries(film.tracks.flatMap((t) => t.clips).map((c) => [c.id, [c.at ?? 0, (c.at ?? 0) + (c.time[1] - c.time[0])]]));
      const [cue] = readVtt(await readFile(join(root, 'captions.vtt'), 'utf8')).cues;
      return { ...out, c1: [cue.start, cue.end] };
    };
    const until = async (check, why) => {
      for (let i = 0; i < 200; i++) { if (await check()) return; await page.waitForTimeout(50); }
      assert.fail(`${why}: ${JSON.stringify(await spans())}`);
    };
    const near = (a, b) => Math.abs(a - b) < 0.05;
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    /* a block is named by its file and place: the first track's text, the second's */
    const FIRST = 'text#0.0';
    const first = page.locator(`[data-block-id="${FIRST}"]`);
    await first.waitFor();
    await page.locator('[data-block-id="cue:captions.vtt#c1"]').waitFor();
    const before = await spans();
    assert.deepEqual(before, { first: [0, 3], second: [1, 4], bg: [0, 6], c1: [0.5, 2.5] });

    /* every clip selected: the texts, the cue and the page */
    const body = await first.boundingBox();
    await page.mouse.click(body.x + body.width / 3, body.y + body.height / 2);
    await page.waitForFunction(() => Boolean(document.activeElement?.closest('[data-timeline]')));
    await page.keyboard.press('ControlOrMeta+a');
    await until(async () => await page.locator('[data-timeline] [data-block-frame]').count() >= 4, 'select all picks the four clips');

    /** The first text's end edge dragged by `seconds` (its handle found where the pointer lands). */
    const dragEnd = async (seconds) => {
      const box = await first.boundingBox();
      const second = await page.locator('[data-block-id="text#1.0"]').boundingBox();
      /* the second text is three seconds long too: px per second, as the timeline draws them */
      const perSecond = second.width / 3;
      const y = box.y + box.height / 2;
      const x = await page.evaluate(({ right, y, id }) => {
        for (let x = right - 1; x > right - 12; x--) {
          const handle = document.elementFromPoint(x, y)?.closest('[data-trim]');
          if (handle?.getAttribute('data-trim') === 'end' && handle.closest('[data-block-id]')?.getAttribute('data-block-id') === id) return x;
        }
        return null;
      }, { right: box.x + box.width, y, id: FIRST });
      assert.ok(x, 'the first text\'s end handle is under the pointer');
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + seconds * perSecond, y, { steps: 12 });
      await page.mouse.up();
    };

    await dragEnd(1);
    await until(async () => (await spans()).first[1] > 3.5, 'the dragged text is longer');
    const longer = await spans();
    const delta = longer.first[1] - 3;
    assert.ok(near(delta, 1), `about a second: ${delta}`);
    assert.ok(near(longer.second[1], 4 + delta) && longer.second[0] === 1, `the second text's end moved as much, its start stayed: ${longer.second}`);
    assert.ok(near(longer.c1[1], 2.5 + delta) && near(longer.c1[0], 0.5), `the caption's end moved as much: ${longer.c1}`);
    assert.deepEqual(longer.bg, [0, 6], 'the page selected with them is not trimmed');

    await page.keyboard.press('ControlOrMeta+z');
    await until(async () => JSON.stringify(await spans()) === JSON.stringify(before), 'one undo puts every text back');

    /* shorter, the same way */
    await dragEnd(-1);
    await until(async () => (await spans()).first[1] < 2.5, 'the dragged text is shorter');
    const shorter = await spans();
    const less = 3 - shorter.first[1];
    assert.ok(near(shorter.second[1], 4 - less) && near(shorter.c1[1], 2.5 - less), `each text shortened as much: ${JSON.stringify(shorter)}`);
    assert.deepEqual(shorter.bg, [0, 6]);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
