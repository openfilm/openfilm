// @ts-check
/**
 * How a thing of the Library is used in the film, told to the agent that took it into the project (plugin-hooks.mjs
 * `using`, `openfilm media get <verb> --take`): what to write in film.html, for each kind as Studio writes it when the
 * person puts one in by hand (src/lib/film-hand.ts, src/lib/film-joint.ts). So one an agent put in is found, changed
 * and taken out in Studio like theirs.
 */
import { clipTag, isPage, LOOP_ATTR } from '../lib/film-doc.mjs';
import { withPreset } from '../lib/clip-motion.mjs';
import { gradeFilter } from '../lib/look-filter.mjs';
import { overCaptions } from '../lib/placed-group.mjs';
import { PARTS, srcInto } from './compound.mjs';
import { readProjectFilm } from './film.mjs';
import { writePartFilm } from './parts.mjs';
import { isPlace, templateFilm, WIDE } from './template-film.mjs';
import { WHITE_PAGE, writeTransitionPage } from './transition-pages.mjs';

/**
 * @typedef {{ name: string, body: string, secs: number, ease: string }} Move
 * @typedef {{ src: string } & Record<string, unknown>} Clip
 * @typedef {{ id: string, cat: string, kind: string, place?: string, name?: Record<string, string>, tags?: string[], durationMs?: number,
 *   w?: number, h?: number, fit?: number, low?: boolean, media?: string, vars?: Record<string, string>, grade?: import('../lib/look-filter.mjs').Grade,
 *   fade?: string, lap?: boolean, motion?: { in?: Move, out?: Move } }} Item   a thing as the library's index says it
 * @typedef {{ path: string } | { clip: Clip, keyframes?: Record<string, string> }
 *   | { clips: import('../lib/placed-group.mjs').GroupClip[], keyframes?: Record<string, string> }} Taken   what of it the project has now (saved.mjs takeSaved)
 */

const secs = (/** @type {number} */ ms) => Math.round(ms) / 1000;
/** How long what has no length of its own stays: a line of words, a still, a dissolve. */
const WORDS = 3, STILL = 4, CROSS = 0.5;

/** A clip as film.html has it, `at` and how long it stays left to the agent where they are words. @param {Clip} clip @param {string | number} length @param {string} [at] */
const tag = ({ time: _own, ...clip }, length, at) => clipTag(/** @type {any} */ (clip)).replace(/ src="([^"]*)"/, (_, src) => ` src="${src}#t=0,${length}"${at ? ` at="${at}"` : ''}`);
const keyframed = (/** @type {Record<string, string> | undefined} */ keyframes) => {
  const all = Object.entries(keyframes ?? {});
  return all.length ? ['With it, in film.html\'s <style>:', ...all.map(([name, body]) => `  @keyframes ${name} { ${body} }`)] : [];
};

/** Its place on the picture, as Studio's own (`libraryBox`): in the middle, or low for a line below. @param {Item} item @param {{ w: number, h: number }} stage */
export function boxOf({ w, h, fit, low }, stage) {
  if (!w || !h) return null;
  let tall = Math.round(stage.h * (fit ?? 0.3));
  let wide = Math.round(tall * (w / h));
  const most = Math.round(stage.w * 0.9);
  if (wide > most) { wide = most; tall = Math.round(wide * (h / w)); }
  return { x: Math.round((stage.w - wide) / 2), y: low ? Math.round(stage.h * 0.84 - tall / 2) : Math.round((stage.h - tall) / 2), w: wide, h: tall };
}
/** The film's picture, and whether captions are read on it. @typedef {{ w: number, h: number, captions?: boolean }} Stage */
/** In that place, its page drawn at that size. @param {Clip} clip @param {Item} item @param {Stage} stage @returns {Clip} */
const boxed = (clip, item, stage) => {
  const box = boxOf(item, stage);
  return box ? { ...clip, box: item.low && stage.captions ? overCaptions(box, stage) : box, size: { w: box.w, h: box.h } } : clip;
};

/** The lines of words a page of the library has, by where they are in it (its clip's data-props). @param {Clip} clip @returns {{ at: string, n?: number }[]} */
function linesOf(clip) {
  try {
    const props = JSON.parse(/** @type {{ attrs?: Record<string, string> }} */ (clip).attrs?.['data-props'] ?? '[]');
    return props.flatMap((/** @type {any} */ p) => (p?.type === 'text' && typeof p.at === 'string' ? [{ at: p.at, ...(Number.isInteger(p.n) ? { n: p.n } : {}) }] : []));
  } catch { return []; }
}

const forCaptions = (/** @type {Item} */ item) => Boolean(item.tags?.includes('subtitle') || item.tags?.includes('caption'));
const declared = (/** @type {Record<string, string>} */ vars) => Object.entries(vars).map(([name, value]) => `${name}: ${value}`).join('; ');

/** A line of words in a look or a motion of the library's (its variables). @param {Clip} line @param {Item} item @param {Stage} stage */
function wordsLines(line, item, stage) {
  const vars = item.vars ?? {};
  const clip = { ...boxed(line, item.w ? item : { ...item, w: 1600, h: 260, fit: 0.14 }, stage), overrides: [{ at: ':root', style: vars }, { at: '.t', text: 'THE WORDS' }] };
  return [
    'In film.html, on a track above the pictures:',
    `  ${tag(clip, WORDS, 'WHEN')}`,
    `For words the film has already (a clip of the same page), set these in its \`:root\` entry instead: ${declared(vars)}`,
  ];
}

/** Two shots seen at once for `d` seconds. @param {number} d @param {{ incoming: string, outgoing?: string }} says */
const lapped = (d, { incoming, outgoing }) => [
  `Both shots are seen for ${d} s from the cut on, and no shot after it moves:`,
  `  the outgoing shot runs ${d} s longer${outgoing ? `, ${outgoing}` : ''}`,
  `  the incoming shot is two clips with the same data-link: its first ${d} s on the track above, at the cut, ${incoming}; the rest on its own track, ${d} s after the cut`,
  `When the outgoing shot's file has no more to show, both begin ${d} s earlier instead.`,
];
const moving = (/** @type {'in' | 'out'} */ slot, /** @type {Move} */ move) => `style="${withPreset('', slot, move)}"`;

/** @param {string} root @param {Item} item @param {Clip | null} clip @param {Record<string, string> | undefined} keyframes */
async function crossing(root, item, clip, keyframes) {
  if (clip) {
    const long = secs(item.durationMs || 800);
    return [
      `A page over the cut between two shots, its middle on the cut; the shots stay as they are. In film.html, on a track above both:`,
      `  ${tag(clip, long, `THE CUT − ${secs(long * 500)}`)}`, ...keyframed(keyframes),
    ];
  }
  const { in: into, out } = item.motion ?? {};
  if (into && item.lap) {
    return [...lapped(into.secs, { incoming: `with ${moving('in', into)}`, ...(out ? { outgoing: `with ${moving('out', out)}` } : {}) }),
      ...keyframed(Object.fromEntries([into, out].flatMap((move) => (move ? [[move.name, move.body]] : []))))];
  }
  if (into || out) {
    return ['The outgoing shot goes out by one move and the incoming one comes in by another; the cut stays where it is. In film.html:',
      ...(out ? [`  the outgoing shot: ${moving('out', out)}`] : []), ...(into ? [`  the incoming shot: ${moving('in', into)}`] : []),
      ...keyframed(Object.fromEntries([into, out].flatMap((move) => (move ? [[move.name, move.body]] : []))))];
  }
  if (item.fade === 'dip-black' || item.fade === 'dip-white') {
    const half = CROSS / 2;
    const white = item.fade === 'dip-white' ? await writeTransitionPage(root, 'white', WHITE_PAGE) : null;
    return [`Through ${white ? 'white' : 'black'}: the outgoing shot fades out over its last ${half} s, {"fade":[0,${half}]} in its overrides, and the incoming one in over its first, {"fade":[${half},0]}; each keeps its other end's fade. The shots stay where they are.`,
      ...(white ? ['Under them, on a track below both:', `  ${tag({ src: white }, CROSS, `THE CUT − ${half}`)}`] : [])];
  }
  return lapped(CROSS, { incoming: `with overrides='[{"fade":[${CROSS},0]}]'` });
}

/**
 * A template as a film of its own in the project, one clip of the film. @param {string} root @param {Item} item
 * @param {Extract<Taken, { clips: unknown }>} taken @param {{ w: number, h: number }} stage @param {{ path: string, duration?: number } | null} music
 */
async function template(root, item, taken, stage, music) {
  const film = templateFilm(taken, [], music, stage);
  const name = item.id.split('/').at(-1)?.replace(/-v\d+-[0-9a-f]{40,}$/, '') || 'template';
  for (const track of film.tracks) for (const clip of track.clips) clip.src = srcInto(String(clip.src), `${PARTS}/${name}`);
  const folder = await writePartFilm(root, name, film);
  const places = taken.clips.filter((c) => isPlace(c.clip.src)).length;
  return [
    `It is a film of its own now, ${folder}/film.html, with ${places} ${places === 1 ? 'place' : 'places'} for pictures${music ? ' and its music' : ''}. In film.html it is one clip:`,
    `  ${tag({ src: `${folder}/film.html` }, secs(item.durationMs ?? 0), 'WHEN')}`,
    `In ${folder}/film.html, where files are named from its folder (../../assets/a.jpg): put the person's pictures in place of the clips named slot.html or example-1.jpg and on, each as long as what it replaces,`
      + ' and give every line of words what this film says (a clip\'s data-props names its words and where they are; its overrides set them). Change nothing else of its look and timing.',
  ];
}

/**
 * @param {string} root @param {Taken | null} taken null: it has no file (a move or a fade of the shots themselves)
 * @param {{ music?: boolean, item?: Item, tune?: { path: string, duration?: number } | null }} [o] `music`: a bed under a voice;
 *   `item`: the thing, for what its kind asks; `tune`: a template's music, as it landed
 * @returns {Promise<string[]>}
 */
export async function using(root, taken, { music = false, item, tune = null } = {}) {
  if (!item) return plainly(taken, music);
  const film = (await readProjectFilm(root).catch(() => null))?.value;
  const stage = { ...(film?.stage ?? WIDE), captions: Boolean(film?.tracks.some((track) => track.captions)) };
  const clip = taken && 'clip' in taken ? taken.clip : null;
  const keyframes = taken && 'keyframes' in taken ? taken.keyframes : undefined;
  if (item.place === 'cut') return crossing(root, item, clip, keyframes);
  if (taken && 'clips' in taken) return template(root, item, taken, { w: stage.w, h: stage.h }, tune);
  if (item.kind === 'textstyle' && forCaptions(item)) {
    return ['A look for the film\'s captions. In their file (the .vtt film.html\'s captions track names), in the STYLE block, in place of every `--…` its `::cue` rule has now but `--size`:',
      `  ::cue { ${declared(item.vars ?? {})} }`, 'and none of those in a rule for one caption (`::cue(#…)`). A film with no captions yet has them made first.'];
  }
  if (clip && (item.kind === 'textstyle' || item.kind === 'textmotion')) return wordsLines(clip, item, stage);
  if (clip && item.kind === 'look' && item.grade) {
    return ['A filter is one page over the whole film, above its pictures and under its words. In film.html, on a track of its own right above the pictures:',
      `  ${tag({ ...clip, style: `backdrop-filter: ${gradeFilter(item.id, item.grade)}` }, 'THE FILM\'S LENGTH')}`,
      'A film has one: the one it has (another layer.html) goes. For some of the shots only, give it when they start and how long they last.'];
  }
  if (clip && item.cat === 'effect') {
    return ['An effect goes over one shot, again and again for as long as the shot is seen. In film.html, on a track above the pictures and under the words:',
      `  ${tag({ ...clip, attrs: { [LOOP_ATTR]: '' } }, 'THE SHOT\'S LENGTH', 'WHERE THE SHOT STARTS')}`, 'In place of the effect on that shot, when it has one.', ...keyframed(keyframes)];
  }
  if (clip && item.cat === 'sticker') {
    return ['In film.html, on a track above the pictures and the words, under the captions; it goes round for as long as it stays:',
      `  ${tag({ ...boxed(clip, item, stage), attrs: { [LOOP_ATTR]: '' } }, 'HOW LONG IT STAYS', 'WHEN')}`, 'left and top place it; width and height, kept in proportion, are its size.', ...keyframed(keyframes)];
  }
  if (clip && item.cat === 'text' && isPage(clip.src)) {
    const lines = linesOf(clip);
    const said = lines.length ? { ...clip, overrides: [.../** @type {object[]} */ (clip.overrides ?? []), ...lines.map((line, i) => ({ ...line, text: lines.length > 1 ? `LINE ${i + 1}` : 'THE WORDS' }))] } : clip;
    return ['In film.html, on a track above the pictures:', `  ${tag(boxed(said, item, stage), secs(item.durationMs || WORDS * 1000), 'WHEN')}`,
      `Read the page for the words it has now: say this film's in the overrides${lines.length ? '' : ', {"at":"CSS SELECTOR","text":"…"} for each line'}, never in the file, about as long as those, so they fit. A line left out keeps the page's own.`,
      ...keyframed(keyframes)];
  }
  if (taken && 'path' in taken && item.media !== 'audio' && item.kind === 'file') {
    return [`In film.html, on the pictures' track or one above it: ${tag({ src: taken.path }, item.media === 'image' ? STILL : secs(item.durationMs ?? STILL * 1000), 'WHEN')}`];
  }
  if (taken && 'path' in taken && music) {
    return [...plainly(taken, music), 'In place of the music the film has, unless both are asked for. From the film\'s start to its end: again after itself while the film goes on, cut where the film ends and faded out there, {"fade":[0,1.5]} in its overrides.'];
  }
  return plainly(taken, music);
}

/** What to write for a thing of which nothing more is known than what landed. @param {Taken | null} taken @param {boolean} music */
function plainly(taken, music) {
  if (!taken || 'clips' in taken) return [];
  if ('path' in taken) return [`In film.html, on a sound track: ${clipTag(/** @type {any} */ ({ src: taken.path }))}${music ? '   (a bed under a voice: volume="0.3")' : ''}`];
  return ['In film.html, on a track above what it goes over:', `  ${clipTag(/** @type {any} */ (taken.clip))}`];
}
