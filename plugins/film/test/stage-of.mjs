// @ts-check
/**
 * A film served with Studio's stage in it (server/stage.js), the page itself standing in for the editor (its own
 * origin): what a test of the stage, or of a plugin that builds on it (Cut's paste), asks it (`ask`). The film
 * library's package gives it as `@openfilm/film/testing`.
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { HOST_FLAG, folderFiles, launch } from '../lib/host.mjs';

const STAGE = readFileSync(new URL('../server/stage.js', import.meta.url), 'utf8');

/** A film served with Studio's stage in it, the page itself standing in for the editor (its own origin). */
export async function stageOf(dir, query = '') {
  let files = null;
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!files(req, res, url.pathname, url.searchParams)) res.writeHead(403).end();
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const origin = `http://127.0.0.1:${server.address().port}`;
  files = folderFiles(dir, { timelineInject: `<script>${HOST_FLAG}</script><script>${STAGE.replaceAll('__EDITOR__', JSON.stringify(origin))}</script>` });
  const browser = await launch();
  const close = async () => { await browser.close(); server.closeAllConnections?.(); server.close(); };
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
  /* a setup that fails closes what it opened: a browser left open keeps the test file, and the run, from ending */
  try {
    await page.goto(`${origin}/film.html${query}`);
    /* window.film may not be there yet when the page has loaded */
    await page.waitForFunction(() => Boolean(window.film));
    await page.evaluate(async () => { await window.film.ready; await window.film.frame(0.5); });
  } catch (e) {
    await close();
    throw e;
  }
  let seq = 0;
  /** Ask the stage what the editor asks it. */
  const ask = (op, args) => page.evaluate(({ op, args, seq }) => new Promise((done) => {
    const hear = (e) => {
      if (e.data?.source !== 'openfilm-film' || e.data.type !== 'stage' || e.data.seq !== seq) return;
      window.removeEventListener('message', hear);
      done(e.data.error ? { error: e.data.error } : e.data.result);
    };
    window.addEventListener('message', hear);
    window.postMessage({ source: 'openfilm-studio', type: 'stage', seq, op, ...args }, '*');
  }), { op, args, seq: ++seq });
  return { ask, page, close, browser };
}

/** The browser the film's pages are drawn in, as its tests launch it. */
export { launch } from '../lib/host.mjs';
