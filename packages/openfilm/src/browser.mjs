/**
 * The browser pages are drawn in, on this computer: launched with the engine's switches (engine.mjs) on the GPU each
 * system draws best with, held to a share of the machine's memory (browser-memory.mjs), and every one still open
 * closed at once when Studio quits. The film's reference host (host.mjs) opens films in it; Studio's sign-in, slides and
 * `openfilm doctor` open it too.
 */
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { statSync } from 'node:fs';
import { windowsHeadlessShell } from './windows-headless-shell.mjs';
import { join } from 'node:path';
import { guard } from './browser-memory.mjs';
import { WEBGL_CONTEXTS, engineArgs } from './engine.mjs';

// Studio and its export queue share this module in the desktop utility process.
// Only the Mac desktop starts this gate, from its first browser probe through any
// installation. Once the probe launches, exports do not wait for browser cleanup.
/** @type {{ events: EventEmitter, timeout: AbortSignal } | null} */
let installing = null;

export function beginHeadlessInstallation() {
  // A stalled download gets one deadline shared by the entire export queue.
  const pending = { events: new EventEmitter(), timeout: AbortSignal.timeout(120000) };
  installing = pending;
  /** @param {string | null} error */
  return (error) => {
    if (installing === pending) installing = null;
    pending.events.emit('finished', error);
  };
}

/** @param {AbortSignal} signal */
export async function waitForHeadlessInstallation(signal) {
  signal.throwIfAborted();
  if (!installing) return;
  const { events, timeout } = installing;
  let message;
  try {
    [message] = await once(events, 'finished', { signal: AbortSignal.any([signal, timeout]) });
  } catch (error) {
    signal.throwIfAborted();
    if (timeout.aborted) throw new Error('Chromium is still downloading. Retry when the download finishes.');
    throw error;
  }
  signal.throwIfAborted();
  if (message !== null) throw new Error(`Chromium: ${message}`);
}

/**
 * A browser for pages: Playwright's headless shell by default. It draws the same pixels as the full Chromium (WebGL
 * included), is the smaller download, starts inside agents' OS sandboxes where the full Chromium cannot, and is the
 * build Studio's engine uses — one browser on the machine. A visible window needs the full Chromium (`headed`). A host
 * may pick another build, add arguments and its own environment. Each browser is held to a share of the machine's
 * memory (browser-memory.mjs): a page whose drawing takes more ends it.
 */
export async function launch({ headed = false, channel = headed ? 'chromium' : null, args: extra = [], env } = {}) {
  /* Studio registers the installation gate before it starts listening. Load
     Playwright only when the browser probe or another caller needs Chromium. */
  const { chromium } = await import('playwright-core');
  /* The engine's switches, the desktop preview's too (engine.mjs): HTML-in-Canvas, pages rastered on the GPU, and on a
     Mac Skia Graphite with a 2D canvas flushed in small batches. Playwright starts the browser with
     `--enable-features=CDPScreenshotNewSurface` (screenshots from a new surface) ahead of these, and Chromium keeps
     only the last `--enable-features`: that one is said again with the engine's, and with any the caller passes.
     2D canvases stay on the GPU. Drawn there, the same draw calls can give edges a few levels apart from one run to
     the next (Skia's caches in the GPU process are shared by every canvas and emptied by the clock), and
     `--disable-accelerated-2d-canvas` ends that for every film. It was measured and left out (Chromium 149, Apple M5,
     1080p): of the library's 46 effects drawn on a 2D canvas, 14 are drawn 17 to 57% slower with it and the two that
     blur through `ctx.filter` every frame about 90% slower (a page of 300 blurred strokes: 2.4 s a frame instead of
     0.2), the one-prompt example takes 1.4 times as long to export, with one browser or five, and every frame of
     every such page changes once. A canvas that must repeat exactly asks for the CPU itself:
     `getContext('2d', { willReadFrequently: true })`, the same pixels as the switch gives */
  const featuresOf = (/** @type {string} */ a) => (a.startsWith('--enable-features=') ? a.slice('--enable-features='.length).split(',').filter(Boolean) : []);
  const features = [...(process.env.PLAYWRIGHT_LEGACY_SCREENSHOT ? [] : ['CDPScreenshotNewSurface']), ...extra.flatMap(featuresOf)];
  const isWebglCapSwitch = (/** @type {string} */ a) => a === '--max-active-webgl-contexts' || a.startsWith('--max-active-webgl-contexts=');
  const explicitWebglCap = extra.some((a) => parseWebglCap(a) !== null);
  const cleanedExtra = extra.filter((a) => !featuresOf(a).length && (!isWebglCapSwitch(a) || parseWebglCap(a) !== null));
  const shared = engineArgs(process.platform, { features })
    .filter((a) => !explicitWebglCap || !isWebglCapSwitch(a));
  const args = ['--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars',
    ...(headed || channel ? [] : dawnSwitches(extra)),
    ...shared, ...cleanedExtra];
  const open = async (/** @type {string[]} */ angle) => {
    const switches = [...args, ...angle];
    const backend = switches.findLast((arg) => arg.startsWith('--use-angle='));
    /* a headless browser on Windows drawing through Vulkan or SwiftShader copied tiles into the tile below when its
       pages were rastered on the GPU (TILES_PAGE): there they are rastered on the CPU */
    const hasRasterTileBug = !headed && process.platform === 'win32'
      && (backend === '--use-angle=vulkan' || backend === '--use-angle=swiftshader');
    const drawing = hasRasterTileBug
      ? [...switches.filter((arg) => arg !== '--enable-gpu-rasterization' && arg !== '--disable-gpu-rasterization'), '--disable-gpu-rasterization']
      : switches;
    /* a switch of no meaning to Chromium, so its process (and every one it starts) is found to be watched */
    const marker = `--openfilm-browser=${randomUUID()}`;
    const browser = await chromium.launch({ ...(channel ? { channel } : {}), headless: !headed, args: [...drawing, marker], ...(env ? { env } : {}) });
    guard(browser, marker);
    DRAWING.set(browser, drawing.filter((a) => DRAWING_SWITCH.test(a)));
    return browser;
  };
  /* a Mac's GPU through Metal (without it, SwiftShader on the CPU), the stronger one on a Mac with two, as the preview
     asks; on Windows and Linux the first of their ways that draws (WINDOWS_WAYS, LINUX_WAYS) */
  const angle = process.env.OPENFILM_ANGLE;
  const browser = extra.some((a) => a.startsWith('--use-angle')) ? await open([])
    : angle && /^(d3d11|d3d9|gl|gles|metal|vulkan|swiftshader|default)$/.test(angle) ? await open([`--use-angle=${angle}`])
    : process.platform === 'darwin' ? await open(['--use-angle=metal', '--force_high_performance_gpu'])
    : process.platform === 'win32' ? await onWindows(open)
    : process.platform === 'linux' ? await onLinux(open)
    : await open([]);
  LIVE.add(browser);
  browser.on('disconnected', () => LIVE.delete(browser));
  return browser;
}

/**
 * The switch a headless browser needs to compile WebGPU shaders on Windows. Dawn compiles them with dxcompiler.dll,
 * which the desktop app puts beside the browser (apps/desktop/scripts/installer-files.mjs addShaderCompiler).
 * Playwright's own download comes without it: Dawn still reports an adapter there, but requestDevice() fails, so its
 * shaders are compiled with the compiler in Windows. That one has no 16-bit floats (shader-f16), which the portrait and
 * subject models are made of: they run on the CPU. A caller's own Dawn switch is left as it is.
 * @param {string[]} [extra] @param {{ platform?: NodeJS.Platform, browsers?: string }} [on] the folder of Playwright's browsers
 * @returns {string[]}
 */
export function dawnSwitches(extra = [], { platform = process.platform, browsers = process.env.PLAYWRIGHT_BROWSERS_PATH } = {}) {
  if (platform !== 'win32' || extra.some((arg) => /^--(?:enable|disable)-dawn-features=/.test(arg))) return [];
  try {
    const shell = browsers && windowsHeadlessShell(browsers);
    if (shell && statSync(join(shell, 'dxcompiler.dll'), { throwIfNoEntry: false })?.isFile()) return [];
  } catch { /* an unreadable or unknown runtime keeps the Windows compiler */ }
  return ['--disable-dawn-features=use_dxc'];
}

/** The switches each browser launch opened was given that decide how it draws, by browser. @type {WeakMap<import('playwright-core').Browser, string[]>} */
const DRAWING = new WeakMap();
/** Its backend, its chip, where its pages are rastered, where its videos are decoded, Skia's renderer, WebGL's context pool */
const DRAWING_SWITCH = /^--(use-angle=.+|force_high_performance_gpu|disable-accelerated-video-decode|(enable|disable)-gpu-rasterization|disable-skia-graphite|(?:enable|disable)-dawn-features=use_dxc|max-active-webgl-contexts=\d+)$/;
/**
 * How `browser` draws, as its switches say (an export's log says it): its backend, its chip, where its pages are
 * rastered and its videos decoded. None for a browser launch did not open.
 * @param {import('playwright-core').Browser} browser
 */
export const drawingOf = (browser) => DRAWING.get(browser) ?? [];

/** @param {string} arg @returns {number | null} */
function parseWebglCap(arg) {
  const match = /^--max-active-webgl-contexts=(\d+)$/.exec(arg);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isSafeInteger(value) && value >= 1 && value <= 65536 ? value : null;
}

/**
 * How many active WebGL contexts `browser` keeps in one renderer before evicting the oldest.
 * @param {import('playwright-core').Browser} browser
 */
export function webglContextsOf(browser) {
  let limit = WEBGL_CONTEXTS;
  for (const arg of DRAWING.get(browser) ?? []) {
    const value = parseWebglCap(arg);
    if (value !== null) limit = value;
  }
  return limit;
}

/** A renderer string that is not a GPU: WebGL drawn on the CPU. Windows' WARP is one: "Microsoft Basic Render Driver". */
export const SOFTWARE_GL = /swiftshader|llvmpipe|software|basic render/i;

/** The page's WebGL renderer as the driver names it; 'none' without WebGL. */
export const readRenderer = () => {
  const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
  if (!gl) return 'none';
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
};

/** @param {import('playwright-core').Browser} browser */
export async function rendererOf(browser) {
  const page = await browser.newPage();
  try { return await page.evaluate(readRenderer); } finally { await page.close().catch(() => {}); }
}

/* two seconds of video, red then blue, 640 × 360 at 4 fps, large enough to be decoded on the chip: H.264, and HEVC
   Main 10 (what phones and cameras such as DJI's record) */
const PRESENT_CHECKS = [
  { type: 'video/mp4; codecs="avc1.4D401E"', src: 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAANkbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAB9AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAArN0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAB9AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAoAAAAFoAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAfQAAAgAAABAAAAAAIrbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAkABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAAB1m1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAZZzdGJsAAAAunN0c2QAAAAAAAAAAQAAAKphdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAoABaABIAAAASAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAMGF2Y0MBTUAW/+EAGGdNQBbsoFAX/LgIgAAAAwCAAAAEB4sWywEABWjr48sgAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAD8QAAAUMAAAAGHN0dHMAAAAAAAAAAQAAAAgAABAAAAAAGHN0c3MAAAAAAAAAAgAAAAEAAAAFAAAAQGN0dHMAAAAAAAAABgAAAAEAACAAAAAAAQAAQAAAAAACAAAQAAAAAAEAACAAAAAAAQAAQAAAAAACAAAQAAAAABxzdHNjAAAAAAAAAAEAAAABAAAACAAAAAEAAAA0c3RzegAAAAAAAAAAAAAACAAAAGYAAAAWAAAAEwAAABMAAABlAAAAFgAAABMAAAATAAAAFHN0Y28AAAAAAAAAAQAAA5QAAAA9dWR0YQAAADVtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAAhpbHN0AAAACGZyZWUAAAFLbWRhdAAAAGJliIQAEv/+6Mn8yysv49Q3s0Yps0mnHMI9HTDq9Ryj5DaMReURDAAAAwAAAwAAAwDAA6AsaXWRAN14AAAGSADXhLQmodQXAagd4oI6hTCAEAAAAwAAAwAAAwAAAwAAAwAW8QAAABJBmiNsQQ/+qlUAAAMAAAMAOqAAAAAPQZ5BeIIfAAADAAADACThAAAADwGeYmpBDwAAAwAAAwAk4AAAAGFliIIABX/+7M9+BTcgPIv1lAh0tW5145jTpoZ4rq/03qFxGMOPJbgAAAMAAAMAAAXj8myN92IA8GNgAAAakALcEDCABQhFRBxGhnCVELHSMkAAAAMAAAMAAAMAAAMAAEBBAAAAEkGaI2xBD/6qVQAAAwAAAwA6oQAAAA9BnkF4gj8AAAMAAAMAE3EAAAAPAZ5iakEPAAADAAADACTh' },
  { type: 'video/mp4; codecs="hvc1.2.4.L90.90"', src: 'data:video/mp4;base64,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' },
];

/**
 * Whether this browser shows a paused video's frame once sought, for each kind of video it plays. On some Windows
 * computers with Vulkan the frame sought is never the one shown (every seek waits out its tries in showVideoAt,
 * timeline.mjs: five seconds a frame), or nothing is shown at all (a black video), for some only with HEVC. A video
 * this browser does not play or load says nothing either way: such footage gets a copy it plays (seekable.mjs).
 * @param {import('playwright-core').Browser} browser
 */
export async function presentsVideo(browser) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async (checks) => {
      for (const { type, src } of checks) {
        const v = document.createElement('video');
        if (!v.canPlayType(type) || typeof v.requestVideoFrameCallback !== 'function') continue;
        v.muted = true;
        v.style.cssText = 'width:320px;height:180px';
        document.body.append(v);
        const loaded = await new Promise((done) => {
          v.addEventListener('loadeddata', () => done(true), { once: true });
          v.addEventListener('error', () => done(false), { once: true });
          setTimeout(() => done(false), 5000);
          v.src = src;
        });
        /* the frame shown must be the one sought (each is a quarter second); a seek just after the file loaded may
           never present it (see showVideoAt), so it is tried again, elsewhere */
        let shown = !loaded;
        for (const t of loaded ? [1.5, 0.5, 1.25] : []) {
          shown = await new Promise((done) => {
            const next = () => v.requestVideoFrameCallback((now, meta) => (Math.abs(meta.mediaTime - t) < 0.125 ? done(true) : next()));
            next();
            setTimeout(() => done(false), 1500);
            v.currentTime = t;
          });
          if (shown) break;
        }
        v.remove();
        if (!shown) return false;
      }
      return true;
    }, PRESENT_CHECKS);
  } finally {
    await page.close();
  }
}

/* A page a headless browser on Windows drew wrong where its pages were rastered on the GPU through Vulkan or
   SwiftShader: from its third picture on, a tile's drawing was copied into the tile below (the red mark, in the tiles
   from y 512, came again under it). drawsTiles draws it as a film's page is drawn. */
const TILES_PAGE = `<!doctype html><meta charset="utf-8"><style>
html,body{width:1920px;height:1080px;margin:0;overflow:hidden;background:#04112a}
main{position:absolute;inset:0;overflow:hidden;background:#04112a}
main::after{content:"";position:absolute;inset:0;box-shadow:inset 0 0 170px 32px #000b}
.plane,.blend,svg{position:absolute}
.plane{left:-10%;right:-10%;bottom:-26%;height:76%;opacity:.45;background:#102733;transform:rotateX(62deg);transform-origin:center bottom}
.blend{inset:0;opacity:.12;background:#fff2;mix-blend-mode:soft-light}
svg{z-index:4;left:68px;top:168px}
</style><main><div class="plane"></div><div class="blend"></div>
<svg width="1320" height="790" viewBox="0 0 1320 790" fill="none">
<rect x="460" y="340" width="120" height="75" fill="#f00022"/>
<circle cx="500" cy="325" r="75" stroke="#ffb65b" pathLength="1000"/>
<circle cx="650" cy="375" r="100" stroke="#ffb65b" pathLength="1000"/>
<circle cx="800" cy="325" r="75" stroke="#ffb65b" pathLength="1000"/>
<path d="M220 280H480M975 400H1190" stroke="#59d8df" pathLength="1000"/>
<path d="M82 694H1246M132 736V52" stroke="#80bfff66"/>
</svg></main><script>
const lines = document.querySelectorAll('[pathLength]');
window.drawAt = (t) => { lines.forEach((line, i) => { line.style.strokeDasharray = String(720 + i + t * 120); }); };
</script>`;

/**
 * Whether this browser draws a page whose pictures change frame after frame where they are (TILES_PAGE, or `html`
 * drawn the same way): three frames drawn and captured one after another, as a render draws them, and in the third the
 * red mark where it is and nothing of it in the tile below.
 * @param {import('playwright-core').Browser} browser @param {string} [html]
 */
export async function drawsTiles(browser, html = TILES_PAGE) {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    /* captured as FilmPage captures: its own session holding the page's size, a clip, from the surface */
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false, screenWidth: 1920, screenHeight: 1080 });
    let data = '';
    for (const frame of [40, 41, 42]) {
      await page.evaluate((t) => new Promise((done) => {
        /** @type {any} */ (window).drawAt(t);
        requestAnimationFrame(() => requestAnimationFrame(() => done(undefined)));
      }), frame / 30);
      ({ data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1920, height: 1080, scale: 1 }, fromSurface: true, optimizeForSpeed: true }));
    }
    const [mark, below] = await page.evaluate(async (base64) => {
      const bytes = Uint8Array.fromBase64(base64);
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const ctx = /** @type {OffscreenCanvasRenderingContext2D} */ (new OffscreenCanvas(1, 1).getContext('2d'));
      return [520, 805].map((y) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.drawImage(image, 565, y, 1, 1, 0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data];
      });
    }, data);
    return Math.abs(mark[0] - 240) <= 3 && mark[1] <= 3 && Math.abs(mark[2] - 34) <= 3 && mark[3] === 255 && below[0] < 40 && below[3] === 255;
  } finally {
    await context.close().catch(() => {});
  }
}

/**
 * A way a browser is opened to draw: its switches (`args`); whether it must reach a graphics chip (`gpu`: its WebGL
 * renderer one, not software) and show a video's frames once sought (presentsVideo); whether its pages are rastered
 * on that chip and must draw TILES_PAGE right (`tiles`). A way without `gpu` is taken as it is.
 * @typedef {{ args: string[], gpu: boolean, tiles?: boolean }} Way
 */

const DECODED = '--disable-accelerated-video-decode';

/**
 * Windows. Direct3D 11 first, as the desktop app's preview draws (Chromium's own backend on Windows), on the stronger
 * graphics chip: `--force_high_performance_gpu` makes Chromium take the adapter Windows ranks first for performance,
 * the discrete one on a laptop with two, where Direct3D took the integrated one by itself (#64). Its pages are
 * rastered on that chip, and it is taken when it shows a video's frames and draws TILES_PAGE right; else the same
 * with videos decoded on the CPU. Headless Chromium picks no backend by itself on Windows: without one WebGL is drawn
 * by SwiftShader, on the CPU.
 *
 * Then Vulkan, the first way until December 2026: its pages are rastered on the CPU in a headless browser (on the GPU
 * it copied tiles into the tile below, launch's hasRasterTileBug), then Vulkan with videos decoded on the CPU, then
 * the default. A virtual machine or a CI runner reaches no GPU either way (WARP, Microsoft's software Direct3D, is
 * no GPU; nor is SwiftShader's Vulkan).
 * @type {Way[]}
 */
export const WINDOWS_WAYS = [
  { args: ['--use-angle=d3d11', '--force_high_performance_gpu'], gpu: true, tiles: true },
  { args: ['--use-angle=d3d11', '--force_high_performance_gpu', DECODED], gpu: true, tiles: true },
  { args: ['--use-angle=vulkan'], gpu: true },
  { args: ['--use-angle=vulkan', DECODED], gpu: true },
  { args: [], gpu: false },
];

/**
 * Linux: Vulkan, then Vulkan with videos decoded on the CPU, then the default. Chromium's own GPU setup can fail as a
 * headless browser starts (an NVIDIA GPU with a Vulkan driver: the GPU process logs "Creation of StagingBuffer's
 * SharedImage failed"), and every WebGL context made in its first second is lost, back a second later on SwiftShader
 * or never when the page does not handle the event: `look` showed white canvases and a render white frames (#458).
 * With no GPU the default stays: it draws 2D canvases on the CPU, where SwiftShader asked for by name draws them far
 * slower.
 * @type {Way[]}
 */
export const LINUX_WAYS = [
  { args: ['--use-angle=vulkan'], gpu: true },
  { args: ['--use-angle=vulkan', DECODED], gpu: true },
  { args: [], gpu: false },
];

/**
 * The first of `ways` that draws on this computer, found once by the first browser and taken by every later one
 * (browsers opened at the same time wait for it): opened, its renderer read, its videos and tiles checked as its way
 * asks. A backend that reached no GPU, or drew tiles wrong, is not tried again with other switches.
 * @param {Way[]} ways the last of them taken as it is
 * @param {{ renderer?: (browser: import('playwright-core').Browser) => Promise<string>,
 *   presents?: (browser: import('playwright-core').Browser) => Promise<boolean>,
 *   tiles?: (browser: import('playwright-core').Browser) => Promise<boolean> }} [checks]
 */
export function firstWay(ways, { renderer = rendererOf, presents = presentsVideo, tiles = drawsTiles } = {}) {
  /** @type {Promise<Way> | null} what every browser after the first is opened with */
  let chosen = null;
  /* the first of the ways still tried: past those whose videos a film never saw (videoNotShown), or whose graphics
     stopped answering (graphicsStuck) */
  let from = 0;
  /** @type {{renderer: string, version: string, at: number} | undefined} */
  let verified;
  /** @param {(angle: string[]) => Promise<import('playwright-core').Browser>} open */
  const pick = async (open) => {
    if (chosen) return open((await chosen).args);
    /** @type {(way: Way) => void} */
    let choose = () => {};
    chosen = new Promise((r) => { choose = r; });
    const read = (/** @type {import('playwright-core').Browser} */ b) => inTime(renderer(b), 30_000, 'no renderer').catch(() => 'none');
    const shows = (/** @type {import('playwright-core').Browser} */ b) => inTime(presents(b), 30_000, '').catch(() => null);
    const draws = (/** @type {import('playwright-core').Browser} */ b) => inTime(tiles(b), 30_000, '').catch(() => false);
    /** backends (their `--use-angle`) that reached no GPU, or drew tiles wrong on it */
    const noGpu = new Set(), wrongTiles = new Set();
    const last = ways.at(-1) ?? { args: [], gpu: false };
    for (const way of ways.slice(from)) {
      if (!way.gpu) {
        choose(way);
        return open(way.args);
      }
      const backend = way.args.find((a) => a.startsWith('--use-angle=')) ?? '';
      if (noGpu.has(backend) || (way.tiles && wrongTiles.has(backend))) continue;
      const browser = await open(way.args).catch(() => null);
      const gpu = browser ? await read(browser) : 'none';
      if (!browser || gpu === 'none' || SOFTWARE_GL.test(gpu)) {
        noGpu.add(backend);
        await browser?.close().catch(() => {});
        continue;
      }
      // A freshly launched Studio has already tested this exact D3D11
      // backend. Always read the worker's actual adapter before reuse.
      const version = way === ways[0] && way.tiles ? browser.version?.() : undefined;
      if (version && verified && verified.renderer === gpu && verified.version === version
          && Date.now() >= verified.at && Date.now() - verified.at <= 60_000) {
        choose(way);
        return browser;
      }
      // The video and tile tests use independent contexts. Run them on
      // the same adapter concurrently, preserving decoder fallback order.
      const [videoOK, tilesOK] = await Promise.all([shows(browser), way.tiles ? draws(browser) : true]);
      if (videoOK === false) {
        await browser.close().catch(() => {});
        continue;
      }
      if (!tilesOK) {
        wrongTiles.add(backend);
        await browser.close().catch(() => {});
        continue;
      }
      // A timed-out video test is inconclusive. As before allow this
      // launch to try the film, but never pass that result to a child.
      if (version && videoOK) verified = { version, renderer: gpu, at: Date.now() };
      choose(way);
      return browser;
    }
    choose(last);
    return open(last.args);
  };
  pick.verified = () => verified;
  /** @param {typeof verified} result */
  pick.inherit = result => { if (!chosen && !from) verified = result; };
  /**
   * A film's video frames were never seen in browsers whose way decodes them on the GPU, though its check passed
   * (footage it does not tell, as the check's clips do): the browsers opened from now on take the ways after it, the
   * same backend decoding them on the CPU first. Whether there was one.
   */
  pick.videoNotShown = async () => {
    const was = chosen && await chosen;
    if (!was || !was.gpu || was.args.includes(DECODED)) return false;
    from = ways.indexOf(was) + 1;
    verified = undefined;
    chosen = null;
    return true;
  };
  /**
   * A page in a browser of the way taken never said which chip draws it (FilmPage.gpu): its graphics stopped answering,
   * the GPU process or its driver. The browsers opened from now on take the ways after it: the same backend with videos
   * decoded on the CPU first, then the next backend, then the CPU. Whether they draw another way. `drawing`: the
   * switches of the browser whose page it was (drawingOf); one opened a way they are past already (another render's
   * page, stuck at the same time) moves them no further.
   * @param {string[]} [drawing]
   */
  pick.graphicsStuck = async (drawing = []) => {
    const was = chosen && await chosen;
    const its = drawing.length ? ways.findIndex((w) => w.args.every((a) => drawing.includes(a))
      && drawing.includes(DECODED) === w.args.includes(DECODED)) : -1;
    if (its >= 0 && its < (was ? ways.indexOf(was) : from)) return true;
    if (!was || !was.gpu) return false;
    from = ways.indexOf(was) + 1;
    chosen = null;
    return true;
  };
  return pick;
}
const onWindows = firstWay(WINDOWS_WAYS);
// Only IPC between Studio and its short-lived renderer. No persistent
// cache or launch switches are accepted from the project.
export const verifiedWindowsBrowser = onWindows.verified;
export const inheritWindowsBrowser = onWindows.inherit;
const onLinux = firstWay(LINUX_WAYS);

/** A film's video frames were never seen (FilmPage.seek): on Windows and Linux, browsers opened from now on show video another way. */
export const videoNotShown = () => (process.platform === 'win32' ? onWindows.videoNotShown()
  : process.platform === 'linux' ? onLinux.videoNotShown() : Promise.resolve(false));

/**
 * A page's graphics stopped answering (FilmPage.gpu): on Windows and Linux, browsers opened from now on draw another
 * way. `drawing`: its browser's switches (drawingOf).
 * @param {string[]} [drawing]
 */
export const graphicsStuck = (drawing) => (process.platform === 'win32' ? onWindows.graphicsStuck(drawing)
  : process.platform === 'linux' ? onLinux.graphicsStuck(drawing) : Promise.resolve(false));

/** Every browser launch() opened and that is still open. */
const LIVE = new Set();
/** Close them all: what waits on one (a render, a poster) fails at once instead of never answering. */
export async function closeBrowsers() {
  await Promise.allSettled([...LIVE].map((b) => b.close()));
}

/** `work`, or a failure once `ms` passed without it (`why`). */
function inTime(work, ms, why) {
  let timer;
  const late = new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(why)), ms); });
  work.catch(() => {});
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
