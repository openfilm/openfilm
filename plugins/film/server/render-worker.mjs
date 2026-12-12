// @ts-check
/**
 * Films rendered in a process of their own (exports.mjs `render` and `drawer`): its browsers and encoders are this
 * process's, so whatever breaks in them (a browser's pipe, a crash, memory running out) ends its renders and says why,
 * and Studio keeps serving.
 *
 * Told `{ args, opts }` once: one render, then it exits; says `progress` (and `software`, when its browser draws
 * without a graphics chip), then `done` (render's result) or `failed`; `cancel` stops it. A render whose browser crashed or stopped answering is drawn once more in a new one.
 *
 * Started with `--pool` (an editing project's pages): told `{ type: 'render', id, args, opts }` for each render, at
 * any time, `{ type: 'cancel', id }` to stop one and `{ type: 'close' }` when no more come; says `progress`, `done`
 * and `failed` with the render's id. Its renders share one BrowserPool, so a browser is started once for many pages;
 * a render whose browser crashed or stopped answering is drawn once more in new browsers.
 */
import { render } from '../lib/render.mjs';
import { STUDIO_SHUTDOWN } from '../lib/render-resume.mjs';
import { FrameError, PageFrameError } from '../lib/host.mjs';
import { observeMediaCopies } from 'openfilm/kernel/seekable';

/** @param {string[]} args @param {Record<string, any>} options @param {string} [id] */
function renderForJob(args, options, id) {
  const run = () => render(args, options);
  return options.traceRoutes ? observeMediaCopies(event => process.send?.({ type: 'mediaCopy', id, event }), run) : run();
}
import { BrowserPool, browserFailed } from '../lib/browser-pool.mjs';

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
      for (let tries = 1; ; tries++) {
        try {
          const result = await renderForJob(args, {
            ...opts, signal, browsers: pool,
            ...(opts.traceRoutes ? {
              onChunkRoute: (/** @type {unknown} */ segment) => process.send?.({ type: 'chunkRoute', id, segment }),
              onWorkerLimit: (/** @type {number} */ limit) => process.send?.({ type: 'workerLimit', id, limit }),
            } : {}),
            onEncoder: (/** @type {string} */ encoder) => { process.send?.({ type: 'encoder', id, encoder }); },
            onProgress: (/** @type {number} */ done, /** @type {number} */ total) => { process.send?.({ type: 'progress', id, done, total }); },
            onPrepare: (/** @type {number} */ k) => { process.send?.({ type: 'prepare', id, k }); },
          }, id);
          await say({ type: 'done', id, result });
          return;
        } catch (e) {
          if (tries > 1 || signal.aborted || !browserFailed(e)) throw e;
          process.stderr.write(`openfilm: ${e instanceof Error ? e.message.split('\n')[0] : e}: drawn again in new browsers\n`);
        }
      }
    } catch (e) {
      await say({ type: 'failed', id, error: e instanceof Error ? e.message : String(e),
        missingFiles: process.platform === 'darwin' && e instanceof FrameError && e.missingFiles.length ? e.missingFiles : undefined,
        pageFrameFailure: e instanceof PageFrameError ? e.pageFrameFailure : undefined });
    }
  };
  process.on('message', async (/** @type {{ type?: string, id: string, args: string[], opts: Record<string, unknown> }} */ m) => {
    if (m?.type === 'render') {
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
  process.once('message', async (/** @type {{ args: string[], opts: Record<string, unknown> }} */ { args, opts }) => {
    const abort = new AbortController();
    process.on('message', (/** @type {{ type?: string }} */ m) => {
      if (m?.type === 'cancel') abort.abort();
      else if (m?.type === STUDIO_SHUTDOWN) abort.abort(STUDIO_SHUTDOWN);
    });
    try {
      let result;
      let reduced = false;
      let anotherChunkFinished = false;
      for (let tries = 1; ; tries++) {
        try {
          result = await renderForJob(args, {
            ...opts, ...(reduced ? { workers: 1 } : {}), signal: abort.signal,
            ...(opts.traceRoutes ? {
              onChunkRoute: (/** @type {{ route?: string, state?: string } | null} */ segment) => {
                if (segment?.route === 'browser' && segment.state === 'completed') anotherChunkFinished = true;
                process.send?.({ type: 'chunkRoute', segment });
              },
              onWorkerLimit: (/** @type {number} */ limit) => process.send?.({ type: 'workerLimit', limit }),
            } : {}),
            onProgress: (/** @type {number} */ done, /** @type {number} */ total) => { process.send?.({ type: 'progress', done, total }); },
            onPrepare: (/** @type {number} */ k) => { process.send?.({ type: 'prepare', k }); },
            onSoftware: () => { process.send?.({ type: 'software' }); },
            onEncoder: (/** @type {string} */ encoder) => { process.send?.({ type: 'encoder', encoder }); },
            onPhase: (/** @type {string} */ phase) => { process.send?.({ type: 'phase', phase }); },
            onAudioPhase: (/** @type {string | null} */ phase) => { process.send?.({ type: 'audioPhase', phase }); },
          });
          break;
        } catch (e) {
          if (tries > 1 || abort.signal.aborted) throw e;
          // Other segments finished, but this local video's decoder never became ready. Reuse completed work
          // and give the remaining clip one fresh browser without competing decoders.
          reduced = process.platform === 'darwin' && anotherChunkFinished && e instanceof PageFrameError && e.localVideoTimedOut;
          if (!reduced && !browserFailed(e)) throw e;
          process.send?.({ type: 'phase', phase: 'retrying' });
          process.stderr.write(`openfilm: ${e instanceof Error ? e.message.split('\n')[0] : e}: drawn again in a new browser\n`);
        }
      }
      await say({ type: 'done', result });
      process.exit(0);
    } catch (e) {
      await say({ type: 'failed', error: e instanceof Error ? e.message : String(e), code: /** @type {{ code?: string }} */ (e)?.code,
        missingFiles: process.platform === 'darwin' && e instanceof FrameError && e.missingFiles.length ? e.missingFiles : undefined,
        pageFrameFailure: e instanceof PageFrameError ? e.pageFrameFailure : undefined });
      process.exit(1);
    }
  });
}
