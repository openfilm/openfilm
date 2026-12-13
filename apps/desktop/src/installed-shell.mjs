// On the Mac desktop, Chromium may already be usable while Playwright downloads its
// separate recording helper. Only a real launch can release waiting exports early.
// A quiet or unfamiliar installer just takes the normal child exit path.
/**
 * @param {import('node:child_process').ChildProcess} child
 * @param {() => Promise<{ close(): Promise<void> } | null>} launch
 * @param {() => void} ready
 */
export function probeInstalledShell(child, launch, ready) {
  if (!child.stdout) return () => null;
  let stopped = false;
  const stop = () => { stopped = true; };
  child.once('exit', stop);
  child.once('error', stop);
  child.stdout.on('error', stop);
  const marker = ' downloaded to ';
  let tail = '';
  /** @type {Promise<boolean> | null} */
  let attempt = null;
  child.stdout.on('data', (chunk) => {
    if (stopped || attempt) return;
    const text = tail + chunk.toString();
    tail = text.slice(1 - marker.length);
    if (text.includes(marker)) attempt = probe();
  });
  return () => attempt;

  async function probe() {
    let browser;
    try { browser = await launch(); } catch { return false; }
    if (!browser) return false;
    try {
      if (!stopped) ready();
    } finally {
      // Disposal must not keep an installer result or a waiting export pending.
      void browser.close().catch(() => {});
    }
    return true;
  }
}

// The export queue and the desktop notice must receive the same single verdict.
// Keep draining the installer so it can finish installing the recording tools.
/**
 * @param {import('node:child_process').ChildProcess} child
 * @param {Parameters<typeof probeInstalledShell>[1] | null} launch
 * @param {(message: string | null) => void} report
 */
export function watchShellInstallation(child, launch, report) {
  let finished = false;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /** @param {string | null} message */
  const finish = (message) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    report(message);
  };
  const pending = launch && probeInstalledShell(child, launch, () => finish(null));
  child.once('error', (error) => finish(error.message ?? String(error)));
  child.once('exit', (code) => {
    if (finished || code === 0) return finish(null);
    const failure = `the download stopped (${code})`;
    const attempt = pending?.();
    if (!attempt) return finish(failure);
    // A helper can fail while the shell is starting. Give only that in-flight
    // launch a short grace period. A later browser still gets closed.
    timer = setTimeout(() => finish(failure), 2000);
    timer.unref();
    void attempt.then((usable) => finish(usable ? null : failure), () => finish(failure));
  });
}
