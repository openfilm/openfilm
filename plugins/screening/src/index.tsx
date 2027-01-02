/**
 * The screening room, as the element its plugin brings (plugins/screening): the film played large, as it will be
 * exported, and the plainest ways to point at what to change, each a reference in the app's chat for the person to say
 * what they want there: a moment or a stretch, picked over the strip of its frames, and a part of the picture, circled
 * on it. It has no tools of its own to edit the film with, and nothing is brought in here (the chat takes files); a thing
 * of the Library beside it is tried on the picture, put in and taken out again (`Wiring.hand`, the film library's
 * use-film-hand), each a step ⌘Z takes back. The film itself is followed and drawn by what Cut follows and draws it with
 * (use-live-film), and its cover and its export are Cut's: the tile at the head of the strip opens Cut's cover design,
 * the button on the top bar its export window. Of a project's timelines it shows one, and its row of controls goes to another. It reaches Studio only through its public interface
 * (`openfilm/studio`), as any plugin's element does.
 */
import * as React from 'react';
import { StrictMode } from 'react';
import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import {
  captionTrackNow, cueEditOf, CoverTile, FilmFullscreenBar, FullscreenButton, Icon, ofTrial, onCaptionTracksWritten, PATH_PAUSE, PATH_PLAY, Player,
  useCaptionTracksOf, useDeliveryLoudness, useFilmCover, useFilmHand, useFilmTimelines, useReloadPicture, VolumeControl, writeCaptionTracksWith,
  cuePlain, filmClipKind, filmReference, filmRefOf, momentRef, regionRef,
  type ClipSpan, type Film as FilmValue, type FilmInfo, type FilmRef as StudioRef, type PreviewHandle,
} from '@openfilm/film/page';
import { addPluginWords, chat, help, links, MAC, savedSources, showProjectHere, toast, type HandWhere, type StageBox, type Workbench } from 'openfilm/studio';
import { useBlock, usePageInFront, useProject, useProvide, usePublishWiring, useT } from 'openfilm/studio/react';
import { isTextField, projectTakesKey, Tooltip } from 'openfilm/studio/ui';
import { clock, linkOf, marksOf, sameRef, timeLabel, timeOf, type Clock, type Cue, type Mark, type Moved, type View } from './screening-model';
import { Scrubber, STRIP_H, useClock, type MarkState, type ScrubberHandle } from './Scrubber';
import { VIEW_BAR_H } from './ViewBar';
import { Btn, SpeedMenu, TimelineMenu } from './Controls';
import { FileLook } from './FileLook';
import { FilmExport, useExport } from './export';
import { SheetBody } from './ShortcutSheet';
import { Stage } from './Stage';
import { momentOf, stripShotsAt, type Block } from './strip-shots';
import type { StripSource } from './strip-pictures';
import { useLiveFilm, usePreviewPaused } from './use-live-film';

/* Cut's cover design, got as the pointer comes to the tile: Cut is loaded for it alone, and only then */
const loadDesign = () => import('openfilm/workbench/cut').then((m) => ({ default: m.CoverDesigner }));
const CoverDesigner = React.lazy(loadDesign);

addPluginWords('screening', import.meta.glob('../i18n/*.json', { eager: true, import: 'default' }));

/** The plugin's words: `w('kPlay')`, with `{name}` values filled in. */
function useWords() {
  const t = useT();
  return React.useCallback((key: string, values: Record<string, string | number> = {}) => (
    Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), t(`plugin.screening.${key}`))
  ), [t]);
}

const STAGE = { w: 1920, h: 1080 };
/** Where the files a try is lent stand (the project's cache): the project knows no pictures of them. */
const LENT = '__tried/';
/** How far ← → step, s (with ⇧, one frame). */
const STEP_S = 5;
const SPEEDS = [1, 1.5, 2] as const;
/** How long a mark found rings, ms. */
const FLASH_MS = 1600;
/** How long a box just drawn or moved is shown so before the message has it, ms: its picture is taken first. */
const MOVED_MS = 3000;

const NO_SPANS: readonly ClipSpan[] = [];

/**
 * How loud and how fast the person has a project's film play, by the project: each of its timelines has a player of its
 * own (a page of its own, kept behind the one in front), and going to another changes neither.
 */
const heardAs = new Map<string, { volume: number; muted: boolean; rate: number }>();
/* whose help is told: as the export's button, a page leaving the front takes off its own alone */
let helping: object | null = null;

/** What the room takes from others, said while it is there. */
function Provide({ plugin, workbench }: { plugin: string; workbench: Workbench }) {
  useProvide(plugin, workbench);
  return null;
}

/** The key held for the wheel to bring the strip closer, as it is written on the keyboard. */
const MOD = MAC ? '⌘' : 'Ctrl';

/**
 * Whether the person has used each way that is not seen until used (kept in this browser): until then, where it is
 * used says how, once.
 */
type Lesson = 'box' | 'moment' | 'range' | 'closer' | 'along' | 'bar';
const LESSON_KEY = (lesson: Lesson) => `openfilm.screening.used.${lesson}`;
function useLessons(): [Record<Lesson, boolean>, (lesson: Lesson) => void] {
  const [used, setUsed] = React.useState<Record<Lesson, boolean>>(() => {
    const read = (lesson: Lesson) => { try { return localStorage.getItem(LESSON_KEY(lesson)) === '1'; } catch { return false; } };
    return { box: read('box'), moment: read('moment'), range: read('range'), closer: read('closer'), along: read('along'), bar: read('bar') };
  });
  const learn = React.useCallback((lesson: Lesson) => {
    setUsed((was) => (was[lesson] ? was : { ...was, [lesson]: true }));
    try { localStorage.setItem(LESSON_KEY(lesson), '1'); } catch { /* this time only */ }
  }, []);
  return [used, learn];
}

/** The film's shots and sounds where they play (a clip not placed by the player yet is left out); the top track last. */
function blocksOf(film: FilmValue | null, spans: readonly ClipSpan[]): { picture: Block[]; sound: Block[] } {
  const placed = new Map(spans.map((s) => [s.id, s]));
  const picture: Block[] = [], sound: Block[] = [];
  (film?.tracks ?? []).forEach((track, i) => {
    if (track.hidden) return;
    for (const clip of track.clips) {
      const span = placed.get(clip.id);
      if (!span || clip.disabled) continue;
      const block: Block = { clip, track: i, at: span.at, end: span.end, kind: filmClipKind(clip) === 'audio' ? 'sound' : 'picture' };
      (block.kind === 'sound' ? sound : picture).push(block);
    }
  });
  picture.sort((a, b) => b.track - a.track);
  return { picture, sound };
}

/**
 * `plugin`: its workbench's name, as Studio tells its element (`plugin`): `screening` when it came with Studio, its uid
 * (`riverisbuilding/screening`, `local/screening`) when installed or the person's own. Its block, its being shown, what
 * it provides, its help and the references it makes are all under that name, or Studio does not find them.
 */
function Screening({ projectId, plugin }: { projectId: string; plugin: string }) {
  const w = useWords();
  const state = useProject(projectId);
  /* what the picture says of the film as it is written, and of what it shows now: the same, or that with something tried in it */
  const [info, setInfo] = React.useState<FilmInfo | null>(null);
  const [seen, setSeen] = React.useState<FilmInfo | null>(null);
  const time = React.useMemo(() => clock(0), []);
  const [playing, setPlaying] = React.useState(false);
  const [speed, setSpeed] = React.useState<number>(1);
  const [used, learn] = useLessons();
  /* how much of the film the bar shows: closer in, times are read to a tenth or a hundredth */
  const [shownView, setShownView] = React.useState<View>({ from: 0, span: 0 });
  const scrubber = React.useRef<ScrubberHandle>(null);
  /* what the message being written points at (the chat says, numbered as it numbers them); with no chat, what was copied */
  const [draft, setDraft] = React.useState<Mark[]>([]);
  const [copied, setCopied] = React.useState<StudioRef[]>([]);
  const preview = React.useRef<PreviewHandle>(null);
  /* what is about to play: the picture there is drawn, then the sound starts with it */
  const pending = React.useRef<object | null>(null);
  /* ── the film as it is now, followed and drawn as Cut follows and draws it ── */
  const [paused, resume] = usePreviewPaused(() => {
    pending.current = null;
    player.current!.pause();
    player.current!.load('', [], 0);
    setPlaying(false);
    setInfo(null);
    setSeen(null);
  });
  const live = useLiveFilm(projectId, preview, { paused, unreadable: w('notRead'), changedMeanwhile: w('changedMeanwhile') });
  const { film, folder, value } = live;
  const frameS = 1 / live.fps;
  const player = React.useRef<Player | null>(null);
  player.current ??= new Player();
  const block = useBlock(plugin, 'screening', projectId);
  /* the project's timelines, each a page of its own with a room of its own: one kept behind the page in front plays
     nothing, hears no keys and tells nothing */
  const timelines = useFilmTimelines(projectId);
  const front = usePageInFront(projectId);
  const shown = front && block.shown && state?.shown === plugin;
  const shownRef = React.useRef(shown);
  shownRef.current = shown;
  const stage = value?.stage ?? STAGE;
  const duration = seen?.duration ?? 0;

  /* ── the page's own player: what is heard and seen is what is exported ── */
  React.useEffect(() => {
    const p = player.current!;
    p.onAnchor = (anchor) => preview.current?.play?.(anchor);
    return () => { p.onAnchor = null; p.close(); };
  }, []);
  useDeliveryLoudness(player, projectId, info, live.soundVersion);
  React.useEffect(() => { if (live.error) toast(live.error, { error: true }); }, [live.error]);
  const told = React.useRef<(info: FilmInfo) => void>(() => {});
  const onInfo = React.useCallback((next: FilmInfo) => {
    if (!ofTrial(next)) setInfo(next);
    setSeen(next);
    if (folder) player.current!.load(new URL(folder).origin, next.sounds, next.duration);
    time.set(player.current!.time());
    told.current(next);
  }, [folder, time]);
  /* the picture at the film's very end (where nothing plays any more) is its last frame, not black */
  const within = React.useCallback((t: number) => { const d = player.current!.duration; return d > 0 ? Math.min(t, d - 1e-3) : t; }, []);
  const seek = React.useCallback((t: number) => {
    const p = player.current!;
    pending.current = null;
    const at = Math.max(0, Math.min(t, p.duration || t));
    p.seek(at);
    if (!p.playing) preview.current?.seek(within(at));
    time.set(at);
  }, [time, within]);
  const pause = React.useCallback(() => {
    const p = player.current!;
    pending.current = null;
    setPlaying(false);
    if (!p.playing) return;
    p.pause();
    preview.current?.seek(within(p.time()));
    time.set(p.time());
  }, [time, within]);
  const play = React.useCallback(() => {
    const p = player.current!;
    if (p.playing || pending.current || !p.duration) return;
    const from = p.time() >= p.duration - 0.05 ? 0 : p.time();
    const request = {};
    pending.current = request;
    setPlaying(true);
    p.seek(from);
    time.set(from);
    const start = (ready: boolean | null) => {
      if (pending.current !== request) return;
      pending.current = null;
      if (ready === null) { setPlaying(false); return; }
      p.play(from);
    };
    const sound = p.cue(from), picture = preview.current?.cue?.(within(from));
    if (sound || picture) void Promise.all([picture, sound]).then(([ready]) => start(ready === undefined ? true : ready));
    else start(true);
  }, [time, within]);
  const toggle = React.useCallback(() => { if (player.current!.playing || pending.current) pause(); else play(); }, [pause, play]);
  /* a browser that held the sound back lets it start on the next click or key anywhere on the page; what else of the
     project is being read gives way while it plays */
  React.useEffect(() => {
    const wake = () => player.current!.wake();
    window.addEventListener('pointerdown', wake, true);
    window.addEventListener('keydown', wake, true);
    return () => { window.removeEventListener('pointerdown', wake, true); window.removeEventListener('keydown', wake, true); };
  }, []);
  const { prioritizePlayback } = live;
  React.useLayoutEffect(() => (playing ? prioritizePlayback() : undefined), [playing, prioritizePlayback]);
  /* the person's volume, as the player keeps it */
  const [sound, setSound] = React.useState({ volume: 1, muted: false });
  const of = timelines.main?.id ?? projectId;
  const heard = React.useCallback(() => {
    const { volume, muted, rate } = player.current!;
    setSound({ volume, muted });
    setSpeed(rate);
    heardAs.set(of, { volume, muted, rate });
  }, [of]);
  React.useEffect(() => {
    const as = heardAs.get(of), p = player.current!;
    if (!front || !as) return;
    p.setVolume(as.volume);
    p.setMuted(as.muted);
    if (p.rate !== as.rate) p.setRate(as.rate);
    heard();
  }, [front, of, heard]);
  const rate = React.useCallback((next: number) => { player.current!.setRate(next); heard(); }, [heard]);
  const cycleSpeed = React.useCallback(() => rate(SPEEDS[(SPEEDS.indexOf(player.current!.rate as 1) + 1) % SPEEDS.length]!), [rate]);
  const setVolume = (v: number) => { player.current!.setVolume(v); heard(); };
  const toggleMute = () => { player.current!.setMuted(!player.current!.muted); heard(); };
  /* full screen: the film alone, as any video player's, with the bar Cut has there (FilmFullscreenBar) */
  const room = React.useRef<HTMLDivElement>(null);
  const [full, setFull] = React.useState(false);
  React.useEffect(() => {
    const change = () => setFull(document.fullscreenElement === room.current && room.current != null);
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  const toggleFull = React.useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void room.current?.requestFullscreen();
  }, []);
  /* while it plays: the time, and the end */
  React.useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const p = player.current!;
      if (pending.current) { frame = requestAnimationFrame(tick); return; }
      const t = p.time();
      time.set(t);
      if (!p.playing || t >= p.duration - 1e-3) { pause(); return; }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, pause, time]);
  React.useEffect(() => {
    if (shown) return;
    pause();
    /* another timeline brought to the front from elsewhere (a new one an agent made) */
    if (room.current && document.fullscreenElement === room.current) void document.exitFullscreen();
  }, [shown, pause]);

  /* ── captions: each caption track's lines ── */
  const captionSrcs = React.useMemo(() => (film?.tracks ?? []).flatMap((track) => (track.captions ? [track.captions.src] : [])), [film]);
  const vttOf = useCaptionTracksOf(projectId, captionSrcs);
  const cues = React.useMemo((): Cue[] => (film?.tracks ?? []).flatMap((track) => (track.captions && !track.hidden ? vttOf(track.captions.src)?.cues ?? [] : []))
    .flatMap((cue) => { const text = cuePlain(cue.text).replace(/\s+/g, ' ').trim(); return text && cue.end > cue.start ? [{ start: cue.start, end: cue.end, text }] : []; }), [film, vttOf]);

  const blocks = React.useMemo(() => blocksOf(film, info?.spans ?? []), [film, info]);
  const blocksRef = React.useRef(blocks);
  blocksRef.current = blocks;
  /* the same of what the picture shows: the bar under it is that film's */
  const seenBlocks = React.useMemo(() => (seen && ofTrial(seen) ? blocksOf(seen.of as FilmValue, seen.spans) : blocks), [seen, blocks]);

  /* ── the Library beside the film: what is tried on the picture, put in, taken out; each put in or out is a step here ── */
  /* the captions a cut moves are of the same step as the clips it moves */
  const edit = React.useCallback(async (ops: Parameters<typeof live.edit>[0], captions: Parameters<typeof writeCaptionTracksWith>[1] = []): Promise<string | null> => {
    const now = live.now.current;
    if (!now) return 'not-now';
    let files = captions, clips = ops;
    if (ops.length && !captions.length && now.tracks.some((track) => track.captions)) {
      const split = cueEditOf(now, ops, (src) => captionTrackNow(projectId, src));
      if (!split) return 'not-now';
      ({ files, ops: clips } = split);
    }
    const outside = files.length ? await writeCaptionTracksWith(projectId, files) : null;
    if (typeof outside === 'string') return outside;
    if (!clips.length) { if (outside) live.record('', outside); return null; }
    const why = await live.edit(clips, undefined, true, outside ?? undefined);
    if (why) await outside?.undo();
    return why;
  }, [projectId, live.edit, live.record, live.now]);
  const stills = React.useRef<(ms: number, width: number) => string | null>(() => null);
  const here = useFilmHand({
    projectId, film, spans: info?.spans ?? NO_SPANS, vttOf, preview,
    head: () => player.current!.time() * 1000, onHead: time.subscribe, plays: playing, playing: () => player.current!.playing || pending.current !== null,
    play, pause, seek: (ms) => seek(ms / 1000),
    edit: (ops, captions) => edit(ops, captions),
    undo: live.undo,
    last: live.last,
    frame: (ms, width) => stills.current(ms, width),
  });
  /* a file picked beside the film: looked at in its place (FileLook) */
  const { bare } = here;
  const backToFilm = React.useCallback(() => here.trying.letGo(), [here.trying]);
  told.current = here.told;
  live.captionsRead.current = here.captionsRead;
  React.useEffect(() => onCaptionTracksWritten((id) => { if (id === projectId) live.captionsRead.current(); }), [projectId, live.captionsRead]);
  /* what the shell asks of the room: the picture drawn again (a lighter copy of its footage is ready), which footage it
     shows now, so that is made ready first */
  const reloadPicture = useReloadPicture(preview, () => player.current!.playing || pending.current !== null, playing);
  const { srcs } = live;
  /* a film with nothing in it yet (or none written yet): its place says what comes there, or that it is being made; the
     bar and its controls there but out of use, as the edit's */
  const empty = value ? !value.tracks.some((track) => track.clips.length) : live.missing != null;
  const idle = !value || empty || !duration;
  /* its export: the film as it is written, stopped where it is */
  const exporting = useExport({ projectId, timelines, ready: !idle && film != null && info != null, label: w('export'), before: () => { here.trying.letGo(); pause(); } });
  const topBar = React.useMemo(() => (shown ? { tools: exporting.tools } : undefined), [shown, exporting.tools]);
  usePublishWiring(plugin, React.useMemo(() => ({
    hand: paused ? undefined : here.hand, reloadPicture, pause,
    proxyWindows: (list: { path: string; from: number; to: number }[]) => preview.current?.proxyWindows?.(list),
    proxyFocus: () => {
      const t = player.current!.time();
      return blocksRef.current.picture.filter((b) => filmClipKind(b.clip) === 'video' && t >= b.at && t < b.end).slice(-6)
        .map((b): [string, number] => [b.clip.src, momentOf(b, t).ms / 1000]);
    },
    srcsInUse: (atPlayhead = false) => {
      if (!atPlayhead) return [...srcs];
      const t = player.current!.time();
      return [...blocksRef.current.picture, ...blocksRef.current.sound].filter((b) => t >= b.at && t < b.end).map((b) => b.clip.src);
    },
    topBar,
  }), [here.hand, paused, reloadPicture, pause, srcs, topBar]), projectId);
  const { tried, where, placed } = here.hand;
  React.useEffect(() => { if (!shown) here.trying.letGo(); }, [shown, here.trying]);
  /* something carried over from the Library, held over the strip: the film goes to that moment, where it would go is lit;
     let go of there it goes in, carried away again the film is where it was */
  const { carried } = here;
  const [held, setHeld] = React.useState<{ where: HandWhere | null } | null>(null);
  const from = React.useRef<number | null>(null);
  const onStrip = React.useMemo(() => (carried ? {
    over: (t: number | null) => {
      if (t == null) {
        if (from.current != null) seek(from.current);
        from.current = null;
        setHeld(null);
        return;
      }
      if (from.current == null) { pause(); from.current = player.current!.time(); }
      if (Math.abs(t - player.current!.time()) * 300 > player.current!.duration) seek(t);
      setHeld({ where: carried.thing && here.trying.whereOf(carried.thing) });
    },
    put: () => { from.current = null; carried.put(); setHeld(null); },
  } : null), [carried, here.trying, pause, seek]);
  React.useEffect(() => { if (!carried) { from.current = null; setHeld(null); } }, [carried]);

  /* pointed at, the film is the one written: a file tried after a shot has made the one seen longer */
  const asWritten = () => { if (here.trying.where?.on === 'after') here.trying.letGo(); };

  /* ── what the chat's message points at; a link to the film opened here ── */
  /*
   * A reference and its pill point at each other. The chat's pill under the pointer lights its mark here (`lit`); a
   * pill pressed goes to its place here and rings its mark once (`flash`). The pointer over a mark here lights its pill
   * in the chat; a mark's number pressed rings its pill there as well.
   */
  const [lit, setLit] = React.useState<StudioRef | null>(null);
  const [flash, setFlash] = React.useState<{ ref: StudioRef; seq: number; lone: boolean } | null>(null);
  /* `lone`: a place the message has no mark of, shown itself for that while */
  const marksNow = React.useRef<readonly Mark[]>([]);
  const found = React.useCallback((ref: StudioRef) => setFlash((was) => ({ ref, seq: (was?.seq ?? 0) + 1, lone: !marksNow.current.some((mark) => sameRef(mark.ref, ref)) })), []);
  React.useEffect(() => { if (!flash) return; const timer = setTimeout(() => setFlash(null), FLASH_MS); return () => clearTimeout(timer); }, [flash]);
  const stateOf = React.useCallback((ref: StudioRef): MarkState => (flash && sameRef(flash.ref, ref) ? 'flash' : lit && sameRef(lit, ref) ? 'lit' : null), [flash, lit]);
  const hoverMark = React.useCallback((ref: StudioRef | null) => chat.hover?.(ref ? filmReference(ref, stage, plugin) : null), [stage, plugin]);
  const goNow = React.useRef<(t: number) => void>(() => {});
  goNow.current = (t) => { pause(); seek(t); };
  /* a link to the film (a pill pressed in the chat, a link in a reply): its place shown, and the mark there rung */
  const workbench: Workbench = {
    opens: ['film.html'],
    /* the chat's pill under the pointer, and the message's things, when they are the film's (numbered as the chat numbers them) */
    hover: (reference) => setLit(filmRefOf(reference)),
    draft: (references, numbers) => {
      const list = references.flatMap((reference, i) => { const ref = filmRefOf(reference); return ref ? [{ n: numbers[i] ?? i + 1, ref }] : []; });
      setDraft(list);
      setMoved((was) => was.filter((m) => !list.some((mark) => sameRef(mark.ref, m.ref))));
    },
    /* its pill pressed: its place shown, and its mark rung */
    reveal: (reference) => {
      const ref = shownRef.current ? filmRefOf(reference) : null, at = ref && timeOf(ref);
      if (!ref || at == null) return false;
      goNow.current(at);
      found(ref);
      return true;
    },
    /* the picture a pill and the agent have of it: the one here */
    frame: () => (lifted.current ? { element: lifted.current } : null),
    show: (link) => {
      const fragment = links.parse(link)?.fragment ?? null;
      const time = links.time(fragment), box = links.box(fragment);
      if (time) {
        const at = 'at' in time ? time.at : time.start;
        goNow.current(at);
        found(box ? { kind: 'region', time: at, box, clipIds: [], texts: [] }
          : 'at' in time ? { kind: 'time', time: at } : { kind: 'range', start: time.start, end: time.end, clipIds: [] });
        return;
      }
      const clip = fragment ? [...blocksRef.current.picture, ...blocksRef.current.sound].find((b) => b.clip.id === fragment) : undefined;
      if (clip) goNow.current(clip.at);
    },
  };
  /* behind another page it is told no more of what the message points at: told anew as it comes back */
  React.useEffect(() => { if (!front) { setDraft([]); setLit(null); setFlash(null); } }, [front]);

  /* ── pointing: a reference in the chat (opened if folded); with no chat, a link copied for the person's agent ── */
  const refer = React.useCallback((ref: StudioRef, instead?: StudioRef) => {
    if (chat.refer) {
      chat.refer(filmReference(ref, stage, plugin), instead && filmReference(instead, stage, plugin));
      if (state?.chat && !state.chat.open) state.chat.toggle();
      return;
    }
    void navigator.clipboard?.writeText(linkOf(ref)).catch(() => {});
    setCopied((list) => (instead ? list.map((r) => (r === instead ? ref : r)) : [...list, ref]));
    toast(w('copied'));
  }, [state?.chat, w, stage, plugin]);
  /* a box as the person has just left it, until the message has it so */
  const [moved, setMoved] = React.useState<readonly Moved[]>([]);
  const [put, setPut] = React.useState<StageBox | null>(null);
  React.useEffect(() => { if (!moved.length) return; const timer = setTimeout(() => setMoved([]), MOVED_MS); return () => clearTimeout(timer); }, [moved]);
  const marks: readonly Mark[] = React.useMemo(() => (chat.refer ? marksOf(draft, moved) : copied.map((ref, i) => ({ n: i + 1, ref }))), [draft, moved, copied]);
  marksNow.current = marks;
  const place = React.useMemo(() => (flash?.lone && flash.ref.kind === 'region' ? { time: flash.ref.time, box: flash.ref.box } : null), [flash]);
  const unrefer = React.useCallback((ref: StudioRef) => {
    if (chat.refer) chat.unrefer?.(filmReference(ref, stage, plugin));
    else setCopied((list) => list.filter((r) => r !== ref));
  }, [stage, plugin]);
  const now = () => player.current!.time();
  /* a moment: the one shown (M), or the one double-clicked on the bar */
  const pointMoment = React.useCallback((at?: number) => {
    pause();
    asWritten();
    if (at != null) { seek(at); learn('moment'); }
    setPut({ x: 0, y: 0, ...stage });
    refer(momentRef(projectId, (at ?? player.current!.time()) * 1000));
  }, [pause, seek, learn, refer, projectId, stage]); // eslint-disable-line react-hooks/exhaustive-deps
  /* a box drawn on the picture; or one there moved or drawn out (`was`): of the same moment */
  const pointBox = (box: StageBox, was?: StudioRef) => {
    pause();
    asWritten();
    learn('box');
    const t = was?.kind === 'region' ? was.time : now();
    /* a box over the lower part of the picture takes in the caption shown then */
    const lines = box.y + box.h > stage.h * 0.65 ? cues.filter((c) => t >= c.start && t < c.end).map((c) => c.text) : [];
    const ref = regionRef(projectId, t * 1000, box, { clipIds: blocks.picture.filter((b) => t >= b.at && t < b.end).map((b) => b.clip.id), texts: lines }, stage);
    if (was && sameRef(was, ref)) return;
    setPut(box);
    if (chat.refer) setMoved((list) => [...list, { ref, instead: was ?? null }]);
    refer(ref, was);
  };
  const pointRange = (start: number, end: number) => {
    if (end - start < 0.1) return;
    asWritten();
    learn('range');
    refer({ kind: 'range', start, end, clipIds: [...blocks.picture, ...blocks.sound].filter((x) => x.end > start && x.at < end).map((x) => x.clip.id) });
  };
  /* a mark's number pressed: its place, and its pill rung in the chat too */
  const goTo = (mark: Mark) => {
    const t = timeOf(mark.ref);
    if (t == null) return;
    pause();
    seek(t);
    found(mark.ref);
    chat.hover?.(filmReference(mark.ref, stage, plugin));
    setTimeout(() => chat.hover?.(null), FLASH_MS);
  };
  const onView = React.useCallback((view: View) => { setShownView(view); if (duration && view.span < duration - 1e-3) learn('closer'); }, [duration, learn]);
  const onAlong = React.useCallback(() => learn('along'), [learn]);
  const onBar = React.useCallback(() => learn('bar'), [learn]);
  const closer = duration > 0 && shownView.span > 0 && shownView.span < duration - 1e-3;
  const decimals = closer ? (shownView.span <= 4 ? 2 : 1) : 0;

  /* ── the pictures along the strip: each clip's own ── */
  const fileUrl = React.useCallback((path: string) => `${folder}${path.split('/').map(encodeURIComponent).join('/')}?v=${live.version(path)}`, [folder, live.version]);
  /* a file of the Library's, lent to be tried: its picture is the Library's own */
  const lent = React.useCallback((path: string, ms: number, width: number) => (!path.startsWith(LENT) ? undefined
    : tried?.of === 'file' ? savedSources.frame?.({ path: tried.path, name: tried.name, dir: '', size: 0, mtimeMs: 0, kind: 'video' }, ms, width) ?? null : null), [tried]);
  const { version, pages, pageFailures } = live;
  const pictures = React.useMemo((): StripSource => ({
    projectId, stage, picture: seenBlocks.picture, version, pages, failed: (path) => pageFailures.has(path), fileUrl, lent,
  }), [projectId, stage.w, stage.h, seenBlocks, version, pages, pageFailures, fileUrl, lent]); // eslint-disable-line react-hooks/exhaustive-deps
  /* one picture of the film at a moment, quick to be had: its lowest clip's own (the cover design's strip, the Library's cards) */
  const stillAt = React.useCallback((ms: number, width: number, stepMs = 1000): string | null => {
    const shot = stripShotsAt(blocks.picture, ms / 1000, stepMs / 1000, stage)[0];
    if (!shot) return null;
    if (shot.kind === 'still') return fileUrl(shot.path);
    return `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(shot.path)}&ms=${shot.ms}&w=${width}&v=${version(shot.path)}${shot.kind === 'page' ? `.${pages}` : ''}${shot.token ? `.${shot.token}&clip=${encodeURIComponent(shot.clip)}` : ''}`;
  }, [blocks, stage.w, stage.h, projectId, version, pages, fileUrl]); // eslint-disable-line react-hooks/exhaustive-deps
  stills.current = stillAt;

  /* ── its cover: the tile at the head of the strip opens Cut's design, which is lent the player here ── */
  const lifted = React.useRef<HTMLDivElement>(null);
  const cover = useFilmCover({
    projectId, stage: film?.stage, preview, lifted, veiled: () => lifted.current?.closest('[data-screening-picture]'),
    skim: (ms) => { if (ms == null) preview.current?.seek(within(player.current!.time())); else { pause(); preview.current?.scrub(within(ms / 1000)); } },
    within, head: () => player.current!.time(), pause,
    say: { show: (message) => toast(message), showError: (message) => toast(message, { error: true }) },
  });
  const coverTile = React.useMemo(() => ({
    ...cover.tile,
    warm: () => { cover.tile.warm?.(); void loadDesign().catch(() => {}); },
    open: () => {
      here.trying.letGo();
      /* the design got first: without it (it could not be loaded) the room stays as it is, and it is said */
      void loadDesign().then(cover.tile.open, (error: unknown) => toast(error instanceof Error ? error.message : String(error), { error: true }));
    },
  }), [cover.tile, here.trying]);
  const shots = here.hand.shots;
  const coverShots = React.useMemo(() => shots.map((shot) => Math.round(shot.from)), [shots]);

  /* how the room is used and its keys, in the editor's help (the "?" on the top bar, the ? key) */
  React.useEffect(() => {
    if (!front) return undefined;
    const steps = (['watch', 'time', 'picture', 'say'] as const).map((art) => ({ art, title: w(`${art}Title`), text: w(`${art}Text`, { mod: MOD }) }));
    const groups = [
      { title: w('gWatch'), items: [
        { keys: ['Space', 'K'], label: w('kPlay') }, { keys: ['←', '→'], label: w('kStep') }, { keys: ['⇧', '←', '→'], label: w('kFrame') },
        { keys: [w('wheel')], label: w('kAlong') }, { keys: [MOD, w('wheel')], label: w('kCloser') }, { keys: ['+', '−'], label: w('kZoom') }, { keys: ['0'], label: w('kWhole') }, { keys: ['S'], label: w('kSpeed') }, { keys: ['F'], label: w('kFull') },
      ] },
      { title: w('gPoint'), items: [{ keys: ['M'], label: w('kMoment') }, { keys: ['Esc'], label: w('kCancel') }] },
    ];
    const mine = {};
    helping = mine;
    help.set(plugin, (into) => {
      const root = createRoot(into, { identifierPrefix: 'screening-help-' });
      root.render(<SheetBody steps={steps} keysTitle={w('keysTitle')} groups={groups} />);
      return () => queueMicrotask(() => root.unmount());
    });
    return () => { if (helping === mine) { helping = null; help.set(plugin, null); } };
  }, [w, plugin, front]);

  /* ── keys, while the screening room is shown ── */
  const { canUndo, canRedo, undo, redo } = live;
  /* one the room uses is taken from the page: true */
  const pressRef = React.useRef<(e: KeyboardEvent) => boolean>(() => false);
  pressRef.current = (e) => {
    if (!shown || !projectTakesKey(e, room.current)) return false;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'z') {
      if (!(e.shiftKey ? canRedo : canUndo)) return false;
      if (e.shiftKey) redo(); else undo();
      return true;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (key === ' ' || key === 'k') {
      if (!e.repeat) toggle();
      return true;
    }
    if (full) {
      /* a player's keys, and none that point at the film or bring its strip closer: there is none to be seen */
      switch (key) {
        case 'ArrowLeft': case 'ArrowRight': seek(now() + (key === 'ArrowLeft' ? -1 : 1) * STEP_S); return true;
        case 'm': toggleMute(); return true;
        case 's': cycleSpeed(); return true;
        case 'f': toggleFull(); return true;
        default: return false;
      }
    }
    switch (key) {
      case 'ArrowLeft': case 'ArrowRight': pause(); seek(now() + (key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? frameS : STEP_S)); return true;
      case 'm': pointMoment(); return true;
      case 's': cycleSpeed(); return true;
      case 'f': toggleFull(); return true;
      case '=': case '+': scrubber.current?.zoomIn(); return true;
      case '-': scrubber.current?.zoomOut(); return true;
      case '0': scrubber.current?.whole(); return true;
      default: return false;
    }
  };
  /* a key pressed while the picture has the keyboard is told by the player: the page never hears it */
  const onPictureKey = React.useCallback((e: KeyboardEvent) => { if (pressRef.current(e)) e.preventDefault(); }, []);
  /* a file looked at has the keys for itself */
  const covering = cover.open || exporting.open || Boolean(bare);
  React.useEffect(() => {
    if (!shown || covering) return undefined;
    const press = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (isTextField(el) || el?.closest('input, [role="dialog"], [role="menu"]')) return;
      if (!(e.metaKey || e.ctrlKey) && el?.closest('[data-studio-host-panel]')) return;
      if (pressRef.current(e)) { e.preventDefault(); e.stopPropagation(); }
    };
    /* the Library beside the film hears its own first (the arrows, what was just put in taken back): the rest comes on to here */
    const own = (e: KeyboardEvent) => Boolean((e.target as Element | null)?.closest?.('[data-film-library]'));
    const first = (e: KeyboardEvent) => { if (!own(e)) press(e); };
    const after = (e: KeyboardEvent) => { if (own(e)) press(e); };
    window.addEventListener('keydown', first, true);
    window.addEventListener('keydown', after);
    return () => { window.removeEventListener('keydown', first, true); window.removeEventListener('keydown', after); };
  }, [shown, covering]);

  const { problemSaid, working, preparing } = live;
  /* film.html cannot be read: the picture there was stays, and that it is from before is said over it */
  const unread = problemSaid && !info;
  const preparingAt = React.useMemo(() => (preparing ? (t: number) => {
    for (const b of blocks.picture) {
      if (t < b.at || t >= b.end) continue;
      const copy = preparing(b.clip.src);
      if (copy) return copy.state === 'failed' ? w('footageFailed') : copy.state === 'making' ? w('footageMaking', { n: Math.round((copy.ratio ?? 0) * 100) }) : w('footageWaiting');
    }
    return null;
  } : null), [preparing, blocks, w]);

  /* drawn into its block, which Studio lays out among the page's panels (the chat, the library) as its arrangement has it */
  const provided = front ? <Provide plugin={plugin} workbench={workbench} /> : null;
  if (!state || !folder) return <>{provided}{createPortal(<div className="h-full bg-[var(--bg-viewer)]" />, block.slot)}</>;
  return <>{provided}{createPortal(
    /* full screen: the picture edge to edge on black whatever the app's theme, a press anywhere plays or pauses it, two
       go back, and the bar comes and goes over it */
    <div ref={room} data-screening="" inert={cover.open} data-theme={full ? 'dark' : undefined}
      onClick={full ? toggle : undefined} onDoubleClick={full ? toggleFull : undefined}
      className={`relative flex h-full min-h-0 w-full flex-col text-[var(--text)] ${full ? 'bg-black' : 'gap-2 bg-[var(--bg-viewer)] px-6 pb-2 pt-4'}`}>
      <Stage stage={stage} folder={folder} preview={preview} time={() => player.current?.time() ?? 0} onInfo={onInfo} onKey={onPictureKey}
        picture={{ ...live.picture, alsoAt: cover.serve }} lifted={lifted} live={cover.live} veil={cover.veil}
        note={problemSaid && info ? w('notReadKept') : null} preparing={preparingAt}
        marks={marks} clock={time} playing={playing} hint={used.box ? null : w('teachBox')}
        unread={unread ? w('notRead') : null} nothing={empty ? w('nothing') : null} making={empty && working ? w('making') : null} removeLabel={w('remove')}
        idle={idle} paused={paused ? { says: w('previewPaused'), resume: w('resumePreview'), onResume: resume } : null}
        tried={here} put={put} place={place} watching={full} onToggle={toggle} onDragStart={pause} onBox={pointBox} onGo={goTo} onMoved={(m, box) => pointBox(box, m.ref)} onRemove={(m) => unrefer(m.ref)} stateOf={stateOf} onHoverMark={hoverMark} />
      {/* under the picture, as wide as the room whatever the film's shape: the marks and the progress bar, then the
          player's row of controls; with nothing to play, what plays it greyed and out of use (how Screening is used is
          not: it needs no film). Out of sight in full screen, the strip as it was when back */}
        <div className="flex w-full shrink-0 flex-col" style={full ? { display: 'none' } : undefined}>
          <Idle idle={idle}><div className="flex items-end gap-1.5">
          <div className="shrink-0" style={{ marginBottom: VIEW_BAR_H }}><CoverTile tile={coverTile} size={STRIP_H} /></div>
          <div className="min-w-0 flex-1"><Scrubber ref={scrubber} duration={duration} clock={time} playing={playing} aspect={stage.w / stage.h} pictures={pictures} marks={marks}
            place={placed ? { where: placed, went: true } : held?.where ? { where: held.where, went: false } : where ? { where, went: false } : null} carry={onStrip}
            words={{
              go: w('go'), remove: w('remove'),
              laneHints: [...(used.moment ? [] : [w('hintMoment')]), ...(used.range ? [] : [w('hintRange')])],
              barHints: closer ? (used.along ? [] : [w('hintAlong')]) : used.closer ? [] : [w('hintZoom', { mod: MOD })],
              viewHints: used.bar ? [] : [w('hintBar')], closer: w('hintZoom', { mod: MOD }),
            }}
            onSeek={(t) => { pause(); seek(t); }} onMoment={pointMoment}
            onRange={pointRange} onGo={goTo} onRemove={unrefer} stateOf={stateOf} onHoverMark={hoverMark} onView={onView} onAlong={onAlong} onBar={onBar} /></div></div></Idle>
          <div data-screening-controls="" className="-mx-1.5 flex h-10 items-center gap-0.5 text-[var(--editor-control)] [--player-control:var(--editor-control)]">
            <Idle idle={idle}>
              <Tooltip label={playing ? w('pause') : w('play')} shortcut="Space">
                <Btn label={playing ? w('pause') : w('play')} onClick={toggle}><Icon d={playing ? PATH_PAUSE : PATH_PLAY} /></Btn>
              </Tooltip>
              <VolumeControl volume={sound.volume} muted={sound.muted} titles={{ mute: w('mute'), unmute: w('unmute') }}
                onVolumeChange={setVolume} onToggleMute={toggleMute} />
              <TimeNow source={time} decimals={decimals} duration={duration} />
            </Idle>
            <span className="flex-1" />
            {/* there with nothing to play too: from an empty timeline one goes back by it */}
            <TimelineMenu timelines={timelines} w={w} onShow={(id) => { if (id !== projectId) { pause(); void showProjectHere(id); } }} />
            <Idle idle={idle}>
              <SpeedMenu rate={speed} label={w('speed')} normal={w('speedNormal')} onRate={rate} />
              <FullscreenButton label={w('kFull')} shortcut="F" size={24} onClick={toggleFull} />
            </Idle>
          </div>
        </div>
      {bare ? <FileLook file={bare} onClose={backToFilm} w={w} volume={sound.volume} muted={sound.muted} onVolume={setVolume} onToggleMute={toggleMute} /> : null}
      {full ? <FullBar source={time} duration={duration} playing={playing} volume={sound.volume} muted={sound.muted} rate={speed} hostRef={room}
        onToggle={toggle} onPause={pause} onPlay={play} onSeek={seek} onVolume={setVolume} onToggleMute={toggleMute} onRate={rate} onExit={toggleFull} /> : null}
    </div>
  , block.slot)}
    {cover.open ? (
      <React.Suspense fallback={null}>
        <CoverDesigner projectId={projectId} filmTitle={live.title} onClose={cover.close}
          film={{ ms: duration * 1000, atMs: 0, stage, frameAt: stillAt, shots: coverShots, instant: null, player: cover.player }} />
      </React.Suspense>
    ) : null}
    {exporting.open && film && info ? (
      <React.Suspense fallback={null}>
        <FilmExport projectId={projectId} title={live.title} film={film} spans={info.spans} durationMs={Math.round(info.duration * 1000)} playheadMs={Math.round(now() * 1000)}
          vttOf={vttOf} footageFps={live.fps} revision={live.rev} savedRevision={live.savedRevision} refresh={live.refresh} pagesRevision={live.pages}
          covers={{ list: cover.list?.covers ?? [], main: cover.list?.main ?? null }} timelines={exporting.timelines} onClose={exporting.close} onQueued={exporting.queued} />
      </React.Suspense>
    ) : null}</>;
}

/** What plays the film: greyed and out of use while there is nothing to play. */
function Idle({ idle, children }: { idle: boolean; children: React.ReactNode }) {
  return (
    <div aria-disabled={idle || undefined} inert={idle} className={`contents ${idle ? '[&>*]:pointer-events-none [&>*]:select-none [&>*]:opacity-35' : ''}`}>
      {children}
    </div>
  );
}

/** Full screen's bar over the picture, at the film's time; let go of after a drag along it, a film that played plays on. */
function FullBar({ source, duration, onPause, onPlay, onSeek, ...bar }: {
  source: Clock; duration: number; onPause: () => void; onPlay: () => void; onSeek: (t: number) => void;
} & Omit<React.ComponentProps<typeof FilmFullscreenBar>, 'timeMs' | 'totalMs' | 'onScrubPreview' | 'onScrubCommit'>) {
  const t = useClock(source);
  const played = React.useRef<boolean | null>(null);
  return (
    <FilmFullscreenBar {...bar} timeMs={t * 1000} totalMs={duration * 1000}
      onScrubPreview={(ms) => { played.current ??= bar.playing; onPause(); onSeek(ms / 1000); }}
      onScrubCommit={(ms) => {
        const on = played.current ?? bar.playing;
        played.current = null;
        onPause();
        onSeek(ms / 1000);
        if (on && ms / 1000 < duration - 0.05) onPlay();
      }} />
  );
}

/** The time now and the film's length: 0:30 / 1:42. */
function TimeNow({ source, decimals, duration }: { source: Clock; decimals: number; duration: number }) {
  const t = useClock(source);
  return (
    <span className="ml-1.5 shrink-0 whitespace-nowrap text-[12.5px] tabular-nums">
      {timeLabel(t, decimals)} <span className="text-[var(--text-muted)]">/ {timeLabel(duration)}</span>
    </span>
  );
}

export default class ScreeningWorkbench extends HTMLElement {
  /* the film is the project's: another conversation shown, or a new one begun, changes nothing here (the shell tells an
     element that observes this, and makes any other again); what the message there points at the chat says (`draft`) */
  static observedAttributes = ['conversation'];
  #root: Root | null = null;

  connectedCallback(): void {
    const projectId = this.getAttribute('project-id');
    if (!projectId || this.#root) return;
    this.style.display = 'contents';
    /* ids made in this root are told apart from the shell's (React's useId counts from the start in each root) */
    this.#root = createRoot(this, { identifierPrefix: 'screening-' });
    /* its workbench's name: Studio's own for a plugin that came with it, the uid for one installed or the person's own */
    const plugin = this.getAttribute('plugin') || 'screening';
    this.#root.render(<StrictMode><Screening projectId={projectId} plugin={plugin} /></StrictMode>);
  }

  disconnectedCallback(): void {
    /* after the render that took the element out, and only if it was not put back meanwhile: an element moved keeps
       what it holds */
    queueMicrotask(() => {
      if (this.isConnected || !this.#root) return;
      const root = this.#root;
      this.#root = null;
      root.unmount();
    });
  }
}
