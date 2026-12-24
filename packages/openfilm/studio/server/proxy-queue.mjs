// @ts-check
/** @typedef {{ state:'waiting'|'making'|'ready'|'failed', ratio?:number, needed?:true, reason?:string }} ProxyState */
/** @typedef {{ extra:boolean, cuda:(active:boolean)=>void }} ProxyRun */
/** @typedef {ProxyState & {
 * make?:(signal:AbortSignal, run:ProxyRun)=>Promise<void>, stop?:AbortController,
 * window?:boolean, source?:{file:string,dev:number,cache:string,timeline:boolean}, cuda?:boolean
 * }} ProxyJob */

/** Why a proxy failed, in a line: ffmpeg's last words but its closing "Conversion failed!". */
function reasonOf(/** @type {unknown} */ error) {
  const lines = String(/** @type {{ message?: unknown }} */ (error)?.message ?? error).split('\n').map((l) => l.trim()).filter((l) => l && !/^conversion failed!?$/i.test(l));
  return (lines.at(-1) ?? 'ffmpeg failed').slice(0, 300);
}

/**
 * Required playback copies take priority and run alone. A pair of optional
 * copies can overlap only after the first has entered its CUDA path.
 * @param {()=>'on'|'held'|'off'} policy
 * @param {(a:ProxyJob,b:ProxyJob)=>boolean} canShare
 */
export function proxyQueue(policy, canShare) {
  /** @type {Map<string,ProxyJob>} */
  const jobs = new Map();
  // Even a removed parts job owns its output until its child has closed.
  /** @type {Map<string,ProxyJob>} */
  const writing = new Map();

  /** @param {string} out @param {ProxyJob} job @param {boolean} extra */
  async function start(out, job, extra) {
    writing.set(out, job);
    const stop = job.stop = new AbortController();
    job.state = 'making';
    job.ratio = 0;
    try {
      await job.make?.(stop.signal, { extra, cuda: active => {
        job.cuda = active;
        if (active && !stop.signal.aborted) drain();
      } });
      job.state = 'ready';
      if (jobs.get(out) === job) jobs.delete(out);
    } catch (error) {
      if (stop.signal.aborted || extra) {
        // A spare session can be refused even after a successful probe.
        // Retry through the normal serial fallback without disabling CUDA.
        if (!stop.signal.aborted) delete job.source;
        job.state = 'waiting';
        delete job.ratio;
      } else {
        job.state = 'failed';
        job.reason = reasonOf(error);
      }
    } finally {
      // A stale provisional window must not block a later edit from retrying it.
      if (job.window && job.state === 'failed' && jobs.get(out) === job) jobs.delete(out);
      if (job.state !== 'waiting') delete job.make;
      delete job.stop;
      delete job.cuda;
      writing.delete(out);
      drain();
    }
  }

  function drain() {
    const mode = policy();
    const waiting = [...jobs.entries()].filter(([, job]) => job.state === 'waiting');
    const urgent = waiting.find(([, job]) => job.needed);
    const first = writing.values().next().value;
    // At playback/export start let the oldest ordinary copy finish. A brief
    // drag window is speculative and can be retried after the hold.
    let keep = mode !== 'off' && !urgent && ![...writing.values()].some(job => job.needed);
    for (const job of writing.values()) {
      if (job.needed) continue;
      if (!keep || (mode === 'held' && job.window)) job.stop?.abort();
      if (mode === 'held') keep = false;
    }
    // A small playhead window is useful before the remaining minutes of any one camera.
    const next = urgent ?? (mode === 'on' ? waiting.find(([, job]) => job.window) ?? waiting[0] : undefined);
    if (!next || writing.size >= 2 || writing.has(next[0])) return;
    const [out, job] = next;
    if (first && (job.needed || first.needed || !!first.window !== !!job.window || first.stop?.signal.aborted || !first.cuda ||
      !first.source || !job.source || first.source.timeline !== job.source.timeline || !canShare(first, job))) return;
    void start(out, job, !!first);
  }
  return { jobs, drain };
}
