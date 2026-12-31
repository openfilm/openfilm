// @ts-check
/** Wire format shared by Studio and the editor. Only opaque work and revision keys and small,
 * numeric measurements leave the computer. The account service checks each event's semantics. */
/** @typedef {{work: string, rev: string, kind: string, data: Record<string, number>}} KeepsakeEvidence */
// Measurement names are public so an editor cannot silently send extra metadata.
// Award names and their thresholds are deliberately absent.
export const keepsakeFields = /** @type {const} */ ({
  edition: ['writes','restored'],
  edit: ['splits','trims','deltaFrames','undoDepth','replaced'],
  target: ['manual','video','pointed','changes','references','retained'],
  range: ['spanFrames','sourceFrames','headFrames','errorFrames'],
  motion: ['previousSpeed','speed','spanMs','playedMs'],
  style: ['low','high','adjustments','initial','last'],
  layout: ['markers','aligned','tracks','before','after'],
  pickup: ['sources','placed','ordered'],
  print: ['frames','designs','images'],
  look: ['selected','adjusted'],
  listen: ['removedMs','cleanedMs','renders'],
  playback: ['loops','playedMs','tailMs','crossed'],
  audio: ['audibleMs','mutedMs','mixChanges','dipDb','dipsPlayed'],
  composite: ['assembled','edited','playedMs'],
  splice: ['joined','forwardFrames','reverseFrames','holdFrames','matched'],
  captions: ['cues','tracks','aligned','timed','rewritten','retimed','video','displayed'],
  stage: ['visible','reopened','underEdits','parallelMs','fraction','contained','shrunk','overlapMs'],
  master: ['shots','cuts','reviewed','overlapMs','roles','curves'],
  mix: ['roles','mixes','tracks','outfiles'],
  handoff: ['shots','outfiles'],
  package: ['wide','tall','square','titles','audio','cover','nle','project','edited','later','revised'],
  retained: ['shots','reversed','presets','characters','restored','pictures','timings','sound','turns','pairings','triples'],
  storyboard: ['sources','changed','edits','shots'],
  lighting: ['sources','compared','shared','tuned'],
});
for (const fields of Object.values(keepsakeFields)) Object.freeze(fields);
Object.freeze(keepsakeFields);

const digest = /^[a-z0-9.]{5,40}$/;

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** @param {unknown} value @returns {value is KeepsakeEvidence} */
function fact(value) {
  if (!record(value) || Object.keys(value).length !== 4) return false;
  const { work, rev, kind, data } = value;
  if (typeof work !== 'string' || !digest.test(work) || typeof rev !== 'string' || !digest.test(rev) ||
      typeof kind !== 'string' || !Object.hasOwn(keepsakeFields, kind) || !record(data)) return false;
  const expected = keepsakeFields[/** @type {keyof typeof keepsakeFields} */ (kind)];
  return Object.keys(data).length === expected.length && expected.every(key => {
    const n = data[key];
    return Object.hasOwn(data, key) && typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000;
  });
}

/** @param {unknown} facts @returns {facts is KeepsakeEvidence[]} */
export function validFacts(facts) {
  return Array.isArray(facts) && facts.length >= 1 && facts.length <= 32 && facts.every(fact);
}

/** Acknowledgements contain only newly issued ids. An empty array still confirms delivery.
 * @param {unknown} result @returns {string[] | null} */
export function issuedIds(result) {
  if (!record(result) || !Array.isArray(result.added) ||
      !result.added.every(id => typeof id === 'string' && /^[a-z][a-z0-9]{0,25}$/.test(id))) return null;
  return [...new Set(result.added)];
}
