/**
 * Screening plays the film as Cut does, from the same parts (plugins/film): the strip shows each clip's own pictures and
 * keeps them while an agent writes the film again and again; a film.html that cannot be read keeps the picture there was
 * and the next good one takes its place; the tile at the head of the strip is Cut's cover, and opens Cut's design. A box
 * drawn on the picture is there at its moment while the message points at it: moved and drawn out without a blink, gone
 * back to from its pill.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const page0 = (color, words) => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;background:${color}}p{position:absolute;left:10%;top:40%;font:80px sans-serif;color:#fff}</style><p>${words}</p>
<script>window.film={duration:4,frame(){}}</script>`;
/** The film, its last shot `n` tenths of a second shorter: another version of it, as an agent writes the whole file again. */
const filmOf = (n) => ({
  stage: { w: 1280, h: 720 },
  tracks: [
    { clips: [], captions: { src: 'captions/said.vtt', kind: 'captions' } },
    { clips: [{ id: 'title', src: 'title.html', at: 1, time: [0, 2] }] },
    { clips: [{ id: 'a', src: 'one.html', time: [0, 4] }, { id: 'b', src: 'assets/clip.mp4', at: 4, time: [0, 4] }, { id: 'c', src: 'two.html', at: 8, time: [n / 10, 4] }] },
  ],
});

test('Screening keeps its strip, its picture and its cover as Cut does, and the boxes drawn on it', { timeout: 240_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-screening-film-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'OFFICIAL_SKILLS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser, last;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Film');
    await mkdir(join(root, 'assets'), { recursive: true });
    await mkdir(join(root, 'captions'), { recursive: true });
    await writeFile(join(root, 'one.html'), page0('#0b6', 'One'));
    await writeFile(join(root, 'two.html'), page0('#63c', 'Two'));
    await writeFile(join(root, 'title.html'), page0('transparent', 'Title'));
    await writeFile(join(root, 'captions', 'said.vtt'), 'WEBVTT\n\n00:00.500 --> 00:03.000\nHello there\n');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets', 'clip.mp4')]);
    const film = join(root, 'film.html');
    await writeFile(film, filmHtml(filmOf(0)));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 20_000);
    last = page;
    const errors = [], whole = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => { if (/what=frame&path=film\.html/.test(request.url())) whole.push(request.url()); });
    await page.route('**/api/library', (route) => route.fulfill({ json: { items: [], groups: {} } }));
    /* the app, as far as this page asks of it: its chat beside the film */
    await page.addInitScript(({ id }) => {
      if (window.top !== window) return;
      localStorage.setItem('openfilm.mode', 'chat');
      const state = { bounds: null, open: true, preferredWidth: 420, side: 'left', libraryDock: 'left', assetsTop: 0, assets: { open: false, bottom: 120 } };
      const listeners = new Set();
      const width = () => (!state.open ? 0 : state.bounds ? state.bounds.width : state.preferredWidth);
      const tell = () => { for (const listener of listeners) listener({ ...state, width: width() }); };
      const conversations = { projectId: id, current: 'c1', sessions: [] };
      /* the message being written: what it points at, told back as the app's chat does */
      let command = null;
      const say = (next) => { window.__pills = next; command?.({ type: 'draft-references', references: next }); };
      window.__pills = [];
      window.__clear = () => say([]);
      window.__show = (reference) => command({ type: 'show-reference', reference });
      window.__press = (i) => window.__show(window.__pills[i]);
      window.openfilmHost = { version: 1, name: 'Test',
        onCommand: (listener) => { command = listener; },
        /* its picture is taken first, as the app does it: what is drawn over the film out of the way meanwhile */
        refer: async (reference, instead) => {
          const root = document.documentElement;
          root.toggleAttribute('data-capturing', true);
          await new Promise((done) => setTimeout(done, 150));
          root.toggleAttribute('data-capturing', false);
          const all = window.__pills;
          say(instead ? all.map((one) => (one.id === instead.id ? reference : one)) : [...all, reference]);
        },
        unrefer: (reference) => say(window.__pills.filter((one) => one.id !== reference.id)),
        panel: { label: 'Chat', get open() { return state.open; }, get width() { return width(); }, get preferredWidth() { return state.preferredWidth; }, get side() { return state.side; },
          get libraryDock() { return state.libraryDock; }, get assets() { return state.assets; }, get assetsTop() { return state.assetsTop; },
          setOpen: (open) => { state.open = open; tell(); }, setAssetsOpen: (open) => { state.assets = { ...state.assets, open }; tell(); }, setBounds: (bounds) => { state.bounds = bounds; tell(); },
          setAssetsTop: (height) => { state.assetsTop = height; tell(); }, setWidth: (next) => { state.preferredWidth = next; tell(); }, setPlacement: (next) => { Object.assign(state, next); tell(); },
          onChange: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } },
        conversations: { get: () => conversations, subscribe: () => () => {}, onChanged: () => () => {}, list: async () => conversations, open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
      };
    }, { id: project.id });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);

    /* ── the strip: every picture there, each clip's own; the whole film is never drawn for it ── */
    const pictures = page.locator('[data-strip-picture]');
    await pictures.first().waitFor();
    const full = () => page.waitForFunction(() => { const all = [...document.querySelectorAll('[data-strip-picture]')]; return all.length > 5 && all.every((one) => one.dataset.stripPicture === ''); });
    await full();
    const sources = () => pictures.evaluateAll((all) => all.map((one) => [...one.querySelectorAll('span')].map((part) => decodeURIComponent(/path=([^&"]+)/.exec(part.style.backgroundImage)?.[1] ?? '')).filter(Boolean)));
    const laid = await sources();
    assert.deepEqual(laid[0], ['one.html']);
    assert.ok(laid.some((one) => one.join() === 'one.html,title.html'), `the title over its page: ${JSON.stringify(laid)}`);
    assert.ok(laid.some((one) => one.join() === 'assets/clip.mp4'));
    assert.deepEqual(laid.at(-1), ['two.html']);

    /* ── written again and again: never a picture less, and the film shown is the last one ── */
    await page.evaluate(() => {
      window.__bare = 0;
      const look = () => { if (document.querySelector('[data-strip-picture="none"]')) window.__bare++; requestAnimationFrame(look); };
      look();
    });
    const time = () => page.locator('[data-screening-controls]').innerText().then((said) => /\/ (\d+:\d+)/.exec(said)?.[1]);
    assert.equal(await time(), '0:12');
    for (let n = 1; n <= 5; n++) { await writeFile(film, filmHtml(filmOf(n))); await page.waitForTimeout(120); }
    const shorter = filmOf(6);
    shorter.tracks[2].clips.pop();
    await writeFile(film, filmHtml(shorter));
    await page.waitForFunction(() => /\/ 0:08/.test(document.querySelector('[data-screening-controls]').innerText));
    assert.equal(await page.evaluate(() => window.__bare), 0, 'the strip went blank');

    /* ── half written: the picture there was stays, said quietly; whole again, the new one is shown ── */
    await writeFile(film, '<!doctype html><of-film><of-track><of-cl');
    await page.locator('[data-screening-note]').waitFor();
    assert.equal(await page.locator('[data-screening-picture] iframe').count() > 0, true);
    assert.equal(await page.locator('[data-screening-picture] .invisible').count(), 0, 'the picture was covered');
    await writeFile(film, filmHtml(filmOf(0)));
    await page.waitForFunction(() => /\/ 0:12/.test(document.querySelector('[data-screening-controls]').innerText));
    await page.locator('[data-screening-note]').waitFor({ state: 'detached' });

    /* ── its controls: what plays it, how loud, the time; how fast, full screen ── */
    const at = () => page.locator('[data-screening-controls]').innerText().then((said) => /(\d+:\d+)\s*\//.exec(said)?.[1]);
    assert.deepEqual(await page.locator('[data-screening-controls] button').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label'))), ['Play', 'Mute', 'Playback speed', 'Play full screen']);

    /* ── a box drawn on the picture is there at its moment, and there alone ── */
    const picture = await page.locator('[data-film-picture]').boundingBox();
    const drag = async (from, to) => {
      await page.mouse.move(picture.x + from[0], picture.y + from[1]);
      await page.mouse.down();
      await page.mouse.move(picture.x + (from[0] + to[0]) / 2, picture.y + (from[1] + to[1]) / 2);
      await page.mouse.move(picture.x + to[0], picture.y + to[1]);
      await page.mouse.up();
    };
    const box = page.locator('[data-film-box]');
    const placed = async () => { const r = await box.boundingBox(); return [r.x - picture.x, r.y - picture.y, r.width, r.height].map(Math.round); };
    const near = (is, want, said) => assert.ok(is.every((v, i) => Math.abs(v - want[i]) <= 2), `${said}: ${is} for ${want}`);
    const pills = async (n) => { await page.waitForFunction((n) => window.__pills.length === n, n); return page.evaluate(() => window.__pills.map((one) => one.link)); };
    /* every frame drawn: how often a box was not to be seen while one was there */
    await page.addStyleTag({ content: '[data-capturing] [data-capture-hide] { visibility: hidden !important; }' });
    await page.evaluate(() => {
      window.__blinks = 0;
      const look = () => { if (window.__drawn && !document.querySelector('[data-film-box]')?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) window.__blinks++; requestAnimationFrame(look); };
      look();
    });
    await drag([100, 80], [260, 180]);
    await box.waitFor();
    await page.evaluate(() => { window.__drawn = true; });
    near(await placed(), [100, 80, 160, 100], 'drawn');
    const [drawn] = await pills(1);
    await page.waitForTimeout(3300);
    assert.equal(await box.count(), 1, 'there as long as the message points at it');
    /* moved and drawn out: the same pill, of its new place, and never a blink */
    await drag([180, 130], [240, 190]);
    near(await placed(), [160, 140, 160, 100], 'moved');
    await page.waitForFunction((was) => window.__pills[0].link !== was, drawn);
    await drag([320, 240], [380, 300]);
    near(await placed(), [160, 140, 220, 160], 'drawn out by its corner');
    await drag([160, 220], [120, 230]);
    near(await placed(), [120, 140, 260, 160], 'and by a side');
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => window.__blinks), 0, 'the box blinked');
    const [now] = await pills(1);
    assert.match(now, /xywh=/);
    /* nothing of it is drawn in it: the picture taken of it is the film's alone (the picture may start at half a pixel:
       all but its rim) */
    const taken = () => page.screenshot({ clip: { x: picture.x + 122, y: picture.y + 142, width: 256, height: 156 } });
    await page.mouse.move(picture.x + 600, picture.y + 40);
    const withBox = await taken();
    await page.evaluate(() => { window.__drawn = false; document.querySelector('[data-film-box]').style.visibility = 'hidden'; });
    assert.ok(withBox.equals(await taken()), 'the box is in its own picture');
    await page.evaluate(() => { document.querySelector('[data-film-box]').style.visibility = ''; });
    /* another moment is another picture, and so is the next frame: no box there; its pill pressed, back at its moment */
    await page.keyboard.press('Shift+ArrowRight');
    await box.waitFor({ state: 'detached' });
    await page.evaluate(() => window.__press(0));
    await box.waitFor();
    await page.keyboard.press('ArrowRight');
    assert.equal(await at(), '0:05');
    assert.equal(await box.count(), 0);
    await page.evaluate(() => window.__press(0));
    await box.waitFor();
    assert.equal(await at(), '0:00');
    assert.deepEqual(await pills(1), [now], 'a press changes nothing');
    /* the film playing over its moment shows none */
    await page.keyboard.press('Space');
    await box.waitFor({ state: 'detached' });
    await page.keyboard.press('Space');
    await page.evaluate(() => window.__press(0));
    await box.waitFor();
    /* never out of the picture; another one beside it; and out again by its × */
    await drag([200, 200], [-400, -400]);
    near((await placed()).slice(0, 2), [0, 0], 'kept in the picture');
    await drag([picture.width - 200, 60], [picture.width - 80, 160]);
    assert.equal(await box.count(), 2);
    assert.equal((await pills(2)).length, 2);
    await page.evaluate(() => { window.__sent = window.__pills[0]; });
    await box.first().getByRole('button').click();
    await pills(1);
    await box.first().getByRole('button').click();
    await box.waitFor({ state: 'detached' });
    assert.deepEqual(await pills(0), []);
    /* one taken out while the pointer has it is let go of: the next one is where it is drawn */
    await drag([100, 80], [260, 180]);
    await pills(1);
    await page.waitForTimeout(400);
    await page.mouse.move(picture.x + 180, picture.y + 130);
    await page.mouse.down();
    await page.mouse.move(picture.x + 220, picture.y + 160);
    await page.evaluate(() => window.__clear());
    await box.waitFor({ state: 'detached' });
    await page.mouse.up();
    await drag([100, 80], [260, 180]);
    await pills(1);
    near(await placed(), [100, 80, 160, 100], 'drawn after one let go of');
    await page.evaluate(() => window.__clear());
    await box.waitFor({ state: 'detached' });
    /* a pill of a message sent: its place is shown a while at its moment, and is no box of this message */
    await page.keyboard.press('Shift+ArrowRight');
    await page.evaluate(() => window.__show(window.__sent));
    const place = page.locator('[data-film-place]');
    await place.waitFor();
    assert.equal(await at(), '0:00');
    assert.equal(await box.count(), 0);
    await place.waitFor({ state: 'detached' });

    /* ── the wheel, a mouse's own one: held with Ctrl (⌘) closer around the pointer, alone along the film ── */
    await page.keyboard.press('0');
    const strip = await page.locator('[data-screening] [role=slider][aria-label=film]').boundingBox();
    const over = (part) => page.mouse.move(strip.x + strip.width * part, strip.y + strip.height / 2);
    const under = () => page.locator('[data-strip-time]').innerText().then((said) => { const [m, s] = said.split(':'); return Number(m) * 60 + Number(s); });
    const ends = async () => { const out = []; for (const part of [0.001, 0.999]) { await over(part); await page.waitForTimeout(40); out.push(await under()); } await over(0.5); return out; };
    const turn = async (dx, dy) => { await page.mouse.wheel(dx, dy); await page.waitForTimeout(80); };
    const span = ([a, b]) => b - a;
    const whole0 = await ends();
    await turn(0, 120);
    assert.match(await page.locator('[data-strip-time] + span').innerText(), /^Hold (⌘|Ctrl) and scroll/, 'nothing to move along to: how it comes closer is said');
    assert.deepEqual(await ends(), whole0, 'the wheel alone does not bring it closer');
    await page.keyboard.down('Control');
    for (let i = 0; i < 4; i++) await turn(0, -120);
    await page.keyboard.up('Control');
    const near0 = await ends();
    assert.ok(span(near0) < span(whole0) * 0.45 && span(near0) > span(whole0) * 0.2, `closer, a step at a time: ${near0} of ${whole0}`);
    await turn(0, 150);
    const on = await ends();
    assert.ok(on[0] > near0[0] + 0.2 && Math.abs(span(on) - span(near0)) < 0.25, `along: ${on} from ${near0}`);
    await turn(-150, 0);
    assert.ok(Math.abs((await ends())[0] - near0[0]) < 0.15, 'sideways as well, where there is one');
    await turn(0, 90000);
    const end = (await ends())[1]; /* the whole film's is told in whole seconds */
    assert.ok(end >= whole0[1] && end < whole0[1] + 1.05, `to its end and no further: ${end}`);
    /* playing on out of sight, it stays where it was moved to; started again, the playhead is gone back to */
    await turn(0, -90000);
    await over(0.02);
    await page.mouse.down();
    await page.mouse.up();
    await page.keyboard.press('k');
    await page.waitForTimeout(400);
    await turn(0, 90000);
    await page.waitForTimeout(500);
    assert.ok(Math.abs((await ends())[1] - end) < 0.15, 'not pulled back while it plays');
    await page.keyboard.press('k');
    await page.waitForTimeout(500);
    await page.keyboard.press('k');
    await page.waitForTimeout(300);
    assert.ok((await ends())[0] < whole0[1] / 2, 'back to the playhead as it is played again');
    await page.keyboard.press('k');
    await page.keyboard.press('0');

    /* ── the bar under it, with the mouse alone: an end dragged brings it closer, the middle moves along ── */
    const line = await page.locator('[data-view-bar]').boundingBox(), mid = line.y + line.height / 2;
    const pull = async (from, to) => {
      await page.mouse.move(line.x + line.width * from, mid);
      await page.mouse.down();
      await page.mouse.move(line.x + line.width * ((from + to) / 2), mid, { steps: 3 });
      await page.mouse.move(line.x + line.width * to, mid, { steps: 3 });
      await page.mouse.up();
      await page.waitForTimeout(60);
      return ends();
    };
    const about = (is, want, said) => assert.ok(is.every((t, i) => Math.abs(t - want[i]) < 0.3), `${said}: ${is} for ${want}`);
    await page.mouse.move(line.x + line.width / 2, mid);
    assert.match(await page.locator('[data-strip-time] + span').innerText(), /^Drag an end to zoom/);
    about(await pull(0.995, 0.5), [0, end / 2], 'its end drawn in');
    about(await pull(0.25, 0.5), [end / 4, end * 0.75], 'its middle, along');
    about(await pull(0.255, 0.5), [end / 2, end * 0.75], 'its beginning drawn in');
    about(await pull(0.05, 0.05), [0, end / 4], 'pressed beside it, there');
    assert.deepEqual(await pull(0.255, 1), whole0, 'drawn out to the whole film again');
    await over(0.5);

    /* ── the cover: Cut's tile at the head of the strip, Cut's design ── */
    const tile = page.locator('[data-screening] [data-cover-tile]');
    const boxes = await page.evaluate(() => ['[data-cover-tile]', '[role=slider][aria-label=film]'].map((s) => { const r = document.querySelector(`[data-screening] ${s}`).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; }));
    assert.ok(boxes[0].right <= boxes[1].left && Math.abs(boxes[0].top - boxes[1].top) < 1 && Math.abs(boxes[0].bottom - boxes[1].bottom) < 1, JSON.stringify(boxes));
    /* a captions file gone keeps no cover from being made */
    await rm(join(root, 'captions', 'said.vtt'));
    await tile.hover();
    await tile.click();
    const design = page.getByRole('dialog', { name: 'Cover design' });
    await design.waitFor();
    assert.equal(await page.locator('[data-screening]').evaluate((el) => el.inert), true);
    await page.locator('[data-cover-done]:not([disabled])').click();
    await design.waitFor({ state: 'detached' });
    await tile.locator('img').waitFor();
    assert.equal(await page.locator('[data-screening]').evaluate((el) => el.inert), false);
    await page.locator('[data-screening-picture] iframe').first().waitFor();
    await full();

    /* ── without its picture (the app, after the picture took the page down): nothing of the film is drawn until asked for ── */
    const without = async () => {
      await page.locator('[data-screening] [data-preview-paused]').waitFor();
      assert.equal(await page.locator('[data-screening-picture] iframe').count(), 0);
      await page.waitForFunction(() => !document.querySelector('[data-strip-picture]'));
    };
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-openfilm-preview-paused', '');
      window.dispatchEvent(new CustomEvent('openfilm:preview-paused'));
    });
    await without();
    await page.addInitScript(() => {
      if (window !== window.top) return;
      const mark = () => {
        if (!document.documentElement) return;
        observer.disconnect();
        document.documentElement.setAttribute('data-openfilm-preview-paused', '');
      };
      const observer = new MutationObserver(mark);
      observer.observe(document, { childList: true });
      mark();
    });
    await page.reload();
    await without();
    await page.locator('[data-resume-preview]').click();
    await page.locator('[data-screening-picture] iframe').first().waitFor();
    await full();

    assert.deepEqual(whole, [], 'the whole film was drawn for a picture of the strip');
    assert.deepEqual(errors, []);
  } finally {
    if (process.env.OPENFILM_TEST_SHOT) await last?.screenshot({ path: process.env.OPENFILM_TEST_SHOT }).catch(() => {});
    await browser?.close();
    await studio?.close?.();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
