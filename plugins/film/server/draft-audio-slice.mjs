const RATE = 48_000;

/**
 * Enclose a subframe PCM clip in complete timeline frames. A WAV carries just its audible samples,
 * with silence up to its authored start and from its authored end. No two uses of a source share a trim.
 * @param {import('./nle.mjs').NleSound} sound @param {number} fps @param {number} totalFrames
 */
export function draftAudioSlice(sound, fps, totalFrames) {
  const facts = sound.facts;
  if (sound.picture || sound.within || sound.extracted || sound.reverse || sound.curve || sound.speed !== 1
    || sound.fade?.some(v => v > 0) || sound.levels?.length || !/\.wav$/i.test(sound.path)
    || facts?.audioCodec !== 'pcm_s16le' || facts.hasVideo !== false || !facts.hasAudio
    || facts.sampleRate !== RATE || ![1, 2].includes(facts.channels ?? 0) || !facts.duration) return null;
  const samples = (/** @type {number} */ seconds) => Math.round(seconds * RATE);
  const edge = (/** @type {number} */ frame) => samples(frame / fps);
  const target = samples(sound.at);
  const sourceStart = samples(sound.from);
  const sourceEnd = Math.min(samples(sound.to), samples(facts.duration));
  const first = Math.max(0, target);
  const last = Math.min(edge(totalFrames), target + sourceEnd - sourceStart);
  if (sourceStart < 0 || first >= last) return null;
  let start = Math.round(first * fps / RATE);
  let end = Math.round(last * fps / RATE);
  if (target >= 0 && edge(start) === first && edge(end) === last) return null;
  if (edge(start) > first) start--;
  if (edge(end) < last) end++;
  return { start, end, fromSample: sourceStart + first - target, count: last - first,
    lead: first - edge(start), samples: edge(end) - edge(start) };
}

/** @param {Extract<import('./nle.mjs').NleMediaJob, { kind: 'draft-audio-slice' }>} job @param {string} to */
export function draftAudioSliceArgs(job, to) {
  const filters = [`atrim=end_sample=${job.count}`, 'asetpts=PTS-STARTPTS'];
  if (job.lead) filters.push(`adelay=${job.lead}S:all=1`);
  filters.push(`apad=whole_len=${job.samples}`, `atrim=end_sample=${job.samples}`);
  return ['-ss', String(job.fromSample / RATE), '-i', job.from, '-map', '0:a:0', '-vn',
    '-af', filters.join(','), '-c:a', 'pcm_s16le', '-ar', String(RATE), '-rf64', 'auto', to];
}
