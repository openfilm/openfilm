/**
 * The browser pages are drawn in, on this computer: launched with the engine's switches (engine.mjs) on the GPU each
 * system draws best with, held to a share of the machine's memory (browser-memory.mjs), and every one still open
 * closed at once when Studio quits. The film's reference host (host.mjs) opens films in it; Studio's sign-in, slides and
 * `openfilm doctor` open it too.
 */
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';
import { guard } from './browser-memory.mjs';
import { engineArgs } from './engine.mjs';

/**
 * A browser for pages: Playwright's headless shell by default. It draws the same pixels as the full Chromium (WebGL
 * included), is the smaller download, starts inside agents' OS sandboxes where the full Chromium cannot, and is the
 * build Studio's engine uses — one browser on the machine. A visible window needs the full Chromium (`headed`). A host
 * may pick another build, add arguments and its own environment. Each browser is held to a share of the machine's
 * memory (browser-memory.mjs): a page whose drawing takes more ends it.
 */
export async function launch({ headed = false, channel = headed ? 'chromium' : null, args: extra = [], env } = {}) {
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
  const args = ['--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars',
    ...engineArgs(process.platform, { features }), ...extra.filter((a) => !featuresOf(a).length)];
  const open = async (/** @type {string[]} */ angle) => {
    const switches = [...args, ...angle];
    const backend = switches.findLast((arg) => arg.startsWith('--use-angle='));
    const hasRasterTileBug = !headed && process.platform === 'win32'
      && (backend === '--use-angle=vulkan' || backend === '--use-angle=swiftshader');
    const drawing = hasRasterTileBug
      ? [...switches.filter((arg) => arg !== '--enable-gpu-rasterization' && arg !== '--disable-gpu-rasterization'), '--disable-gpu-rasterization']
      : switches;
    /* a switch of no meaning to Chromium, so its process (and every one it starts) is found to be watched */
    const marker = `--openfilm-browser=${randomUUID()}`;
    const browser = await chromium.launch({ ...(channel ? { channel } : {}), headless: !headed, args: [...drawing, marker], ...(env ? { env } : {}) });
    guard(browser, marker);
    return browser;
  };
  /* a Mac's GPU through Metal (without it, SwiftShader on the CPU), the stronger one on a Mac with two, as the preview asks */
  const forcedAngle = process.env.OPENFILM_ANGLE ? [`--use-angle=${process.env.OPENFILM_ANGLE}`] : null;
  const browser = extra.some((a) => a.startsWith('--use-angle')) ? await open([])
    : forcedAngle ? await open(forcedAngle)
    : process.platform === 'darwin' ? await open(['--use-angle=metal', '--force_high_performance_gpu'])
    : process.platform === 'win32' ? await onWindows(open)
    : process.platform === 'linux' ? await onLinux(open)
    : await open([]);
  LIVE.add(browser);
  browser.on('disconnected', () => LIVE.delete(browser));
  return browser;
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
async function rendererOf(browser) {
  const page = await browser.newPage();
  try { return await page.evaluate(readRenderer); } finally { await page.close(); }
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

/** The device id in an ANGLE renderer string (`(0x00002489)`), the same GPU's through Vulkan and D3D11. */
const deviceOf = (/** @type {string} */ renderer) => {
  const id = /\(0x([0-9a-f]+)\)/i.exec(renderer);
  return id ? parseInt(id[1], 16) : null;
};

/**
 * Windows: headless Chromium picks no ANGLE backend by itself and draws WebGL with SwiftShader, on the CPU. Vulkan
 * reaches the GPU (on a laptop with two, the discrete one: d3d11 and gl take the integrated one). A virtual machine, a
 * CI runner or a computer without a Vulkan driver has none, so the first browser reads its renderer once: when Vulkan
 * did not start, or is software too, it and every later browser take Direct3D when that reaches a GPU (a computer
 * whose driver has no Vulkan), else Chromium's default.
 *
 * Vulkan on a GPU may still never show a video's frames (presentsVideo). Then Direct3D is taken when it reaches the
 * same GPU (a computer with one), else Vulkan with videos decoded on the CPU, else Direct3D on the other GPU; each only
 * when it shows them. When none does, the default.
 *
 * Linux takes the same way without Direct3D (`direct: false`). There Chromium's own GPU setup can fail as a headless
 * browser starts (an NVIDIA GPU with a Vulkan driver: the GPU process logs "Creation of StagingBuffer's SharedImage
 * failed"), and every WebGL context made in its first second is lost, back a second later on SwiftShader or never when
 * the page does not handle the event: `look` showed white canvases and a render white frames (#458). With no GPU the
 * default stays: it draws 2D canvases on the CPU, where SwiftShader asked for by name draws them far slower.
 * @param {(browser: import('playwright-core').Browser) => Promise<string>} [renderer]
 * @param {(browser: import('playwright-core').Browser) => Promise<boolean>} [presents]
 * @param {{ direct?: boolean }} [options] `direct`: whether Direct3D is tried (Windows only)
 */
/** A renderer string that is likely an integrated GPU on a dual-GPU Windows laptop (where Vulkan may reach a discrete GPU). */
const INTEGRATED_GL = /\bintel\(r\)\s+(?:uhd|hd|iris)|radeon\(tm\)\s+graphics|amd\s+radeon\s+graphics\b/i;

export function vulkanFirst(renderer = rendererOf, presents = presentsVideo, { direct: hasDirect = true, preferDirect = false } = {}) {
  /** @type {Promise<string[]> | null} what every browser after the first is opened with */
  let chosen = null;
  /* false once a film's videos were never seen in Vulkan's browsers (videoNotShown): its check is not trusted again */
  let vulkanVideo = true;
  /** @param {(angle: string[]) => Promise<import('playwright-core').Browser>} open */
  const pick = async (open) => {
    if (chosen) return open(await chosen);
    /** @type {(angle: string[]) => void} */
    let choose = () => {};
    chosen = new Promise((r) => { choose = r; });
    const read = (/** @type {import('playwright-core').Browser} */ b) => inTime(renderer(b), 30_000, 'no renderer').catch(() => 'none');
    const shows = (/** @type {import('playwright-core').Browser} */ b) => inTime(presents(b), 30_000, '').catch(() => true);
    const vulkan = ['--use-angle=vulkan'];
    const d3d11 = ['--use-angle=d3d11'];
    const d3d11High = ['--use-angle=d3d11', '--force_high_performance_gpu'];
    const openDirect = async () => (hasDirect ? open(preferDirect ? d3d11High : d3d11).catch(() => null) : null);
    /* Windows desktop/dGPU: Direct3D 11 keeps --enable-gpu-rasterization enabled (Vulkan headless hits hasRasterTileBug
       and falls back to CPU rasterization). Try D3D11 first; if it already reaches a discrete GPU and shows video, keep it.
       If D3D11 lands on an integrated GPU, probe Vulkan to see if a discrete GPU is available. */
    if (preferDirect && hasDirect) {
      const direct = await openDirect();
      const directGpu = direct ? await read(direct) : 'none';
      const directOk = Boolean(direct) && directGpu !== 'none' && !SOFTWARE_GL.test(directGpu);
      if (directOk && !INTEGRATED_GL.test(directGpu) && await shows(/** @type {import('playwright-core').Browser} */ (direct))) {
        choose(d3d11High);
        return /** @type {import('playwright-core').Browser} */ (direct);
      }
      if (directOk && await shows(/** @type {import('playwright-core').Browser} */ (direct))) {
        const vk = await open(vulkan).catch(() => null);
        const vkGpu = vk ? await read(vk) : 'none';
        if (vk && vkGpu !== 'none' && !SOFTWARE_GL.test(vkGpu) && deviceOf(vkGpu) !== deviceOf(directGpu) && !INTEGRATED_GL.test(vkGpu) && vulkanVideo && await shows(vk)) {
          await direct?.close().catch(() => {});
          choose(vulkan);
          return vk;
        }
        await vk?.close().catch(() => {});
        choose(d3d11High);
        return /** @type {import('playwright-core').Browser} */ (direct);
      }
      await direct?.close().catch(() => {});
    }
    const browser = await open(vulkan).catch(() => null);
    const gpu = browser ? await read(browser) : 'none';
    if (!browser || gpu === 'none' || SOFTWARE_GL.test(gpu)) {
      await browser?.close().catch(() => {});
      /* no Vulkan on a GPU (an older driver, or none for it): Direct3D reaches the GPU of most such computers, and is
         taken when it does and shows a video's frames; else the default, on the CPU */
      const direct = await openDirect();
      const directGpu = direct ? await read(direct) : 'none';
      if (direct && directGpu !== 'none' && !SOFTWARE_GL.test(directGpu) && await shows(direct)) {
        choose(d3d11);
        return direct;
      }
      await direct?.close().catch(() => {});
      choose([]);
      return open([]);
    }
    if (vulkanVideo && await shows(browser)) {
      choose(vulkan);
      return browser;
    }
    await browser.close().catch(() => {});
    /* Direct3D, asked for by name (the default is SwiftShader, on the CPU): first on the same GPU, a computer with one */
    const direct = await openDirect();
    const directGpu = direct ? await read(direct) : 'none';
    /** @type {boolean | null} */
    let directShows = null;
    const directShown = async () => (directShows ??= Boolean(direct) && await shows(/** @type {import('playwright-core').Browser} */ (direct)));
    if (deviceOf(gpu) != null && deviceOf(directGpu) === deviceOf(gpu) && await directShown()) {
      choose(d3d11);
      return /** @type {import('playwright-core').Browser} */ (direct);
    }
    /* then Vulkan with videos decoded on the CPU: pages stay on its GPU, the discrete one on a laptop with two (#64) */
    const decoded = [...vulkan, '--disable-accelerated-video-decode'];
    const cpu = await open(decoded).catch(() => null);
    if (cpu && await shows(cpu)) {
      await direct?.close().catch(() => {});
      choose(decoded);
      return cpu;
    }
    await cpu?.close().catch(() => {});
    /* then Direct3D on the other GPU, still not the CPU */
    if (direct && directGpu !== 'none' && !SOFTWARE_GL.test(directGpu) && await directShown()) {
      choose(d3d11);
      return direct;
    }
    await direct?.close().catch(() => {});
    choose([]);
    return open([]);
  };
  /**
   * A film's video frames were never seen in browsers opened with Vulkan, though its check passed (footage it does
   * not tell, as the check's clips do): the browsers opened from now on take the next way. Whether there was one.
   */
  pick.videoNotShown = async () => {
    const was = chosen && await chosen;
    if (!was || was.join() !== '--use-angle=vulkan') return false;
    vulkanVideo = false;
    chosen = null;
    return true;
  };
  return pick;
}
const onWindows = vulkanFirst(rendererOf, presentsVideo, { direct: true, preferDirect: true });
const onLinux = vulkanFirst(rendererOf, presentsVideo, { direct: false });

/** A film's video frames were never seen (FilmPage.seek): on Windows and Linux, browsers opened from now on show video another way. */
export const videoNotShown = () => (process.platform === 'win32' ? onWindows.videoNotShown()
  : process.platform === 'linux' ? onLinux.videoNotShown() : Promise.resolve(false));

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
