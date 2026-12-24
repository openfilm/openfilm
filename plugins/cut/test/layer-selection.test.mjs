import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const at = (left, top, width, height, more) => `position:absolute;left:${left}px;top:${top}px;width:${width}px;height:${height}px;margin:0;${more}`;
/* a 9:16 page of words and boxes, each named by its id */
const CARD = `<!doctype html><body style="margin:0;background:#222">
  <h1 id="title" style="${at(100, 200, 400, 80, 'font:700 64px sans-serif;color:#fff')}">Parcel</h1>
  <p id="sub" style="${at(100, 400, 400, 50, 'font:40px sans-serif;color:#fff')}">On time</p>
  <div id="box1" style="${at(100, 600, 300, 200, 'background:#e33')}"></div>
  <div id="box2" style="${at(600, 600, 300, 200, 'background:#33e')}"></div>
  <div id="box3" style="${at(100, 1200, 400, 300, 'background:#3a3')}"></div>
<script>window.film={duration:4,frame(){}}</script></body>`;

/**
 * Studio on a project of one page clip (CARD, 1080 × 1920), the Layers panel open; `run` gets the page and helpers.
 * `chat`: inside an app with a chat, where ⌘ (Ctrl) held draws a box to point at instead of selecting. `again`: the
 * page shown a second time after it, by another clip (a paste then gives the first clip a page of its own).
 */
async function withCard(name, run, { chat = false, again = false, mixed = false, card = CARD } = {}) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-layer-selection-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((n) => [`OPENFILM_${n}`, process.env[`OPENFILM_${n}`]]));
  for (const n of names) process.env[`OPENFILM_${n}`] = join(scratch, n.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, name);
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'card.html'), card);
    const clips = [{ id: 'card', src: 'card.html', time: [0, 4] }, ...(again ? [{ id: 'again', src: 'card.html', at: 4, time: [0, 4] }] : [])];
    const tracks = [{ clips }];
    if (mixed) {
      await writeFile(join(root, 'other.html'), CARD.replace('Parcel', 'Second page').replace('On time', 'Other text'));
      const still = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kvE0AAAAASUVORK5CYII=', 'base64');
      await writeFile(join(root, 'still.png'), still);
      tracks.unshift({ clips: [{ id: 'other', src: 'other.html', time: [0, 4] }] }, { clips: [{ id: 'still', src: 'still.png', time: [0, 4] }] });
    }
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1080, h: 1920 }, tracks }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    await page.addInitScript((withChat) => {
      localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { layers: { open: true, edge: 'left', size: 240 } } } } }));
      if (withChat) window.openfilmHost = { version: 1, refer: () => {} };
    }, chat);
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const shownFilm = '[data-viewer-picture] iframe[title="film"]:not([data-loading]):not([data-leaving])';
    const film = page.locator(shownFilm);
    await film.waitFor({ state: 'visible' });
    await page.locator('[data-layers-panel] [role="treeitem"]').filter({ hasText: 'On time' }).waitFor({ state: 'visible' });
    /* Measure after the portrait frame fits its selection overlay. The frame is one scale reaching at least a px past
       each edge (preview-frames frameTransform, bfb3b83ec): a px a side across, more along a tall film's height. */
    await page.waitForFunction((selector) => {
      const frame = document.querySelector(selector)?.getBoundingClientRect();
      const overlay = document.querySelector('[data-film-select]')?.getBoundingClientRect();
      return frame && overlay && frame.top >= 0
        && frame.left <= overlay.left + 0.5 && frame.right >= overlay.right - 0.5 && frame.top <= overlay.top + 0.5 && frame.bottom >= overlay.bottom - 0.5
        && Math.min(frame.width - overlay.width, frame.height - overlay.height) <= 2.5;
    }, shownFilm);
    const box = await film.boundingBox();
    const scale = box.width / 1080;
    /** A point of the film (its px) on the screen. */
    const on = (x, y) => ({ x: box.x + x * scale, y: box.y + y * scale });
    /* waits by the clock, not by tries: a slow machine draws a new page later */
    const until = async (check, what, wait = 20_000) => {
      for (const end = Date.now() + wait; ;) {
        if (await check()) return;
        if (Date.now() >= end) break;
        await page.waitForTimeout(100);
      }
      assert.fail(`${what}; selection: ${JSON.stringify(await selection())}`);
    };
    /** What is selected on the picture: how many layers together (null: not several), the Layers rows selected, and
        the blue boxes drawn over the picture (their left tops, film px). */
    const selection = () => page.evaluate(({ x, y, scale: k }) => {
      const many = /(\d+) layers selected/.exec(document.querySelector('[data-inspector-workspace]')?.getAttribute('aria-label') ?? '');
      const boxes = [...document.querySelectorAll('[data-film-select] div')].filter((d) => /solid/.test(d.style.border));
      return {
        many: many ? Number(many[1]) : null,
        rows: [...document.querySelectorAll('[data-layers-panel] [role="treeitem"][aria-selected="true"]')].map((r) => r.textContent),
        boxes: boxes.map((d) => { const r = d.getBoundingClientRect(); return [Math.round((r.left - x) / k), Math.round((r.top - y) / k)]; }),
      };
    }, { x: box.x, y: box.y, scale });
    /** The pointer off the picture (no outline under it), on the timeline's empty end. */
    const away = async () => {
      const timeline = await page.locator('[data-timeline]').boundingBox();
      await page.mouse.move(timeline.x + timeline.width - 30, timeline.y + timeline.height - 10);
    };
    const drag = async (from, to) => {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      for (let i = 1; i <= 8; i += 1) await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
      await page.mouse.up();
    };
    const pageText = () => readFile(join(root, 'card.html'), 'utf8');
    const filmText = () => readFile(join(root, 'film.html'), 'utf8');
    const overrides = async () => {
      const { doc } = readFilmFile(await readFile(join(root, 'film.html'), 'utf8'));
      return doc.tracks[0].clips[0].overrides ?? [];
    };
    /** A click on the film at (x, y), with these keys held. */
    const click = async ({ x, y }, keys = []) => {
      for (const key of keys) await page.keyboard.down(key);
      await page.mouse.click(x, y);
      for (const key of keys) await page.keyboard.up(key);
    };
    await run({ page, on, until, selection, away, drag, click, pageText, filmText, overrides });
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [n, value] of saved) {
      if (value === undefined) delete process.env[n];
      else process.env[n] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

/* a box where it should be, give or take what a paste's snap to a guide moves it (a text layer's box, by when its font
   loads, puts a guide 2 px off: 222 for 224, on the Mac runner and this Mac alike) */
const near = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) <= 3;

test('layers boxed, copied and pasted: every copy is selected, and one drag moves them all', { timeout: 120_000 }, async () => {
  await withCard('Paste', async ({ page, on, until, selection, away, drag, pageText, overrides }) => {
    /* a box around the title, the line under it and the red box */
    await drag(on(40, 150), on(560, 860));
    await until(async () => (await selection()).many === 3, 'the box selects the three');
    await page.keyboard.press('ControlOrMeta+c');
    await page.waitForTimeout(200);
    await page.keyboard.press('ControlOrMeta+v');
    await until(async () => (await pageText()).includes('id="box1-copy"'), 'the copies are written into the page');
    await away();
    /* the copies, 24 px lower and to the right: their boxes, the title's first */
    await until(async () => {
      const now = await selection();
      return now.many === 3 && now.boxes.some(([x, y]) => near(x, 124) && near(y, 224)) && !now.boxes.some(([x, y]) => near(x, 100) && near(y, 200));
    }, 'the three copies are selected together');
    /* one drag from inside the title's copy (24 px lower and to the right of it) moves all three alike */
    await drag(on(300, 250), on(300, 400));
    await until(async () => (await overrides()).length === 3, 'the drag is written for all three');
    const moved = await overrides();
    assert.deepEqual(moved.map((o) => o.at).sort(), ['#box1-copy', '#sub-copy', '#title-copy']);
    for (const o of moved) assert.deepEqual(o.t, moved[0].t);
    assert.ok(moved[0].t[1] > 100, 'moved down');
  });
});

test('Shift-click on the picture, ⌘ / Ctrl-click in Layers, adds a layer to what is selected or takes it away', { timeout: 120_000 }, async () => {
  await withCard('Shift', async ({ page, on, until, selection, drag, click }) => {
    const rows = async () => (await selection()).rows.sort();
    const is = (want, what) => until(async () => {
      const now = await selection();
      return now.many === (want.length > 1 ? want.length : null) && JSON.stringify(now.rows.sort()) === JSON.stringify([...want].sort());
    }, what);
    /* on the picture: the red box, then the blue one added, taken away again, then the red one taken away too */
    await click(on(250, 700));
    await is(['#box1'], 'a click selects the red box');
    await click(on(750, 700), ['Shift']);
    await is(['#box1', '#box2'], 'Shift-click adds the blue box');
    await click(on(750, 700), ['Shift']);
    await is(['#box1'], 'Shift-click on it again takes it away');
    await click(on(250, 700), ['Shift']);
    await is([], 'Shift-click on the one selected, inside its own box, takes it away (it is not moved)');
    /* Shift and a box drawn: the layers in it are added */
    await click(on(250, 700));
    await is(['#box1'], 'the red box again');
    await page.keyboard.down('Shift');
    await drag(on(60, 1150), on(560, 1560));
    await page.keyboard.up('Shift');
    await is(['#box1', '#box3'], 'Shift and a box add the green box');
    /* two Shift-clicks in a row on the title: added, then taken away; nothing is typed into */
    await page.keyboard.press('Escape');
    await is([], 'Esc lets go');
    const title = on(300, 240);
    await page.keyboard.down('Shift');
    await page.mouse.move(title.x, title.y);
    await page.mouse.down();
    await page.mouse.up();
    /* the first click's selection is in before the second one comes: on a slow machine 120 ms was not always enough */
    await is(['Parcel'], 'a Shift-click on the title adds it');
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await page.keyboard.up('Shift');
    await page.waitForTimeout(400);
    assert.equal(await page.locator('[data-film-select][data-stage-busy]').count(), 0, 'no words are typed into');
    await is([], 'a Shift double-click adds and takes away');

    /* in Layers: a row selects; ⌘ / Ctrl-click on another adds it, on a selected one takes it away */
    const row = (text) => page.locator('[data-layers-panel] [role="treeitem"]').filter({ hasText: text });
    await row('Parcel').click();
    await is(['Parcel'], 'a row selects its layer');
    await row('On time').click({ modifiers: ['ControlOrMeta'] });
    await is(['On time', 'Parcel'], '⌘ / Ctrl-click on a row adds its layer');
    await row('Parcel').click({ modifiers: ['ControlOrMeta'] });
    await is(['On time'], '⌘ / Ctrl-click on a selected row takes its layer away');
    await row('#box3').click({ modifiers: ['ControlOrMeta'] });
    await is(['#box3', 'On time'], '⌘ / Ctrl-click on a row apart from it adds that one too');
    /* the picture shows the same: Shift-click there takes one away */
    await click(on(300, 1350), ['Shift']);
    await is(['On time'], 'the picture and the rows are one selection');
    assert.deepEqual(await rows(), ['On time']);
    await row('#box3').click({ modifiers: ['Alt'] });
    await is(['#box3', 'On time'], 'Alt-click adds a separate layer');
    await row('On time').click({ modifiers: ['Alt'] });
    await is(['#box3'], 'Alt-click toggles an already selected layer off');
  }, { chat: true });
});

test('in Layers, Shift-click selects the rows shown from the last one clicked, and the rows selected are one block', { timeout: 120_000 }, async () => {
  await withCard('Range', async ({ page, on, until, selection, click, drag }) => {
    const is = (want, what) => until(async () => {
      const now = await selection();
      return now.many === (want.length > 1 ? want.length : null) && JSON.stringify(now.rows.sort()) === JSON.stringify([...want].sort());
    }, what);
    const row = (text) => page.locator('[data-layers-panel] [role="treeitem"]').filter({ hasText: text });
    /** The rows in the selection, top to bottom: each one's words, its part ('on' selected, 'in' inside one
        selected) and which of its corners are round (t top, b bottom). */
    const block = () => page.evaluate(() => [...document.querySelectorAll('[data-layers-panel] [data-layer-tone]')].map((r) => {
      const cs = getComputedStyle(r);
      const round = (v) => parseFloat(v) > 0;
      return [r.textContent, r.getAttribute('data-layer-tone'), `${round(cs.borderTopLeftRadius) ? 't' : ''}${round(cs.borderBottomLeftRadius) ? 'b' : ''}`];
    }));
    /* the page's levels, the top one first: the green, blue and red boxes, then the words */
    await row('#box3').click();
    await is(['#box3'], 'a row selects its layer');
    assert.deepEqual(await block(), [['#box3', 'on', 'tb']], 'one row: round at both ends');
    await row('On time').click({ modifiers: ['Shift'] });
    await is(['#box3', '#box2', '#box1', 'On time'], 'Shift-click selects every row from the first to it');
    assert.deepEqual(await block(), [['#box3', 'on', 't'], ['#box2', 'on', ''], ['#box1', 'on', ''], ['On time', 'on', 'b']],
      'the four are one block, round only at its top and its bottom');
    await row('#box2').click({ modifiers: ['Shift'] });
    await is(['#box3', '#box2'], 'a Shift-click again runs from the same row: the range is shorter');
    /* ⌘ / Ctrl-click: apart from the others, a block of its own */
    await row('Parcel').click({ modifiers: ['ControlOrMeta'] });
    await is(['#box3', '#box2', 'Parcel'], '⌘ / Ctrl-click adds a row apart');
    assert.deepEqual(await block(), [['#box3', 'on', 't'], ['#box2', 'on', 'b'], ['Parcel', 'on', 'tb']], 'two blocks');
    /* the range then runs from the row ⌘-clicked last, and ⌘ / Ctrl with Shift keeps the rows selected before */
    await row('#box1').click({ modifiers: ['Shift', 'ControlOrMeta'] });
    await is(['#box3', '#box2', '#box1', 'On time', 'Parcel'], '⌘ / Ctrl-Shift-click adds the rows from the last one clicked');
    /* the picture and the rows are one selection: Shift-click there takes one away, and the rows follow */
    await click(on(300, 1350), ['Shift']);
    await is(['#box2', '#box1', 'On time', 'Parcel'], 'a Shift-click on the picture takes the green box away');
    await click(on(250, 700));
    await is(['#box1'], 'a click on the picture selects one row');
    await row('Parcel').click({ modifiers: ['Shift'] });
    await is(['#box1', 'On time', 'Parcel'], 'a range from the layer selected on the picture');
    const from = await row('#box3').boundingBox();
    const to = await row('#box1').boundingBox();
    await page.keyboard.down('Shift');
    await drag({ x: from.x + 60, y: from.y + from.height / 2 }, { x: to.x + 60, y: to.y + to.height / 2 });
    await page.keyboard.up('Shift');
    await is(['#box3', '#box2', '#box1'], 'Shift-drag selects the visible rows in its box');
  });
});

test('Layers mixes whole clips and elements across pages in one selection', { timeout: 120_000 }, async () => {
  await withCard('Mixed layers', async ({ page, until, drag }) => {
    const row = (key) => page.locator(`[data-layer-key="${key}"]`);
    const keys = () => page.locator('[data-layers-panel] [aria-selected="true"]').evaluateAll((rows) => rows.map((r) => r.dataset.layerKey).sort());
    const is = (want) => until(async () => JSON.stringify(await keys()) === JSON.stringify(want.sort()), `selected ${want.join(', ')}`);
    const text = 'layer:card:#sub';
    const still = 'clip:still';
    const other = 'layer:other:#sub';
    await row(text).click();
    await is([text]);
    await row(still).click({ modifiers: ['Alt'] });
    await is([text, still]);
    await row(other).click({ modifiers: ['ControlOrMeta'] });
    await is([text, still, other]);
    await row(still).click({ modifiers: ['Alt'] });
    await is([text, other]);
    await row(still).click();
    await is([still]);
    await row('clip:card').click({ modifiers: ['Shift'] });
    await is([still, 'clip:card']);
    await row('clip:card').click({ modifiers: ['Alt'] });
    await is([still]);
    const from = await row(still).boundingBox();
    const to = await row('clip:card').boundingBox();
    await page.keyboard.down('Shift');
    await drag({ x: from.x + 60, y: from.y + from.height / 2 }, { x: to.x + 60, y: to.y + to.height / 2 });
    await page.keyboard.up('Shift');
    await is([still, 'clip:card']);
    await row(other).click();
    await is([other]);
  }, { mixed: true });
});

test('a paste undone: no box stays where a copy went, and what is selected keeps the layers still there', { timeout: 150_000 }, async () => {
  const boxedAt = (now, x, y) => now.boxes.some(([bx, by]) => near(bx, x) && near(by, y));
  /** The title, the line under it and the red box boxed, copied and pasted; their copies selected. */
  const pasteThree = async ({ page, on, until, selection, drag }, written) => {
    await drag(on(40, 150), on(560, 860));
    await until(async () => (await selection()).many === 3, 'the box selects the three');
    await page.keyboard.press('ControlOrMeta+c');
    await page.waitForTimeout(200);
    await page.keyboard.press('ControlOrMeta+v');
    await until(written, 'the paste is written');
    await until(async () => { const now = await selection(); return now.many === 3 && boxedAt(now, 124, 224); }, 'the copies are selected');
  };

  /* undone with the pointer resting on the red box's copy, where the red box itself is not: the copies go, and with
     them every box on them, the outline under the pointer too */
  await withCard('Undo', async (card) => {
    const { page, on, until, selection, pageText } = card;
    await pasteThree(card, async () => (await pageText()).includes('id="box1-copy"'));
    const rest = on(410, 810);
    await page.mouse.move(rest.x - 6, rest.y - 6);
    await page.mouse.move(rest.x, rest.y);
    await page.waitForTimeout(300);
    await page.keyboard.press('ControlOrMeta+z');
    await until(async () => !(await pageText()).includes('-copy'), 'the paste is undone');
    /* (the page's own outline under the pointer is all there is: nothing of it is there now) */
    const gone = async () => { const now = await selection(); return now.many === null && !now.rows.length && !now.boxes.some(([x]) => near(x, 124)); };
    await until(gone, 'no box is left where the copies were');
    await page.waitForTimeout(1500);
    assert.ok(await gone(), 'nor comes back');
  });

  /* another clip shows the page too, so the paste gives this clip a page of its own, and its undo gives the page back:
     with the three and their copies selected together, the three stay selected */
  await withCard('Undo shared', async (card) => {
    const { page, on, until, selection, drag, filmText } = card;
    await pasteThree(card, async () => (await filmText()).includes('card 2.html'));
    await drag(on(40, 150), on(600, 900));
    await until(async () => (await selection()).many === 6, 'the box selects the three and their copies');
    await page.keyboard.press('ControlOrMeta+z');
    await until(async () => !(await filmText()).includes('card 2.html'), 'the paste is undone');
    const three = async () => {
      const now = await selection();
      return now.many === 3 && JSON.stringify(now.rows.sort()) === JSON.stringify(['#box1', 'On time', 'Parcel'])
        && boxedAt(now, 100, 200) && !now.boxes.some(([x]) => near(x, 124));
    };
    await until(three, 'the three layers still in the page stay selected, with no box on a copy');
    await page.waitForTimeout(1500);
    assert.ok(await three(), 'and they stay so');
  }, { again: true });
});

test('a layer dragged again and again is drawn every frame on its way, and no other outline comes up as each drag is written', { timeout: 120_000 }, async () => {
  await withCard('Drag', async ({ page, on, until, click, overrides }) => {
    await click(on(300, 240));
    await until(async () => (await page.locator('[data-layers-panel] [role="treeitem"][aria-selected="true"]').allTextContents()).includes('Parcel'), 'a click selects the title');
    /* every frame of the page: where the title is drawn, and whether it is; every frame of Studio: the outlines on the picture */
    /* the page clip in the film as it stays (the film may be loaded once more as Studio opens) */
    const cardFrame = () => page.frames().find((f) => f.url().includes('card.html'));
    let card = cardFrame();
    for (let still = 0; still < 10; ) {
      await page.waitForTimeout(200);
      const now = cardFrame();
      still = now && now === card ? still + 1 : 0;
      card = now;
    }
    await card.evaluate(() => {
      window.titleFrames = [];
      const tick = () => {
        const el = document.getElementById('title');
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        window.titleFrames.push({ x: r.left, y: r.top, drawn: r.width > 0 && cs.visibility === 'visible' && cs.display !== 'none' && Number(cs.opacity) > 0 });
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.evaluate(() => {
      window.outlineFrames = [];
      const tick = () => {
        window.outlineFrames.push([...document.querySelectorAll('[data-film-select] div')].filter((d) => /solid/.test(d.style.border)).length);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    /* three drags down and to the right in many small steps, each let go and written before the next */
    let at = on(300, 240);
    await page.mouse.move(at.x, at.y);
    for (let n = 1; n <= 3; n += 1) {
      await page.mouse.down();
      for (let i = 1; i <= 20; i += 1) await page.mouse.move(at.x + (40 * i) / 20, at.y + (60 * i) / 20);
      await page.mouse.up();
      at = { x: at.x + 40, y: at.y + 60 };
      await until(async () => (await overrides()).length === 1 && (await overrides())[0].t[1] > 60 * n, `drag ${n} is written`);
      /* what the write sets off (the selection measured again, the outline under the pointer asked again) */
      await page.waitForTimeout(600);
    }
    const frames = await card.evaluate(() => window.titleFrames);
    const outlines = await page.evaluate(() => window.outlineFrames);
    assert.ok(frames.length > 60, `the page drew ${frames.length} frames`);
    assert.equal(frames.filter((f) => !f.drawn).length, 0, 'the title is drawn in every frame');
    const back = frames.findIndex((f, i) => i > 0 && (f.x < frames[i - 1].x - 0.5 || f.y < frames[i - 1].y - 0.5));
    assert.equal(back, -1, `the title never goes back (frame ${back})`);
    assert.ok(frames.at(-1).y > frames[0].y + 150, 'it went down with the hand');
    assert.equal(outlines.filter((n) => n !== 1).length, 0, `the selection's outline alone, every frame (${outlines.filter((n) => n !== 1).length} of ${outlines.length} frames had another or none)`);
  });
});

test('a color typed and then the stroke switched on: the words keep the color and get the stroke, in the film and on the picture', { timeout: 120_000 }, async () => {
  await withCard('Stroke', async ({ page, on, until, click, overrides }) => {
    const inspector = page.locator('[data-film-inspector]');
    await click(on(300, 240));
    /* its words' tab: the color, and the stroke's switch on the Picture tab */
    await inspector.locator('[role="tab"][id$="-text"]').click();
    await inspector.locator('input[aria-label="Color"]').fill('ff0000');
    /* the color is written as the field is left, by the click that turns to the stroke: the two edits are made one upon
       the other */
    await inspector.locator('[role="tab"][id$="-picture"]').click();
    await inspector.getByRole('switch', { name: 'Stroke', exact: true }).click();
    await until(async () => (await overrides()).some((o) => o.style?.outline), 'the stroke is written');
    await page.waitForTimeout(500);
    const [title] = await overrides();
    assert.equal(title.at, '#title');
    assert.equal(title.style.color, '#ff0000', 'the color is kept in film.html');
    assert.equal(title.style.outline, '2px solid #ffffff');
    /* the page may be drawn again as the film is written: asked of the frame there is now */
    const drawn = () => page.frames().find((f) => f.url().endsWith('/card.html'))
      ?.evaluate(() => getComputedStyle(document.getElementById('title')).color).catch(() => null);
    await until(async () => (await drawn()) === 'rgb(255, 0, 0)', 'and on the picture');
  });
});

/* a layout box that paints nothing itself, around two cards: picked in Layers, it is a box as the cards are */
const ROW = CARD.replace('<div id="box3"', `<section id="row" style="${at(100, 1000, 800, 300, '')}"><div id="card0" style="${at(0, 0, 300, 200, 'background:#e33')}"></div><div id="card1" style="${at(400, 0, 300, 200, 'background:#33e')}"></div></section><div id="box3"`);

test('a box that paints nothing, picked in Layers and aligned, stays selected once the film is written', { timeout: 120_000 }, async () => {
  await withCard('Row', async ({ page, until, selection, overrides }) => {
    const rows = page.locator('[data-layers-panel] [role="treeitem"]');
    const row = rows.filter({ hasText: /^#row$/ });
    await row.waitFor({ state: 'visible' });
    await row.click();
    await until(async () => (await selection()).rows.includes('#row'), 'the box is selected');
    await page.locator('[data-film-inspector]').getByRole('button', { name: 'Align top' }).click();
    await until(async () => (await overrides()).some((o) => o.at === '#row'), 'the move is written');
    /* lost is let go of after LOST_PICK_GRACE_MS (1.2 s): wait past it */
    await page.waitForTimeout(2_500);
    assert.deepEqual((await selection()).rows, ['#row'], 'still selected');
  }, { card: ROW });
});
