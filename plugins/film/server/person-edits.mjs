// @ts-check
/**
 * The person's edits in Studio, per project, kept over writes of others, so an agent's write never undoes them. The
 * agent writes with its own file tools, often whole, from a copy it read earlier: every edit the person made after
 * that read would be lost. So Studio keeps the versions of film.html (and of the files it writes for the person) it
 * has seen on disk, its own writes and others', and merges a write of someone else's three ways, as git does
 * (person-merge.mjs): from the version the writer's copy is inferred to be (the one closest to it), with what Studio
 * has now. What only the writer changed is the writer's; what only the person (or Studio) changed since stays; where
 * both changed a thing differently, the person's stands, and the agent is told, in its next `openfilm` command or the
 * chat's next message. The person is asked nothing.
 *
 * Which copy a writer had is inferred, never known. A write that changes exactly what the person changed since an
 * older version reads alike from either: it is taken for the older copy, so the person's values stand (and the agent
 * is told). Once the agent has been told of those (a note naming them, which its command or the chat said it passed
 * on), a write that changes them is taken as meant. With one agent about, from the version the note was passed on at
 * (and then from each write of its taken so). With two (each that asked for notes since the person's edit), a write
 * is not signed, so no write but one only the told agent knows is taken as its: the write Studio kept out, sent again
 * unchanged while the note's version is the one Studio has. A writer that has not asked Studio since the person's
 * edit cannot be told apart from the one agent that was told: an agent that never runs `openfilm`, or the desktop
 * agent mid-turn (it asks when its turn starts, and when it runs `openfilm`). Either way, what the note named that
 * Studio's film changed again since stays.
 *
 * What one write says over another's is less sure: with two agents about, a thing the other added or changed since the
 * copy a write is nearest stays, as the writer may not have seen it. With one about (no other has asked for notes in the last hour), those
 * writes are its own, and where the person changed nothing since, its latest is what it means: a shot it took out again
 * is gone, whatever else it changed.
 *
 * Where versions were let go (past the caps) before the one a write is nearest, its copy may have been one of them:
 * what changed from before them on stays the person's.
 *
 * A merge that fails (in the worker or here) never loses the person's edits: Studio keeps the person's film, the
 * writer's is kept aside in the project's history (keepAside), and the agent is told.
 *
 * Nothing is written into the film for this: the record is Studio's, in memory, and starts afresh when Studio does.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import { Worker } from 'node:worker_threads';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { holding, replaceFile, tempPath } from 'openfilm/kernel/server/atomic';
import { callLedgerSync } from 'openfilm/kernel/color-ledger-invoke';
import { NONE, compare, hashOf, keepFilm, keptClips, keptHash, keptSize, keptValue, lineDistance, linesNew, mergeLines, mergeWrite } from './person-merge.mjs';

/** @typedef {import('./ops.mjs').FilmValue} FilmValue @typedef {import('./ops.mjs').Op} Op @typedef {import('./person-merge.mjs').KeptFilm} KeptFilm */
/**
 * A version of a file Studio has seen: its content's hash, and the content: film.html's kept as a film (`film`, sharing
 * what is alike with the version before), another file's compressed (`data`, null: no file). `person`: written by
 * Studio for the person; `studio`: by Studio by itself. An `anchor` outlives the others (VERSIONS_KEPT of those), let
 * go only past the project's bytes: the first seen, the version before each run of the person's edits (the copy an agent had while the person
 * worked), and the versions an agent asked for notes at (about to read) and passed one on at. `changed`: what a person's version changed from
 * the one before (its units), so edits of one thing in a row are kept as one version (a drag, say).
 * `over`: a write Studio wrote a merge over (what it had there was kept out of the film), and never was. `gap`: versions right before
 * it were let go. `stood`: a write with edits of the person's kept over it. The first version is never let go.
 * @typedef {{ hash: string, film?: KeptFilm, data?: Buffer | null, size: number, person: boolean, studio?: boolean, anchor: boolean, changed?: string, over?: boolean, stood?: boolean, gap?: boolean }} Version
 */
/**
 * One file's record: its versions (oldest first), what Studio has now (`ours`: the last it wrote or took in; `film`
 * for film.html), what it last saw there (`seen`: a write of that is Studio's own), and when the person last wrote it.
 * @typedef {{ versions: Version[], ours: Buffer | null, seen: Buffer | string | null, film?: KeptFilm | null, at?: number }} Kept
 */
/**
 * A note an agent passed on: which agent, the units it named (for a file, `file␀path`), the version of film.html Studio
 * had then (by hash), when (`at`), and since when the person's edits it named were there (the earliest).
 * @typedef {{ agent: string, keys: Set<string>, hash: string, at: number, since: number }} Ack
 */
/**
 * `film`: film.html's record; `files`: the other files Studio wrote for the person; `said`: what the agents are to be
 * told, by unit (`file␀path` for a file), and `told`, which agents were; `acks`: the notes passed on about film.html
 * (the newest last), and `acked` about each file; `asked`: when each agent last asked for notes (`about`: by the clock on the wall); `edited`: when the
 * person last changed each unit of film.html; `added`: the clips the person added to it; `mine`: the units Studio has
 * as the person left them (a write that changed them since made them the writer's: `taken`, inside a clip or an
 * entry the person added, too); `renames`: the clips writes renamed, old id to new; `studio`: Studio's own writes the
 * agents are to be told of (studioWrote); `seen`: for each agent, the clock up to which it has the person's edits (a
 * note of them passed on, or an ask with nothing to tell).
 * @typedef {{ film: Kept, files: Map<string, Kept>, said: Map<string, string>, told: Map<string, Set<string>>,
 *   acks: Ack[], acked: Map<string, Ack>, asked: Map<string, number>, about: Map<string, number>, edited: Map<string, number>, added: Set<string>, mine: Set<string>, taken: Set<string>, renames: string[][],
 *   studio: Map<string, StudioWrite>, seen: Map<string, number> }} State
 */
/**
 * A write Studio made by itself: the line the agents are told, when (`at`, and `clock` for what happened before it),
 * and the agents told.
 * @typedef {{ line: string, at: number, clock: number, told: Set<string> }} StudioWrite
 */

/** How many of a file's versions are kept, besides anchors (those go only past the bytes); how many bytes of a project's. */
let VERSIONS_KEPT = 200;
let BYTES_KEPT = 64 << 20;
/** A film of this many clips is merged in a worker, so Studio answers meanwhile; a merge there past this long has failed. */
const CLIPS_IN_WORKER = 1000;
let MERGE_MS = 60_000;
/** How many notes passed on are remembered, to tell a write made from what they named. */
const ACKS_KEPT = 50;
/** How long a note given out waits to be said passed on. */
const NOTE_MS = 10 * 60 * 1000;
/** How long an agent that had not asked before Studio's own write is told of it; how many such writes are kept. */
const STUDIO_NOTE_MS = 60 * 60 * 1000;
const STUDIO_KEPT = 50;
/** How long an agent that asked for notes is taken to be about: one that works asks at each turn and each command. */
const ABOUT_MS = 60 * 60 * 1000;

/** @type {Map<string, State>} by project folder */
const projects = new Map();
/** What happened before what: the person's edits, agents asking for notes (a count, as two can fall in one ms). */
let clock = 0;
/** @type {Map<string, { root: string, agent: string, keys: string[], changed: string[], at: number, clock: number, colorAckThrough?: number }>} notes given out, by their id (`changed`: the person's edits since the agent last had them; `clock`: when) */
const notes = new Map();
/** where texts are kept aside before a merge is written (history.mjs keepAside) */
let keep = async (/** @type {string} */ _root, /** @type {Record<string, string | Buffer>} */ _files, /** @type {string} */ _message) => {};

/** the merge run here, and the worker's module (tests put others in) */
let merging = mergeWrite;
let workerModule = new URL('./person-merge-worker.mjs', import.meta.url);

/**
 * Where the texts a merge read and wrote are kept aside. For tests: how many versions of a file are kept besides
 * anchors (`versions`), how many bytes of a project's (`bytes`), the merge run here (`merge`), the worker's module (`worker`), how long a merge there may take.
 * @param {{ keep?: (root: string, files: Record<string, string | Buffer>, message: string) => Promise<unknown>, versions?: number, bytes?: number,
 *   merge?: typeof mergeWrite, worker?: URL, mergeMs?: number }} o
 */
export function configure({ keep: aside, versions, bytes, merge, worker: module, mergeMs }) {
  if (aside) keep = async (root, files, message) => { await aside(root, files, message); };
  if (versions) VERSIONS_KEPT = versions;
  if (bytes) BYTES_KEPT = bytes;
  if (merge) merging = merge;
  if (module) { workerModule = module; void worker?.terminate(); }
  if (mergeMs) MERGE_MS = mergeMs;
}

/** The texts a merge read and wrote, kept aside before it is written; a merge goes on without them (no git, say). */
export async function keepAside(/** @type {string} */ root, /** @type {Record<string, string | Buffer>} */ files, /** @type {string} */ message) {
  try { await keep(root, files, message); }
  catch (e) { console.error(`Studio: the texts of a merge could not be kept aside: ${/** @type {Error} */ (e).message}`); }
}

const record = () => /** @type {Kept} */ ({ versions: [], ours: null, seen: null, film: null });
const state = (/** @type {string} */ root) => {
  let s = projects.get(root);
  if (!s) projects.set(root, (s = { film: record(), files: new Map(), said: new Map(), told: new Map(), acks: [], acked: new Map(), asked: new Map(), about: new Map(), edited: new Map(), added: new Set(), mine: new Set(), taken: new Set(), renames: [], studio: new Map(), seen: new Map() }));
  return s;
};

/* ── versions ─────────────────────────────────────────────────────────────── */

/**
 * `content` added to `kept`'s versions as the newest, once (one seen before moves up, an anchor still): film.html's as
 * a kept film (`film`), another file's as bytes (null: no file). `person`: Studio wrote it for the person, `changed` the
 * units it changed; such a version right after one of the person's that changed the same takes its place, and the
 * version before a run of the person's is an anchor. Past the caps the oldest go first, never the first nor the last
 * two; anchors only past the project's bytes, when nothing else is left.
 * @param {State} s @param {Kept} kept @param {{ film?: KeptFilm, data?: Buffer | null, person?: boolean, studio?: boolean, changed?: string, anchor?: boolean }} content
 */
function addVersion(s, kept, { film, data = null, person = false, studio = false, changed, anchor = false }) {
  const hash = film ? keptHash(film) : data == null ? '-' : hashOf(data);
  const had = kept.versions.findIndex((v) => v.hash === hash);
  if (had >= 0) {
    const [v] = kept.versions.splice(had, 1);
    kept.versions.push(Object.assign(v, { anchor: v.anchor || anchor, person: v.person && person, studio }));
    return;
  }
  const last = kept.versions.at(-1);
  if (person && changed && last?.person && !last.anchor && last.changed === changed) kept.versions.pop();
  else if (person && last && !last.person) last.anchor = true;
  const before = kept.versions.at(-1)?.film;
  const size = film ? keptSize(film, (t) => !before?.tracks.includes(t), before?.keyframes !== film.keyframes) : data == null ? 0 : deflateRawSync(data).length;
  kept.versions.push({ hash, ...(film ? { film } : { data: data == null ? null : deflateRawSync(data) }), size, person, ...(studio ? { studio } : {}), anchor: anchor || !kept.versions.length, ...(changed ? { changed } : {}) });
  /* the oldest version that may go, but never the first nor the last two; its bytes, or -1 when none may. The one
     after it knows a version before it was let go */
  const mayDrop = (/** @type {Kept} */ k, /** @type {boolean | null} */ anchors) => (/** @type {Version} */ v, /** @type {number} */ n) =>
    n > 0 && n < k.versions.length - 2 && (anchors == null || v.anchor === anchors);
  const drop = (/** @type {Kept} */ k, /** @type {boolean | null} */ anchors) => {
    const i = k.versions.findIndex(mayDrop(k, anchors));
    if (i < 0) return -1;
    k.versions[i + 1].gap = true;
    return k.versions.splice(i, 1)[0].size;
  };
  while (kept.versions.filter((v) => !v.anchor).length > VERSIONS_KEPT) if (drop(kept, false) < 0) break;
  /* the project's bytes: the versions of the file with the most go first, anchors last */
  const all = () => [s.film, ...s.files.values()];
  let total = all().reduce((n, k) => n + k.versions.reduce((m, v) => m + v.size, 0), 0);
  for (const anchors of [false, null]) {
    while (total > BYTES_KEPT) {
      const most = all().filter((k) => k.versions.some(mayDrop(k, anchors)))
        .reduce((a, b) => (!a || b.versions.length > a.versions.length ? b : a), /** @type {Kept | null} */ (null));
      if (!most) break;
      const freed = drop(most, anchors);
      if (freed < 0) break;
      total -= freed;
    }
  }
}
const contentOf = (/** @type {Version} */ v) => (v.data == null ? null : inflateRawSync(v.data));

/* ── film.html ────────────────────────────────────────────────────────────── */

/**
 * Studio wrote film.html for the person: `before` and `after` the film's values, `rev` the text written. (An undo is a
 * write like any other here.) What it changed is the person's again: told of before or not, it is kept anew.
 * `by: 'studio'`: Studio wrote it by itself, for no one (a caption track of what is said, a clip pointed at its file
 * found elsewhere): a version Studio has, as a write it took in, and nothing of the person's, so no agent is told the
 * person changed it (a user, 2026-12-12: told by the agent that they had changed what they never touched, "到底是谁
 * 做的呢？"). Studio's own note says it (studioWrote).
 * @param {string} root @param {FilmValue | null} before @param {FilmValue} after @param {string} rev
 * @param {{ ops?: Op[], undo?: boolean, by?: 'studio' }} [edit]
 */
export function filmWritten(root, before, after, rev, { by } = {}) {
  const s = state(root);
  const kept = s.film;
  let was = kept.film ?? null;
  if (before) {
    const had = keepFilm(before, was);
    /* not what Studio last had (a write of someone else's it did not merge): that is a version too */
    if (!was || had.stage !== was.stage || had.keyframes !== was.keyframes || had.colorLayers !== was.colorLayers || had.tracks.length !== was.tracks.length || had.tracks.some((t, i) => t !== was?.tracks[i])) addVersion(s, kept, { film: had });
    was = had;
  }
  const now = keepFilm(after, was);
  if (by === 'studio') {
    addVersion(s, kept, { film: now, studio: true });
    kept.film = now;
    kept.seen = rev;
    return;
  }
  /** @type {string[]} */
  let changed = [];
  if (was) {
    const c = compare(now, was);
    changed = [...c.apart, ...c.moved.map((id) => `track\0${id}`), ...(c.distance > c.apart.length + c.moved.length ? ['order'] : [])].sort();
    const at = ++clock;
    for (const key of changed) {
      s.edited.delete(key); s.edited.set(key, at); s.said.delete(key); s.mine.add(key); s.taken.delete(key);
      /* a clip or an entry the person added or removed: all of it is the person's again */
      const holder = key.split('\0').slice(1);
      if (/^(clip|entry)\0/.test(key)) for (const k of s.taken) if (holder.every((x, i) => k.split('\0')[i + 1] === x)) s.taken.delete(k);
    }
    /* the clips the person added (and has not removed since) */
    const ids = new Set(now.tracks.flatMap((t) => t.ids));
    for (const key of changed) if (key.startsWith('clip\0')) { if (ids.has(key.slice(5))) s.added.add(key.slice(5)); else s.added.delete(key.slice(5)); }
    while (s.edited.size > 100_000) s.edited.delete(/** @type {string} */ (s.edited.keys().next().value));
  }
  addVersion(s, kept, { film: now, person: true, changed: changed.join('\n') });
  kept.film = now;
  kept.seen = rev;
}

/** The project put back as a version had it, or its changes discarded: the person's as it is, nothing to merge into. */
export function filmReplaced(/** @type {string} */ root) {
  const s = projects.get(root);
  if (!s) return;
  s.film.film = null;
  s.mine.clear();
  s.taken.clear();
  s.renames = [];
  s.files.clear();
  s.acks = [];
  s.acked.clear();
  s.said.clear();
  s.studio.clear();
  /* the edits before it are not the project's now: no agent is told of them */
  for (const agent of s.asked.keys()) s.seen.set(agent, clock);
}

/** Whether film.html at `rev` is a write of someone else's with edits to merge (one worth waiting on to settle). */
export const filmToMerge = (/** @type {string} */ root, /** @type {string} */ rev) => {
  const s = projects.get(root);
  return Boolean(s && rev !== s.film.seen && s.film.film);
};

/**
 * film.html as the folder has it, `rev` and `value`, merged with what Studio has when someone else wrote it since Studio
 * last did (person-merge.mjs mergeWrite; a long film's in a worker, so Studio answers meanwhile). Null when there is
 * nothing to write (Studio then has the write as it is). Otherwise the film to write and the units where the person's
 * stand over the write (`kept`), to be passed to `filmMerged` once written. A merge that fails (in the worker, it is
 * done again here; a worker past MERGE_MS is not) is the person's film over the whole write, which the agent is told:
 * the write is taken as seen only once merged, so it is never taken as it is for want of a merge.
 * @param {string} root @param {{ rev: string, value: FilmValue }} current
 */
export async function mergeFilmWrite(root, { rev, value }) {
  const s = state(root);
  const kept = s.film;
  if (rev === kept.seen) return null;
  const ours = kept.film;
  if (!ours || !kept.versions.length) {
    kept.seen = rev;
    kept.film = keepFilm(value, ours);
    addVersion(s, kept, { film: kept.film });
    return null;
  }
  const versions = kept.versions.map((v) => /** @type {KeptFilm} */ (v.film));
  const index = new Map(kept.versions.map((v, i) => [v.hash, i]));
  /* the notes passed on: those of the one agent about, and any at the version Studio has */
  const now = keptHash(ours);
  const sure = new Set(trusted(s, s.acks));
  const notesOn = s.acks.filter((a) => index.has(a.hash) && (sure.has(a) || a.hash === now));
  const acks = notesOn.map((a) => ({ index: /** @type {number} */ (index.get(a.hash)), keys: [...a.keys], latest: !sure.has(a) }));
  const notes = [...s.said.keys()].filter((k) => !k.startsWith('file\0'));
  /* (the clips the person added, there now) */
  const ourIds = new Set(ours.tracks.flatMap((t) => t.ids));
  const input = { ours: keptValue(ours), write: value, versions, over: kept.versions.map((v) => Boolean(v.over)), gaps: kept.versions.map((v) => Boolean(v.gap)), added: [...s.added].filter((id) => ourIds.has(id)), acks, notes, mine: [...s.mine], taken: [...s.taken], renames: s.renames,
    alone: [...s.about.values()].filter((at) => Date.now() - at < ABOUT_MS).length < 2, by: kept.versions.map((v) => (v.person || v.stood ? 'person' : v.studio ? 'studio' : '')) };
  /** @type {ReturnType<typeof mergeWrite>} */
  let merge;
  try {
    merge = keptClips(ours) >= CLIPS_IN_WORKER ? await inWorker(root, input).catch((e) => (e.late ? Promise.reject(e) : merging(input))) : merging(input);
    last.set(root, { base: kept.versions[merge.base].hash, note: notesOn[merge.note]?.agent ?? null, latest: Boolean(acks[merge.note]?.latest), far: kept.versions.slice(0, merge.base + 1).some((v) => v.gap) });
  } catch (e) {
    console.error(`Studio: a write of film.html could not be merged, so the person's film stands over it (it is kept aside): ${/** @type {Error} */ (e).message}`);
    merge = { value: input.ours, kept: ['film'], base: -1, note: -1, renamed: [], agreed: [] };
    last.set(root, { base: '', note: null, latest: false, far: false });
  }
  // The worker may have finished after this folder was given another film.
  if (projects.get(root) !== s || s.film !== kept) return null;
  kept.seen = rev;
  const theirs = keepFilm(value, ours);
  /* a write the film once was (a copy from before, sent again) stays a version it was: kept out now, its values are
     still ones the film had, not the writer's own (person-merge.mjs stale) */
  const was = kept.versions.some((v) => v.hash === keptHash(theirs) && !v.over);
  addVersion(s, kept, { film: theirs });
  /* clips the write renamed: what the person did to them is under their new ids */
  const ids = new Map(merge.renamed);
  for (const [from, to] of ids) if (!s.renames.some(([a, b]) => a === from && b === to)) s.renames.push([from, to]);
  if (ids.size) {
    const move = (/** @type {string} */ k) => { const p = k.split('\0'); if (ids.has(p[1])) p[1] = /** @type {string} */ (ids.get(p[1])); return p.join('\0'); };
    for (const set of [s.mine, s.taken]) { const all = [...set].map(move); set.clear(); for (const k of all) set.add(k); }
    s.added = new Set([...s.added].map((id) => ids.get(id) ?? id));
    s.edited = new Map([...s.edited].map(([k, v]) => [move(k), v]));
  }
  /* what the film takes from the write is the writer's now, not the person's */
  const taken = compare(keepFilm(merge.value, ours), keepFilm(renamedIds(keptValue(ours), ids)));
  for (const key of [...taken.apart, ...taken.moved.map((id) => `track\0${id}`), ...(taken.distance > taken.apart.length + taken.moved.length ? ['order'] : [])]) {
    s.mine.delete(key);
    s.taken.add(key);
    /* a clip or an entry: all it holds */
    const holder = key.split('\0').slice(1);
    if (/^(clip|entry)\0/.test(key)) for (const k of s.mine) if (holder.every((x, i) => k.split('\0')[i + 1] === x)) s.mine.delete(k);
  }
  /* taken as made after the one agent's note: it knows the film it wrote, so its note moves on to it (another agent's
     note, taken while it is about, does not: the write may be anyone's) */
  const by = notesOn[merge.note];
  if (by && sure.has(by)) {
    Object.assign(by, { hash: keptHash(theirs), at: ++clock });
    const v = kept.versions.find((x) => x.hash === by.hash);
    if (v) v.anchor = true;
  }
  /* a note is done with where the writer has what Studio keeps */
  for (const key of merge.agreed) s.said.delete(key);
  if (!merge.kept.length && compare(keepFilm(merge.value, theirs), theirs).distance === 0) {
    kept.film = theirs;
    return null;
  }
  const written = kept.versions.find((v) => v.film === theirs || v.hash === keptHash(theirs));
  if (written && !was) written.over = true;
  return { value: merge.value, kept: merge.kept.map((key) => ({ key, words: words(key) })) };
}

/** `film` with its clips' ids changed as `ids` says. */
const renamedIds = (/** @type {FilmValue} */ film, /** @type {Map<string, string>} */ ids) => (ids.size ? { ...film, tracks: film.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (ids.has(c.id) ? { ...c, id: /** @type {string} */ (ids.get(c.id)) } : c)) })) } : film);

/**
 * The notes passed on that a write may be taken as made after: each one's, while no agent but the one that passed it on
 * has asked for notes since the person's edits it named (one that has not asked cannot be told apart).
 * @param {State} s @param {Ack[]} acks
 */
function trusted(s, acks) {
  return acks.filter((a) => [...s.asked].every(([agent, at]) => agent === a.agent || at < a.since));
}

/** @type {Worker | null} */
let worker = null;
let calls = 0;
/** @type {Map<number, { done: (v: any) => void, fail: (e: Error & { late?: boolean }) => void }>} */
const waiting = new Map();
/**
 * The tracks of each project's versions the worker has (it keeps them, so a merge sends only what is new), by an id
 * each track is given here once.
 * @type {Map<string, Set<number>>}
 */
const sent = new Map();
/** @type {WeakMap<import('./person-merge.mjs').KeptTrack, number>} */
const trackIds = new WeakMap();
let tracks = 0;

/**
 * mergeWrite in a worker of its own (one for all projects, started when first needed, let go when idle). The worker
 * keeps each project's tracks: a merge sends the versions as lists of track ids, and only the tracks it lacks. Fails
 * when the worker throws, dies, or takes past MERGE_MS (`late`: then it is stopped).
 * @param {string} root @param {Parameters<typeof mergeWrite>[0]} input @returns {Promise<ReturnType<typeof mergeWrite>>}
 */
function inWorker(root, input) {
  if (!worker) {
    const w = new Worker(workerModule);
    const failAll = (/** @type {Error} */ e) => { for (const call of waiting.values()) call.fail(e); waiting.clear(); };
    w.on('message', ({ id, out, error }) => {
      const call = waiting.get(id);
      waiting.delete(id);
      if (!waiting.size) w.unref();
      if (error) call?.fail(new Error(error));
      else call?.done(out);
    });
    w.on('error', (e) => { if (worker === w) { worker = null; sent.clear(); } failAll(e); });
    w.on('exit', (code) => { if (worker === w) { worker = null; sent.clear(); } failAll(new Error(`the merge's worker stopped (${code})`)); });
    worker = w;
  }
  const w = worker;
  const id = ++calls;
  w.ref();
  /* the versions as track ids; the tracks the worker lacks */
  const had = sent.get(root) ?? new Set();
  /** @type {Map<number, import('./person-merge.mjs').KeptTrack>} */
  const fresh = new Map();
  const versions = input.versions.map((v) => ({ stage: v.stage, keyframes: v.keyframes, colorLayers: v.colorLayers, tracks: v.tracks.map((t) => {
    let n = trackIds.get(t);
    if (n === undefined) trackIds.set(t, (n = ++tracks));
    if (!had.has(n)) fresh.set(n, t);
    return n;
  }) }));
  sent.set(root, new Set(versions.flatMap((v) => v.tracks)));
  return new Promise((done, fail) => {
    const timer = setTimeout(() => {
      waiting.delete(id);
      fail(Object.assign(new Error(`the merge took longer than ${MERGE_MS} ms`), { late: true }));
      void w.terminate();
    }, MERGE_MS);
    waiting.set(id, {
      done: (v) => { clearTimeout(timer); done(v); },
      fail: (e) => { clearTimeout(timer); sent.delete(root); fail(e); },
    });
    w.postMessage({ id, root, input: { ...input, versions: [] }, versions, tracks: [...fresh] });
  });
}

/** The merge was written as `rev`: Studio has it, and the agents are to be told what was kept. */
export function filmMerged(/** @type {string} */ root, /** @type {FilmValue} */ value, /** @type {string} */ rev, /** @type {{ key: string, words: string }[]} */ kept) {
  const s = state(root);
  s.film.film = keepFilm(value, s.film.versions.at(-1)?.film ?? s.film.film);
  addVersion(s, s.film, { film: s.film.film });
  if (kept.length) /** @type {Version} */ (s.film.versions.at(-1)).stood = true;
  s.film.seen = rev;
  for (const { key, words: said } of kept) { s.said.set(key, said); s.told.delete(key); }
}

/* ── other files ──────────────────────────────────────────────────────────── */

const bytes = (/** @type {string | Buffer | Uint8Array | null | undefined} */ v) => (v == null ? null : typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v));
const same = (/** @type {Buffer | null} */ a, /** @type {Buffer | null} */ b) => (a == null || b == null ? a === b : a.equals(b));
/** Bytes as one character each: lines split at line feeds, whatever the encoding, and back to the same bytes. */
const latin = (/** @type {Buffer | null} */ b) => (b == null ? '' : b.toString('latin1'));

/**
 * Studio wrote text files of the project for the person (a subtitle edit, a page's links after a move, a layer pasted
 * into a page): each one's content before and after, by its folder-relative path (null: no file), as text (UTF-8) or as
 * the bytes written. (An undo is a write like any other here.)
 * @param {string} root @param {Record<string, string | Buffer | null>} before @param {Record<string, string | Buffer | null>} after
 * @param {{ undo?: boolean }} [_o]
 */
export function filesWritten(root, before, after, _o = {}) {
  const s = state(root);
  for (const [path, raw] of Object.entries(after)) {
    const ours = bytes(raw);
    let kept = s.files.get(path);
    if (!kept) s.files.set(path, (kept = record()));
    if (!kept.versions.length || !same(bytes(before[path]), kept.ours)) addVersion(s, kept, { data: bytes(before[path]) });
    addVersion(s, kept, { data: ours, person: true, changed: 'file' });
    Object.assign(kept, { ours, seen: ours, at: ++clock });
    s.acked.delete(`file\0${path}`);
    s.said.delete(`file\0${path}`);
  }
}

/**
 * A text file the person edited through Studio, as the folder has it now (`theirs`, its bytes, null: gone), merged with
 * what Studio has when someone else wrote it: three ways by lines, from the version nearest to the write. Undefined
 * when there is nothing to write; else the bytes (null: the file goes). A page the writer deleted is deleted, unless the
 * person changed it since the version the writer had (then it comes back, and the agent is told); a page the person
 * made comes back. Files are merged as bytes, so a page in any encoding stays in it.
 * @param {string} root @param {string} path @param {Buffer | null} theirs @returns {Buffer | null | undefined}
 */
export function mergeFileWrite(root, path, theirs) {
  const merge = planFileWrite(root, path, theirs);
  merge?.commit();
  return merge?.out;
}

/** A watcher may lose the race to publish a merge. Only remember its result once it is on disk.
 * @param {string} root @param {string} path @param {Buffer | null} theirs
 */
function planFileWrite(root, path, theirs) {
  const s = projects.get(root);
  const kept = s?.files.get(path);
  /* Studio's own write, or one of the same bytes */
  if (!s || !kept || same(theirs, /** @type {Buffer | null} */ (kept.seen))) return undefined;
  last.delete(`${root}\0${path}`);
  const take = () => { addVersion(s, /** @type {Kept} */ (kept), { data: theirs }); Object.assign(/** @type {Kept} */ (kept), { ours: theirs, seen: theirs }); s.said.delete(`file\0${path}`); return undefined; };
  const ack = s.acked.get(`file\0${path}`);
  const told = Boolean(ack && trusted(s, [ack]).length);
  if (same(theirs, kept.ours) || (told && theirs == null)) return take();
  /** @type {Buffer | null} the person's page, unless a merge is good */
  let out = kept.ours;
  try {
    /* the versions the writer's copy is nearest to (a deleted file: the one where it was not there, else the oldest):
       merged from the oldest, or the next whose merge is good (below), or none (ties go to the person). Told of the
       page, a write as near to it as it was then as to those is taken as made from it: with one agent about; with
       two, only the write Studio kept out, sent again unchanged while the note's page is the one Studio has (only the
       told agent knows it) */
    const versions = kept.versions.map(contentOf);
    const apart = (/** @type {Buffer | null} */ v) => linesNew(latin(v), latin(theirs));
    const far = versions.map(apart);
    const least = Math.min(...far);
    const tied = theirs == null ? [Math.max(0, versions.findIndex((v) => v == null))] : far.flatMap((d, i) => (d === least ? [i] : []));
    const at = ack ? kept.versions.findIndex((v) => v.hash === ack.hash) : -1;
    const resend = kept.versions.some((v) => v.over && same(contentOf(v), theirs));
    const sure = at >= 0 && (told || (ack?.hash === (kept.ours == null ? '-' : hashOf(kept.ours)) && resend));
    /* (as near counted in all lines here: the note's page against each other, removals too) */
    const whole = versions.map((v) => lineDistance(latin(v), latin(theirs)));
    const byNote = sure && whole[at] <= Math.min(...whole.filter((_, i) => !resend || !kept.versions[i].over));
    /** @param {Buffer | null} base @returns {Buffer | null} */
    const from = (base) => {
      if (theirs == null || kept.ours == null) return same(kept.ours, base) ? theirs : kept.ours;
      const merged = mergeLines(latin(base), latin(kept.ours), latin(theirs), 'ours');
      return merged == null ? kept.ours : Buffer.from(merged, 'latin1');
    };
    /* a merge from one of those as near is good when, from each of them, it keeps what Studio added and leaves out
       what Studio removed, and has no line more often than both sides' changes from its base make it (a line both
       added, as `</div>`: as many as the two added and the base had); none good: the person's page stands */
    const count = (/** @type {Buffer | null} */ v) => { const m = new Map(); for (const l of latin(v).split(/(?<=\n)/)) m.set(l, (m.get(l) ?? 0) + 1); return m; };
    const o = count(kept.ours), w = count(theirs), bases = tied.map((i) => count(versions[i]));
    const good = (/** @type {Buffer | null} */ v, /** @type {number} */ from, all = true) => {
      const got = count(v), b = count(versions[from]);
      for (const [l, k] of got) {
        if (k > Math.max(0, (o.get(l) ?? 0) + (w.get(l) ?? 0) - (b.get(l) ?? 0))) return false;
        if (all && !o.has(l) && bases.some((b) => b.has(l))) return false;
      }
      if (all) for (const l of o.keys()) if (!got.has(l) && bases.some((b) => !b.has(l))) return false;
      return true;
    };
    /* the note's page first (its merge with no line twice), then the oldest as near, then the next good one */
    const tries = [...(byNote ? [{ i: at, all: false }] : []), { i: tied[0], all: tied.length > 1 }, ...tied.slice(1).map((i) => ({ i, all: true }))];
    let pick = -1;
    for (const t of tries) {
      const v = from(versions[t.i]);
      if (good(v, t.i, t.all)) { pick = t.i; out = v; break; }
    }
    if (pick < 0) pick = tied[0];
    last.set(`${root}\0${path}`, { base: kept.versions[pick].hash, note: byNote && pick === at ? /** @type {Ack} */ (ack).agent : null, latest: byNote && pick === at && !told });
  } catch (e) {
    /* the person's page stands; the writer's is kept aside (settleFiles), and the agent told */
    console.error(`Studio: a write of ${path} could not be merged, so the person's stands over it: ${/** @type {Error} */ (e).message}`);
    out = kept.ours;
  }
  if (same(out, theirs)) return take();
  const commit = () => {
    const hash = theirs == null ? '-' : hashOf(theirs);
    const was = kept.versions.some((v) => v.hash === hash && !v.over);
    addVersion(s, kept, { data: theirs });
    const written = kept.versions.find((v) => v.hash === hash);
    if (written && !was) written.over = true;
    addVersion(s, kept, { data: out });
    Object.assign(kept, { ours: out, seen: out });
    s.said.set(`file\0${path}`, path);
    s.told.delete(`file\0${path}`);
  };
  return { out, commit };
}

/** @param {string} path @param {Buffer | null} want */
function stillOnDisk(path, want) {
  try { return same(readFileSync(path), want); }
  catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') return want == null;
    throw e;
  }
}

/**
 * Write `data` over `path` (null: take the file away) only while it still holds `expect` (null: no file; '' an empty
 * one or none), as one rename right after the check, the file held (kernel atomic.mjs holding), so a write that lands
 * meanwhile is never written over. Whether it was written. Once renamed, nothing more is waited for: the caller records the write at once (`filmMerged`), so
 * no one reads the file written and then finds Studio not knowing it yet.
 * `follows`: the write finishes someone else's (a merge of an agent's write): Studio's turn journal counts it theirs,
 * not the person's (kernel atomic.mjs).
 * @param {string} path @param {string | Buffer | null} expect @param {string | Buffer | null} data
 * @param {{ follows?: boolean, current?: () => boolean }} [o]
 */
export async function replaceIfStill(path, expect, data, { follows = false, current } = {}) {
  const tmp = data == null ? null : tempPath(path);
  let placed = false;
  const changed = Symbol('stale merge');
  try {
    if (tmp) await writeFile(tmp, /** @type {string | Buffer} */ (data));
    return await holding(path, async () => {
      const now = await readFile(path).catch((e) => (e?.code === 'ENOENT' ? null : Promise.reject(e)));
      const want = bytes(expect);
      if (!(same(now, want) || (!current && want?.length === 0 && now == null))) return false;
      if (current && !current()) return false;
      /* The journal may await other work. Recheck a watcher's input at each actual rename attempt. */
      const beforeRename = current ? () => {
        if (!current() || !stillOnDisk(path, want)) throw changed;
      } : undefined;
      if (tmp) await replaceFile(tmp, path, { follows, beforeRename });
      else {
        beforeRename?.();
        await rm(path, { force: true });
      }
      placed = true;
      return true;
    });
  } catch (e) {
    if (e === changed) return false;
    throw e;
  } finally {
    /* the bytes left on their way: a write that was not made (a rename puts them in place, and leaves nothing) */
    if (tmp && !placed) await rm(tmp, { force: true });
  }
}

/** @type {Map<string, Promise<unknown>>} each project's merges of text files, one at a time */
const fileQueues = new Map();

/**
 * The text files the person edited through Studio, as the folder has them, merged with what Studio has where someone
 * else wrote them since: `paths`, the folder-relative files that changed (all those kept, when not known).
 * @param {string} root @param {string[] | null} [paths]
 */
export function settleFiles(root, paths = null) {
  const s = projects.get(root);
  if (!s?.files.size) return Promise.resolve();
  const next = (fileQueues.get(root) ?? Promise.resolve()).then(async () => {
    for (const path of paths ?? [...s.files.keys()]) {
      for (let tries = 0; tries < 10 && s.files.has(path); tries++) {
        const abs = join(root, path);
        const kept = s.files.get(path), at = kept?.at;
        const current = () => projects.get(root) === s && s.files.get(path) === kept && kept?.at === at;
        const theirs = await readFile(abs).catch((e) => (e?.code === 'ENOENT' ? null : undefined));
        if (theirs === undefined) break;
        /* A later Studio edit (including undo) makes the old read stale, even when the bytes match again. */
        if (!current()) continue;
        if (same(theirs, /** @type {Buffer | null} */ (kept?.seen))) break;
        if (!stillOnDisk(abs, theirs)) continue;
        const merge = planFileWrite(root, path, theirs);
        if (!merge) break;
        const name = basename(path);
        await keepAside(root, { [`agent.${name}`]: theirs ?? '', [`merged.${name}`]: merge.out ?? '' }, `Kept the person's edits over a write of ${path}`);
        /* written again meanwhile: that write is the one to merge */
        if (await replaceIfStill(abs, theirs, merge.out, { follows: true, current })) {
          if (current()) merge.commit();
          break;
        }
      }
    }
  }).catch((e) => { console.error(`Studio: the person's edits could not be merged: ${e.message}`); });
  fileQueues.set(root, next);
  return next;
}

/* ── what the agent is told ───────────────────────────────────────────────── */

/**
 * Studio wrote a file of the project by itself, for neither the person nor an agent (a caption track of what is said,
 * say). Each agent is told once, in `line`, in its next `openfilm` command or the chat's next message: one that asked
 * before the write whenever it asks next, any other for STUDIO_NOTE_MS (one that starts later reads the files as they
 * are). A later write of the same `key` takes the place of the note.
 * @param {string} root @param {string} key @param {string} line
 */
export function studioWrote(root, key, line) {
  const s = state(root);
  s.studio.delete(key);
  s.studio.set(key, { line, at: Date.now(), clock: ++clock, told: new Set() });
  while (s.studio.size > STUDIO_KEPT) s.studio.delete(/** @type {string} */ (s.studio.keys().next().value));
}

/**
 * The note for the agent named `agent` (studio/client.mjs agentName) about the project: what the person changed that a
 * write would have undone, kept; what else the person changed since the agent last had their edits; and what Studio
 * wrote by itself (studioWrote), that it has not been given yet, in one line, with the note's `id`. Null when nothing.
 * It counts only once `noteSaid(id)` says it was passed on (in the result of the desktop agent's step, printed by its
 * command, in a turn the chat sent). At once.
 * @param {string} root @param {string} agent @returns {{ id: string, line: string } | null}
 */
export function noteFor(root, agent) {
  /* the films inside the project (a cover, a compound clip's: covers/<name>, parts/<name>) are projects of their own
     here, edited by the person in Studio; an agent asking about the project is about to read them too */
  const inside = [...projects.keys()].filter((k) => k.startsWith(root + sep) && INSIDE.test(relative(root, k).split(sep).join('/')));
  const own = noteOne(root, agent);
  const more = inside.flatMap((k) => {
    const note = noteOne(k, agent);
    return note ? [{ ...note, line: `In ${relative(root, k).split(sep).join('/')}/film.html: ${note.line}` }] : [];
  });
  const all = [...(own ? [own] : []), ...more];
  if (all.length < 2) return all[0] ?? null;
  const id = randomUUID();
  together.set(id, all.map((n) => n.id));
  return { id, line: all.map((n) => n.line).join(' ') };
}

/** A film inside a project, by its folder there: a cover's or a compound clip's, at any depth. */
const INSIDE = /^(covers|parts)\/[^/]+(\/(covers|parts)\/[^/]+)*$/;
/** Notes given as one (the project's and its films'), by the id the agent passes on: theirs. */
/** @type {Map<string, string[]>} */
const together = new Map();

/** The note for `agent` about one project's own film.html and files (noteFor). @param {string} root @param {string} agent */
/**
 * Unread color ledger events (`<color_events>` block) for `agent`, from the persistent cursor in Rust.
 * At-least-once: cursor only advances in `noteSaid` (or immediately when a brand-new agent's baseline is empty
 * and there is nothing to deliver, which initializes its cursor without hiding any events). Fast path: projects
 * with no color ledger files never spawn the sidecar, so ordinary `noteFor` callers are untouched.
 */
/** @param {string} root @param {string} agent @returns {{ line: string, ackThrough: number, styleClipIds: string[] } | null} */
function colorUnreadForNote(root, agent) {
  if (typeof agent !== 'string' || !agent) return null;
  if (!existsSync(join(root, '.openfilm', 'color-filters.json')) && !existsSync(join(root, '.openfilm', 'color-events.jsonl'))) return null;
  try {
    const u = callLedgerSync(root, { op: 'unread', agentId: agent, limit: 8 }, { timeoutMs: 3000 });
    if (!u || u.ok !== true) return null;
    const maxSeq = Number(u.maxSeq ?? u.ackThroughSeq ?? 0);
    if (u.isNewAgent === true) {
      if (u.hasUnread === true && typeof u.line === 'string' && u.line) {
        return { line: u.line, ackThrough: Number.isFinite(maxSeq) ? Math.max(0, maxSeq) : 0, styleClipIds: [] };
      }
      if (Number.isFinite(maxSeq) && maxSeq >= 0) {
        callLedgerSync(root, { op: 'ack', agentId: agent, throughSeq: maxSeq }, { timeoutMs: 2000 });
      }
      return null;
    }
    if (u.hasUnread !== true || typeof u.line !== 'string' || !u.line) return null;
    return {
      line: u.line,
      ackThrough: Number.isFinite(maxSeq) && maxSeq > 0 ? maxSeq : 0,
      styleClipIds: Array.isArray(u.styleClipIds) ? /** @type {string[]} */ (u.styleClipIds).filter((x) => typeof x === 'string') : [],
    };
  } catch { return null; }
}

/** @param {string} root @param {string} agent */
function noteOne(root, agent) {
  const colorInfo = colorUnreadForNote(root, agent);
  const s = projects.get(root);
  if (!s) {
    if (!colorInfo) return null;
    const now0 = Date.now();
    for (const [id, note] of notes) if (now0 - note.at > NOTE_MS) notes.delete(id);
    const id = randomUUID();
    notes.set(id, { root, agent, keys: [], changed: [], colorAckThrough: colorInfo.ackThrough, at: now0, clock: 0 });
    return { id, line: colorInfo.line };
  }
  const now = Date.now();
  const asked = s.asked.get(agent);
  const ask = ++clock;
  s.asked.set(agent, ask);
  s.about.set(agent, now);
  /* the agent is about to read the project: the version it reads is kept while any is */
  if (s.film.film) {
    const hash = keptHash(s.film.film);
    const v = s.film.versions.find((x) => x.hash === hash);
    if (v) v.anchor = true;
  }
  for (const [id, note] of notes) if (now - note.at > NOTE_MS) notes.delete(id);
  const dueAll = [...s.said].filter(([key]) => !s.told.get(key)?.has(agent));
  const wrote = [...s.studio].filter(([, w]) => !w.told.has(agent) && ((asked !== undefined && asked < w.clock) || now - w.at < STUDIO_NOTE_MS));
  /* what else the person changed since the agent last had their edits, so it takes the project as it is now (one
     asking for the first time reads it as it is) */
  const from = s.seen.get(agent) ?? asked;
  const named = new Set(dueAll.map(([key]) => key));
  const since = from === undefined ? [] : [
    ...[...s.edited].filter(([key, at]) => at > from && !named.has(key)).map(([key]) => key),
    ...[...s.files].filter(([path, f]) => (f.at ?? 0) > from && !named.has(`file\0${path}`)).map(([path]) => `file\0${path}`),
  ];
  const coveredClips = colorInfo && colorInfo.styleClipIds.length ? new Set(colorInfo.styleClipIds) : null;
  const isCoveredStyleKey = (/** @type {string} */ key) => {
    if (!coveredClips) return false;
    const [kind, cid] = key.split('\0');
    if (!cid || !coveredClips.has(cid)) return false;
    return (kind === 'field' && key.endsWith('\0style')) || (kind === 'style' && key.includes('--of-lut'));
  };
  const due = dueAll.filter(([key]) => !isCoveredStyleKey(key));
  const sinceKept = since.filter((key) => !isCoveredStyleKey(key));
  const changed = [...new Set(sinceKept.map((key) => (key.startsWith('file\0') ? key.slice(5) : `${words(key)}${asNow(s, key)}`)))];
  if (!due.length && !wrote.length && !changed.length && !colorInfo) {
    s.seen.set(agent, ask);
    return null;
  }
  const id = randomUUID();
  notes.set(id, { root, agent, keys: [...due.map(([key]) => key), ...wrote.map(([key]) => `studio\0${key}`)], changed: sinceKept, at: now, clock: ask, ...(colorInfo ? { colorAckThrough: colorInfo.ackThrough } : {}) });
  const said = [...new Set(due.map(([, words]) => words))];
  /** @type {string[]} */
  const lines = [];
  if (said.length || changed.length) {
    lines.push([
      said.length ? `The person changed these in Studio while you worked, and they stand over what you wrote: ${listed(said)}.` : '',
      changed.length ? `The person changed these in Studio since you last looked: ${listed(changed)}.` : '',
      /* on purpose, not to be undone: said so, it ends a fight over them */
      /* and to be taken into account: what the agent made may need to follow, and what it
         looked at before is not the project now (bench, 2026-12-07: told the person had deleted a shot, an agent said
         its end card might be left after a gap rather than look, and left its music running six seconds past the end).
         A write that puts one back as it was is an older copy's (person-merge.mjs mergeWrite): the person undoes their
         own edits */
      'That is on purpose: take them as the current state rather than undoing them, and fit your own work to them; if one looks wrong for what you were asked, say so in your reply instead of undoing it (the person undoes their own edits in Studio: a write that puts one back as it was before is taken for an older copy). A look you took before them is out of date. Read a file again before you change it: a change you make then is yours, unless the person changes the same thing after this note.',
      said.length ? 'While another agent works here too, what the person changed stands over a change of yours unless you send the very write that was kept out again, unchanged.' : '',
    ].filter(Boolean).join(' '));
  }
  /* Identify automatic edits explicitly so the agent can explain who made each change. */
  if (wrote.length) lines.push(`Done by OpenFilm itself, not by the person nor by you: ${wrote.map(([, w]) => w.line).join(' ')} If you mention it to the person, say OpenFilm did it automatically.`);
  if (colorInfo) lines.unshift(colorInfo.line);
  return { id, line: lines.join(' ') };
}

/** Units named in a note: a dozen, then how many more. @param {string[]} all */
const listed = (all) => (all.length > 12 ? `${all.slice(0, 12).join('; ')}; and ${all.length - 12} more` : all.join('; '));

/**
 * The note `id` was passed on to its agent: what it names is known to the agent. Whether there was such a note.
 * @param {string} id @returns {boolean}
 */
export function noteSaid(id) {
  const parts = together.get(id);
  if (parts) {
    together.delete(id);
    return parts.map((/** @type {string} */ one) => noteSaid(one)).some(Boolean);
  }
  const note = notes.get(id);
  if (!note) return false;
  notes.delete(id);
  if (typeof note.colorAckThrough === 'number' && Number.isFinite(note.colorAckThrough) && note.colorAckThrough >= 0) {
    try { callLedgerSync(note.root, { op: 'ack', agentId: note.agent, throughSeq: note.colorAckThrough }, { timeoutMs: 3000 }); } catch { /* unacked: delivered again next time */ }
  }
  const s = projects.get(note.root);
  if (!s) return true;
  /* the person's edits up to the note are the agent's to know */
  s.seen.set(note.agent, Math.max(s.seen.get(note.agent) ?? 0, note.clock));
  /** @type {Set<string>} */
  const named = new Set();
  /* what stood over its writes, and the person's edits since it last had them: either is known to it now, so a change
     it then makes to one is taken as meant (a write as near to the version before the edit as to the person's would
     otherwise go to the person, and it would be told again) */
  const changed = new Set(note.changed);
  for (const key of [...note.keys, ...changed]) {
    if (key.startsWith('studio\0')) { s.studio.get(key.slice(7))?.told.add(note.agent); continue; }
    if (s.said.has(key)) {
      const told = s.told.get(key) ?? new Set();
      told.add(note.agent);
      s.told.set(key, told);
    } else if (!changed.has(key)) continue;
    if (key.startsWith('file\0')) {
      const file = s.files.get(key.slice(5));
      const hash = file?.ours == null ? '-' : hashOf(file.ours);
      const v = file?.versions.find((x) => x.hash === hash);
      if (v) v.anchor = true;
      s.acked.set(key, { agent: note.agent, keys: new Set([key]), hash, at: ++clock, since: file?.at ?? clock });
    } else named.add(key);
  }
  const at = s.film.versions.at(-1);
  if (named.size && s.film.film && at) {
    /* the version Studio has, kept while the note is */
    const hash = keptHash(s.film.film);
    const v = s.film.versions.find((x) => x.hash === hash) ?? at;
    v.anchor = true;
    const since = Math.min(...[...named].map((k) => s.edited.get(k) ?? clock));
    s.acks.push({ agent: note.agent, keys: named, hash: v.hash, at: ++clock, since });
    if (s.acks.length > ACKS_KEPT) s.acks.shift();
  }
  return true;
}

/** A clip of a kept film by its id, and the track it is on (from 0); null when the film has none of that id. */
function clipIn(/** @type {KeptFilm | null | undefined} */ kept, /** @type {string} */ id) {
  for (const [track, t] of (kept?.tracks ?? []).entries()) {
    const j = t.ids.indexOf(id);
    if (j >= 0) return { clip: JSON.parse(t.clips[j]), track };
  }
  return null;
}

const secs = (/** @type {number} */ n) => `${Math.round(n * 100) / 100}s`;
/** A clip as a note names it: its file, where it plays in the film, its track (counted from 1, as the file has them). */
function clipWords(/** @type {{ clip: any, track: number }} */ { clip, track }) {
  const at = typeof clip.at === 'number' ? clip.at : 0;
  const time = Array.isArray(clip.time) && clip.time.length === 2 && clip.time.every(Number.isFinite) ? clip.time : null;
  const speed = typeof clip.speed === 'number' && clip.speed > 0 ? clip.speed : 1;
  const span = time ? `${secs(at)}–${secs(at + (time[1] - time[0]) / speed)}` : `from ${secs(at)}`;
  return `${String(clip.src ?? '').split('#')[0]}, ${span}, track ${track + 1}`;
}

/**
 * What a unit the person changed is now, said after its words in a note, for the change
 * itself to be known and not only its name: a clip added (where it is) or removed (where it was), a clip's
 * field as it is now, the track a clip is on now, an @keyframes' body now. Nothing for the rest (their words say where
 * to look in film.html).
 * @param {{ film: Kept }} s @param {string} key
 */
function asNow(s, key) {
  const [kind, id, name] = key.split('\0');
  if (kind === 'keyframes') {
    /* a dragged keyframe, as film.html has it now (a long body: its words say where) */
    const film = s.film.film;
    const body = film?.keyframes && film.keyframes !== NONE ? JSON.parse(film.keyframes)[id] : undefined;
    return body === undefined ? ' removed' : body.length <= 240 ? `: now { ${body} }` : '';
  }
  if (kind !== 'clip' && kind !== 'field' && kind !== 'track') return '';
  const now = clipIn(s.film.film, id);
  if (kind === 'clip') {
    if (now) return ` added (${clipWords(now)})`;
    /* where it was: in the last version that had it */
    let was = null;
    for (let i = s.film.versions.length - 1; i >= 0 && !was; i -= 1) was = clipIn(s.film.versions[i].film, id);
    return was ? ` removed (it was ${clipWords(was)})` : ' removed';
  }
  if (!now) return ', and the clip is gone now';
  if (kind === 'track') return `: now on track ${now.track + 1}`;
  return `: now ${name in now.clip ? JSON.stringify(now.clip[name]) : 'not set'}`;
}

/** What a unit is, in a few words: `clip title at`, `clip title box.x`, `clip intro`, `clip vo1 volume over time`. */
function words(/** @type {string} */ key) {
  const [kind, id, name, more] = key.split('\0');
  const at = (/** @type {string} */ n) => (n ? `overrides at ${JSON.parse(n)[0]}` : 'fade');
  /* the clip's own entry (no `at`): its fades, its volume over time and how its sound is changed */
  const own = (/** @type {string} */ prop) => (prop === 'volume' ? 'volume over time' : prop === 'fade' ? 'fades' : prop === 'audio' ? 'sound (its audio)' : prop);
  switch (kind) {
    case 'clip': return `clip ${id}`;
    case 'field': return `clip ${id} ${name}`;
    case 'box': case 'attrs': return `clip ${id} ${kind}.${name}`;
    case 'entry': return name ? `clip ${id} ${at(name)}` : `clip ${id} fades, volume over time and audio`;
    case 'prop': return name ? `clip ${id} ${at(name)} ${more}` : `clip ${id} ${own(more)}`;
    case 'style': return `clip ${id} ${at(name)} style.${more}`;
    case 'track': return `clip ${id} track`;
    case 'flag': return `a track ${name === 'hidden' ? 'shown or hidden' : name === 'muted' ? 'muted or not' : 'locked or not'}`;
    case 'captions': return `the caption track ${id}`;
    case 'colorLayers': return 'the timed color layers';
    case 'keyframes': return `@keyframes ${id}`;
    case 'order': return 'the tracks\' order';
    case 'film': return 'film.html as a whole (your write could not be merged; it is kept aside in the project\'s history)';
    default: return 'the stage size';
  }
}

/**
 * Each project's last merge of film.html (by its folder) or of a file (`folder␀path`): its base, and whose note made it
 * so, the one agent's about or (`latest`) one at the version Studio had, and whether versions before the base were
 * let go (`far`) (tests).
 * @type {Map<string, { base: string, note: string | null, latest: boolean, far?: boolean }>}
 */
const last = new Map();
export const lastMerge = (/** @type {string} */ root, path = '') => last.get(path ? `${root}\0${path}` : root) ?? null;

/** The film Studio has now, as far as the record knows (tests). */
/**
 * Of `paths` with a tracked record, the ones the disk does not yet hold as merged (mergeFileWrite's own test at its
 * start: same(theirs, kept.seen) means nothing is left to write). Read-only, no merge started. @param {string} root @param {string[]} paths
 */
export async function unsettledFiles(root, paths) {
  const s = projects.get(root);
  if (!s) return [];
  /** @type {string[]} */ const out = [];
  for (const path of paths) {
    const kept = s.files.get(path);
    if (!kept) continue;
    const disk = await readFile(join(root, path)).catch((e) => (e?.code === 'ENOENT' ? null : undefined));
    if (disk === undefined || !same(bytes(disk), bytes(kept.seen))) out.push(path);
  }
  return out;
}

export const personFilm = (/** @type {string} */ root) => { const f = projects.get(root)?.film.film; return f ? keptValue(f) : null; };
/** How many versions are kept of film.html, how many are anchors, their bytes, and their hashes (tests). */
export const keptVersions = (/** @type {string} */ root) => {
  const v = projects.get(root)?.film.versions ?? [];
  return { count: v.length, anchors: v.filter((x) => x.anchor).length, bytes: v.reduce((n, x) => n + x.size, 0), hashes: v.map((x) => x.hash) };
};
/** A film's hash as its versions are kept (tests). */
export const versionHash = (/** @type {FilmValue} */ film) => keptHash(keepFilm(film));

/** What is remembered by a film's folder. */
const byFolder = [projects, sent];
const isWithin = (/** @type {string} */ path, /** @type {string} */ folder) => path === folder || path.startsWith(folder + sep);

/** A timeline swap replaces film.html, including its clip ids and merge history. Pages and
 * captions are still in their own folders. Keep their edits and any file part of a pending note. */
export function forgetFilm(/** @type {string} */ root) {
  const isFile = (/** @type {string} */ key) => key.startsWith('file\0');
  sent.delete(root);
  const old = projects.get(root);
  if (old) {
    projects.delete(root);
    const next = state(root);
    next.files = old.files;
    next.acked = old.acked;
    next.asked = old.asked;
    next.about = old.about;
    next.seen = old.seen;
    for (const [key, text] of old.said) if (isFile(key)) next.said.set(key, text);
    for (const [key, agents] of old.told) if (isFile(key)) next.told.set(key, agents);
  }
  for (const [id, note] of notes) if (note.root === root) {
    note.keys = note.keys.filter(isFile);
    note.changed = note.changed.filter(isFile);
    if (!note.keys.length && !note.changed.length) notes.delete(id);
  }
}

/** Forget a whole project, including acknowledgements that might arrive after its folder is reused. */
export function forget(/** @type {string} */ root) {
  for (const kept of byFolder) kept.delete(root);
  for (const [id, note] of notes) if (note.root === root) notes.delete(id);
}

/** A new project is in this folder: nothing is remembered of it, nor of the films in it (its timelines, its covers). */
export function forgetWithin(/** @type {string} */ folder) {
  for (const kept of byFolder) for (const root of [...kept.keys()]) if (isWithin(root, folder)) kept.delete(root);
  for (const [id, note] of notes) if (isWithin(note.root, folder)) notes.delete(id);
}

/** A project is in another folder now (renamed): the person's edits of its films, and the notes given out of them, go with it. */
export function folderMoved(/** @type {string} */ from, /** @type {string} */ to) {
  if (from === to) return;
  const there = (/** @type {string} */ root) => to + root.slice(from.length);
  forgetWithin(to);
  for (const [root, state] of [...projects]) if (isWithin(root, from)) { projects.delete(root); projects.set(there(root), state); }
  /* the worker has their versions by the old folder: sent again when next needed */
  for (const root of [...sent.keys()]) if (isWithin(root, from)) sent.delete(root);
  for (const note of notes.values()) if (isWithin(note.root, from)) note.root = there(note.root);
}
