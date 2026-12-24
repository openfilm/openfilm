/* The app's own browser without the rest of the app, for web-watch.test.mjs: each page it is given (PAGES) is watched as
   for a film like its video, and what came of it is said as a line of JSON. Nothing of it is seen. */
import { app, BaseWindow, webContents } from 'electron';
import { createBrowser } from '../src/browser.mjs';

const { SITE = '', SERVICE = '', DATA = '', PAGES = '' } = process.env;
app.setActivationPolicy?.('accessory');
app.dock?.hide();
app.setPath('userData', DATA);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP web.test 127.0.0.1');
app.commandLine.appendSwitch('no-proxy-server');
/* what plays a page is a window of its own, closed before the next one's */
app.on('window-all-closed', () => {});
const say = (/** @type {unknown} */ one) => { process.stdout.write(`${JSON.stringify(one)}\n`); };

async function go() {
  await app.whenReady();
  const browser = createBrowser({
    window: () => null, dataDir: DATA, ownOrigins: () => [SERVICE], language: () => 'en', productName: 'OpenFilm', tell() {}, log: (line) => { say({ log: line.trim() }); },
    library: { changed() {}, open() {}, follow() {}, ask: async (path, { body } = {}) => (await fetch(`${SERVICE}${path}`, { method: 'POST', body: JSON.stringify(body) })).json() },
  });
  for (const at of PAGES.split(',')) {
    /** @type {string[]} */
    const steps = [];
    const got = await browser.watch(`${SITE}${at}`, (now) => { if (steps.at(-1) !== now.do) steps.push(now.do); });
    say({ at, steps, got, left: [webContents.getAllWebContents().length, BaseWindow.getAllWindows().length] });
  }
  const last = browser.watch(`${SITE}${PAGES.split(',')[0]}`, () => {}, 'left'), since = Date.now();
  /* one beside it, for another agent, goes on */
  const beside = browser.watch(`${SITE}${PAGES.split(',')[0]}?beside`, () => {}, 'beside');
  setTimeout(() => { browser.watchAway('left'); }, 2500);
  const got = await last, ms = Date.now() - since - 2500;
  say({ at: 'beside', steps: [], got: await beside });
  /* its page is closed as soon as it is told, and gone a moment later */
  await new Promise((done) => { setTimeout(done, 400); });
  say({ at: 'given up', got, ms, left: [webContents.getAllWebContents().length, BaseWindow.getAllWindows().length] });
  app.exit(0);
}
/* not waited for: the app is ready only once this file has been read to its end */
go().catch((error) => { say({ log: String(error?.stack ?? error) }); app.exit(1); });
