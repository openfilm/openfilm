// @ts-check
// Pack independent samples of one CSS-only iframe into the visible viewport.
// Each tile has the original viewport, padding and JPEG block alignment. No
// authored scripts run in the tiles. Discard the batch on any discrepancy.
import { execFile } from 'node:child_process';
import { watchPagePlanning } from './host.mjs';

/** @typedef {{x:number, y:number, width:number, height:number}} Box */

/** @param {Box} box @param {number} width @param {number} height */
export function tileLayout(box, width, height) {
  if (![width, height, box.width, box.height].every(n => Number.isSafeInteger(n) && n > 0)
    || box.width > width || box.height > height || box.width % 16 || box.height % 16) return null;
  const cols = Math.min(4, Math.floor(width / box.width));
  const rows = Math.min(Math.floor(8 / cols), Math.floor(height / box.height));
  if (cols * rows < 4) return null;
  return { cols, rows, count: cols * rows, region: { x: 0, y: 0, width: cols * box.width, height: rows * box.height } };
}

/** @param {Box} box */
function sourceOf(box) {
  const host = /** @type {any} */ (window);
  const [c, ...others] = host.__filmEditor.stage.clips().filter((/** @type {any} */ l) => l.el?.style.visibility === 'visible');
  if (others.length || !c?.win) return false;
  const frame = c.el, doc = c.win.document, r = frame.getBoundingClientRect();
  if (doc.compatMode !== 'CSS1Compat' || ![r.x,r.y,r.width,r.height].every(Number.isInteger)
    || r.width !== c.win.innerWidth || r.height !== c.win.innerHeight
    || r.x < box.x || r.y < box.y || r.right > box.x + box.width || r.bottom > box.y + box.height) return false;
  let ground = '';
  for (let el = frame; el; el = el.parentElement) {
    const css = getComputedStyle(el);
    const matrix = new DOMMatrix(css.transform === 'none' ? undefined : css.transform);
    if (!matrix.is2D || matrix.a !== 1 || matrix.b || matrix.c || matrix.d !== 1 ||
      css.rotate !== 'none' || css.scale !== 'none' || css.clip !== 'auto' || css.perspective !== 'none') return false;
    if (el !== frame && css.overflow !== 'visible') {
      const bounds = el.getBoundingClientRect();
      if (r.left < bounds.left || r.top < bounds.top || r.right > bounds.right || r.bottom > bounds.bottom) return false;
    }
    if (css.backgroundImage !== 'none' || css.boxShadow !== 'none' || css.opacity !== '1' || css.clipPath !== 'none'
      || css.maskImage !== 'none' || css.filter !== 'none' || css.mixBlendMode !== 'normal' || css.backdropFilter !== 'none'
      || css.borderRadius !== '0px' || getComputedStyle(el,'::before').content !== 'none' || getComputedStyle(el,'::after').content !== 'none') return false;
    if (css.backgroundColor !== 'rgba(0, 0, 0, 0)') {
      if (!/^rgb\(/.test(css.backgroundColor) || el !== document.body && el !== document.documentElement) return false;
      if (!ground) ground = css.backgroundColor;
    }
  }
  if (!ground || doc.querySelector('base,form,button,math,template,slot,table,details,dialog,object,embed,iframe,canvas,svg,link,video,audio,img')) return false;
  const root = doc.documentElement.cloneNode(true);
  // Keep sibling positions intact for :nth-child rules. Strip every
  // executable body and leave only inert placeholders in the sandbox.
  for (const s of root.querySelectorAll('script')) { s.type = 'application/json'; s.textContent = ''; }
  return { html: '<!doctype html>' + root.outerHTML, r: r.toJSON(), ground, animations: doc.getAnimations().length };
}

/** @param {{box: Box, cols:number, count:number, source: Exclude<ReturnType<typeof sourceOf>, false>}} options */
async function mount({ box, cols, count, source }) {
  const { r, ground, html, animations } = source;
  const host = /** @type {any} */ (window);
  const shell = document.createElement('div');
  shell.style.cssText = 'all:initial!important;position:fixed!important;display:block!important;inset:0!important;z-index:2147483647!important;overflow:hidden!important;background:'+ground+'!important';
  const shadow = shell.attachShadow({ mode: 'closed' });
  /** @type {HTMLIFrameElement[]} */
  const tiles = [];
  host.__filmTiles = { shell, tiles };
  document.body.append(shell);
  const loading = [];
  for (let i=0; i<count; i++) {
    const tile = document.createElement('iframe');
    tile.sandbox.add('allow-same-origin');
    const x = i % cols * box.width + r.x - box.x, y = Math.floor(i / cols) * box.height + r.y - box.y;
    tile.style.cssText = 'position:absolute;top:0;left:0;border:0;display:block;width:'+r.width+'px;height:'+r.height+'px;transform:translate('+x+'px,'+y+'px)';
    loading.push(new Promise(resolve => { tile.onload = () => resolve(undefined); }));
    tile.srcdoc = html;
    shadow.append(tile);
    tiles.push(tile);
  }
  await Promise.all(loading);
  for (const tile of tiles) {
    const d = tile.contentDocument;
    if (!d || [...d.scripts].some(s => s.src || s.text || s.type !== 'application/json') || d.getAnimations().length !== animations) return false;
    await d.fonts.ready;
  }
  return true;
}

/** @param {number[][]} poses */
async function pose(poses) {
  const { tiles } = /** @type {any} */ (window).__filmTiles;
  for (const [i, tile] of tiles.entries()) {
    const times = poses[Math.min(i, poses.length - 1)];
    const animations = tile.contentDocument.getAnimations();
    if (animations.length !== times.length) return false;
    for (const [j, animation] of animations.entries()) {
      animation.pause();
      animation.currentTime = times[j];
    }
  }
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  return true;
}

function unmount() {
  const host = /** @type {any} */ (window);
  host.__filmTiles?.shell.remove();
  delete host.__filmTiles;
}

/** Hash JPEG planes with the very decoder used by the delivery pipe. Neither
 * RGB re-conversion nor a tolerance is needed. @param {Buffer[]} images
 * @param {string} filter @param {AbortSignal} [signal] @returns {Promise<string[]>} */
function hashes(images, filter, signal) {
  return new Promise((resolve, reject) => {
    const proc = execFile('ffmpeg', ['-nostdin','-v','error','-xerror','-threads','2','-filter_threads','2',
      '-f','image2pipe','-c:v','mjpeg','-i','-','-vf',filter,'-fps_mode','passthrough','-threads','1','-f','framehash','-'],
      { windowsHide: true, timeout: 8000, signal, killSignal: 'SIGKILL' }, (error, out) => {
        if (error) return reject(error);
        resolve(out.trim().split(/\r?\n/).filter(line => /^0,/.test(line)).map(line => line.split(',').pop()?.trim() ?? ''));
      });
    proc.stdin?.on('error', () => {});
    for (const data of images) proc.stdin?.write(data);
    proc.stdin?.end();
  });
}

// This blank tab is owned by the painter's existing context. Keep the
// sandboxed documents out of the authored stage, including its event logs.
/** @type {WeakMap<import('playwright-core').Page, Promise<import('playwright-core').Page>>} */
const painters = new WeakMap();
/** @param {import('playwright-core').Page} page */
async function painter(page) {
  const tab = await page.context().newPage();
  await tab.route('**/*', route => route.abort());
  return tab;
}

/** @param {import('./host.mjs').FilmPage} film @param {Box} box
 * @param {number[][]} poses @param {number[]} times @param {(t:number)=>Promise<void>} seek
 * @param {()=>Promise<Buffer>} shot @param {AbortSignal} [signal] @param {(ms:number)=>void} [onCapture] */
export async function captureTiles(film, box, poses, times, seek, shot, signal, onCapture) {
  const plan = tileLayout(box, film.meta.width, film.meta.height);
  if (!plan || times.length < 16 || poses.length !== times.length) return null;
  const { cols, rows, count, region } = plan;
  const check = [0, Math.floor(times.length / 2), times.length-1];
  const frames = [], sheets = [];
  const read = /** @template T @param {Promise<T>} work */ (work) => watchPagePlanning(film.page, work, 5000);
  let bytes = 0;
  try {
    const source = await read(film.page.evaluate(sourceOf, box));
    if (!source) return null;
    for (const i of check) {
      signal?.throwIfAborted();
      await seek(times[i]);
      frames.push(await shot());
    }
    if (!painters.has(film.page)) painters.set(film.page, painter(film.page));
    const page = await read(/** @type {Promise<import('playwright-core').Page>} */ (painters.get(film.page)));
    try {
      if (!await read(page.evaluate(mount, { box, cols, count, source }))) return null;
      for (let i=0; i<times.length; i+=count) {
        signal?.throwIfAborted();
        if (!await read(page.evaluate(pose, poses.slice(i,i+count)))) return null;
        const started = performance.now();
        const image = await page.screenshot({ type:'jpeg', quality:95, clip:region, timeout:5000 });
        onCapture?.(performance.now() - started);
        if (!image.length || (bytes += image.length) > 16 * 1024 * 1024) return null;
        sheets.push(image);
      }
    } finally {
      await read(page.evaluate(unmount));
    }
    if (film.problems.length || film.externalRequests.size) return null;
    const layout = cols + 'x' + rows;
    const [ref, tiles] = await Promise.all([
      hashes(frames, 'crop='+[box.width,box.height,box.x,box.y].join(':'),signal),
      hashes(sheets, 'untile='+layout,signal),
    ]);
    if (tiles.length !== sheets.length * count || ref.length !== check.length
      || check.some((n,i) => !ref[i] || ref[i] !== tiles[n])) return null;
    return { sheets, background: frames[0], layout, region, count };
  } catch {
    const failed = painters.get(film.page);
    painters.delete(film.page);
    void failed?.then(tab => tab.close()).catch(() => {});
    signal?.throwIfAborted();
    return null;
  }
}
