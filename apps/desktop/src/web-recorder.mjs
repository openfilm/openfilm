// @ts-check
/**
 * What takes down a page that is played out of sight (web-watch.mjs): its picture as it is drawn and its sound as it
 * would be heard, into a file. A page of our own does it, in the same window that is never shown, and is given that one
 * page and nothing else: not the screen, no microphone. The person hears nothing of it.
 */
import { WebContentsView, session } from 'electron';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (/** @type {string} */ path) => fileURLToPath(new URL(path, import.meta.url));
/** How it is kept until the film is cut out of it: as good as what was drawn, quickly made. */
const KIND = 'video/webm;codecs=vp8,opus';
const PICTURE_BITS = 9_000_000;
const SOUND_BITS = 160_000;
/** a part this often (ms); and how long the last one is waited for */
const PART_MS = 500;
const LAST_MS = 4_000;

const SET_UP = `(${async (/** @type {string} */ kind, /** @type {number} */ picture, /** @type {number} */ sound, /** @type {number} */ w, /** @type {number} */ h) => {
  const shown = await navigator.mediaDevices.getDisplayMedia({ video: { width: { max: w }, height: { max: h }, frameRate: { ideal: 30, max: 30 } }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const made = new MediaRecorder(shown, { mimeType: kind, videoBitsPerSecond: picture, audioBitsPerSecond: sound });
  const over = /** @type {any} */ (globalThis).over;
  /* what is there now, small: the film's own part of the page, which is as large in it as goes with its shape kept */
  const seen = document.createElement('video'), small = document.createElement('canvas');
  seen.muted = true;
  seen.srcObject = new MediaStream(shown.getVideoTracks());
  void seen.play().catch(() => {});
  const still = (/** @type {number} */ side, /** @type {number} */ across, /** @type {number} */ down) => {
    const by = seen.videoWidth / w, box = side / Math.max(across, down), fw = across * box, fh = down * box;
    if (!seen.videoWidth) return null;
    small.height = 120;
    small.width = Math.max(1, Math.round((120 * across) / down));
    small.getContext('2d')?.drawImage(seen, ((side - fw) / 2) * by, ((side - fh) / 2) * by, fw * by, fh * by, 0, 0, small.width, small.height);
    return small.toDataURL('image/jpeg', 0.72);
  };
  /* in the order they came, the last before it is said that it was the last */
  let last = Promise.resolve();
  made.ondataavailable = ({ data }) => { last = last.then(async () => { if (data.size) over.part(await data.arrayBuffer()); }); };
  made.onstop = () => { shown.getTracks().forEach((track) => track.stop()); void last.then(() => over.all()); };
  Object.assign(globalThis, { made, still });
  return true;
}})`;

/**
 * @param {import('electron').WebContents} page @param {import('electron').BaseWindow} room the window both are in @param {string} file where it goes
 * @param {{ w: number, h: number, film: { w: number, h: number }, log?: (line: string) => void }} o the page's size, and the film's own
 * @returns {Promise<import('./web-watch.mjs').Recorder>}
 */
export async function recorderOf(page, room, file, { w, h, film, log = () => {} }) {
  /* kept nowhere: nothing of it is anyone's but this one's */
  const own = session.fromPartition(`openfilm-recorder-${randomUUID()}`);
  own.setPermissionRequestHandler((_contents, name, callback) => callback(name === 'display-capture' || name === 'media'));
  own.setDisplayMediaRequestHandler((_request, give) => { if (page.isDestroyed()) give({}); else give({ video: page.mainFrame, audio: page.mainFrame }); });
  const view = new WebContentsView({ webPreferences: { session: own, preload: here('./web-recorder.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, webSecurity: true, disableDialogs: true } });
  const taker = view.webContents;
  taker.setWindowOpenHandler(() => ({ action: 'deny' }));
  taker.on('will-navigate', (event) => event.preventDefault());
  room.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 16, height: 16 });
  const out = createWriteStream(file);
  let bytes = 0;
  /** @type {() => void} */
  let done = () => {};
  const all = new Promise((ended) => { done = () => ended(undefined); });
  out.on('error', (error) => { log(`browser: what a page played was not kept (${error.message})\n`); bytes = 0; done(); });
  taker.ipc.on('part', (_event, part) => { bytes += part.byteLength; out.write(Buffer.from(part)); });
  taker.ipc.on('all', () => done());
  taker.once('render-process-gone', () => done());
  /** @type {Promise<string | null> | null} */
  let ended = null;
  return {
    async start() {
      try {
        await taker.loadFile(here('./web-recorder.html'));
        await taker.executeJavaScript(`${SET_UP}(${[KIND, PICTURE_BITS, SOUND_BITS, w, h].map((one) => JSON.stringify(one)).join(', ')})`, true);
        await taker.executeJavaScript(`new Promise((begun) => { made.onstart = () => begun(true); made.start(${PART_MS}); })`);
        return true;
      } catch (error) {
        log(`browser: what a page plays could not be taken down (${error instanceof Error ? error.message : error})\n`);
        return false;
      }
    },
    /* the film is as wide as the page, and as high */
    still: () => (taker.isDestroyed() ? Promise.resolve(null) : taker.executeJavaScript(`still(${w}, ${film.w}, ${film.h})`).catch(() => null)),
    stop: () => (ended ??= (async () => {
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timer;
      try {
        if (!taker.isDestroyed()) {
          await taker.executeJavaScript("typeof made === 'object' && made.state !== 'inactive' && (made.stop(), true)").then((stops) => { if (!stops) done(); }, () => done());
          await Promise.race([all, new Promise((late) => { timer = setTimeout(late, LAST_MS); })]);
        }
      } finally {
        clearTimeout(timer);
        if (!taker.isDestroyed()) taker.close({ waitForBeforeUnload: false });
        await new Promise((closed) => { if (out.destroyed) closed(undefined); else out.end(() => closed(undefined)); });
      }
      return bytes > 0 ? file : null;
    })()),
  };
}
