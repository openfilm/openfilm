/**
 * The computer kept from sleeping while an agent works. A turn can run for hours with nobody at the computer (a batch of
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
  return {
    /** On while any agent works, off once none does. → whether the computer is kept awake now. */
    set(/** @type {boolean} */ on) {
      if (on && (id === null || !blocker.isStarted(id))) {
        id = blocker.start('prevent-app-suspension');
        onChange(true);
      } else if (!on && id !== null) {
        if (blocker.isStarted(id)) blocker.stop(id);
        id = null;
        onChange(false);
      }
      return id !== null;
    },
  };
}
