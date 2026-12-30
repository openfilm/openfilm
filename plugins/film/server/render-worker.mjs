// @ts-check
/**
 * Films rendered in a process of their own (exports.mjs `render` and `drawer`): its browsers and encoders are this
 * process's, so whatever breaks in them (a browser's pipe, a crash, memory running out) ends its renders and says why,
 * and Studio keeps serving. A render is tried once here; Studio goes on with one that failed, from the chunks it kept,
 * in a new process (render-retry.mjs).
 *
 * Told `{ args, opts }` once: one render, then it exits; says `progress` (and `software`, when its browser draws
 * without a graphics chip), `kept` (the frames a render that goes on from here has), then `done` (render's result) or
 * `failed` (with what it failed for); `cancel` stops it. `memory` says what Windows can still allocate, at any time.
 *
 * Started with `--pool` (an editing project's pages): told `{ type: 'render', id, args, opts }` for each render, at
 * any time, `{ type: 'cancel', id }` to stop one and `{ type: 'close' }` when no more come; says `progress`, `done`
 * and `failed` with the render's id. Its renders share one BrowserPool, so a browser is started once for many pages.
 */
import { observeMediaCopies } from 'openfilm/kernel/seekable';
import { inheritWindowsBrowser } from 'openfilm/browser';
import { BrowserPool } from '../lib/browser-pool.mjs';
import { FrameError, GraphicsStuck, PageFrameError, VideoNotShown } from '../lib/host.mjs';
import { render } from '../lib/render.mjs';
import { STUDIO_SHUTDOWN } from '../lib/render-resume.mjs';
import { failureOf } from '../lib/render-retry.mjs';
import { tellCommitAvailable } from '../lib/windows-memory.mjs';
import { sampleRenderProgress } from './render-process.mjs';

/** @param {string[]} args @param {Record<string, any>} options @param {string} [id] */
function renderForJob(args, options, id) {
  /* a film whose video this browser never showed, or whose browser's graphics stopped answering: drawn again at once,
     as it is this process that knows to draw it another way from now on (and that has none left when it stops saying
     so) */
  /** @returns {ReturnType<typeof render>} */
  const run = () => render(args, options).catch((/** @type {unknown} */ e) => {
    if (!(e instanceof VideoNotShown || (e instanceof GraphicsStuck && e.another)) || options.signal.aborted) throw e;
    process.stderr.write(`openfilm: ${e.message}: drawn again in new browsers\n`);
    return run();
  });
  return options.traceRoutes ? observeMediaCopies(event => process.send?.({ type: 'mediaCopy', id, event }), run) : run();
}

/** What a render that failed says. @param {unknown} e */
const failed = (e) => ({ type: 'failed', error: e instanceof Error ? e.message : String(e), code: /** @type {{ code?: string }} */ (e)?.code, failure: failureOf(e),
  missingFiles: process.platform === 'darwin' && e instanceof FrameError && e.missingFiles.length ? e.missingFiles : undefined,
  pageReadyClip: e instanceof FrameError ? e.pageReadyClip : undefined,
  pageReadyReason: e instanceof FrameError ? e.pageReadyReason : undefined,
  pageFrameFailure: e instanceof PageFrameError ? e.pageFrameFailure : undefined });

/* Studio gone (it stopped, or was ended): nothing will take this render, and its browsers and encoders end with it */
process.on('disconnect', () => process.exit(1));

/** @param {unknown} message */
const say = (message) => new Promise((done) => { process.send?.(message, () => done(undefined)); });

if (process.argv.includes('--pool')) {
  const pool = new BrowserPool();
  /** @type {Map<string, { abort: AbortController, drawn: Promise<void> }>} */
  const running = new Map();
  /** @param {string} id @param {string[]} args @param {Record<string, unknown>} opts @param {AbortSignal} signal */
  const draw = async (id, args, opts, signal) => {
    try {
      const result = await renderForJob(args, {
        ...opts, signal, browsers: pool,
        ...(opts.traceRoutes ? { onChunkRoute: (/** @type {unknown} */ segment) => process.send?.({ type: 'chunkRoute', id, segment }) } : {}),
        onWorkerLimit: (/** @type {number} */ limit) => { process.send?.({ type: 'workerLimit', id, limit }); },
        onKept: (/** @type {number} */ frames, /** @type {string} */ folder) => { process.send?.({ type: 'kept', id, frames, folder }); },
        onEncoder: (/** @type {string} */ encoder) => { process.send?.({ type: 'encoder', id, encoder }); },
        onProgress: (/** @type {number} */ done, /** @type {number} */ total) => { process.send?.({ type: 'progress', id, done, total }); },
        onPrepare: (/** @type {number} */ k) => { process.send?.({ type: 'prepare', id, k }); },
      }, id);
      await say({ type: 'done', id, result });
    } catch (e) {
      await say({ ...failed(e), id });
    }
  };
  process.on('message', async (/** @type {{ type?: string, id: string, args: string[], opts: Record<string, unknown>, commit?: number }} */ m) => {
    if (m?.type === 'memory') tellCommitAvailable(m.commit);
    else if (m?.type === 'render') {
      const job = { abort: new AbortController(), drawn: Promise.resolve() };
      running.set(m.id, job);
      job.drawn = draw(m.id, m.args, m.opts, job.abort.signal).finally(() => running.delete(m.id));
    } else if (m?.type === 'cancel') {
      running.get(m.id)?.abort.abort();
    } else if (m?.type === 'close') {
      /* what is still drawing stops (its encoders and parts go with it), then every browser closes */
      for (const job of running.values()) job.abort.abort();
      await Promise.race([Promise.allSettled([...running.values()].map((j) => j.drawn)), new Promise((r) => setTimeout(r, 4000))]);
      await pool.close();
      process.exit(0);
    }
  });
} else {
  const abort = new AbortController();
  let seekingUntil = -Infinity;
  /** @param {string[]} args @param {Record<string, unknown>} opts */
  const draw = async (args, opts) => {
    try {
      const progress = (/** @type {number} */ done, /** @type {number} */ total) => { process.send?.({ type: 'progress', done, total }); };
      const result = await renderForJob(args, {
        ...opts, signal: abort.signal,
        ...(opts.stagedOutput && process.platform === 'win32' ? { seeking: () => performance.now() < seekingUntil } : {}),
        ...(opts.traceRoutes ? { onChunkRoute: (/** @type {unknown} */ segment) => process.send?.({ type: 'chunkRoute', segment }) } : {}),
        onWorkerLimit: (/** @type {number} */ limit) => process.send?.({ type: 'workerLimit', limit }),
        onKept: (/** @type {number} */ frames, /** @type {string} */ folder) => { process.send?.({ type: 'kept', frames, folder }); },
        onProgress: process.platform === 'win32' ? sampleRenderProgress(progress) : progress,
        onPrepare: (/** @type {number} */ k) => { process.send?.({ type: 'prepare', k }); },
        onSoftware: () => { process.send?.({ type: 'software' }); },
        onEncoder: (/** @type {string} */ encoder) => { process.send?.({ type: 'encoder', encoder }); },
        onPhase: (/** @type {string} */ phase) => { process.send?.({ type: 'phase', phase }); },
        onAudioPhase: (/** @type {string | null} */ phase) => { process.send?.({ type: 'audioPhase', phase }); },
      });
      await say({ type: 'done', result });
      process.exit(0);
    } catch (e) {
      await say(failed(e));
      process.exit(1);
    }
  };
  process.on('message', (/** @type {{ type?: string, args?: string[], opts: Record<string, unknown>, commit?: number, browserCheck?: Parameters<typeof inheritWindowsBrowser>[0] }} */ m) => {
    if (m?.type === 'memory') tellCommitAvailable(m.commit);
    // Hints expire even if the viewer closes, changes tabs, or loses its connection.
    else if (m?.type === 'seeking') seekingUntil = performance.now() + 360;
    else if (m?.type === 'cancel') abort.abort();
    else if (m?.type === STUDIO_SHUTDOWN) abort.abort(STUDIO_SHUTDOWN);
    else if (m?.args) {
      inheritWindowsBrowser(m.browserCheck);
      void draw(m.args, m.opts);
    }
  });
}
