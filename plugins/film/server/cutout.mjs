import { randomUUID } from 'node:crypto';
import { readCutout, trackCutout } from '../lib/track-cutout.mjs';
import { trackSpec } from '../lib/vision-track.mjs';
import { eraseVideo } from '../lib/erase-video.mjs';

// The editor owns one cancellable run per project. A disappearing window
// cannot leave an expensive tracking pass running indefinitely.
const jobs = new Map();
export function stopTracking() {
  for (const { controller, timer } of jobs.values()) { clearTimeout(timer); controller.abort(); }
  jobs.clear();
}

export async function cutoutRequest(root, request) {
  const { action, token, spec, id, frame } = request ?? {};
  if (action === 'read') return readCutout(root, id, frame);
  let job = jobs.get(root);
  if (action === 'start' || action === 'preview' || action === 'erase') {
    const input = trackSpec(spec);
    if (job?.status.running) throw new Error('A tracking pass is already running in this project.');
    if (job) clearTimeout(job.timer);
    const controller = new AbortController();
    const status = { token: randomUUID(), running: true };
    job = { controller, status };
    jobs.set(root, job);
    const options = { signal: controller.signal, progress: delta => Object.assign(status, delta) };
    const run = action === 'erase' ? eraseVideo(root, id, input, { ...options, reference: request.reference, strokes: request.strokes })
      : trackCutout(root, input, { ...options, single: action === 'preview' });
    void run.then(result => Object.assign(status, result, { running: false }),
      error => Object.assign(status, { error: error.message, running: false }));
  } else if (!job || job.status.token !== token) throw new Error('The tracking session has ended.');
  else if (action === 'cancel') {
    job.controller.abort();
    clearTimeout(job.timer);
    jobs.delete(root);
    return { running: false };
  } else if (action !== 'status') throw new Error('Unknown cutout action.');
  clearTimeout(job.timer);
  job.timer = setTimeout(() => {
    if (jobs.get(root) === job) { job.controller.abort(); jobs.delete(root); }
  }, 120000);
  job.timer.unref();
  return job.status;
}
