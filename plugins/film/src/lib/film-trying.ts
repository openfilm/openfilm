/**
 * A thing of the Library tried on a film before it goes in, and put in. The picture plays the film as it would be with
 * the thing in it: the same edit that puts it in, made on the film in hand, its files only lent; film.html is not
 * written. So what is seen is what goes in, and letting go is showing the film as it is written again.
 *
 * What a try does first, by kind:
 *   filter       seen at once; a film that plays goes on playing
 *   effect, sticker, text   the film stands, the thing goes by itself, once
 *   transition   the film plays over the joint, once
 *   captions     every caption in the look; none in sight, the film goes to the nearest
 *   music        the film plays with it
 *   picture      looked at by itself where the workbench has a viewer of files, the film standing meanwhile; else the
 *                film goes to where it is and plays it once
 *   template     its example, over the picture (whoever shows the film draws it)
 *   sound, recording   heard by themselves, by whoever asked
 *
 * Where it goes follows the film: moved to another shot, the thing is on that one. While the film plays it stays put.
 *
 * No React and no DOM: the workbench is a `TryingHost`, so `node --test` runs it.
 */
import type { HandKind, HandNo, HandPut, HandThing, HandWhere } from 'openfilm/studio';
import { captionsIn, kindOfHand, layIn, lengthOfHand, whereOf, type Brought } from './film-hand.ts';
import { filmAfter, type FilmNow } from './film-now.ts';
import { WHITE_SRC } from './timeline-edit.ts';
import type { Clip, Film, Op } from './records.ts';
import type { Vtt } from './caption-edits.ts';

export interface StageBox { x: number; y: number; w: number; h: number }
export type FileInHand = Extract<HandThing, { of: 'file' }>;
export type FileFacts = Partial<Record<'durationMs' | 'w' | 'h', number>>;

/** The workbench that shows the film, as a try needs it. Times in ms of the film the picture shows. */
export interface TryingHost {
  /** The film as it is written, with where its clips play; null: not known yet. */
  now: () => FilmNow | null;
  head: () => number;
  playing: () => boolean;
  play: () => void;
  pause: () => void;
  seek: (ms: number) => void;
  /** Have the picture show this film, or (null) the film as it is written. */
  give: (film: Film | null) => void;
  /** Captions drawn from these instead of their files, by their file; null: from their files. */
  captions: (cues: { src: string; next: Vtt }[] | null) => void;
  /** A clip going by itself while the film stands; null: none. */
  alone: (clip: string | null) => void;
  /** The person asks for less motion: nothing goes by itself, and the film stands where a thing is all there. */
  calm?: (() => boolean) | undefined;
  /** A thing ready to be laid in, its files lent (`trial`) or taken. */
  bring: (thing: HandThing, trial: boolean) => Promise<Brought>;
  /** What a file is in itself, read from it when whoever has it in hand does not know: how long, and its shape. */
  measure?: ((file: FileInHand) => Promise<FileFacts | null>) | undefined;
  /** Write an edit of the film, of its captions: null, or why it could not be. */
  edit: (ops: Op[], captions: { src: string; next: Vtt }[], kind: HandKind) => Promise<string | null>;
  /**
   * A file looked at by itself, not in the film: a picture, or whatever says where it is read from (`sources`). Shown, and
   * (null) no more. `part`: the part marked there.
   */
  view?: { show: (thing: HandThing | null) => void; part?: ((thing: HandThing) => { inMs: number; outMs: number } | null) | undefined } | undefined;
  /** What went in: its clips. */
  went?: ((ids: string[], where: HandWhere) => void) | undefined;
  /** Whether a clip's way in or out is a transition's of the Library's. */
  ownMotion?: ((name: string) => boolean) | undefined;
  /** Something said here is new. */
  changed: () => void;
  later?: ((fn: () => void, ms: number) => () => void) | undefined;
  /** the time, ms */
  clock?: (() => number) | undefined;
}

/** What is seen of a transition before and after it. */
const LEAD_MS = 700;
/** The playhead at rest: where the thing goes is worked out again. */
const REST_MS = 120;
/** From here on, getting a thing ready is said, and the one tried before it goes. */
const SLOW_MS = 350;
const PLACED_MS = 1600;
/** A stretch played ends this long before the film does. */
const END_MS = 80;
/** Playing, the playhead this much further on than the time gone by was put there. */
const JUMP_MS = 400;
const RATE_MAX = 4;
/** The film changed under a try: this long at most until the picture says where its clips are. */
const TOLD_MS = 600;
/** How long a press waits for the film of a project just opened, in looks 25 ms apart. */
const FILM_WITHIN = 400;
/** So far inside a thing its own picture is the one seen, and so far before it the one it comes after. */
const INSIDE_MS = 40;
/** What comes in by an entrance of its own is all there this long after it begins. */
const ENTERED_MS = 1200;
const enteredAt = ({ from, to }: { from: number; to: number }) => from + Math.min(ENTERED_MS, (to - from) / 2);

/** Something tried, as the picture has it. */
interface Shown {
  film: Film;
  ids: string[];
  from: number;
  to: number;
  /** how long the film is with it */
  lengthMs: number;
  cues: { src: string; next: Vtt }[] | null;
  alone: string | null;
}

const films = new WeakSet<object>();
/** Whether what the picture says is of a film with something tried in it. */
export const ofTrial = (info: { of?: unknown }): boolean => typeof info.of === 'object' && info.of !== null && films.has(info.of);

/** The film as it would be with a thing where `where` says; null: it can not be put there. */
export function tryIn(now: FilmNow, it: Brought, where: HandWhere, ownMotion?: (name: string) => boolean): Shown | { error: HandNo } {
  if (it.kind === 'captions') {
    const cues = captionsIn(now, it.look ?? {});
    return cues.length ? { film: now.film, ids: [], from: 0, to: now.lengthMs, lengthMs: now.lengthMs, cues, alone: null } : { error: 'no-captions' };
  }
  const edit = layIn(now, it, where, ownMotion);
  if ('error' in edit) return { error: edit.error === 'none' ? 'not-here' : edit.error };
  const after = filmAfter(now, edit.ops);
  if (!after) return { error: 'not-here' };
  const had = new Set(now.film.tracks.flatMap((track) => track.clips.map((c) => c.id)));
  const ids: string[] = [];
  const lent = (c: Clip): Clip => {
    if (had.has(c.id)) return c;
    ids.push(c.id);
    /* the white page is the project's own, written once a dip to white goes in: until then a see-through page on white */
    return it.white && c.src.split('#')[0] === WHITE_SRC ? { ...c, src: it.white, style: 'background: #fff' } : c;
  };
  const tracks = after.film.tracks.map((track) => ({ ...track, clips: track.clips.map(lent) })).filter((track) => track.clips.length || track.captions);
  const film = { ...after.film, tracks };
  films.add(film);
  const alone = it.kind === 'effect' || it.kind === 'sticker' || it.kind === 'text' || (it.kind === 'picture' && /\.html?$/i.test(it.clip?.src ?? '')) ? ids[0] ?? null : null;
  /* a file's own length is not known of a clip just put in: the film is at least as long as what went in reaches */
  const lengthMs = Math.max(now.lengthMs + (where.on === 'after' ? edit.to - edit.from : 0), edit.to);
  return { film, ids, from: edit.from, to: edit.to, lengthMs, cues: null, alone };
}

const sameWhere = (a: HandWhere | null, b: HandWhere | null) => JSON.stringify(a) === JSON.stringify(b);
const fileOf = (file: FileInHand) => `${file.saved}\0${file.path}`;
/** Whether something a clip of it needs is not known of a file: a video's or a sound's length, a picture's shape. */
const untold = (thing: HandThing): thing is FileInHand => thing.of === 'file' && !thing.sources && !thing.file?.bundle && (
  ((thing.kind === 'video' || thing.kind === 'audio') && !thing.durationMs) || ((thing.kind === 'video' || thing.kind === 'image') && !(thing.w && thing.h)));
const nameOf = (thing: HandThing) => (thing.of === 'item' ? `${thing.item.id}\0${thing.words ?? ''}` : JSON.stringify([thing.saved, thing.path, thing.range ?? null, thing.role ?? null]));

type Timer = 'rest' | 'slow' | 'placed' | 'told' | 'once';
/** How long a thing that says no length of its own goes by itself, ms. */
const ONCE_MS = 4000;

export class Trying {
  thing: HandThing | null = null;
  kind: HandKind | null = null;
  where: HandWhere | null = null;
  /** its files are on their way, longer than a moment */
  getting = false;
  /** something is being put in */
  putting = false;
  /** the film as it is written is looked at for a moment */
  held = false;
  /** a file looked at by itself, not in the film */
  bare = false;
  /** it is on its way in the person's hand: only seen where it would go, the film standing there */
  private standing = false;
  placed: HandWhere | null = null;
  shown: Shown | null = null;

  private readonly host: TryingHost;
  private readonly wait: (fn: () => void, ms: number) => () => void;
  private readonly ready = new Map<string, Promise<Brought>>();
  private readonly boxes = new Map<string, StageBox>();
  /** where on the picture the pointer holds a thing: its middle goes there */
  private readonly aimed = new Map<string, { x: number; y: number }>();
  /** what was read from files in hand */
  private readonly facts = new Map<string, FileFacts>();
  /** the last tried asked for: an answer for an older one is late */
  private round = 0;
  /** the clips that went in last, as long as the film shown is without them */
  private fresh: readonly string[] = [];
  /** the moment of the film as written that the thing is placed by */
  private at = 0;
  /** where the film stood, and whether it played, before the first of a row of tries */
  private before: { at: number; playing: boolean } | null = null;
  /** the stretch played, once */
  private stretch: { from: number; to: number } | null = null;
  /** it has gone by itself, once: the film stands there with it */
  private went = false;
  /** where this moved the playhead itself */
  private own: number | null = null;
  /** the film plays because of this */
  private plays = false;
  /** the playhead as last heard while playing, and when */
  private heard: { ms: number; at: number } | null = null;
  private brought: Brought | null = null;
  /** done once the picture says it has the film given */
  private then: (() => void) | null = null;
  /** the film changed: laid in anew once the picture says where its clips are */
  private waiting = false;
  /** how often the picture loaded the film as it is written instead of taking the one given */
  private refused = 0;
  private readonly timers = new Map<Timer, () => void>();

  constructor(host: TryingHost) {
    this.host = host;
    this.wait = host.later ?? ((fn, ms) => { const timer = setTimeout(fn, ms); return () => clearTimeout(timer); });
  }

  private play(): void { this.plays = true; this.heard = null; this.host.play(); }
  private pause(): void { this.plays = false; this.heard = null; this.host.pause(); }

  private soon(name: Timer, ms: number, fn: () => void): void {
    this.timers.get(name)?.();
    this.timers.set(name, this.wait(() => { this.timers.delete(name); fn(); }, ms));
  }
  private never(name: Timer): void { this.timers.get(name)?.(); this.timers.delete(name); }

  /** Where a thing would go with the film as it stands. */
  whereOf(thing: HandThing, at = this.moment()): HandWhere {
    const now = this.host.now();
    const kind = kindOfHand(thing);
    if (!now || !kind) return { on: 'none', why: 'not-here' };
    return whereOf(now, { kind, ms: lengthOfHand(this.full(thing)) }, at);
  }

  /** A thing with what was read from its file, once it was. */
  private full(thing: HandThing): HandThing {
    const read = untold(thing) ? this.facts.get(fileOf(thing)) : undefined;
    return read && thing.of === 'file' ? { ...thing, ...(thing.durationMs ? {} : { durationMs: read.durationMs }), ...(thing.w && thing.h ? {} : { w: read.w, h: read.h }) } as HandThing : thing;
  }

  private async measured(thing: HandThing): Promise<HandThing> {
    if (untold(thing) && this.host.measure && !this.facts.has(fileOf(thing))) this.facts.set(fileOf(thing), await this.host.measure(thing).catch(() => null) ?? {});
    return this.full(thing);
  }

  /** The playhead as a moment of the film as it is written: what is tried may have made the film shown longer. */
  private moment(): number {
    const t = this.host.head();
    const { where, shown } = this;
    if (!shown || where?.on !== 'after') return t;
    return t < shown.from ? t : t <= shown.to + 1 ? this.at : t - (shown.to - shown.from);
  }

  /** `standing`: seen for as long as it is held over the picture, nothing played. */
  tryOut(thing: HandThing | null, standing = false): void {
    if (!thing) { this.letGo(); return; }
    const kind = kindOfHand(thing);
    this.round += 1;
    const { round } = this;
    /* by where the person left the film: what an earlier try played or went to is not it. Playing, it is where it is now */
    if (!this.thing || !this.before || (this.host.playing() && !this.stretch && this.own == null)) {
      this.at = this.moment();
      this.before = { at: this.at, playing: this.host.playing() };
    }
    this.thing = thing;
    this.kind = kind;
    this.standing = standing;
    this.held = false;
    this.getting = false;
    this.brought = null;
    this.waiting = false;
    this.refused = 0;
    this.then = null;
    this.never('rest');
    this.never('slow');
    this.never('once');
    this.went = false;
    this.where = kind ? this.whereOf(thing, this.at) : { on: 'none', why: 'not-here' };
    this.look(!standing && this.host.view && thing.of === 'file' && (kind === 'picture' || thing.sources) ? thing : null);
    /* heard by itself, or seen in a picture of its own, or there is no picture of the film to be seen in yet: it is as it is written */
    if (!kind || kind === 'sound' || kind === 'recording' || kind === 'template' || this.bare || this.where.on === 'none' || (standing && this.where.on === 'start')) {
      this.clear();
      if (this.bare || kind === 'template' || kind === 'sound' || kind === 'recording') this.pause();
      this.host.changed();
      /* how long it is, once its file is read */
      if (untold(thing)) void this.measured(thing).then(() => { if (round === this.round && kind) { this.where = this.whereOf(thing, this.at); this.host.changed(); } });
      return;
    }
    this.soon('slow', SLOW_MS, () => { if (round === this.round) { this.getting = true; this.clear(); this.host.changed(); } });
    void this.get(thing).then((brought) => {
      if (round !== this.round) return;
      this.never('slow');
      this.getting = false;
      /* several clips the person kept together: seen as their picture is, made a film of their own once they go in */
      if (brought.kind === 'template' && !brought.clip) { this.kind = 'template'; this.pause(); this.clear(); this.host.changed(); return; }
      this.brought = brought;
      this.lay(true);
    }, () => {
      if (round !== this.round) return;
      this.never('slow');
      this.getting = false;
      this.where = { on: 'none', why: 'not-here' };
      this.clear();
      this.host.changed();
    });
    this.host.changed();
  }

  /** A file by itself, or (null) no more. */
  private look(thing: HandThing | null): void {
    if (!thing && !this.bare) return;
    this.bare = Boolean(thing);
    this.host.view?.show(thing);
  }

  private get(thing: HandThing): Promise<Brought> {
    const now = this.host.now();
    /* a song is lent while it comes: whether all of it did is asked anew */
    if (this.kind === 'music') return this.measured(thing).then((full) => this.host.bring(full, true));
    const key = `${nameOf(thing)}\0${now?.film.stage?.w ?? 0}x${now?.film.stage?.h ?? 0}\0${now?.shots.length ? 1 : 0}`;
    let got = this.ready.get(key);
    if (!got) {
      got = this.measured(thing).then((full) => this.host.bring(full, true));
      this.ready.set(key, got);
      got.catch(() => { this.ready.delete(key); });
      if (this.ready.size > 40) this.ready.delete(this.ready.keys().next().value!);
    }
    return got;
  }

  /** The thing with the place on the picture it was dragged to. */
  private boxed(thing: HandThing, it: Brought): Brought {
    const own = this.boxes.get(nameOf(thing)) ?? it.clip?.box;
    const middle = it.kind === 'sticker' || it.kind === 'text' ? this.aimed.get(nameOf(thing)) : undefined;
    const box = middle && own?.w && own.h ? { x: Math.round(middle.x - own.w / 2), y: Math.round(middle.y - own.h / 2), w: own.w, h: own.h } : this.boxes.get(nameOf(thing));
    return box && it.clip ? { ...it, clip: { ...it.clip, box: { ...it.clip.box, ...box }, ...(it.clip.size ? { size: { w: box.w, h: box.h } } : {}) } } : it;
  }

  /** The thing in the film, and the film in the picture. `first`: what a try does first is done too. */
  private lay(first: boolean): void {
    const now = this.host.now();
    if (!now || !this.thing || !this.brought) return;
    this.where = this.whereOf(this.thing, this.at);
    const shown = this.where.on === 'none' ? { error: this.where.why } : tryIn(now, this.boxed(this.thing, this.brought), this.where, this.host.ownMotion);
    if ('error' in shown) {
      this.where = { on: 'none', why: shown.error };
      this.clear();
      this.host.changed();
      return;
    }
    const was = this.shown;
    this.shown = shown;
    this.stretch = null;
    /* told as it is let in: a clip going by itself goes on where one was going already */
    if (!shown.alone) this.host.alone(null);
    if (was?.cues && !shown.cues) this.host.captions(null);
    this.then = first ? () => { this.begin(shown); } : null;
    if (shown.cues) {
      if (was && !was.cues) this.host.give(null);
      this.host.captions(shown.cues);
      const { then } = this;
      this.then = null;
      then?.();
    } else {
      this.host.give(shown.film);
      if (shown.alone) this.host.alone(this.went ? null : shown.alone);
    }
    this.host.changed();
  }

  /** What a try does first. */
  private begin(shown: Shown): void {
    const { host, kind } = this;
    /* the player stops by itself at the film's end: a stretch ends before that */
    const last = Math.max(0, shown.lengthMs - END_MS);
    if (this.standing && (kind === 'music' || kind === 'transition' || kind === 'picture')) {
      if (kind === 'music') return;
      this.pause();
      this.move(Math.min(last, kind === 'picture' ? shown.from + INSIDE_MS : (shown.from + shown.to) / 2));
      return;
    }
    switch (kind) {
      case 'effect': case 'sticker': case 'text': {
        this.pause();
        /* at the film's very end nothing is seen any more: the thing's own beginning is */
        const at = this.own != null ? this.at : host.head();
        const from = host.calm?.() ? enteredAt(shown) : shown.from;
        if (at >= shown.to - 1 || at < from) this.move(from);
        else if (this.own != null) this.move(at);
        if (shown.alone && !host.calm?.()) this.soon('once', Math.min(shown.to - shown.from, (this.thing && lengthOfHand(this.thing)) || ONCE_MS), () => this.stand(shown.alone));
        break;
      }
      case 'filter': this.back(); break;
      case 'transition':
        this.stretch = { from: Math.max(0, shown.from - LEAD_MS), to: Math.min(last, shown.to + LEAD_MS) };
        this.move(this.stretch.from);
        this.play();
        break;
      /* each song from the same moment, to tell them apart by */
      case 'music':
        if (this.before?.playing) break;
        this.move(this.at);
        this.play();
        break;
      case 'picture':
        if (shown.alone || isStillSrc(this.brought?.clip?.src)) { this.pause(); this.move(Math.min(last, shown.from + INSIDE_MS)); break; }
        this.stretch = { from: shown.from, to: Math.min(last, shown.to) };
        this.move(shown.from);
        this.play();
        break;
      case 'captions': {
        this.back();
        const cues = (shown.cues ?? []).flatMap((c) => c.next.cues).map((c) => ({ from: c.start * 1000, to: c.end * 1000 }));
        const at = host.head();
        if (host.playing() || !cues.length || cues.some((c) => at >= c.from && at < c.to)) break;
        const near = cues.reduce((best, c) => (Math.abs((c.from + c.to) / 2 - at) < Math.abs((best.from + best.to) / 2 - at) ? c : best));
        this.move((near.from + near.to) / 2);
        break;
      }
      default: break;
    }
  }

  /** What went by itself has gone, once: it stands where the film does, or where it is all there when it is not yet. */
  private stand(clip: string | null): void {
    const { shown, host } = this;
    if (!shown || shown.alone !== clip) return;
    this.went = true;
    host.alone(null);
    if (host.playing()) return;
    const from = enteredAt(shown);
    if (host.head() < from) this.move(from);
  }

  /** Back where the person left the film, when an earlier try is why it is not there. */
  private back(): void {
    if (this.own == null || this.before?.playing) return;
    this.pause();
    this.move(this.at);
  }

  /** The playhead moved by this, not by the person: where the thing goes stays. */
  private move(ms: number): void {
    this.own = ms;
    this.heard = null;
    this.host.seek(ms);
    /* where it really stands: a frame, or the film's end */
    if (!this.host.playing()) this.own = this.host.head();
  }

  /** The picture shows the film as it is written again; what is tried stays in hand. */
  private clear(): void {
    const { shown } = this;
    this.stretch = null;
    this.then = null;
    if (!shown) return;
    this.shown = null;
    this.host.alone(null);
    if (shown.cues) this.host.captions(null);
    else this.host.give(null);
  }

  letGo(): void {
    const { before, thing } = this;
    if (!thing) return;
    this.round += 1;
    const moved = this.own != null;
    this.clear();
    this.look(null);
    this.forget();
    /* what the try began ends with it, where the film was */
    if (before && moved && !before.playing) { this.pause(); this.host.seek(before.at); }
    this.host.changed();
  }

  private forget(): void {
    for (const name of ['rest', 'slow', 'told', 'once'] as const) this.never(name);
    this.thing = null;
    this.kind = null;
    this.where = null;
    this.brought = null;
    this.before = null;
    this.own = null;
    this.heard = null;
    this.held = false;
    this.getting = false;
    this.waiting = false;
  }

  /** The film as it is written, for as long as it is held. */
  hold(on: boolean): void {
    const { shown } = this;
    if (!shown || this.held === on) return;
    this.held = on;
    if (shown.cues) this.host.captions(on ? null : shown.cues);
    else { this.host.give(on ? null : shown.film); this.host.alone(on || this.went ? null : shown.alone); }
    this.host.changed();
  }

  /** What is tried put somewhere else on the picture (a sticker dragged): it goes in there. */
  moveTo(box: StageBox): void {
    if (!this.thing || !this.shown) return;
    this.boxes.set(nameOf(this.thing), box);
    this.lay(false);
  }

  /** Held over the picture at a point of it, in the film's own pixels: laid in, or put in, it is there. Null: not any more. */
  aim(thing: HandThing, at: { x: number; y: number } | null): void {
    if (at) this.aimed.set(nameOf(thing), at); else this.aimed.delete(nameOf(thing));
  }

  /**
   * The picture says what it shows (`Preview`'s onInfo), after the player took it. Answers whether that is a film with
   * something tried in it.
   */
  told(info: { of?: unknown }): boolean {
    if (ofTrial(info)) {
      this.refused = 0;
      if (info.of === this.shown?.film && this.then) { const { then } = this; this.then = null; then(); }
      return true;
    }
    if (this.waiting) { this.waiting = false; this.never('told'); this.lay(false); return false; }
    /* loaded anew from the file: a page of it changed, and what is tried is given again. Or it could not take what is
       tried, and will not the next time */
    if (info.of === undefined && this.shown && !this.shown.cues && !this.held) {
      this.refused += 1;
      if (this.refused > 1) { this.where = { on: 'none', why: 'not-here' }; this.clear(); this.host.changed(); } else this.host.give(this.shown.film);
    }
    return false;
  }

  /** The film as it is written changed. `known`: the picture has said where its clips are already. */
  filmChanged(known = false): void {
    if (this.has(this.fresh)) this.fresh = [];
    if (!this.thing) return;
    if (this.putting) { this.gone(); return; }
    if (!this.brought) {
      const was = this.where;
      this.where = this.whereOf(this.thing, this.at);
      /* there was no place for it, and now there is */
      if (was?.on === 'none' && this.where.on !== 'none') this.tryOut(this.thing); else this.host.changed();
      return;
    }
    /* the picture has it by now, without what is tried */
    if (this.shown && !this.shown.cues) { this.host.alone(null); this.shown = null; this.stretch = null; this.then = null; }
    if (known) { this.lay(false); return; }
    this.waiting = true;
    this.soon('told', TOLD_MS, () => { if (this.waiting) { this.waiting = false; this.lay(false); } });
  }

  /** What was tried is in the film itself: nothing of the try is left, the picture shows the film. */
  private gone(): void {
    const { shown } = this;
    this.stretch = null;
    this.then = null;
    if (!shown) return;
    this.shown = null;
    this.host.alone(null);
    if (shown.cues) this.host.captions(null);
  }

  /** The playhead is somewhere else: each refresh while the film plays, and as it is moved. */
  headMoved(): void {
    const { stretch, host } = this;
    if (!this.thing) return;
    const t = host.head();
    if (host.playing()) {
      const at = this.host.clock?.() ?? performance.now();
      const { heard } = this;
      this.heard = { ms: t, at };
      /* put elsewhere while it plays: it goes on from there, as the person wants it */
      if (heard && (t < heard.ms - JUMP_MS || t - heard.ms > (at - heard.at) * RATE_MAX + JUMP_MS)) { this.theirs(); return; }
      if (!stretch || t < stretch.to - 1) return;
      this.stretch = null;
      this.pause();
      this.move(stretch.from);
      /* it stopped where this stopped it: the film is still where the person left it */
      this.never('rest');
      return;
    }
    if (this.own != null && Math.abs(t - this.own) < 2) return;
    this.rest(false);
  }

  /** The film is where the person has it, and plays or stands by them. */
  private theirs(): void {
    this.stretch = null;
    this.own = null;
    this.before = null;
    this.plays = false;
  }

  /** The film began to play, or stopped. */
  playChanged(): void {
    if (!this.thing) return;
    if (this.host.playing()) {
      /* played by the person: letting go leaves it so */
      if (!this.plays) { this.own = null; this.before = null; }
      return;
    }
    this.plays = false;
    if (!(this.own != null && Math.abs(this.host.head() - this.own) < 2)) this.rest(true);
  }

  /** The playhead at rest somewhere: the thing goes there. `played`: it came there playing, and what is still in sight stays. */
  private rest(played: boolean): void {
    this.soon('rest', REST_MS, () => {
      const { shown, where, thing, host } = this;
      if (!thing || host.playing()) return;
      const t = host.head();
      this.own = null;
      this.before = null;
      this.at = this.moment();
      if (shown && t >= shown.from - 1 && t <= shown.to + 1 && (played || where?.on === 'after')) return;
      const next = this.whereOf(thing, this.at);
      if (sameWhere(next, where)) return;
      const longer = where?.on === 'after';
      this.where = next;
      if (this.brought) {
        this.lay(false);
        /* the film shown is another now: the same moment of it */
        if (longer || next.on === 'after') this.move(this.at);
      } else host.changed();
    });
  }

  /** The film is there, and what went in last is in it, before another goes in after it. */
  private async caughtUp(): Promise<void> {
    /* pressed as the project opens, before its film is there: it goes in as soon as it is */
    for (let asked = 0; !this.host.now() && asked < FILM_WITHIN; asked += 1) await new Promise((done) => { setTimeout(done, 25); });
    for (let asked = 0; !this.has(this.fresh) && asked < 60; asked += 1) await new Promise((done) => { setTimeout(done, 25); });
    this.fresh = [];
  }
  private has(ids: readonly string[]): boolean {
    const now = ids.length ? this.host.now() : null;
    return !now || ids.every((id) => now.clip(id));
  }

  /** Put a thing into the film, where it is tried or where the film stands. */
  async put(given: HandThing): Promise<HandPut> {
    const { host } = this;
    const kind = kindOfHand(given);
    if (!kind) return { error: 'not-here' };
    const tried = this.thing !== null && nameOf(this.thing) === nameOf(given);
    /* of a file looked at by itself, the part marked there */
    const bare = tried && this.bare;
    const asked = tried ? this.at : null;
    this.putting = true;
    host.changed();
    try {
      let thing = await this.measured(given);
      const part = bare && thing.of === 'file' && !thing.range ? host.view?.part?.(thing) : null;
      if (part && thing.of === 'file') thing = { ...thing, range: part };
      /* the film as it is by now is what it is made for: what went in last may have been its first picture, and given it its shape */
      await this.caughtUp();
      const it = this.boxed(thing, await host.bring(thing, false));
      this.aim(given, null);
      const at = asked ?? this.moment();
      const now = host.now();
      if (!now) return { error: 'not-here' };
      const where = this.whereOf(thing, at);
      if (where.on === 'none') return { error: where.why };
      const cues = it.kind === 'captions' ? captionsIn(now, it.look ?? {}) : [];
      const edit = it.kind === 'captions' ? { ops: [], from: where.from, to: where.to } : layIn(now, it, where, host.ownMotion);
      if ('error' in edit) return { error: edit.error === 'none' ? 'not-here' : edit.error };
      const had = new Set(now.film.tracks.flatMap((track) => track.clips.map((c) => c.id)));
      const looped = this.stretch !== null;
      const why = await host.edit(edit.ops, cues, kind);
      if (why) return { error: why };
      const after = edit.ops.length ? filmAfter(now, edit.ops) : null;
      const ids = after ? after.film.tracks.flatMap((track) => track.clips.flatMap((c) => (had.has(c.id) ? [] : [c.id]))) : [];
      this.fresh = this.has(ids) ? [] : ids;
      const went: HandWhere = { ...where, from: edit.from, to: edit.to };
      this.round += 1;
      this.gone();
      this.look(null);
      if (this.thing) this.forget();
      if (looped) this.pause();
      /* what went in is what is seen */
      if (kind === 'picture' || kind === 'template') { this.pause(); host.seek(went.from + 1); }
      else if (kind === 'transition') { this.pause(); host.seek(Math.max(0, went.from - INSIDE_MS)); }
      else if (!host.playing() && (kind === 'text' || kind === 'sticker' || kind === 'effect')) {
        const seen = enteredAt(went);
        if (host.head() < seen || host.head() >= went.to) host.seek(seen);
      }
      this.placed = went;
      this.soon('placed', PLACED_MS, () => { this.placed = null; host.changed(); });
      host.went?.(ids, went);
      return { where: went };
    } catch (error) {
      const { why } = error as { why?: HandNo };
      return { error: why ?? (error instanceof Error ? error.message : String(error)) };
    } finally {
      this.putting = false;
      host.changed();
    }
  }

  /** The workbench goes: nothing of this is left running. */
  close(): void {
    for (const stop of this.timers.values()) stop();
    this.timers.clear();
    this.round += 1;
  }
}

const isStillSrc = (src: string | undefined) => /\.(?:jpe?g|png|webp|gif|avif|heic|heif|svg|bmp|tiff?)$/i.test((src ?? '').split('#')[0]!);
