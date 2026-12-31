/**
 * A signed-in editing session, per project. No film text, reference, caption, clip or play history is sent to the
 * account bridge. A commit is the successful write, not the optimistic view. A delivery uses the state captured
 * at queue time, never whatever happens to be open when the encoder finishes.
 */
import { mark, type Book, type Measurement } from './keepsake-book.ts';
import { aligned, allClips, darkTint, describe, duck, emptyView, feather, gradeOf, mix, visibleAt,
  type View, type Item, type Snapshot } from './keepsake-frame.ts';
import { filmFrameRatio } from './film-frame.ts';
import type { Film, Op, Clip } from './records.ts';
import type { Vtt } from './caption-edits.ts';
import type { ExportJob, ExportRequest } from './export-jobs.ts';

type TurnRef = {
  kind: string; id?: string; clipId?: string; clipIds?: string[]; clipKind?: string; path?: string;
  src?: string; duration?: number; track?: number; start?: number; end?: number; time?: number;
};
export type Turn = { kind: 'click' | 'send' | 'finish'; turnId: string; refs: TurnRef[]; changed?: boolean };
type SoundEdit = { key: string; heard: boolean };
type AgentEdit = { turn: string; id: string; src: string; kind: 'picture' | 'time' | 'sound'; values: Partial<Clip> };
type AgentCue = { turn: string; src: string; id: string; value: string; ready?: number };
const cueValue = (cue: Vtt['cues'][number]) => mark([cue.start, cue.end, cue.text]);
type Card = { edit?: number; id: string; src: string; start: number; from: number; to: number; row: number };
type Job = Pick<ExportJob, 'id' | 'kind' | 'status' | 'bytes' | 'outputs' | 'finishedAt' | 'previousSession' | 'timelineCaptured' | 'missingProjectFiles'>;
type Summary = { rev: string; edited: boolean; kinds: string[]; events: Measurement[];
  audio?: { roles: number; mixes: number; stems: boolean }; nle?: number; captions?: Measurement<'captions'> };
const area = (item: Item) => item.rect ? item.rect.w * item.rect.h : 0;
const inside = (item: Pick<Item, 'start' | 'end'>, start: number, end: number, seconds = 0) => Math.min(item.end, end) - Math.max(item.start, start) > seconds;
const distinct = (values: string[]) => new Set(values).size;
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const changes = (a: Clip, b: Clip) => Object.fromEntries(Object.keys(b).filter((key) => !equal(a[key as keyof Clip], b[key as keyof Clip])).map((key) => [key, b[key as keyof Clip]]));
const retained = (values: Partial<Clip>, clip: Clip) => Object.keys(values).some((key) => equal(values[key as keyof Clip], clip[key as keyof Clip]));
const ms = (v: number) => Math.max(0, Math.round(v * 1000));
const watchedMs = (item: Item, start: number, end: number) => ms(Math.min(item.end, end) - Math.max(item.start, start));

export class FilmKeepsakes {
  readonly book: Book;
  readonly work: string;
  private project: string;
  private coverOf?: { project: string; folder: string };
  private view = emptyView;
  private film: Film = { tracks: [] };
  private scene?: Snapshot;
  private edited = false;
  private undo = 0;
  private beforeUndo = '';
  private restoring?: string;
  private restored?: string;
  private assistant?: { id: string; refs: TurnRef[]; before: Film; ready?: number };
  private point?: string;
  private turns: AgentEdit[] = [];
  private checking: AgentCue[] = [];
  private lines: AgentCue[] = [];
  private afterAI = new Map<string, Partial<Clip>>();
  private cards: Card[][] = [];
  private edits = 0;
  private adjusted = new Set<string>();
  private watched = new Set<string>();
  private curves = new Map<string, SoundEdit>();
  private color = new Map<string, { look: string; refined: boolean; batch: string; tuned: boolean }>();
  private compared = new Set<string>();
  private colorsRevision = new Map<string, string>();
  private titleTracks = new Set<string>();
  private timed = new Map<string, boolean>();
  private rewritten = new Set<string>();
  private slow = new Map<string, number>();
  private reversed = new Set<string>();
  private shrunk = new Set<string>();
  private soft = new Map<string, { first: number; last: number; increases: number }>();
  private quiet = new Set<string>();
  private separated = new Map<string, string>();
  private frozen = new Map<string, string>();
  private markers = new Map<string, number>();
  private alignedMarkers = new Map<string, string>();
  private hidden = new Map<string, { under?: string; value?: string; restored?: boolean }>();
  private silenced = false;
  private lastEnd?: number;
  private tail?: { id: string; from: number };
  private lastPlay?: { t: number; now: number; from: number; inspected: number; muted: boolean };
  private cycles?: { start: number; end: number; count: number };
  private jobs = new Map<string, { summary: Summary | null; request?: ExportRequest }>();
  private designed = new Set<string>();
  private framed = new Set<string>();

  constructor(project: string, book: Book) {
    this.project = project;
    this.work = mark(project);
    this.book = book;
  }

  update(view: View, film?: Film | null) {
    this.view = view;
    if (film) this.film = film;
    this.scene = undefined;
    this.checkLines();
  }

  designedFor(project: string, folder: string) { this.coverOf = { project, folder }; }

  private seen = new Set<string>();
  private observe(event: Measurement) {
    // Coalesce repeat playback samples in memory. The persistently queued observations are scoped to this sign-in.
    const key = mark(event);
    if (this.seen.has(key)) return;
    if (this.seen.size >= 1024) this.seen.clear();
    this.seen.add(key);
    this.book.record(this.work, this.revision(), event);
  }

  repair(removedMs: number, cleanedMs: number) {
    this.observe({ kind: 'listen', data: { removedMs, cleanedMs, renders: 1 } });
  }

  private version() {
    const rev = this.revision();
    this.book.record(this.work, rev, { kind: 'edition', data: { writes: 1, restored: Number(!!this.restored && this.restored !== rev) } });
  }

  private snapshot() { return this.scene ??= describe(this.film, this.view); }
  private revision() {
    const cues = this.snapshot().cues.map(({ key, word }) => [key, word]);
    return mark([this.film, cues, [...this.colorsRevision].sort()]);
  }

  history(kind: string) {
    if (kind === 'restore') this.restoring = this.revision();
    if (kind === 'cancel') this.restoring = undefined;
    if (kind === 'save' && this.edited) this.version();
  }

  server(film: Film) {
    if (equal(this.film, film)) return;
    this.film = film;
    this.scene = undefined;
    this.stop();
    if (this.restoring) {
      if (this.restoring !== this.revision()) {
        this.restored = this.revision();
        this.edited = false;
        this.restoring = undefined;
      }
      this.assistant = undefined;
    } else if (this.assistant?.ready) this.finishTurn();
  }

  agent(turn: Turn) {
    if (turn.kind === 'click') {
      const ref = turn.refs[0];
      this.point = ref?.kind === 'clip' ? ref.id : undefined;
    } else if (turn.kind === 'send') {
      this.assistant = { id: turn.turnId, refs: turn.refs, before: this.film };
      this.checking = [];
      for (const { kind, track, start, end } of turn.refs) {
        if (kind !== 'subtitle' || start == null || end == null || end <= start) continue;
        const matches = this.film.tracks.flatMap((row, i) => {
          if (!row.captions || row.hidden || (track != null && i !== track)) return [];
          const { src } = row.captions;
          return (this.view.cues(src)?.cues ?? []).filter((cue) => cue.start <= start + 0.001 && cue.end >= end - 0.001)
            .map((cue) => ({ turn: turn.turnId, src, id: cue.id, value: cueValue(cue) }));
        });
        if (matches.length === 1) this.checking.push(...matches);
      }
    } else if (this.assistant?.id === turn.turnId) {
      if (!turn.changed) { this.assistant = undefined; this.checking = []; }
      else {
        this.assistant.ready = Date.now();
        for (const line of this.checking) line.ready = this.assistant.ready;
        this.checkLines();
        if (!equal(this.assistant.before, this.film)) this.finishTurn();
      }
    }
  }

  /** Caption files refresh independently from film.html. Wait for the matching committed cue. */
  private checkLines() {
    if (!this.checking.length) return;
    this.checking = this.checking.filter((line) => {
      if (!line.ready) return true;
      if (Date.now() - line.ready > 15000) return false;
      const now = this.view.cues(line.src)?.cues.find((cue) => cue.id === line.id);
      if (!now?.text.trim() || cueValue(now) === line.value) return true;
      this.lines.push({ ...line, value: cueValue(now) });
      this.observe({ kind: 'target', data: { manual: 0, video: 0, pointed: 0, changes: 1, references: 1, retained: 0 } });
      this.edited = true;
      return false;
    });
  }

  private finishTurn() {
    const sent = this.assistant;
    this.assistant = undefined;
    if (!sent?.ready || Date.now() - sent.ready > 15000) return;
    const now = this.snapshot(), was = allClips(sent.before);
    let wrote = false;
    for (const item of now.all.values()) {
      if (!item.on) continue;
      const { clip, id, src } = item;
      const prev = was.get(id);
      if (equal(prev, clip)) continue;
      wrote = true;
      const hand = this.afterAI.get(id);
      const kept = hand && prev?.src === src ? Object.keys(hand).filter(key => equal(hand[key as keyof Clip], clip[key as keyof Clip])).length : 0;
      if (kept) this.observe({ kind: 'target', data: { manual: 0, video: Number(item.video), pointed: 0,
        changes: Object.keys(changes(prev!, clip)).length || 1, references: 0, retained: kept } });
      this.afterAI.delete(id);
      for (const ref of sent.refs) {
        if (ref.kind === 'file') {
          const end = ref.end, start = ref.start, duration = ref.duration ?? this.view.media.get(src)?.duration;
          if (!prev && (ref.path ?? ref.src) === src && end != null && start != null && start >= 0 && end > start) {
            const fps = this.view.fps;
            const spanFrames = Math.round((end - start) * fps), headFrames = Math.round(start * fps);
            const sourceFrames = Math.max(spanFrames + headFrames, Math.round((duration ?? end) * fps));
            const errorFrames = Math.ceil(Math.max(Math.abs(item.from - start), Math.abs(item.to - end)) * fps);
            if (spanFrames && sourceFrames <= 1_000_000) this.observe({ kind: 'range', data: { spanFrames, headFrames, sourceFrames, errorFrames } });
          }
          continue;
        }
        const time = ref.kind === 'time' || ref.kind === 'range';
        const match = ref.clipIds?.includes(id) || (ref.clipId ?? ref.id) === id ||
          (ref.kind === 'time' && ref.time != null && item.start <= ref.time && item.end > ref.time);
        if (!match || !prev || prev.src !== src) continue;
        const values = changes(prev, clip);
        if (!Object.keys(values).length) continue;
        const kind = time ? 'time' : !item.picture || mix(clip) !== mix(prev) ? 'sound' : 'picture';
        this.turns.push({ turn: sent.id, kind, id, src, values });
        this.observe({ kind: 'target', data: { manual: 0, video: Number(item.video), pointed: 0,
          references: sent.refs.length, changes: Object.keys(values).length, retained: kept } });
      }
    }
    if (wrote) {
      this.edited = true;
      this.version();
    }
  }

  commit(before: Film, after: Film, ops: readonly Op[], action: 'do' | 'undo' | 'redo', label?: string) {
    if (equal(before, after)) return;
    this.stop();
    this.scene = undefined;
    this.film = after;
    this.assistant = undefined;
    this.checking = [];
    const next = this.snapshot();
    if (action !== 'do') {
      if (action === 'undo') {
        if (!this.undo) this.beforeUndo = mark(before);
        this.undo++;
      } else this.undo = 0;
      this.point = undefined;
      this.soft.clear();
      this.hidden.clear();
      this.afterAI.clear();
      this.colorsRevision.clear();
      this.color.clear();
      return;
    }
    this.edited = true;
    const book = this.book;
    const undoDepth = this.undo;
    const replaced = Number(undoDepth > 0 && this.beforeUndo !== mark(after));
    const deltas: number[] = [];
    this.undo = 0;
    if (this.coverOf) {
      book.remember('design:' + this.coverOf.project + '/' + this.coverOf.folder, 'changed');
      return;
    }
    const outer = this.view.outer;
    if (outer?.kind === 'part' && book.source('compound:' + outer.id + '/parts/' + outer.folder)) {
      book.remember('inner:' + outer.id + '/parts/' + outer.folder, 'changed');
    }
    if (outer?.kind === 'cover') book.remember('design:' + outer.id + '/' + outer.folder, 'changed');
    const prior = describe(before, this.view);
    const original = new Set(prior.cuts.map(item => item.key));
    const moved = new Set<string>();
    this.edits++;
    const fps = this.view.fps;
    for (const current of next.all.values()) {
      const { id, clip, src, row } = current;
      const old = prior.all.get(id), prev = old?.clip;
      if (!old || !prev || old.src !== src) {
        if (current.picture && current.on && this.lastEnd != null && current.start >= this.lastEnd - 0.01 && current.end > this.lastEnd) {
          this.tail = { id, from: this.lastEnd };
        }
        if (clip.sound && current.role) {
          const linked = [...next.all.values()].find(v => v.video && v.src === src && v.start === current.start && v.from === current.from && v.to === current.to);
          if (linked && prior.all.has(linked.id)) this.separated.set(id, linked.id);
        }
        if (label?.includes('stepFroze') && current.picture && !current.video) {
          const original = prior.all.get(label.split('|')[1] ?? '');
          if (original?.video) this.frozen.set(id, original.src);
        }
        continue;
      }
      if (old.on && !current.on && after.tracks[row]?.hidden) this.hidden.set(id, {});
      const top = this.hidden.get(id);
      if (top && !old.on && current.on && top.under) top.restored = true;
      if (!current.on || equal(prev, clip)) continue;
      if (this.point === id) this.observe({ kind: 'target', data: { manual: 1, video: Number(current.video), pointed: 1,
        references: 0, changes: Object.keys(changes(prev, clip)).length || 1, retained: 0 } });
      if (this.turns.some(turn => turn.id === id && turn.src === src)) this.afterAI.set(id, changes(prev, clip));
      if (current.picture) for (const [key, entry] of this.hidden) {
        const layer = next.all.get(key);
        if (layer && !layer.on && layer.row < current.row && inside(current, layer.start, layer.end)) {
          entry.under = id;
          entry.value = mark(clip);
        }
      }
      if (current.picture && !clip.speedCurve && !prev.speedCurve && (clip.speed ?? 1) === (prev.speed ?? 1)) {
        const trimmed = !equal(prev.time, clip.time);
        if (trimmed || current.start !== old.start || current.row !== old.row) {
          moved.add(id);
          for (const batch of this.cards) for (const card of batch) if (card.id === id) card.edit = this.edits;
        }
        if (trimmed && current.video) deltas.push(Math.abs(Math.round((current.end - current.start) * fps) - Math.round((old.end - old.start) * fps)));
      }
      if (current.video && !prev.speedCurve && !clip.speedCurve) {
        if ((prev.speed ?? 1) !== (clip.speed ?? 1) && (clip.speed ?? 1) > 0) {
          this.observe({ kind: 'motion', data: { previousSpeed: ms(prev.speed ?? 1), speed: ms(clip.speed ?? 1),
            spanMs: ms(current.end - current.start), playedMs: 0 } });
          if ((clip.speed ?? 1) < (prev.speed ?? 1)) this.slow.set(id, prev.speed ?? 1);
          else this.slow.delete(id);
        }
        if (!prev.reverse && clip.reverse) this.reversed.add(id);
      }
      if (current.picture && area(current) > 0 && area(old) > area(current)) this.shrunk.add(id);
      if (current.role && mix(prev) !== mix(clip)) this.curves.set(id, { key: mix(clip), heard: false });
      if (duck(clip) > 0 && !duck(prev)) this.quiet.add(id);
      if (!equal(prev.style, clip.style) || !equal(prev.overrides, clip.overrides)) {
        const color = darkTint(clip);
        if (color && darkTint(prev) !== color) {
          const channels = [1, 3, 5].map(i => Number.parseInt(color.trim().slice(i, i + 2), 16));
          this.observe({ kind: 'style', data: { low: Math.min(...channels), high: Math.max(...channels), adjustments: 0, initial: 0, last: 0 } });
        }
        const was = feather(prev), is = feather(clip);
        if (was && is && was.shape === is.shape && is.feather > was.feather) {
          const previous = this.soft.get(id);
          const base = previous?.last === was.feather ? previous : { first: was.feather, increases: 0 };
          this.soft.set(id, { first: base.first, last: is.feather, increases: base.increases + 1 });
          this.observe({ kind: 'style', data: { low: 0, high: 0, adjustments: base.increases + 1, initial: ms(base.first), last: ms(is.feather) } });
        } else if (is?.feather !== was?.feather) this.soft.delete(id);
      }
    }
    this.point = undefined;
    const splits = ops.filter(op => op.op === 'split' && prior.all.get(op.clip)?.video).length;
    if (splits || deltas.length || undoDepth) for (const deltaFrames of new Set(deltas.length ? deltas : [0])) {
      this.observe({ kind: 'edit', data: { splits, trims: deltas.length, deltaFrames, undoDepth, replaced } });
    }
    for (const op of ops) if (op.op === 'captions') this.titleTracks.add(op.captions.src);
    for (const cut of next.cuts) if (!original.has(cut.key) && (moved.has(cut.left.id) || moved.has(cut.right.id))) {
      this.adjusted.add(cut.key);
      for (const [id, when] of this.markers) if (Math.abs(cut.at - when) <= 1 / fps) {
        this.alignedMarkers.set(id, cut.key);
        break;
      }
    }
    const aligned = distinct([...this.alignedMarkers.values()].filter(key => next.cuts.some(cut => cut.key === key)));
    const tracks = after.tracks.length;
    if (aligned) this.observe({ kind: 'layout', data: { markers: this.markers.size, aligned, tracks, before: 0, after: 0 } });
    if (tracks > 1) {
      const starts = new Set<number>();
      for (const item of next.all.values()) {
        const old = prior.all.get(item.id);
        if (item.rect && (!old?.rect || old.start !== item.start || !equal(old.rect, item.rect))) starts.add(item.start);
      }
      for (const time of starts) {
        const after = visibleAt(next, time).length;
        const before = visibleAt(prior, time).length;
        if (after > before) this.observe({ kind: 'layout', data: { markers: this.markers.size, aligned, tracks, before, after } });
      }
    }
  }

  marker(id: string, second: number) { this.markers.set(id, second); }
  savedMarkers(ids: string[]) {
    for (const id of this.markers.keys()) if (!ids.includes(id)) {
      this.markers.delete(id);
      this.alignedMarkers.delete(id);
    }
  }

  canvas(prior: string[], paths: string[]) {
    const added = [...this.snapshot().all.values()].filter(v => v.picture && !prior.includes(v.id));
    const clips = paths.map(src => added.find(v => v.src === src)).filter((v): v is Item => !!v);
    const ordered = clips.every((v, i) => !i || v.start > clips[i - 1]!.start);
    if (clips.length) this.observe({ kind: 'pickup', data: { sources: paths.length, placed: clips.length, ordered: Number(ordered) } });
    if (clips.length && ordered) this.cards.push(clips.map(({ id, src, start, from, to, row }) => ({ id, src, start, from, to, row })));
  }

  compound(folder: string) { this.book.remember('compound:' + this.project + '/' + folder, 'created'); }
  keepPreset(path: string) { this.book.remember('preset:' + path, this.project); }
  placePreset(path: string, folder: string) {
    const author = this.book.source('preset:' + path);
    if (author && author !== this.work) this.book.remember('placed:' + this.project + '/' + folder + '/film.html', 'preset');
  }
  cover(folder: string, action: 'frame' | 'design' | 'forget' | 'draw') {
    if (action === 'frame') this.framed.add(folder);
    if (action === 'design') this.designed.add(folder);
    if (action === 'forget') { this.framed.delete(folder); this.designed.delete(folder); }
    if (action === 'draw' && this.coverReady(folder)) {
      this.observe({ kind: 'print', data: { frames: this.framed.size, designs: 1, images: 1 } });
      this.book.output(this.work, this.revision(), ['cover'], false);
    }
  }
  private coverReady(folder: string) {
    return this.framed.has(folder) && (this.designed.has(folder) || !!this.book.source('design:' + this.project + '/' + folder));
  }

  caption(src: string, before: Vtt | null, after: Vtt) {
    this.checking = [];
    this.stop();
    this.scene = undefined;
    this.titleTracks.add(src);
    this.edited = true;
    const old = new Map(before?.cues.map(cue => [cue.id, cue]));
    const changed = after.cues.filter(cue => old.has(cue.id) && (old.get(cue.id)!.start !== cue.start || old.get(cue.id)!.end !== cue.end));
    const bulk = changed.length > 1 && changed.length === old.size && distinct(changed.map(cue => (cue.start - old.get(cue.id)!.start).toFixed(3))) === 1;
    for (const cue of after.cues) {
      const prev = old.get(cue.id);
      if (!prev || !cue.text.trim()) continue;
      if (cue.text !== prev.text) this.rewritten.add(mark([src, cue.id, cue.text]));
      if (!bulk && (prev.start !== cue.start || prev.end !== cue.end)) this.timed.set(mark([src, cue.id, cue.start, cue.end]), false);
    }
  }

  compare(time: number) {
    for (const v of this.snapshot().all.values()) if (v.on && v.picture && v.start <= time && time < v.end && this.color.has(v.id)) this.compared.add(v.id);
  }
  grade(ids: string[], files: unknown) {
    const now = allClips(this.film);
    const batch = mark([ids, files]);
    let adjusted = 0;
    for (const id of ids) {
      const clip = now.get(id);
      const look = clip && gradeOf(clip);
      if (!look) { this.color.delete(id); continue; }
      const prev = this.color.get(id);
      const version = mark([look, files]);
      if (version === this.colorsRevision.get(id)) continue;
      this.colorsRevision.set(id, version);
      this.color.set(id, { batch: ids.length === 1 && prev ? prev.batch : batch, look,
        refined: !!prev && (prev.refined || this.compared.delete(id)), tuned: !!prev && ids.length === 1 });
      this.edited = true;
      adjusted++;
    }
    if (adjusted) this.observe({ kind: 'look', data: { selected: ids.length, adjusted } });
  }

  silence() { this.silenced = true; }
  stop() { this.lastPlay = undefined; this.cycles = undefined; }

  /** Continuous foreground playback only. Discontinuities, seeks, stalls and previews interrupt it. */
  tick(time: number, now: number, duration: number, muted: boolean, back: number | null) {
    if (!muted) this.silenced = false;
    const last = this.lastPlay;
    if (!last || last.muted !== muted || now - last.now > 500 || time < last.t - 0.002 ||
      Math.abs(time - last.t - (now - last.now) / 1000) > 0.12) {
      this.cycles = undefined;
      this.lastPlay = { t: time, from: time, now, inspected: time, muted };
      return;
    }
    last.t = time;
    last.now = now;
    const ended = time >= duration - 0.001;
    if (time - last.inspected < 0.16 && back == null && !ended) return;
    this.watch(last.from, time, muted);
    last.inspected = time;
    if (back != null) {
      const prior = this.cycles;
      const complete = time - last.from >= 1 && Math.abs(back - last.from) < 0.1;
      const count = !complete ? 0 : prior && Math.abs(prior.start - back) < 0.001 && Math.abs(prior.end - time) < 0.1 ? prior.count + 1 : 1;
      this.cycles = { start: back, end: time, count };
      this.lastPlay = { t: back, from: back, now, inspected: back, muted };
      if (count) this.observe({ kind: 'playback', data: { loops: count, playedMs: ms(time - last.from), tailMs: 0, crossed: 0 } });
    } else if (ended && time - last.from >= 1) {
      if (this.tail && this.snapshot().all.get(this.tail.id)?.on) {
        this.observe({ kind: 'playback', data: { loops: 0, playedMs: ms(time - last.from), tailMs: ms(time - this.tail.from),
          crossed: Number(last.from <= this.tail.from + 0.03 && time > this.tail.from) } });
      }
      this.lastEnd = duration;
    }
  }

  private watch(start: number, end: number, muted: boolean) {
    const scene = this.snapshot();
    for (const item of scene.all.values()) {
      if (!item.on || !inside(item, start, end)) continue;
      const playedMs = watchedMs(item, start, end);
      const previous = this.slow.get(item.id);
      const spanMs = ms(item.end - item.start);
      if (previous && playedMs > 0 && (playedMs + 25 >= spanMs || playedMs >= 500)) {
        this.observe({ kind: 'motion', data: { previousSpeed: ms(previous), speed: ms(item.clip.speed ?? 1),
          spanMs, playedMs: Math.min(spanMs, playedMs) } });
        this.slow.delete(item.id);
      }
      if (item.role) {
        if (muted) {
          if (this.silenced && playedMs >= 1000) this.observe({ kind: 'audio', data: { mutedMs: Math.min(60, Math.floor(playedMs / 1000)) * 1000,
            audibleMs: 0, mixChanges: 0, dipDb: 0, dipsPlayed: 0 } });
        } else {
          const edited = this.curves.get(item.id);
          const mixChanges = edited && !edited.heard && edited.key === mix(item.clip) &&
            (!item.envelope || (start <= item.envelope[0] + 0.04 && item.envelope[1] <= end + 0.001));
          if (edited && mixChanges) edited.heard = true;
          const dipped = this.quiet.has(item.id) && item.dip != null && item.start + item.dip >= start && item.start + item.dip <= end;
          if (dipped) this.quiet.delete(item.id);
          if (mixChanges || dipped) this.observe({ kind: 'audio', data: { audibleMs: playedMs, mutedMs: 0,
            mixChanges: Number(!!mixChanges), dipDb: dipped ? Math.ceil(duck(item.clip)) : 0, dipsPlayed: Number(dipped) } });
        }
      }
      if (item.src.startsWith('parts/') && item.src.endsWith('/film.html')) {
        const folder = item.src.slice(0, -'/film.html'.length);
        if (this.book.source('inner:' + this.project + '/' + folder)) {
          this.observe({ kind: 'composite', data: { assembled: 1, edited: 1, playedMs: Math.min(playedMs, 100) } });
        }
      }
    }
    for (const { at, key, left, right } of scene.cuts) {
      if (start >= at || end <= at) continue;
      if (this.adjusted.has(key)) this.watched.add(key);
      const frames = (item: Item) => Math.round((item.to - item.from) * this.view.fps);
      if (left.video && !left.clip.reverse && right.clip.reverse && left.src === right.src) {
        this.observe({ kind: 'splice', data: { joined: 1, forwardFrames: frames(left), reverseFrames: frames(right), holdFrames: 0,
          matched: Number(left.from === right.from && left.to === right.to) } });
      }
      if (this.frozen.get(left.id) === right.src && right.video && start < left.start) {
        const matched = scene.cuts.some(cut => cut.right.id === left.id && cut.left.src === right.src && cut.left.video);
        this.observe({ kind: 'splice', data: { joined: matched ? 2 : 1, forwardFrames: frames(right), reverseFrames: 0, holdFrames: frames(left),
          matched: Number(matched) } });
      }
    }
    const cues = scene.cues.filter((cue) => inside(cue, start, end));
    if (cues.some((cue) => this.titleTracks.has(cue.id))) this.observe({ kind: 'captions', data: {
      cues: cues.length, tracks: distinct(cues.map(cue => cue.id)), aligned: Number(aligned(cues)), timed: 0,
      rewritten: 0, retimed: 0, video: 0, displayed: 1 } });
    for (const cue of cues) if (this.timed.has(cue.key)) this.timed.set(cue.key, true);
    const frame = visibleAt(scene, end - 0.001);
    for (const item of frame) {
      const bottom = frame.filter((v) => v.row > item.row);
      if (!bottom.length) continue;
      const hidden = this.hidden.get(item.id);
      const underEdits = hidden?.restored ? bottom.filter(other => other.id === hidden.under && mark(other.clip) === hidden.value).length : 0;
      const shared = bottom.filter(other => item.video && other.video && other.src === item.src && !equal(other.rect, item.rect));
      if (!underEdits && !shared.length && !this.shrunk.has(item.id)) continue;
      const overlap = (items: Item[]) => Math.min(1000, items.reduce((v, other) => Math.max(v, ms(end - Math.max(item.start, other.start, start))), 0));
      const rect = item.rect!;
      this.observe({ kind: 'stage', data: { visible: frame.length, reopened: Number(!!hidden?.restored), underEdits,
        parallelMs: overlap(shared), fraction: Math.ceil(1e6 * area(item) / (scene.stage.w * scene.stage.h)), shrunk: Number(this.shrunk.has(item.id)),
        contained: Number(rect.x >= 0 && rect.y >= 0 && rect.x + rect.w <= scene.stage.w && rect.y + rect.h <= scene.stage.h), overlapMs: overlap(bottom) } });
    }
  }

  /** Keep only a small immutable receipt for each queue entry. Background rendering can outlive the current cut. */
  capture(ask: ExportRequest): Summary | null {
    if (this.view.outer || this.coverOf || ask.range || ask.ranges?.length || ('clip' in ask && ask.clip)) return null;
    const scene = this.snapshot();
    const active = [...scene.all.values()].filter((v) => v.on);
    const shots = active.filter((item) => item.picture);
    const roles = distinct(active.flatMap((item) => item.role ? [item.role] : []));
    const rev = this.revision();
    const result: Summary = { rev, edited: this.edited, kinds: [], events: [] };
    const { events, kinds } = result;
    const withCues = ask.kind === 'video' && (ask.burnSubtitles || ask.sidecar === 'srt' || ask.sidecar === 'vtt');
    if ((withCues || (ask.kind === 'subtitles' && ask.format !== 'txt')) && scene.cues.length) {
      const all = (ask.kind === 'video' && ask.burnSubtitles) || ask.sidecarTracks === 'visible';
      const cues = all ? scene.cues : scene.cues.filter((cue) => cue.id === scene.cues[0]?.id);
      const timed = cues.filter((cue) => this.timed.has(cue.key));
      const tracks = new Set(cues.map(cue => cue.id));
      let rewritten = 0;
      for (const src of tracks) {
        for (const cue of this.view.cues(src)?.cues ?? []) if (this.rewritten.has(mark([src, cue.id, cue.text]))) rewritten++;
      }
      result.captions = { kind: 'captions', data: { cues: cues.length, tracks: tracks.size, aligned: Number(aligned(cues)),
        timed: timed.length, rewritten: Math.min(rewritten, cues.length), retimed: timed.filter(cue => this.timed.get(cue.key)).length,
        video: 0, displayed: 0 } };
    }
    if (ask.kind === 'audio') {
      if (roles < 1) return null;
      kinds.push('audio');
      result.audio = { roles, mixes: Number(!!ask.mix), stems: !!ask.stems };
    } else if (ask.kind === 'nle') {
      kinds.push('nle');
      result.nle = shots.length;
    } else if (ask.kind === 'project') {
      kinds.push('project');
    } else if (ask.kind === 'subtitles') {
      if (scene.cues.length) kinds.push('titles');
    } else if (ask.kind === 'video' && shots.length) {
      const ratio = filmFrameRatio(ask.frame ?? 'native', scene.stage);
      kinds.push(ratio > 1 ? 'wide' : ratio < 1 ? 'tall' : 'square');
      if (ask.sidecar && scene.cues.length) kinds.push('titles');
      if (ask.cover && this.coverReady(ask.cover)) {
        kinds.push('cover');
        events.push({ kind: 'print', data: { frames: this.framed.size, designs: 1, images: 1 } });
      }
      const source = this.book.sources();
      const turns = this.turns.filter((turn) => {
        const item = scene.all.get(turn.id);
        return item?.on && item.src === turn.src && retained(turn.values, item.clip);
      });
      const soundTurns = ask.audio ? turns.filter((turn) => turn.kind === 'sound' && scene.all.get(turn.id)?.role).map((turn) => turn.turn) : [];
      const lineTurns = ask.burnSubtitles || (ask.sidecar && ask.sidecar !== 'txt') ? this.lines.filter((line) =>
        scene.cues.some((cue) => cue.id === line.src) && (ask.burnSubtitles || ask.sidecarTracks === 'visible' || scene.cues[0]?.id === line.src) &&
        this.view.cues(line.src)?.cues.some((cue) => cue.id === line.id && cueValue(cue) === line.value)).map((line) => line.turn) : [];
      const pictures = [...new Set(turns.filter(t => t.kind === 'picture').map(t => t.turn))];
      const timings = [...new Set(turns.filter(t => t.kind === 'time').map(t => t.turn))];
      const sound = [...new Set([...soundTurns, ...lineTurns])];
      let pairings = 0, triples = 0;
      for (const p of pictures) for (const t of timings) if (t !== p) {
        pairings++;
        if (sound.some(s => s !== p && s !== t)) triples++;
      }
      events.push({ kind: 'retained', data: { shots: shots.length,
        reversed: shots.filter(v => v.clip.reverse && this.reversed.has(v.id)).length,
        characters: shots.filter(v => source('cast:' + this.project + '/' + v.src) === mark('character')).length,
        presets: shots.filter(v => source('placed:' + this.project + '/' + v.src) === mark('preset')).length,
        restored: Number(!!this.restored && this.edited && this.restored !== rev), pictures: pictures.length, timings: timings.length,
        sound: sound.length, turns: distinct([...pictures, ...timings, ...sound]), pairings, triples } });
      for (const batch of this.cards) {
        const kept = batch.filter((card) => scene.all.get(card.id)?.on && scene.all.get(card.id)?.src === card.src);
        const changed = kept.filter((card) => {
          const v = scene.all.get(card.id)!;
          return v.from !== card.from || v.to !== card.to || v.start !== card.start || v.row !== card.row;
        });
        const n = distinct(kept.map((c) => c.src));
        const edits = changed.filter((c) => c.edit != null);
        if (n && edits.length) events.push({ kind: 'storyboard', data: { sources: n, changed: distinct(edits.map(c => c.src)),
          edits: new Set(edits.map(c => c.edit)).size, shots: shots.length } });
      }
      const watched = scene.cuts.filter((cut) => this.watched.has(cut.key));
      let overlapMs = 0;
      if (ask.audio) for (const v of active) {
        const linked = this.separated.get(v.id);
        const picture = linked && scene.all.get(linked);
        if (!v.role || !picture || !picture.on || picture.src !== v.src) continue;
        for (const cut of scene.cuts) {
          if (cut.right.id === linked && v.end > cut.at) overlapMs = Math.max(overlapMs, ms(cut.at - v.start));
          if (cut.left.id === linked && v.start < cut.at) overlapMs = Math.max(overlapMs, ms(v.end - cut.at));
        }
      }
      const curves = active.filter((item) => {
        const edit = this.curves.get(item.id);
        return item.role && item.envelope && edit?.heard && edit.key === mix(item.clip);
      });
      events.push({ kind: 'master', data: { shots: shots.length, cuts: scene.cuts.length, reviewed: watched.length, overlapMs,
        roles: ask.audio ? roles : 0, curves: ask.audio ? curves.length : 0 } });
      const graded = shots.filter((v) => this.color.has(v.id) && gradeOf(v.clip) === this.color.get(v.id)?.look);
      const sources = distinct(graded.map(v => v.src));
      const compared = distinct(graded.filter(v => this.color.get(v.id)?.refined).map(v => v.src));
      for (const group of new Set(graded.map(v => this.color.get(v.id)?.batch))) {
        const batch = graded.filter(other => this.color.get(other.id)?.batch === group);
        events.push({ kind: 'lighting', data: { sources, compared, shared: distinct(batch.map(v => v.src)),
          tuned: distinct(batch.filter(v => this.color.get(v.id)?.tuned).map(v => v.src)) } });
      }
    } else return null;
    return result;
  }

  queue(id: string, summary: Summary | null, request?: ExportRequest) {
    if (summary && !this.jobs.has(id)) this.jobs.set(id, { summary, request });
  }

  /** Studio reuses the export settings but queues the current timeline again. Capture that
   * revision before the request. Only a failure tracked by this signed-in session may retry. */
  retry(id: string) {
    const failed = this.jobs.get(id);
    if (!failed?.request || failed.summary) return;
    const request = failed.request;
    const summary = this.capture(request);
    return (job: ExportJob) => {
      if (job.previousSession || job.id === id || job.project !== this.project || job.kind !== request.kind ||
          this.jobs.get(id) !== failed) return;
      this.jobs.delete(id);
      this.queue(job.id, summary, request);
      this.delivery(job);
    };
  }

  delivery(job: Job) {
    if (job.status === 'waiting' || job.status === 'running') return;
    const tracked = this.jobs.get(job.id);
    if (!tracked?.summary) return;
    if (!job.previousSession && job.status === 'failed' && tracked.request) {
      tracked.summary = null;
      return;
    }
    const receipt = tracked.summary;
    this.jobs.delete(job.id);
    if (job.previousSession || job.status !== 'done' || !job.finishedAt || !job.outputs.length ||
      !job.bytes || job.missingProjectFiles?.length || (job.kind === 'video' && !job.timelineCaptured)) return;
    if (job.kind === 'project' && receipt.rev !== this.revision()) return;
    const outfiles = job.outputs.length;
    if (receipt.audio?.stems && receipt.audio.mixes <= outfiles) {
      const { roles, mixes } = receipt.audio;
      receipt.events.push({ kind: 'mix', data: { roles, mixes, tracks: outfiles - mixes, outfiles } });
    }
    if (receipt.nle != null) receipt.events.push({ kind: 'handoff', data: { shots: receipt.nle, outfiles } });
    for (const observation of receipt.events) this.book.record(this.work, receipt.rev, observation);
    this.book.output(this.work, receipt.rev, receipt.kinds, receipt.edited, receipt.captions);
  }
}
