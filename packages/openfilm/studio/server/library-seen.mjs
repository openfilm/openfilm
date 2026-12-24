// @ts-check
/**
 * What the person's pictures and clips show, looked at by this computer itself (src/macos-see.swift, the Mac's own Vision):
 * so 海边 finds the photos of a beach whatever they are called, and a clip by the moment the beach is in it. Nobody names
 * or sorts anything for it, nothing is fetched and no picture leaves the computer.
 *
 * It goes on behind the page, one at a time and out of the way of everything else, the newest first; what was seen is kept
 * beside the library's catalog (`.openfilm-seen.json`) by the file's place with its size and time, as its facts are
 * (library-facts.mjs). The words each thing is looked for by are in library/seen-words.json, a language each.
 */
import { spawn } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import { setPriority } from 'node:os';
import { extname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { macExecutable } from '../../src/macos-helpers.mjs';
import { libraryLinks } from './asset-library.mjs';
import { writeAtomic } from './atomic.mjs';
import { readable } from './files.mjs';
import { libraryRel, libraryRoot } from './saved.mjs';

/** @typedef {import('./library-facts.mjs').Listed} Listed */
/** From, until (ms), how surely (of 100). @typedef {[number, number, number]} Stretch */
/**
 * `is`: what a picture shows, how surely (of 100); `at`: when each thing is seen in a clip; `says`: the words that can be
 * read in it; `p`: its print, which two are compared by; `no`: it could not be looked at.
 * @typedef {{ s: number, m: number, is?: Record<string, number>, at?: Record<string, Stretch[]>, says?: string, p?: string, no?: true }} Seen
 */
/** Found by what it shows; `at`, `until`: the best moment of a clip, `all`: every one. @typedef {{ path: string, at?: number, until?: number, all?: [number, number][] }} Shown */

/** How often a clip is looked at (ms). */
const EVERY = 1000;
const FILE = '.openfilm-seen.json';
/** Let go of when nothing was asked of it for so long; and put out when it is at one file for so long. */
const REST_MS = 45_000;
const LATE_MS = 180_000;

/* ── kept ── */
/** @type {{ root: string, seen: Map<string, Seen>, changed: boolean } | null} */
let kept = null;
async function open() {
  const root = await libraryRoot();
  if (kept?.root === root) return kept;
  /** @type {Map<string, Seen>} */
  let seen = new Map();
  try { const raw = JSON.parse(await readFile(join(root, FILE), 'utf8')); if (raw?.version === 1 && raw.files) seen = new Map(Object.entries(raw.files)); } catch { /* none yet */ }
  kept = { root, seen, changed: false };
  waiting = [];
  return kept;
}
/** @type {ReturnType<typeof setTimeout> | null} */
let writing = null;
/** Written a moment after the last was seen; while there are more, now and then, the more seldom the more there is to write. */
function keepSoon() {
  if (writing) return;
  writing = setTimeout(async () => {
    writing = null;
    if (!kept?.changed) return;
    kept.changed = false;
    await writeAtomic(join(kept.root, FILE), `${JSON.stringify({ version: 1, files: Object.fromEntries(kept.seen) })}\n`).catch(() => {});
  }, waiting.length ? Math.max(12_000, (kept?.seen.size ?? 0) * 10) : 1500);
  writing.unref?.();
}
const fresh = (/** @type {Seen | undefined} */ one, /** @type {Listed} */ file) => Boolean(one && one.s === file.size && one.m === file.mtime);

/* ── looking ── */
/** What looks has answered since Studio began; how often it went down before it ever did; it does not run here at all. */
let works = false;
let downs = 0;
let blind = false;
/** Whether this computer can look by itself. */
export const canSee = () => process.platform === 'darwin' && !blind;
const looked = (/** @type {Listed} */ file) => !file.saved && (file.kind === 'video' || (file.kind === 'image' && !/\.svgz?$/i.test(file.path))) && !/^saved\/OpenFilm Brands\//.test(file.path);

/** Files that would not be read (their disk is away), and when that was: not waited for, tried again after a while. @type {Map<string, number>} */
const refused = new Map();
const TRY_AGAIN_MS = 60_000;
const isRefused = (/** @type {string} */ path) => Date.now() - (refused.get(path) ?? 0) < TRY_AGAIN_MS;

/** @type {Listed[]} */
let waiting = [];
let working = false;
/** @type {{ ask: (line: object) => Promise<any>, stop: () => void } | null} */
let eyes = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let resting = null;

/** The one process that looks: asked a line, it answers a line; null, when it went down on it. It keeps nothing from ending. */
async function openEyes() {
  if (eyes) return eyes;
  const child = spawn(await macExecutable('openfilm-see'), [], { stdio: ['pipe', 'pipe', 'ignore'] });
  try { setPriority(/** @type {number} */ (child.pid), 10); } catch { /* as it is */ }
  /** @type {((told: any) => void) | null} */
  let waits = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let late;
  const answer = (/** @type {any} */ told) => { clearTimeout(late); const tell = waits; waits = null; tell?.(told); };
  createInterface({ input: child.stdout }).on('line', (line) => { try { answer(JSON.parse(line)); } catch { answer(null); } });
  const own = {
    ask: (/** @type {object} */ line) => new Promise((resolve) => {
      waits = resolve;
      late = setTimeout(() => { child.kill('SIGKILL'); }, LATE_MS);
      late.unref?.();
      child.stdin.write(`${JSON.stringify(line)}\n`);
    }),
    stop: () => { child.kill(); },
  };
  const over = () => { if (eyes === own) eyes = null; answer(null); };
  child.on('exit', over);
  child.on('error', over);
  child.stdin.on('error', () => {});
  child.unref();
  for (const pipe of [child.stdin, child.stdout]) /** @type {any} */ (pipe).unref?.();
  eyes = own;
  return own;
}

/** The moments each thing is seen at, those that follow each other as one stretch. @param {{ ms: number, is: Record<string, number> }[]} frames */
function stretches(frames) {
  /** @type {Record<string, Stretch[]>} */
  const at = {};
  const step = frames.length > 1 ? frames[1].ms - frames[0].ms : EVERY;
  for (const { ms, is } of frames) {
    for (const [thing, sure] of Object.entries(is)) {
      const list = (at[thing] ??= []);
      const last = list.at(-1);
      const [from, until] = [Math.max(0, Math.round(ms - step / 2)), Math.round(ms + step / 2)];
      if (last && from - last[1] <= step) { last[1] = until; last[2] = Math.max(last[2], sure); } else list.push([from, until, sure]);
    }
  }
  return at;
}

async function work() {
  if (working || !canSee()) return;
  working = true;
  if (resting) { clearTimeout(resting); resting = null; }
  try {
    while (waiting.length && kept) {
      const into = kept;
      const file = /** @type {Listed} */ (waiting.shift());
      /* asked for again while it was being looked at */
      if (fresh(into.seen.get(file.path), file)) continue;
      const base = { s: file.size, m: file.mtime };
      const path = readable(into.root, libraryRel(file.path));
      if (!await access(path).then(() => true, () => false)) { refused.set(file.path, Date.now()); continue; }
      const line = { path, ...(file.kind === 'video' ? { every: EVERY } : {}) };
      /* gone down on it: once more, for it may not have been the file's doing */
      const told = await (await openEyes()).ask(line) ?? await (await openEyes()).ask(line);
      if (!told && !works) { downs += 1; if (downs > 2) throw new Error('It does not run here.'); continue; }
      works = true;
      /** @type {{ ms: number, is: Record<string, number>, says?: string }[]} */
      const frames = told?.frames ?? [];
      const says = [...new Set(frames.flatMap((frame) => frame.says ?? []))].join('\n');
      into.seen.set(file.path, !frames.length ? { ...base, no: true } : {
        ...base, ...(file.kind === 'video' ? { at: stretches(frames) } : { is: frames[0].is }), ...(says ? { says } : {}), ...(told.print ? { p: told.print } : {}),
      });
      into.changed = true;
      keepSoon();
    }
  } catch { blind = true; waiting = []; } finally {
    working = false;
    resting = setTimeout(() => { eyes?.stop(); }, REST_MS);
    resting.unref?.();
  }
}

const markOf = (/** @type {number} */ size, /** @type {number} */ mtime, /** @type {string} */ path) => `${size}:${mtime}:${extname(path)}`;
/**
 * What was seen in `files`, all that the library has, and how many of them are still to be looked at (`left` of `of`);
 * those are, the newest first, `first` before them. `look` false: only what is known already.
 * @param {readonly Listed[]} files @param {string} [first] @param {boolean} [look] @returns {Promise<{ seen: Map<string, Seen>, left: number, of: number }>}
 */
export async function librarySeen(files, first, look = true) {
  const into = await open();
  const { seen } = into;
  const all = files.filter(looked);
  const unseen = () => all.filter((file) => !fresh(seen.get(file.path), file));
  let left = unseen();
  if (left.length || seen.size > all.length + 200) {
    const here = new Set(all.map((file) => file.path));
    /* moved, or named anew: what was seen in it goes with it */
    const gone = new Map([...seen].filter(([path]) => !here.has(path)).map(([path, one]) => [markOf(one.s, one.m, path), path]));
    for (const file of left) {
      const was = gone.get(markOf(file.size, file.mtime, file.path));
      const one = was === undefined ? undefined : seen.get(was);
      if (was === undefined || !one) continue;
      seen.delete(was);
      seen.set(file.path, one);
      into.changed = true;
    }
    /* gone from the library: forgotten, but for what is on a disk that is away */
    if (all.length && seen.size > all.length + 200) {
      const links = Object.keys(await libraryLinks());
      for (const path of [...seen.keys()]) if (!here.has(path) && !links.some((link) => path.startsWith(`${link}/`))) { seen.delete(path); into.changed = true; }
    }
    if (into.changed) keepSoon();
    left = unseen().filter((file) => !isRefused(file.path));
  }
  if (look && canSee() && left.length) { waiting = [...left].sort((a, b) => Number(b.path === first) - Number(a.path === first) || b.mtime - a.mtime); void work(); }
  return { seen: new Map(all.flatMap((file) => { const one = seen.get(file.path); return one && fresh(one, file) ? [/** @type {const} */ ([file.path, one])] : []; })), left: canSee() ? left.length : 0, of: all.length };
}

/* ── words ── */
/** A colour goes by its words as a thing does (`color_blue`): it is told of a picture elsewhere (library-colours.mjs). */
const COLOUR = 'color_';
/** What goes by each word. @typedef {Map<string, Set<string>>} Named */
/** @type {Promise<{ names: Record<string, Record<string, string>>, by: Record<string, Named>, every: Named }> | null} */
let words = null;
/** As it is looked for: small letters, without their accents (platano, plátano). */
const fold = (/** @type {string} */ text) => text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFKC');
/** Every word a thing goes by, and what goes by it, in each language and in all of them. */
function readWords() {
  words ??= (async () => {
    /** @type {Record<string, Record<string, string>>} */
    const names = JSON.parse(await readFile(fileURLToPath(new URL('../../library/seen-words.json', import.meta.url)), 'utf8'));
    /** @type {Record<string, Named>} */
    const by = {};
    /** @type {Named} */
    const every = new Map();
    const add = (/** @type {Named} */ to, /** @type {string} */ word, /** @type {string} */ thing) => { const key = fold(word.replaceAll('_', ' ')); to.set(key, (to.get(key) ?? new Set()).add(thing)); };
    for (const [lang, list] of Object.entries(names)) {
      const its = (by[lang] = new Map());
      for (const [thing, said] of Object.entries(list)) for (const word of said.split(' ')) { add(its, word, thing); add(every, word, thing); }
    }
    /* in English most go by what the Mac calls them */
    const english = (by.en ??= new Map());
    for (const thing of Object.keys(Object.values(names)[0] ?? {})) if (!thing.startsWith(COLOUR)) { add(english, thing, thing); add(every, thing, thing); }
    return { names, by, every };
  })();
  return words;
}
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
/** Said between things and naming none: in what is written without spaces, and in what is written with them. */
const BETWEEN = new Set('的了在和与跟有里上下中一个只张条过着是把被给到从のがをにはでとへも에서의가이을를은는과와로도');
const LITTLE = new Set('a an the of in on at with and or to by for from my some de del la el los las lo en con y o un una unos unas al por para mi'.split(' '));

/** A word as it is, and as one of what it says many of (beaches, cherries, flores, luces). @param {string} word */
const ones = (word) => [word, ...(word.length > 3 && word.endsWith('s') ? [word.slice(0, -1), ...(word.endsWith('es') ? [word.slice(0, -2)] : []), ...(word.endsWith('ies') ? [`${word.slice(0, -3)}y`] : []), ...(word.endsWith('ces') ? [`${word.slice(0, -3)}z`] : [])] : [])];

/**
 * All that goes by a word, or by a longer one it is in (蛋糕, 生日蛋糕; umbr, umbrella: but no train where rain is asked
 * for). Nothing: it names nothing that can be seen. @param {string} word @param {Named} by @returns {Set<string> | null}
 */
function named(word, by) {
  const own = new Set(ones(word).flatMap((one) => [...(by.get(one) ?? [])]));
  const [cjk, long] = [CJK.test(word), word.length > 3];
  if (cjk ? word.length > 1 : long) for (const [name, things] of by) if (cjk ? name.includes(word) : ` ${name}`.includes(` ${word}`)) for (const thing of things) own.add(thing);
  return own.size ? own : null;
}
/** What a phrase without spaces asks for, taken apart (海边的猫: 海边, 猫). @param {string} word @param {readonly Named[]} all @returns {Set<string>[]} */
function apart(word, all) {
  /** @type {Set<string>[]} */
  const parts = [];
  let unknown = 0;
  for (let i = 0; i < word.length;) {
    let took = 0;
    for (let n = Math.min(8, word.length - i); n > 0 && !took; n--) for (const by of all) { const things = by.get(word.slice(i, i + n)); if (things) { parts.push(things); took = n; break; } }
    if (!took && !BETWEEN.has(word[i])) unknown += 1;
    i += took || 1;
  }
  return unknown * 2 > word.length ? [] : parts;
}
/**
 * What is asked for, thing by thing, each of which has to be seen; words that have a name together before each by itself
 * (ice cream, tarta de cumpleaños). In one's own language first: the same word may name another thing in the next.
 * Nothing: some of it names nothing that can be seen.
 * @param {readonly string[]} asked @param {readonly Named[]} all @returns {Set<string>[]}
 */
function thingsOf(asked, all) {
  const find = (/** @type {string} */ word) => { for (const by of all) { const own = named(word, by); if (own) return own; } return null; };
  /** @type {Set<string>[]} */
  const things = [];
  for (let i = 0; i < asked.length;) {
    let took = 0;
    for (let n = Math.min(5, asked.length - i); n > 1 && !took; n--) { const own = LITTLE.has(asked[i]) ? null : find(asked.slice(i, i + n).join(' ')); if (own) { things.push(own); took = n; } }
    if (!took) {
      took = 1;
      const word = asked[i];
      if (!LITTLE.has(word)) {
        const own = find(word);
        const parts = own ? [own] : CJK.test(word) ? apart(word, all) : [];
        if (!parts.length) return [];
        things.push(...parts);
      }
    }
    i += took;
  }
  return things;
}

/** Whether a word can be read among those read in a picture: where one begins, but in what is written without spaces. @param {string} text @param {string} word */
const reads = (text, word) => (CJK.test(word) ? text.includes(word) : word.length > 1 && ` ${text.replace(/[^\p{L}\p{N}]+/gu, ' ')}`.includes(` ${word}`));

/** @param {Stretch[]} a @param {Stretch[]} b @returns {Stretch[]} */
const both = (a, b) => a.flatMap(([from, until, sure]) => b.flatMap(([f, u, s]) => { const [x, y] = [Math.max(from, f), Math.min(until, u)]; return y > x ? [/** @type {Stretch} */ ([x, y, Math.min(sure, s)])] : []; }));

/** Until the end of a clip, however long it is. */
const WHOLE = 1e12;
/**
 * Of `files`, those that show all that is asked for, the surest first; a clip with the moments it does. Words that can be
 * read in a picture find it too, and so does the colour it is of. `lang`: the language it is most likely asked in;
 * `colours`: tells what each file is of, asked only once a colour is.
 * @param {string} q @param {readonly Listed[]} files @param {string} [lang]
 * @param {() => Promise<{ files: Readonly<Record<string, { is: readonly string[] }>>, left: number }>} [colours]
 * @returns {Promise<{ shown: Shown[], left: number, of: number }>}
 */
export async function seenIn(q, files, lang = 'en', colours) {
  const { seen, left, of } = await librarySeen(files);
  const { by, every } = await readWords();
  const asked = fold(q).split(/\s+/).filter(Boolean).slice(0, 8);
  const things = thingsOf(asked, [...(by[lang] ? [by[lang]] : []), every]);
  const told = things.some((set) => [...set].some((thing) => thing.startsWith(COLOUR))) ? await colours?.() : undefined;
  const looks = told ? new Map(seen) : seen;
  /* a file is of its colours from its beginning to its end */
  if (told) for (const file of files) {
    const its = told.files[file.path]?.is;
    if (!its?.length) continue;
    const one = seen.get(file.path);
    const as = (/** @type {any} */ how) => Object.fromEntries(its.map((tone) => [`${COLOUR}${tone}`, how]));
    looks.set(file.path, { s: file.size, m: file.mtime, ...one, ...(file.kind === 'video' ? { at: { ...one?.at, ...as([[0, WHOLE, 70]]) } } : { is: { ...one?.is, ...as(70) } }) });
  }
  /** @type {{ one: Shown, sure: number }[]} */
  const found = [];
  for (const [path, { is, at, says }] of looks) {
    if (things.length && is) {
      const sure = things.map((set) => Math.max(0, ...[...set].map((thing) => is[thing] ?? 0)));
      if (sure.every(Boolean)) { found.push({ one: { path }, sure: Math.min(...sure) }); continue; }
    }
    if (things.length && at) {
      /** @type {Stretch[] | null} */
      let when = null;
      for (const set of things) { const its = [...set].flatMap((thing) => at[thing] ?? []); when = when ? both(when, its) : its; if (!when.length) break; }
      if (when?.length) {
        /* things that go by the same word, one after another, are one stretch */
        const line = [...when].sort((a, b) => a[0] - b[0]).reduce((/** @type {Stretch[]} */ all, one) => { const last = all.at(-1); if (last && one[0] <= last[1] + EVERY) { last[1] = Math.max(last[1], one[1]); last[2] = Math.max(last[2], one[2]); } else all.push([...one]); return all; }, []);
        const best = line.reduce((a, b) => (b[2] > a[2] ? b : a));
        if (best[1] >= WHOLE) { found.push({ one: { path }, sure: best[2] }); continue; }
        found.push({ one: { path, at: best[0], until: best[1], all: line.map(([from, until]) => [from, until]) }, sure: best[2] });
        continue;
      }
    }
    if (says && asked.length) { const text = fold(says); if (asked.every((word) => reads(text, word))) found.push({ one: { path }, sure: 50 }); }
  }
  found.sort((a, b) => b.sure - a.sure);
  return { shown: found.map(({ one }) => one), left: Math.max(left, told?.left ?? 0), of };
}

/** Too wide to be looked for: nearly every picture has one of them. */
const WIDE = new Set('outdoor land sky blue_sky cloudy daytime structure building material container liquid water water_body adult people clothing food furniture machine conveyance vehicle automobile plant foliage grass wood_processed wood_natural interior_room consumer_electronics housewares utensil tableware cookware tool optical_equipment decoration decorative_plant animal mammal canine feline brick branch shrub vegetation haze celestial_body celestial_body_other sign document printed_page screenshot chair chair_other seat stool table window door light textile art illustrations frame polka_dots rope cord pole pipe fence raw_glass drink drinking_glass cup mug baked_goods dessert appliance engine_vehicle headgear footwear sports_equipment recreation musical_instrument office_supplies path road_other road rocks sidewalk watercraft jewelry eyeglasses hat handwriting media sport child bottle carton cardboard_box computer computer_monitor plate bowl jar dining_room domicile house_single portal tree creek hill trail flower_arrangement spice string_instrument timepiece dial games toy figurine cosmetic_tool gears bag basket_container'.split(' '));

/** What people film and look for again: named before the rest of what is there. */
const DEAR = new Set('beach ocean sunset_sunrise coffee tea_drink birthday_cake cake ice_cream umbrella storm snow snowman mountain skyscraper cityscape night_sky bridge train_real train_station streetcar bicycle motorcycle boat sailboat airplane airport fireworks candle christmas_tree balloon gift bouquet flower rose sunflower cat dog bird horse baby wedding bride wedding_dress concert crowd dancing performance singer guitar piano ramen sushi pizza hamburger salad bread fruit seafood grill kitchen restaurant street crosswalk lake river waterfall forest camping tent hiking skiing swimming surfing yoga workout basketball soccer skateboarding fishing park playground amusement_park ferris_wheel museum library castle island desert rainbow aurora moon volcano lightning farm garden rice_field lantern red_envelope kimono shoes sneaker watch laptop phone camera car sportscar truck escalator stairs fire fireplace wine cocktail beer microphone drone_machine graduation blossom'.split(' '));

/** What a picture or a clip shows that can be asked for: how surely, and where in a clip it is seen best. @param {Seen} one */
const shownBy = ({ is, at }) => (is ? Object.entries(is).map(([thing, sure]) => ({ thing, sure, at: /** @type {number | undefined} */ (undefined) }))
  : Object.entries(at ?? {}).map(([thing, when]) => { const best = when.reduce((a, b) => (b[2] > a[2] ? b : a)); return { thing, sure: best[2], at: best[0] }; }))
  .filter(({ thing, sure }) => !WIDE.has(thing) && sure >= 55);
/** What a thing goes by. @param {Record<string, string>} own @param {string} thing */
const wordOf = (own, thing) => own[thing]?.split(' ')[0]?.replaceAll('_', ' ') ?? thing.replaceAll('_', ' ');
/** The words things go by in a language. @param {string} lang @returns {Promise<(thing: string) => string>} */
export async function wordsIn(lang) { const own = (await readWords()).names[lang] ?? {}; return (thing) => wordOf(own, thing); }

/** So much of a clip has to show a thing for the clip to be of it. */
const MOST_OF_IT = 0.4;
/**
 * What a picture is of, the surest first; of a clip, what a good part of it shows. `wide`: nearly every picture has it;
 * `dear`: people look for it again. @param {Seen} one @param {number} [length] how long a clip is (ms)
 * @returns {{ thing: string, sure: number, wide: boolean, dear: boolean }[]}
 */
export function isOf({ is, at }, length = 0) {
  const all = is ? Object.entries(is) : Object.entries(at ?? {}).flatMap(([thing, when]) => {
    const lasts = when.reduce((sum, [from, until]) => sum + until - from, 0);
    return !length || lasts < length * MOST_OF_IT ? [] : [/** @type {[string, number]} */ ([thing, Math.max(...when.map(([, , sure]) => sure))])];
  });
  return all.map(([thing, sure]) => ({ thing, sure, wide: WIDE.has(thing), dear: DEAR.has(thing) })).sort((a, b) => b.sure - a.sure);
}

/* ── folders called by what can be seen ── */
/** Said of files whatever they show, and so of no help in a folder's name. */
const OF_FILES = /拍摄|素材|照片|相片|图片|视频|影片|录像|片段|合集|空镜|镜头|撮影|写真|動画|映像|촬영|사진|영상|클립/g;
const OF_THEM = new Set('photo photos picture pictures pic pics image images video videos clip clips footage shoot shoots shot shots stock broll roll raw foto fotos vídeos imagen imágenes toma tomas my mi mis nuestro nuestra our 我 我们 我家 私 うち 우리 내'.split(' ').map(fold));
/** Said of a place where a thing is (咖啡店, 花园): the thing is what its pictures show. */
const PLACE = new Set('店馆厅屋房园场');
/** Said between two things in what is written without spaces. */
const JOINTS = /[的の与和と]/;
/** A birthday is told by its cake. */
const DAY_OF = new Set(['生日', 'birthday', 'cumpleaños', '誕生日', '생일'].map(fold));
/** What a folder is as often called for where its files came from: a phone's are not pictures of a phone. */
const WITH_WHAT = new Set('phone camera computer laptop drone_machine microphone media music screenshot document consumer_electronics'.split(' '));
/**
 * What a folder of this name is for, as far as it can be seen, thing by thing, each of which has to be: 海边, Cats 2025,
 * 日落的海边拍摄. Only when all of its name says so, every word of it as it is: 第一天 is no sky, and Work no workout.
 * @param {string} name @param {string} [lang] @returns {Promise<Set<string>[]>}
 */
export async function thingsNamed(name, lang) {
  const { by, every } = await readWords();
  const all = [...(lang && by[lang] ? [by[lang]] : []), every];
  const exactly = (/** @type {string} */ word) => {
    if (DAY_OF.has(word)) return new Set(['birthday_cake']);
    for (const its of all) { const own = new Set(ones(word).flatMap((one) => [...(its.get(one) ?? [])])); if (own.size) return own; }
    return null;
  };
  const asked = fold(name).replace(OF_FILES, ' ').split(/[^\p{L}\p{M}]+/u).flatMap((word) => (CJK.test(word) ? word.split(JOINTS) : [word])).filter((word) => word && !OF_THEM.has(word) && !LITTLE.has(word));
  if (!asked.length || asked.length > 5) return [];
  /** @type {Set<string>[]} */
  const things = [];
  for (let i = 0; i < asked.length;) {
    let took = 0;
    for (let n = Math.min(3, asked.length - i); n > 0 && !took; n -= 1) { const own = exactly(asked.slice(i, i + n).join(' ')); if (own) { things.push(own); took = n; } }
    /* several in one, each of two characters or more, and maybe the place it is in */
    for (let rest = took ? '' : asked[i]; rest;) {
      const n = [8, 7, 6, 5, 4, 3, 2].find((length) => length <= rest.length && CJK.test(rest) && exactly(rest.slice(0, length)));
      if (!n) { if (rest !== asked[i] && rest.length === 1 && PLACE.has(rest)) break; return []; }
      things.push(/** @type {Set<string>} */ (exactly(rest.slice(0, n))));
      rest = rest.slice(n);
    }
    i += took || 1;
  }
  return things.some((set) => [...set].some((thing) => thing.startsWith(COLOUR) || WITH_WHAT.has(thing))) ? [] : things;
}

/**
 * What one of them shows, the surest first, things with one name once; `left`: it is still to be looked at, before all
 * the others. @param {readonly Listed[]} files all there are @param {string} path @param {string} lang
 * @returns {Promise<{ things: { id: string, word: string }[], left: boolean }>}
 */
export async function seenOf(files, path, lang) {
  const file = files.find((one) => one.path === path);
  if (!file || !looked(file)) return { things: [], left: false };
  const { seen, left } = await librarySeen(files, path);
  const one = seen.get(path);
  if (!one) return { things: [], left: left > 0 && !isRefused(path) };
  const own = (await readWords()).names[lang] ?? {};
  /** @type {Map<string, { id: string, word: string }>} */
  const by = new Map();
  for (const { thing } of shownBy(one).sort((a, b) => b.sure - a.sure)) { const word = wordOf(own, thing); if (!by.has(word)) by.set(word, { id: thing, word }); }
  return { things: [...by.values()], left: false };
}

/**
 * What each picture and clip shows, for a page that narrows them by it: the things there are, those that go by the same
 * word as one (`also`), what people look for again marked (`dear`), and of each file which of them, the surest first.
 * @param {readonly Listed[]} files @param {string} lang
 * @returns {Promise<{ can: boolean, things: { id: string, word: string, dear?: true, also?: string[] }[], files: Record<string, number[]>, left: number, of: number }>}
 */
export async function seenThings(files, lang) {
  const { seen, left, of } = await librarySeen(files);
  const own = (await readWords()).names[lang] ?? {};
  /** @type {Map<string, { at: number, one: { id: string, word: string, dear?: true, also?: string[] } }>} */
  const by = new Map();
  /** @type {Record<string, number[]>} */
  const shows = {};
  for (const [path, one] of seen) {
    const its = shownBy(one).sort((a, b) => b.sure - a.sure).map(({ thing }) => {
      const word = wordOf(own, thing);
      const had = by.get(word);
      if (!had) { const at = by.size; by.set(word, { at, one: { id: thing, word, ...(DEAR.has(thing) ? { dear: /** @type {const} */ (true) } : {}) } }); return at; }
      if (had.one.id !== thing && !had.one.also?.includes(thing)) { had.one.also = [...had.one.also ?? [], thing]; if (DEAR.has(thing)) had.one.dear = true; }
      return had.at;
    });
    if (its.length) shows[path] = [...new Set(its)];
  }
  return { can: canSee(), things: [...by.values()].map(({ one }) => one), files: shows, left, of };
}

/**
 * A few things that are in one's own pictures, for who does not know yet that they can be looked for: each with how many
 * files show it and the clearest of them. The most different ones, not eight words for the same photos.
 * @param {readonly Listed[]} files @param {string} lang @returns {Promise<{ can: boolean, words: { word: string, n: number, path: string, at?: number }[], left: number, of: number }>}
 */
export async function seenWords(files, lang) {
  const { seen, left, of } = await librarySeen(files);
  const { names } = await readWords();
  const own = names[lang] ?? {};
  /** @type {Map<string, Map<string, { sure: number, at?: number }>>} */
  const by = new Map();
  for (const [path, one] of seen) {
    for (const { thing, sure, at: when } of shownBy(one)) {
      const word = wordOf(own, thing);
      const list = by.get(word) ?? by.set(word, new Map()).get(word);
      const had = list?.get(path);
      if (!had || had.sure < sure) list?.set(path, { sure, ...(when === undefined ? {} : { at: when }) });
    }
  }
  /** @type {Set<string>} */
  const covered = new Set();
  /** @type {{ word: string, n: number, path: string, at?: number }[]} */
  const few = [];
  const dear = new Set([...DEAR].map((thing) => wordOf(own, thing)));
  /* those first; of the rest only what several show */
  const all = [...by].filter(([word, list]) => dear.has(word) || list.size > 2).sort((a, b) => Number(dear.has(b[0])) - Number(dear.has(a[0])) || b[1].size - a[1].size);
  for (const [word, list] of all) {
    if (few.length >= 8) break;
    const news = [...list].filter(([path]) => !covered.has(path));
    if (news.length * 2 < list.size || !news.length) continue;
    const [path, { at }] = news.reduce((a, b) => (b[1].sure > a[1].sure ? b : a));
    for (const one of list.keys()) covered.add(one);
    few.push({ word, n: list.size, path, ...(at === undefined ? {} : { at }) });
  }
  return { can: canSee(), words: few, left, of };
}

/** Of two prints how alike they are: 1 the same. @param {Int8Array} a @param {Int8Array} b */
function alike(a, b) {
  let [dot, x, y] = [0, 0, 0];
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; }
  return x && y ? dot / Math.sqrt(x * y) : 0;
}
/**
 * When in a clip most of what a picture shows is seen, and how much of it that is (of 1). What nearly every picture has
 * says nothing. @param {Record<string, number>} own @param {Record<string, Stretch[]>} at @returns {{ from: number, until: number, much: number } | null}
 */
function likest(own, at) {
  const things = Object.entries(own).filter(([thing]) => !WIDE.has(thing));
  const all = things.reduce((sum, [, sure]) => sum + sure, 0);
  if (!all) return null;
  const edges = [...new Set(things.flatMap(([thing]) => (at[thing] ?? []).flatMap(([from, until]) => [from, until])))].sort((a, b) => a - b);
  const parts = edges.slice(1).map((until, i) => ({ from: edges[i], until, much: things.reduce((sum, [thing, sure]) => sum + Math.max(0, ...(at[thing] ?? []).filter(([f, u]) => f <= edges[i] && u >= until).map((one) => Math.min(sure, one[2]))), 0) / all }));
  if (!parts.length) return null;
  const best = parts.reduce((a, b) => (b.much > a.much ? b : a));
  /* what stands beside it and is nearly as like belongs to it */
  let [i, k] = [parts.indexOf(best), parts.indexOf(best)];
  while (i > 0 && parts[i - 1].much >= best.much * 0.7) i -= 1;
  while (k < parts.length - 1 && parts[k + 1].much >= best.much * 0.7) k += 1;
  return { from: parts[i].from, until: parts[k].until, much: best.much };
}
/** How much two pictures have in common of what they show (of 1). @param {Record<string, number>} a @param {Record<string, number>} b */
function shared(a, b) {
  const sum = (/** @type {Record<string, number>} */ all) => Object.entries(all).reduce((n, [thing, sure]) => n + (WIDE.has(thing) ? 0 : sure), 0);
  const both = Object.entries(a).reduce((n, [thing, sure]) => n + (WIDE.has(thing) ? 0 : Math.min(sure, b[thing] ?? 0)), 0);
  return both ? (2 * both) / (sum(a) + sum(b)) : 0;
}
/**
 * The ones that look like this one, the likest first; a clip with the moment it does. Of a clip it is one moment that is
 * asked of (`ms`): it shows many things, one after another.
 * @param {string} path @param {readonly Listed[]} files @param {number} [ms] @returns {Promise<Shown[]>}
 */
export async function seenLike(path, files, ms = 1000) {
  let { seen } = await librarySeen(files, path);
  /* just come in: it is looked at first, and waited for */
  const its0 = files.find((file) => file.path === path);
  for (let i = 0; i < 40 && canSee() && its0 && looked(its0) && !seen.has(path) && !isRefused(path); i++) { await new Promise((done) => { setTimeout(done, 200); }); ({ seen } = await librarySeen(files, path)); }
  const print = (/** @type {string} */ p) => { const bytes = Buffer.from(p, 'base64'); return new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length); };
  const its = seen.get(path);
  if (!its?.p) return [];
  /* its print is of its beginning: a moment is told by what it shows */
  const print1 = its.at ? null : print(its.p);
  const own = its.is ?? Object.fromEntries(Object.entries(its.at ?? {}).flatMap(([thing, when]) => { const now = when.find(([from, until]) => from <= ms && until >= ms); return now ? [[thing, now[2]]] : []; }));
  const all = [...seen].flatMap(([at, one]) => {
    if (at === path || !one.p) return [];
    const how = print1 ? alike(print1, print(one.p)) : 0.3 + shared(own, one.is ?? {}) * 0.7;
    if (!one.at) return [{ how, one: /** @type {Shown} */ ({ path: at }) }];
    const when = likest(own, one.at);
    return when && when.much >= 0.4 ? [{ how: Math.max(how, 0.4 + when.much / 3), one: /** @type {Shown} */ ({ path: at, at: when.from, until: when.until, all: [[when.from, when.until]] }) }] : how >= 0.62 ? [{ how, one: { path: at } }] : [];
  }).sort((a, b) => b.how - a.how);
  return all.filter((one, i) => one.how >= 0.62 || (i < 6 && one.how >= 0.45)).slice(0, 60).map(({ one }) => one);
}
