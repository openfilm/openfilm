/**
 * The computer kept from sleeping while an agent or a desktop export works. A turn can run for hours with nobody at the computer (a batch of
 * episodes overnight); asleep, its model's connection and its commands stop and the turn fails. Kept awake only while a
 * turn runs, and only the system: the screen still dims, turns off and locks as set (`prevent-app-suspension`, not
 * `prevent-display-sleep`). Once the last turn ends the computer sleeps as it would. A closed laptop lid still sleeps.
 *
 * Reads no Electron module, so `node --test` can use it: main.mjs gives it Electron's powerSaveBlocker.
 */

/**
 * @param {{ start: (type: 'prevent-app-suspension') => number, stop: (id: number) => unknown, isStarted: (id: number) => boolean }} blocker
 * @param {(awake: boolean) => void} [onChange] told each time it starts or stops keeping the computer awake
 */
export function keepAwake(blocker, onChange = () => {}) {
  /** @type {number | null} */
  let id = null;
  const reasons = new Set();
  return {
    /** A reason stays active independently until its owner clears it. */
    set(/** @type {boolean} */ on, reason = 'agent') {
      if (on) reasons.add(reason);
      else reasons.delete(reason);
      if (reasons.size && (id === null || !blocker.isStarted(id))) {
        id = blocker.start('prevent-app-suspension');
        onChange(true);
      } else if (!reasons.size && id !== null) {
        if (blocker.isStarted(id)) blocker.stop(id);
        id = null;
        onChange(false);
      }
      return id !== null;
    },
  };
}

/**
 * A Mac window's Dock progress while Studio actually has outstanding exports. A project can
 * run after its tab closes; without a measured fraction, keep the native bar indeterminate.
 * @param {boolean} active @param {{ exporting: number | null, exportStage?: string }[]} tabs
 */
export function exportDockProgress(active, tabs) {
  if (!active) return -1;
  const reported = tabs.filter(tab => Number.isFinite(tab.exporting));
  if (!reported.length || reported.every(tab => tab.exporting === 0 && tab.exportStage)) return 2;
  const total = reported.reduce((sum, tab) => sum + Math.min(1, Math.max(0, tab.exporting ?? 0)), 0);
  return total / reported.length;
}

/** Observe live Film queue transitions in Studio. Only active-state changes and newly completed jobs cross processes.
 * @param {(active: boolean) => void} changed
 * @param {(project: string) => void} [completed] */
export function watchExportActivity(changed, completed) {
  const active = new Set();
  return (/** @type {{ type?: string, plugin?: string, data?: unknown }} */ event) => {
    if (event.type !== 'plugin' || event.plugin !== 'film') return;
    const notice = /** @type {{ type?: string, id?: string, active?: boolean, job?: { id?: string, status?: string, project?: string } } | null} */ (event.data);
    /* a film made and sent for a private screening: work like an export, in no list and with no notice at its end */
    if (notice?.type === 'private-film' && typeof notice.id === 'string') {
      const was = active.size > 0;
      if (notice.active) active.add('private-film:' + notice.id);
      else active.delete('private-film:' + notice.id);
      if (was !== (active.size > 0)) changed(active.size > 0);
      return;
    }
    if (notice?.type !== 'export') return;
    const job = notice.job;
    if (typeof job?.id !== 'string') return;
    const hadWork = active.size > 0;
    if (job.status === 'waiting' || job.status === 'running') active.add(job.id);
    else if (job.status === 'done' || job.status === 'failed' || job.status === 'cancelled') {
      const wasActive = active.delete(job.id);
      if (wasActive && job.status === 'done' && typeof job.project === 'string') completed?.(job.project);
    } else return;
    if (hadWork !== (active.size > 0)) changed(active.size > 0);
  };
}
