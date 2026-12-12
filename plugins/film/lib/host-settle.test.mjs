import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FilmPage, launch, serve } from './host.mjs';
import { look } from './look.mjs';

/* A page that draws canvas text with a web font it does not load in `ready`: nothing in the DOM uses the font, so the
   browser asks for it when the text is drawn, and `document.fonts.ready` after `film.ready` has nothing to wait for.
   The first drawing then has a fallback face and a later one the real one: the same t draws two different pictures.
   The host waits for what a drawing asked for and draws t again, so both passes draw the same picture. */
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:'Late';src:url(../late.woff2) format('woff2')}
</style></head><body style="margin:0;background:#000"><canvas id="c" width="640" height="360"></canvas><script>
const ctx = document.getElementById('c').getContext('2d');
window.film = {
  duration: 2, width: 640, height: 360,
  ready: Promise.resolve(),
  frame(t) {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 640, 360);
    ctx.fillStyle = '#fff'; ctx.font = '80px Late, monospace'; ctx.fillText('t=' + t.toFixed(1), 40, 200);
  },
};
</script></body></html>`;
const FILM = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=640, height=360"></head><body>
<section><iframe id="one" src="shots/font.html#t=0,2" data-shot="one"></iframe></section>
</body></html>`;

/** A face that is not one of the browser's: the package's own, beside the text component's. */
const FONT = new URL('library/text/text/files/fonts/SmileySans.woff2', import.meta.resolve('openfilm/package.json'));

test('a frame whose drawing asked for a font it had not loaded is drawn again once it has loaded', { timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-host-settle-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'shots'));
  writeFileSync(join(dir, 'film.html'), FILM);
  writeFileSync(join(dir, 'shots/font.html'), PAGE);
  /* beside the page and above it: the folder `look` serves a page from is the film's own */
  copyFileSync(fileURLToPath(FONT), join(dir, 'late.woff2'));
  copyFileSync(fileURLToPath(FONT), join(dir, 'shots', 'late.woff2'));
  const r = await look([join(dir, 'shots/font.html'), '1', '0.5'], {});
  assert.equal(r.ok, true, r.lines.join('\n'));
  assert.ok(r.lines.some((line) => /same t, same picture/i.test(line)), r.lines.join('\n'));
  /* and look says that t was drawn again, so the page's author loads its fonts in ready */
  assert.ok(r.lines.some((line) => /drawn again/.test(line)), r.lines.join('\n'));
});

/* A page that loads inside frame(t) and waits for it, which SPEC §2 allows: drawn once per t, as before. */
const AWAIT_PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#000">
<canvas id="c" width="640" height="360"></canvas><script>
const ctx = document.getElementById('c').getContext('2d');
window.drawn = 0;
window.film = {
  duration: 2, width: 640, height: 360,
  ready: Promise.resolve(),
  async frame(t) {
    window.drawn++;
    const im = new Image(); im.src = 'pixel.png?' + t; await im.decode();
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 640, 360);
    ctx.drawImage(im, 0, 0, 640, 360);
  },
};
</script></body></html>`;
/** A 2 × 2 PNG, written as a file so that the page has to ask the host for it. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP476AARAwQCgAp7gV9rRjazwAAAABJRU5ErkJggg==', 'base64');

test('a page that awaits what it loads inside frame(t) is drawn once per t', { timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-host-await-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'page.html'), AWAIT_PAGE);
  writeFileSync(join(dir, 'pixel.png'), PIXEL);
  const site = await serve(dir);
  const browser = await launch();
  try {
    const film = await FilmPage.open(browser, site.url, 'page.html');
    await film.seek(1);
    await film.seek(0.5);
    await film.seek(1);
    assert.equal(await film.page.evaluate(() => window.drawn), 3, 'each t was drawn once');
    await film.close();
  } finally {
    await browser.close();
    await site.close();
  }
});
