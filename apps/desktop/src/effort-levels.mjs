/**
 * Reasoning efforts from lightest to heaviest, as agents name them (an ACP `thought_level` option's values: OpenFilm's
 * own agent's, an own key's, Codex's…). Studio's own quick work (translating) starts on the lightest one a model offers,
 * off where it offers that: it needs no thinking, and thinking is most of its wait.
 */
const LIGHT_TO_HEAVY = ['off', 'none', 'disabled', 'minimal', 'low', 'medium', 'on', 'high', 'xhigh', 'max'];

/** Display names shared by the chat and its own agent. The values sent to the provider stay unchanged. */
/** @type {Readonly<Record<string, string>>} */
export const EFFORT_NAMES = Object.freeze({ auto: 'Auto', off: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra', max: 'Max' });

/**
 * The lightest of a model's efforts; null when none of them is one known here. `auto` (the service decides) and names
 * of an agent's own are not ranked.
 * @param {readonly unknown[]} values @returns {string | null}
 */
export function lightestEffort(values) {
  let best = null;
  let rank = Infinity;
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const at = LIGHT_TO_HEAVY.indexOf(value.toLowerCase());
    if (at >= 0 && at < rank) { best = value; rank = at; }
  }
  return best;
}
