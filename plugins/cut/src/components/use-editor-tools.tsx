/**
 * The editor's audio and timeline tools, gathered for the project's page (ProjectView): markers (lib/markers), solo
 * (lib/solo), track heights (lib/track-heights), loudness normalization (lib/loudness), music lowered under voices
 * (lib/lower-under-voices), freeze frame
 * (lib/freeze-frame) and replacing a clip (lib/clip-replace). What the timeline draws and its menus offer come from
 * here; the edits go through the page's own edit, one write and one undo step each.
 */
import * as React from 'react';
import { AudioLines, AudioWaveform, GalleryHorizontal, HardDriveUpload, Replace, Rewind, Scissors, Snowflake, Speech } from 'lucide-react';

import { useKeyHint, useT } from 'openfilm/studio/react';
import { canReplace, familyOfClip, replaceClip, type ReplaceFamily, type ReplaceFile } from '../lib/clip-replace';
import { sceneFrames, sceneSplitOps } from '../lib/scene-cuts';
import { isBeat, musicBeats, withBeats } from '../lib/music-beats';
import { loadWave } from './BlockWaveform';
import { reselectable } from '../lib/clip-reselect';
import { freezeSourceMs, planFreeze } from '../lib/freeze-frame';
import { loudnessOf, loudParts, soundsAlike } from '../lib/clip-sound';
import { LOUDNESS_TARGETS, measuredSpan, normalizeVolume } from '../lib/loudness';
import { LOWER_BY, loweredKeys, onFilm, restLevel, speechSpans, type Span } from '../lib/lower-under-voices';
import { volumeKeysEdits, volumeKeysOf, volumeOf, type VolumeKeys } from '../lib/clip-volume';
import { canChangeVoice } from '../lib/voice-change';
import {
  addMarker, changeMarker, markerClip, mergeMarkers, nextMarker, parseMarkers, placeMarkers, removeMarker, type Marker,
  type PlacedMarker,
} from '../lib/markers';
import type { ClipEdit } from '../lib/film-clip-edits';
import { retimeMarkers } from '../lib/clip-retime';
import { historyMoved, projectEvents, type ActionId, type MediaListing } from 'openfilm/studio';
import { heardClips, placeSolo, toggleSolo } from '../lib/solo';
import { filmApi, linkedIds, parseFilmDocLoc, sourceMsAt, type EditModel, type Player, type TimelineBlock, type TimelineTrack } from '@openfilm/film/page';
import { type Clip, type Film, type Op, type ProjectSettings, type PropValue } from '@openfilm/film/page';
import { readTimelinePrefs, switchesOf } from '../lib/timeline-prefs';
import { ownTrackHeight, sizeOf, withTrackHeight, TRACK_SIZES, type TrackSize } from '../lib/track-heights';
import type { OutsideStep } from '@openfilm/film/page';
import type { ContextMenuEntry } from 'openfilm/studio/ui';
import type { MarkerLaneView } from './Timeline';
import { ClipMarkers, LaneMarkers, MarkerGlyph, type MarkerActions } from './TimelineMarkers';

type Toast = { show: (text: string) => void; showError: (text: string) => void };
const NO_SOLO: ReadonlySet<number> = new Set();

/** A file brought in to replace a clip: how long its length is waited for, and how long the file itself. */
const REPLACE_PROBE_MS = 8000;
const REPLACE_GIVE_UP_MS = 30_000;


/** Whether a clip on the timeline is heard: a sound, or a video with a sound of its own that is not turned off. */
const sounding = (b: TimelineBlock) => Boolean(b.clipId && b.loc && b.src) && (
  b.kind === 'voice' || b.kind === 'sfx' || b.kind === 'music' || (b.kind === 'video' && b.ownAudio && !b.silent)
) && b.volume !== 0;

/** What may speak over `music`: every other voice, and video with its own sound, that is heard while it plays. */
const voicesOver = (music: TimelineBlock, tracks: readonly TimelineTrack[]) => tracks.flatMap((tr) => (tr.muted ? [] : tr.blocks)).filter((b) => (
  b.id !== music.id && (b.kind === 'voice' || b.kind === 'video') && sounding(b) && !b.off && b.endMs > music.startMs && b.startMs < music.endMs
));

export function useEditorTools({
  waveUrl, fps,
  projectId, tracks, heights, film, settings, patchSettings, player, timeRef, seek, edit, record, editModel, selectedClipIds, listing, toast, pickFile, onChangeVoice, onReselect,
}: {
  fps: number;
  waveUrl: (src: string, stream?: number) => string;
  projectId: string;
  tracks: readonly TimelineTrack[];
  heights: ReadonlyMap<number, number>;
  film: Film | null;
  settings: ProjectSettings | null;
  patchSettings: (patch: Parameters<typeof filmApi.patchSettings>[1]) => void;
  player: React.MutableRefObject<Player>;
  /** where the playhead is, ms */
  timeRef: React.MutableRefObject<number>;
  seek: (ms: number) => void;
  edit: (ops: Op[], label: string) => Promise<string | null>;
  /** Keeps an edit of another file (the markers) as a step of the film's history, so ⌘Z undoes it in turn. */
  record: (label: string, outside: OutsideStep) => void;
  editModel: () => EditModel;
  selectedClipIds: readonly string[];
  /** the project's media and pages, with their lengths as probed */
  listing: MediaListing | null;
  toast: Toast;
  /**
   * A file from this computer, to replace a clip with: the person picks it, it is brought into the project, and its
   * path there comes back (null: cancelled). Missing: the replace menu has only the project's files.
   */
  pickFile?: (family: ReplaceFamily) => Promise<string | null>;
  /** A clip's sound spoken in another voice (lib/voice-change): its menu's Change voice opens the dialog for it. */
  onChangeVoice?: (block: TimelineBlock) => void;
  /** Another part of its file for a clip, in place (lib/clip-reselect): its menu's Reselect part opens ReselectDialog. */
  onReselect?: (block: TimelineBlock) => void;
}) {
  const t = useT();
  const keyHint = useKeyHint();
  /* what can take a clip's place: the media and the pages */
  const media = React.useMemo<readonly (ReplaceFile & { name: string })[]>(
    () => [...(listing?.files ?? []).filter((f) => f.kind !== 'other'), ...(listing?.pages ?? [])],
    [listing],
  );
  const tracksRef = React.useRef(tracks);
  tracksRef.current = tracks;
  const filmRef = React.useRef(film);
  filmRef.current = film;

  /* ── markers: read once per project and again when a version is restored, and taken as kept whenever any page
     writes them (another workbench, a plugin's page). A change is written as what it did (the list it was made from,
     and the list made), one at a time, in order, so markers written elsewhere meanwhile stay; each is a step of the
     history, whose ⌘Z undoes that change alone ── */
  const [markers, setMarkers] = React.useState<Marker[]>([]);
  const markersRef = React.useRef(markers);
  markersRef.current = markers;
  const writes = React.useRef<Promise<unknown>>(Promise.resolve());
  /* this project's writes not answered yet, and whether the markers were told meanwhile (read again once they are) */
  const unanswered = React.useRef<{ count: number; missed: boolean }>({ count: 0, missed: false });
  const readAgain = React.useRef(() => {});
  const showMarkers = React.useCallback((next: Marker[]) => { markersRef.current = next; setMarkers(next); }, []);
  React.useEffect(() => {
    let live = true;
    const waiting: { count: number; missed: boolean } = { count: 0, missed: false };
    unanswered.current = waiting;
    showMarkers([]);
    /* told while a write of ours is on its way, the list may be older or newer than it: read once it is answered */
    const take = (raw: unknown) => { if (!live) return; if (waiting.count) waiting.missed = true; else showMarkers(parseMarkers(raw)); };
    const load = () => { void filmApi.markers(projectId).then(take, () => {}); };
    readAgain.current = load;
    load();
    const stopHistory = projectEvents(projectId, (event) => { if (historyMoved(event)) load(); });
    const stopChanges = filmApi.markerChanges(projectId, take);
    return () => { live = false; stopHistory(); stopChanges(); };
  }, [projectId, showMarkers]);
  /** `base` made into `next`: shown at once on the markers as they are, written, then shown as the server kept them. */
  const writeMarkers = React.useCallback((next: Marker[], base: Marker[]): Promise<string | null> => {
    showMarkers(mergeMarkers(base, next, markersRef.current));
    const waiting = unanswered.current;
    waiting.count++;
    const answered = (kept: unknown, failed: boolean) => {
      waiting.count--;
      if (waiting !== unanswered.current) return;
      if (failed) waiting.missed = true;
      if (waiting.count) return;
      if (waiting.missed) { waiting.missed = false; readAgain.current(); } else showMarkers(parseMarkers(kept));
    };
    const done = writes.current.then(() => filmApi.putMarkers(projectId, next, base)).then(
      (kept) => { answered(kept, false); return null; },
      (e: Error) => { answered(null, true); return e.message; },
    );
    writes.current = done;
    return done;
  }, [projectId, showMarkers]);
  const saveMarkers = React.useCallback((next: Marker[]) => {
    const was = markersRef.current;
    void writeMarkers(next, was).then((err) => { if (err) toast.showError(err); });
    record('plugin.cut.history.stepMarker', { undo: () => writeMarkers(was, next), redo: () => writeMarkers(next, was) });
  }, [writeMarkers, record, toast]);
  /**
   * The film's markers when the whole film is sped up `factor` times (lib/clip-retime): a step to make with that edit,
   * its own undo with it, not written yet (its `redo` writes it). Null when no marker is on the film's time.
   */
  const retimeMarkersStep = React.useCallback((factor: number): OutsideStep | null => {
    const was = markersRef.current;
    if (!was.some((m) => !m.clip)) return null;
    const next = retimeMarkers(was, factor);
    return { undo: () => writeMarkers(was, next), redo: () => writeMarkers(next, was) };
  }, [writeMarkers]);
  const placed = React.useMemo(() => placeMarkers(markers, tracks), [markers, tracks]);
  const [naming, setNaming] = React.useState<string | null>(null);
  const onNamed = React.useCallback(() => setNaming(null), []);
  const placedRef = React.useRef(placed);
  placedRef.current = placed;
  const snapPointsMs = React.useMemo(() => placed.map((p) => p.ms), [placed]);

  /* `atMs`: where (the playhead when not said) */
  const addMarkerHere = React.useCallback((on?: TimelineBlock | null, at?: number) => {
    const atMs = at ?? timeRef.current;
    const clip = on === undefined ? markerClip(tracksRef.current, selectedClipIds, atMs) : on;
    const { list, added } = addMarker(markersRef.current, atMs, clip);
    /* one there already: M again names it */
    if (list.length === markersRef.current.length) { setNaming(added.id); return; }
    saveMarkers(list);
    if (added.clip && clip) toast.show(t('plugin.cut.editorTools.markerAddedOn').replace('{clip}', clip.title));
  }, [selectedClipIds, saveMarkers, timeRef, toast, t]);
  const goMarker = React.useCallback((dir: 1 | -1) => {
    const to = nextMarker(placedRef.current, timeRef.current, dir);
    if (to) seek(to.ms);
  }, [seek, timeRef]);
  const markerActions = React.useMemo<MarkerActions>(() => ({
    onChange: (id, change) => {
      const m = markersRef.current.find((x) => x.id === id);
      /* a clip marker moved is moved within its clip's file */
      if (m?.clip && change.t !== undefined) {
        const p = placedRef.current.find((x) => x.marker.id === id);
        if (p?.clip) {
          change = { ...change, t: sourceMsAt(p.clip, change.t * 1000 - p.clip.startMs) / 1000 };
        }
      }
      saveMarkers(changeMarker(markersRef.current, id, change));
    },
    onRemove: (id) => saveMarkers(removeMarker(markersRef.current, id)),
    naming,
    onNamed,
  }), [saveMarkers, naming, onNamed]);

  /** The editor's keys for markers (lib/keymap): true when it was one. */
  const onKey = React.useCallback((cmd: ActionId): boolean => {
    if (cmd === 'add-marker') { addMarkerHere(); return true; }
    if (cmd === 'next-marker' || cmd === 'prev-marker') { goMarker(cmd === 'next-marker' ? 1 : -1); return true; }
    return false;
  }, [addMarkerHere, goMarker]);

  /* ── solo: Studio's playback only ── */
  const [soloState, setSoloState] = React.useState<{ tracks: Film['tracks']; indexes: ReadonlySet<number> } | null>(null);
  React.useEffect(() => { setSoloState(null); }, [projectId]);
  const filmTracks = film?.tracks;
  const solo = React.useMemo(() => soloState && filmTracks ? placeSolo(soloState.tracks, filmTracks, soloState.indexes) : NO_SOLO, [soloState, filmTracks]);
  React.useEffect(() => {
    if (soloState && filmTracks && soloState.tracks !== filmTracks) {
      setSoloState((current) => current === soloState ? (solo.size ? { tracks: filmTracks, indexes: solo } : null) : current);
    }
  }, [soloState, filmTracks, solo]);
  const heard = React.useMemo(() => heardClips(film?.tracks ?? [], solo), [film, solo]);
  React.useEffect(() => { player.current.setHeard(heard); }, [player, heard]);
  const soloProp = React.useMemo(() => ({
    tracks: solo,
    onToggle: (docIndex: number, only: boolean) => {
      if (!filmTracks) return;
      const indexes = toggleSolo(solo, docIndex, only);
      setSoloState(indexes.size ? { tracks: filmTracks, indexes } : null);
    },
  }), [filmTracks, solo]);

  /* ── track heights: kept in the project's settings; while an edge is dragged, the height in hand ── */
  const [live, setLive] = React.useState<{ docIndex: number; height: number } | null>(null);
  React.useEffect(() => { setLive(null); }, [settings]);
  const shownTracks = React.useMemo(() => tracks.map((tr) => {
    const h = tr.docIndex == null ? undefined : live?.docIndex === tr.docIndex ? live.height : heights.get(tr.docIndex);
    return h == null ? tr : { ...tr, height: h };
  }), [tracks, heights, live]);
  const setHeights = React.useCallback((indexes: readonly number[], height: number | null) => {
    patchSettings({ trackHeights: withTrackHeight(settings?.trackHeights ?? [], filmRef.current?.tracks ?? [], indexes, height) });
  }, [settings, patchSettings]);
  const onResizeTrack = React.useCallback((track: TimelineTrack, height: number | null, done: boolean) => {
    if (track.docIndex == null) return;
    if (!done && height != null) { setLive({ docIndex: track.docIndex, height }); return; }
    /* back to its own height, or the one dragged to (the timeline's own one is not kept) */
    setHeights([track.docIndex], height == null || height === ownTrackHeight(track) ? null : height);
  }, [setHeights]);
  const headMenuExtra = React.useCallback((track: TimelineTrack): ContextMenuEntry[] => {
    const docIndex = track.docIndex;
    if (docIndex == null) return [];
    const now = heights.get(docIndex) ?? ownTrackHeight(track);
    const size = sizeOf(now, track.kind);
    const sizes = (Object.keys(TRACK_SIZES) as TrackSize[]);
    const all = filmRef.current?.tracks.map((_, i) => i) ?? [];
    const heightFor = (s: TrackSize, kind: 'visual' | 'audio') => (s === 'medium' ? null : TRACK_SIZES[s][kind]);
    return [
      {
        id: 'track-height',
        label: t('plugin.cut.editorTools.trackHeight'),
        submenu: sizes.map((s) => ({
          id: `height:${s}`, label: t(`plugin.cut.editorTools.size.${s}`), checked: size === s,
          onSelect: () => setHeights([docIndex], heightFor(s, track.kind)),
        })),
      },
      {
        id: 'tracks-height',
        label: t('plugin.cut.editorTools.allTracksHeight'),
        submenu: sizes.map((s) => ({
          id: `heights:${s}`, label: t(`plugin.cut.editorTools.size.${s}`),
          onSelect: () => {
            /* each track its kind's size of it; medium is the timeline's own, nothing to keep */
            if (s === 'medium') { patchSettings({ trackHeights: null }); return; }
            const rows = tracksRef.current;
            const kindOf = (i: number) => rows.find((r) => r.docIndex === i)?.kind ?? 'visual';
            let saved: NonNullable<ProjectSettings['trackHeights']> = [];
            for (const kind of ['visual', 'audio'] as const) {
              saved = withTrackHeight(saved, filmRef.current?.tracks ?? [], all.filter((i) => kindOf(i) === kind), TRACK_SIZES[s][kind]);
            }
            patchSettings({ trackHeights: saved });
          },
        })),
      },
    ];
  }, [heights, setHeights, patchSettings, t]);

  // An analysis can finish after the editor has closed or switched projects.
  const analysisScope = React.useRef(0);
  React.useEffect(() => () => { analysisScope.current++; }, [projectId]);

  const [detecting, setDetecting] = React.useState(false);
  const splitScenes = React.useCallback(async (video: TimelineBlock) => {
    const original = filmRef.current;
    if (!video.clipId || !video.src || !original) return;
    const scope = analysisScope.current;
    setDetecting(true);
    toast.show(t('plugin.cut.editorTools.scenesWorking'));
    try {
      const { from, to } = measuredSpan(video);
      const seconds = await filmApi.sceneCuts(projectId, video.src, from, to);
      if (scope !== analysisScope.current) return;
      // Do not commit an analysis of an older version over an edit made while it was running.
      const model = editModel();
      const ids = linkedIds(model, [video.clipId]);
      const clips = new Map(original.tracks.flatMap(tr => tr.clips.map(c => [c.id, c] as const)));
      const group = ids.flatMap(id => {
        const clip = clips.get(id);
        const block = tracksRef.current.flatMap(tr => tr.locked ? [] : tr.blocks).find(b => b.clipId === id);
        return clip && block?.anchor?.move && !block.cue ? [{ clip, block }] : [];
      });
      if (original !== filmRef.current || group.length !== ids.length) {
        toast.show(t('plugin.cut.editorTools.scenesChanged'));
        return;
      }
      const cuts = sceneFrames(video, seconds, fps);
      const ops = sceneSplitOps(model, group, cuts, fps);
      if (!ops.length) { toast.show(t('plugin.cut.editorTools.scenesNone')); return; }
      const error = await edit(ops, 'plugin.cut.history.stepSplit|' + video.clipId);
      if (error) toast.showError(error);
    } catch {
      if (scope === analysisScope.current) toast.showError(t('plugin.cut.editorTools.scenesFailed'));
    } finally {
      setDetecting(false);
    }
  }, [edit, editModel, fps, projectId, t, toast]);

  /* Reuse the clip waveform, including its audio stream. Keep marker edits scoped to this project and clip. */
  const [findingBeats, setFindingBeats] = React.useState(false);
  const findBeats = React.useCallback(async (block: TimelineBlock) => {
    const id = block.clipId;
    if (!id || !block.src) return;
    const scope = analysisScope.current;
    setFindingBeats(true);
    try {
      const wave = await loadWave(waveUrl(block.src, block.stream));
      if (scope !== analysisScope.current || !tracksRef.current.some(tr => !tr.locked && tr.blocks.some(b =>
        b.clipId === id && b.src === block.src && b.stream === block.stream && b.inMs === block.inMs &&
        b.speed === block.speed && b.curve === block.curve && b.endMs - b.startMs === block.endMs - block.startMs))) return;
      if (!wave) { toast.showError(t('plugin.cut.editorTools.beatsFailed')); return; }
      const { from, to } = measuredSpan(block);
      const hits = musicBeats(wave.peaks, wave.peakMs ?? wave.durationMs / wave.peaks.length, from * 1000, to * 1000);
      const was = markersRef.current;
      const next = withBeats(was, id, hits);
      if (!next) { toast.showError(t('plugin.cut.editorTools.beatsFull')); return; }
      if (next.length === was.length) { toast.show(t('plugin.cut.editorTools.beatsNone')); return; }
      saveMarkers(next);
    } finally {
      setFindingBeats(false);
    }
  }, [saveMarkers, t, toast, waveUrl]);

  /* ── loudness ── */
  const [measuring, setMeasuring] = React.useState(false);
  const normalize = React.useCallback(async (blocks: readonly TimelineBlock[], target: number) => {
    const heardBlocks = blocks.filter(sounding);
    if (!heardBlocks.length) { toast.show(t('plugin.cut.editorTools.normalizeNone')); return; }
    if (heardBlocks.some((b) => tracksRef.current.some((tr) => tr.locked && tr.blocks.some((x) => x.id === b.id)))) { toast.show(t('plugin.cut.timeline.trackLocked')); return; }
    setMeasuring(true);
    toast.show(t('plugin.cut.editorTools.normalizing'));
    try {
      const clipOf = (b: TimelineBlock) => filmRef.current?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === b.clipId);
      /* as each is heard, what is done to its sound with it; the pieces of one shot together */
      const measured = (await Promise.all(loudParts(heardBlocks, (a, b) => soundsAlike(clipOf(a), clipOf(b))).map(async ({ whole, pieces }) => {
        const said = (lufs: number | null, error: string | null) => pieces.map((b) => ({ b, lufs, error }));
        try { return said(await loudnessOf(filmApi, projectId, whole, clipOf(whole)).ask(), null); }
        catch (e) { return said(null, (e as Error).message); }
      }))).flat();
      const edits: ClipEdit[] = [];
      const notes: string[] = [];
      for (const { b, lufs, error } of measured) {
        if (error) { notes.push(t('plugin.cut.editorTools.normalizeFail').replace('{clip}', b.title).replace('{reason}', error)); continue; }
        const plan = normalizeVolume(lufs, target);
        if ('silent' in plan) { notes.push(t('plugin.cut.editorTools.normalizeSilent').replace('{clip}', b.title)); continue; }
        edits.push({ loc: b.loc!, prop: 'volume', value: plan.volume === 1 ? null : plan.volume });
        if (!plan.reached) notes.push(t('plugin.cut.editorTools.normalizeShort').replace('{clip}', b.title).replace('{target}', String(target)).replace('{lufs}', String(plan.lufs)));
        else if (heardBlocks.length === 1) notes.push(t('plugin.cut.editorTools.normalizedOne').replace('{clip}', b.title).replace('{from}', String(lufs)).replace('{target}', String(target)).replace('{pct}', String(Math.round(plan.volume * 100))));
      }
      if (edits.length) {
        const ops: Op[] = [{ op: 'props', edits: edits.map((e) => ({ clip: heardBlocks.find((b) => b.loc === e.loc)!.clipId!, prop: 'volume', value: e.value as number | null })) }];
        const failed = await edit(ops, `history.stepNormalized|${target}`);
        if (failed) { toast.showError(failed); return; }
      }
      const done = edits.length > 1 ? [t('plugin.cut.editorTools.normalized').replace('{n}', String(edits.length)).replace('{target}', String(target))] : [];
      if (done.length || notes.length) toast.show([...done, ...notes].join(' · '));
    } finally {
      setMeasuring(false);
    }
  }, [projectId, edit, toast, t]);

  /* ── music lowered under voices: volume points on its clip, where the waveforms over it are heard speaking ── */
  const [lowering, setLowering] = React.useState(false);
  const keysOf = React.useCallback((id: string | undefined) => (
    volumeKeysOf(filmRef.current?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id) as Parameters<typeof volumeKeysOf>[0])
  ), []);
  const writeKeys = React.useCallback(async (music: TimelineBlock, had: VolumeKeys | null, keys: VolumeKeys | null, heard?: number) => {
    const edits = volumeKeysEdits(music, had, keys, heard).map((e) => ({ clip: music.clipId!, prop: e.prop, value: e.value }));
    const failed = await edit([{ op: 'props', edits } as Op], `plugin.cut.history.${keys ? 'stepLowered' : 'stepLoweredOff'}|${music.clipId}`);
    if (failed) toast.showError(failed);
    return !failed;
  }, [edit, toast]);
  const lower = React.useCallback(async (music: TimelineBlock, db: number) => {
    const scope = analysisScope.current;
    const original = filmRef.current;
    const over = voicesOver(music, tracksRef.current);
    setLowering(true);
    try {
      const waves = await Promise.all(over.map((b) => loadWave(waveUrl(b.src!, b.stream))));
      if (scope !== analysisScope.current) return;
      if (original !== filmRef.current) { toast.show(t('plugin.cut.editorTools.lowerChanged')); return; }
      if (waves.includes(null)) { toast.showError(t('plugin.cut.editorTools.beatsFailed')); return; }
      const speech = over.flatMap((b, i): Span[] => {
        const wave = waves[i]!;
        const { from, to } = measuredSpan(b);
        return onFilm(b, speechSpans(wave.peaks, wave.peakMs ?? wave.durationMs / wave.peaks.length, from * 1000, to * 1000));
      });
      const had = keysOf(music.clipId);
      const plan = loweredKeys(music, speech, db, restLevel(had));
      if (!plan) { toast.show(t('plugin.cut.editorTools.lowerSilent')); return; }
      if (await writeKeys(music, had, plan.keys)) {
        toast.show(t(had ? 'plugin.cut.editorTools.lowerDoneAgain' : 'plugin.cut.editorTools.lowerDone').replace('{n}', String(plan.places)));
      }
    } finally {
      setLowering(false);
    }
  }, [keysOf, t, toast, waveUrl, writeKeys]);

  /* ── freeze frame ── */
  const freeze = React.useCallback(async (block: TimelineBlock) => {
    const at = timeRef.current;
    const srcMs = freezeSourceMs(block, at);
    const ti = filmRef.current?.tracks.findIndex((tr) => tr.clips.some((c) => c.id === block.clipId)) ?? -1;
    const clip = ti >= 0 ? filmRef.current!.tracks[ti]!.clips.find((c) => c.id === block.clipId) : undefined;
    if (srcMs == null || !clip || !block.src) { toast.show(t('plugin.cut.editorTools.freezeOutside')); return; }
    if (filmRef.current!.tracks[ti]!.locked) { toast.show(t('plugin.cut.timeline.trackLocked')); return; }
    let still: string;
    try { still = await filmApi.freezeFrame(projectId, block.src, srcMs); }
    catch (e) { toast.showError(t('plugin.cut.editorTools.freezeFail').replace('{reason}', (e as Error).message)); return; }
    /* the still goes in between at the playhead: what follows on that track moves on (with linkage, what
       rides on the main track along) */
    const ops = planFreeze(editModel(), { clip, track: ti, atMs: at, still, mode: 'insert', ...switchesOf(readTimelinePrefs()) });
    if (!ops) { toast.show(t('plugin.cut.timeline.trackLocked')); return; }
    const failed = await edit(ops, `history.stepFroze|${clip.id}`);
    if (failed) toast.showError(failed);
  }, [projectId, edit, editModel, timeRef, toast, t]);

  /* ── reverse: a video plays from its end back to its start, the inspector's Timing switch from the clip's menu ── */
  const reverse = React.useCallback(async (block: TimelineBlock) => {
    if (!block.clipId) return;
    if (tracksRef.current.some((tr) => tr.locked && tr.blocks.some((x) => x.id === block.id))) { toast.show(t('plugin.cut.timeline.trackLocked')); return; }
    const next = block.reverse !== true;
    const failed = await edit([{ op: 'props', edits: [{ clip: block.clipId, prop: 'reverse', value: next ? true : null }] }],
      `plugin.cut.history.${next ? 'stepReverse' : 'stepForward'}|${block.clipId}`);
    if (failed) toast.showError(failed);
  }, [edit, toast, t]);

  /* ── replace ── */
  /* `pieces`: a clip, or the pieces of one shot in order (lib/whole-shot), which go on playing the new file one after another */
  const replace = React.useCallback(async (pieces: readonly TimelineBlock[], file: ReplaceFile) => {
    const all = filmRef.current?.tracks.flatMap((tr) => tr.clips) ?? [];
    if (tracksRef.current.some((tr) => tr.locked && tr.blocks.some((x) => pieces.some((b) => b.id === x.id)))) { toast.show(t('plugin.cut.timeline.trackLocked')); return; }
    const edits: { clip: string; prop: string; value: PropValue }[] = [];
    let fromMs = 0, shortMs = 0;
    /* backwards, the last piece plays the start of the file */
    for (const block of pieces[0]?.reverse ? [...pieces].reverse() : pieces) {
      const clip: Clip | undefined = all.find((c) => c.id === block.clipId);
      if (!clip) return;
      const plan = replaceClip(clip, block.endMs - block.startMs, file, fromMs);
      if ('error' in plan) {
        if (plan.error !== 'same') toast.show(t(plan.error === 'kind' ? 'plugin.cut.editorTools.replaceKind' : 'plugin.cut.editorTools.replaceTooShort'));
        return;
      }
      edits.push(...plan.edits.map((e) => ({ clip: clip.id, ...e })));
      shortMs += plan.shortMs;
      fromMs += (block.endMs - block.startMs) * (block.speed ?? 1);
    }
    if (!edits.length) return;
    const failed = await edit([{ op: 'props', edits }], `history.stepReplaced|${pieces[0]!.clipId}`);
    if (failed) { toast.showError(failed); return; }
    if (shortMs > 0) toast.show(t('plugin.cut.editorTools.replaceShort').replace('{s}', (shortMs / 1000).toFixed(2)));
  }, [edit, toast, t]);
  const onReplaceDrop = React.useCallback(async (block: TimelineBlock, file: ReplaceFile) => {
    await replace([block], file);
    return null;
  }, [replace]);

  /* a file from this computer: brought in first, then put in the clip's place once the listing has it with its length
     (probed after it lands); a file whose length never comes is used as it is after a while */
  const pendingReplace = React.useRef<{ pieces: readonly TimelineBlock[]; path: string; since: number } | null>(null);
  const [replaceWait, setReplaceWait] = React.useState(0);
  const tryPendingReplace = React.useCallback(() => {
    const wait = pendingReplace.current;
    if (!wait) return;
    const file = media.find((f) => f.path === wait.path);
    const late = Date.now() - wait.since > REPLACE_PROBE_MS;
    if (!file) {
      if (Date.now() - wait.since > REPLACE_GIVE_UP_MS) { pendingReplace.current = null; toast.showError(t('plugin.cut.assets.uploadFailed')); }
      return;
    }
    const timed = file.kind === 'video' || file.kind === 'audio';
    if (timed && !(file.durationMs && file.durationMs > 0) && !late) return;
    pendingReplace.current = null;
    void replace(wait.pieces, file);
  }, [media, replace, toast, t]);
  React.useEffect(() => { tryPendingReplace(); }, [tryPendingReplace, replaceWait]);
  React.useEffect(() => {
    if (!replaceWait) return undefined;
    const timer = window.setInterval(() => { if (pendingReplace.current) tryPendingReplace(); else window.clearInterval(timer); }, 500);
    return () => window.clearInterval(timer);
  }, [replaceWait, tryPendingReplace]);
  const replaceFromComputer = React.useCallback(async (pieces: readonly TimelineBlock[]) => {
    const clip: Clip | undefined = filmRef.current?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === pieces[0]?.clipId);
    if (!clip || !pickFile) return;
    let path: string | null;
    try { path = await pickFile(familyOfClip(clip)); } catch (e) { toast.showError(e instanceof Error && e.message ? e.message : t('plugin.cut.assets.uploadFailed')); return; }
    if (!path) return;
    pendingReplace.current = { pieces, path, since: Date.now() };
    setReplaceWait((n) => n + 1);
  }, [pickFile, toast, t]);

  /** What can take a clip's place: the project's files that fit, then one from this computer. */
  const replaceEntries = React.useCallback((pieces: readonly TimelineBlock[]): ContextMenuEntry[] => {
    const id = pieces[0]?.clipId;
    const clip = id ? filmRef.current?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id) : undefined;
    if (!clip) return [];
    const fits = media.filter((f) => canReplace(clip, f));
    return [
      ...fits.slice(0, 20).map((f) => ({ id: `replace:${f.path}`, label: f.name, onSelect: () => { void replace(pieces, f); } })),
      ...(pickFile ? [
        ...(fits.length ? [{ id: 'replace-sep', separator: true as const }] : []),
        { id: 'replace-computer', label: t('plugin.cut.editorTools.replaceFromComputer'), icon: <HardDriveUpload size={14} />, onSelect: () => { void replaceFromComputer(pieces); } },
      ] : []),
    ];
  }, [media, replace, replaceFromComputer, pickFile, t]);

  /** What the tools add to a clip's menu (`clicked`: the clip right-clicked, of those picked). */
  const menuExtra = React.useCallback((blocks: readonly TimelineBlock[], clicked?: TimelineBlock): ContextMenuEntry[] => {
    const out: ContextMenuEntry[] = [];
    const one = blocks.length === 1 ? blocks[0]! : null;
    /* a video and its sound taken off it are picked together: Reselect part is the clicked one's, its sound slipping along */
    const linkedTo = clicked?.clipId ? linkedIds(editModel(), [clicked.clipId]) : [];
    const lead = one ?? (clicked && blocks.every((b) => b.clipId && linkedTo.includes(b.clipId)) ? clicked : null);
    const atMs = timeRef.current;
    const anySound = blocks.some(sounding);
    out.push({
      id: 'normalize',
      label: t('plugin.cut.editorTools.normalize'),
      icon: <AudioLines size={14} />,
      disabled: !anySound || measuring,
      hint: t('plugin.cut.editorTools.normalizeNone'),
      submenu: LOUDNESS_TARGETS.map((target) => ({
        id: `normalize:${target.id}`,
        label: t(`plugin.cut.editorTools.target.${target.id}`).replace('{lufs}', String(target.lufs)),
        onSelect: () => { void normalize(blocks, target.lufs); },
      })),
    });
    /* one clip's sound in another voice: a sound clip's, or a video's own */
    if (onChangeVoice && one && (one.kind === 'voice' || one.kind === 'sfx' || one.kind === 'music' || (one.kind === 'video' && one.ownAudio))) {
      out.push({ id: 'change-voice', label: t('plugin.cut.voiceChange.menu'), icon: <Speech size={14} />, disabled: !canChangeVoice(one),
        hint: t('plugin.cut.voiceChange.menuHint'), onSelect: () => onChangeVoice(one) });
    }
    if (lead?.kind === 'video' && lead.src && lead.clipId && lead.anchor?.move && !lead.anchor.still &&
      parseFilmDocLoc(lead.loc ?? '') != null && !/\.(png|jpe?g|gif|webp|avif|svg)$/i.test(lead.src)) {
      const locked = tracksRef.current.some(tr => tr.locked && tr.blocks.some(b => b.clipId && linkedTo.includes(b.clipId)));
      out.push({
        id: 'split-scenes', icon: <Scissors size={14} />, disabled: detecting || locked,
        label: t(detecting ? 'plugin.cut.editorTools.scenesWorking' : 'plugin.cut.editorTools.scenesSplit'),
        hint: locked ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.editorTools.scenesHint'),
        onSelect: () => { void splitScenes(lead); },
      });
    }
    if (one?.kind === 'video' && one.clipId && one.src && !/\.(png|jpe?g|gif|webp|avif|svg)$/i.test(one.src)) {
      const inside = freezeSourceMs(one, atMs) != null;
      out.push({ id: 'freeze', label: t('plugin.cut.editorTools.freeze'), icon: <Snowflake size={14} />, disabled: !inside, hint: t('plugin.cut.editorTools.freezeOutside'), onSelect: () => { void freeze(one); } });
      /* beside freeze frame, ticked while it plays backwards (as the inspector's switch: not a held picture, not a clip
         inside another) */
      if (!one.anchor?.still && parseFilmDocLoc(one.loc ?? '') != null) {
        const locked = tracksRef.current.some((tr) => tr.locked && tr.blocks.some((x) => x.id === one.id));
        out.push({ id: 'reverse', label: t('plugin.cut.inspector.reverse'), icon: <Rewind size={14} />, checked: one.reverse === true,
          disabled: locked, hint: t('plugin.cut.timeline.trackLocked'), onSelect: () => { void reverse(one); } });
      }
    }
    if (one?.clipId && one.src && one.loc && ['music', 'voice', 'sfx'].includes(one.kind)) {
      const id = one.clipId;
      const hasBeats = markers.some(m => isBeat(m, id));
      const locked = tracksRef.current.some(tr => tr.locked && tr.blocks.some(b => b.id === one.id));
      out.push({
        id: 'clip-beats', label: t(hasBeats ? 'plugin.cut.editorTools.beatsClear' : 'plugin.cut.editorTools.beatsFind'),
        icon: <AudioLines size={14} />, disabled: findingBeats || locked,
        onSelect: () => {
          if (hasBeats) saveMarkers(markersRef.current.filter(m => !isBeat(m, id)));
          else void findBeats(one);
        },
      });
    }
    if (one?.clipId && parseFilmDocLoc(one.loc ?? '') != null && ['music', 'sfx', 'voice'].includes(one.kind) && sounding(one)) {
      const locked = tracksRef.current.some((tr) => tr.locked && tr.blocks.some((b) => b.id === one.id));
      const had = keysOf(one.clipId);
      const alone = !had && !voicesOver(one, tracksRef.current).length;
      out.push({
        id: 'lower', label: t('plugin.cut.editorTools.lower'), icon: <AudioWaveform size={14} />,
        disabled: lowering || locked || alone, hint: t(locked ? 'plugin.cut.timeline.trackLocked' : 'plugin.cut.editorTools.lowerNone'),
        submenu: [
          ...LOWER_BY.map(({ id, db }) => ({
            id: `lower:${id}`, label: t(`plugin.cut.editorTools.lowerBy.${id}`).replace('{db}', String(-db)),
            onSelect: () => { void lower(one, db); },
          })),
          ...(had ? [
            { id: 'lower-sep', separator: true as const },
            { id: 'lower-off', label: t('plugin.cut.editorTools.lowerOff'), onSelect: () => { void writeKeys(one, had, null, volumeOf(one) * restLevel(had)); } },
          ] : []),
        ],
      });
    }
    if (one?.clipId) {
      const choices = replaceEntries([one]);
      out.push({
        id: 'replace',
        label: t('plugin.cut.editorTools.replace'),
        icon: <Replace size={14} />,
        disabled: !choices.length,
        hint: t('plugin.cut.editorTools.replaceNone'),
        submenu: choices,
      });
      const on = atMs >= one.startMs && atMs < one.endMs;
      out.push({ id: 'clip-marker', label: t('plugin.cut.editorTools.markerAddClip'), icon: <MarkerGlyph size={14} />, shortcut: keyHint('add-marker'), disabled: !on, hint: t('plugin.cut.editorTools.freezeOutside'), onSelect: () => addMarkerHere(one) });
    }
    /* another part of its file, in place and as long: a video's or a sound's, after Replace (beside freeze frame and
       reverse); a clip that plays its whole file has nothing else to pick */
    const can = onReselect && lead ? reselectable(lead) : null;
    if (can && lead) {
      const locked = tracksRef.current.some((tr) => tr.locked && tr.blocks.some((x) => x.id === lead.id));
      const entry: ContextMenuEntry = {
        id: 'reselect', label: t('plugin.cut.reselect.menu'), icon: <GalleryHorizontal size={14} />, disabled: locked || can === 'whole',
        hint: t(locked ? 'plugin.cut.timeline.trackLocked' : 'plugin.cut.reselect.wholeUsed'), onSelect: () => onReselect?.(lead),
      };
      const at = out.findIndex((e) => e.id === 'replace');
      out.splice(at >= 0 ? at + 1 : out.length, 0, entry);
    }
    return out;
  }, [detecting, splitScenes, markers, findingBeats, findBeats, saveMarkers, lowering, lower, keysOf, writeKeys, measuring, media, normalize, freeze, reverse, replaceEntries, addMarkerHere, onChangeVoice, onReselect, editModel, timeRef, t, keyHint]);

  /* ── what the timeline draws ── */
  const clipMarkersByTrack = React.useMemo(() => {
    const by = new Map<string, PlacedMarker[]>();
    for (const p of placed) {
      if (!p.clip) continue;
      const lane = tracks.find((tr) => tr.blocks.some((b) => b.id === p.clip!.id))?.lane;
      if (lane) by.set(lane, [...(by.get(lane) ?? []), p]);
    }
    return by;
  }, [placed, tracks]);
  const markerLane = React.useMemo(() => ({
    shown: placed.some((p) => !p.clip),
    render: (lane: MarkerLaneView) => <LaneMarkers placed={placed} lane={lane} actions={markerActions} />,
  }), [placed, markerActions]);
  const onAddMarker = React.useCallback(() => addMarkerHere(), [addMarkerHere]);
  /* the ruler's own menu: a marker there (on the film), as M puts one at the playhead */
  const rulerMenu = React.useCallback((atMs: number): ContextMenuEntry[] => [
    { id: 'add-marker', label: t('plugin.cut.editorTools.markerAdd'), icon: <MarkerGlyph size={14} />, shortcut: keyHint('add-marker'), onSelect: () => addMarkerHere(null, atMs) },
  ], [addMarkerHere, t, keyHint]);
  const trackOverlay = React.useCallback((track: TimelineTrack, pxPerMs: number, seekMarker: (ms: number) => void) => {
    const here = clipMarkersByTrack.get(track.lane);
    return here ? <ClipMarkers placed={here} pxPerMs={pxPerMs} height={track.height ?? ownTrackHeight(track)} actions={markerActions} onSeek={seekMarker} /> : null;
  }, [clipMarkersByTrack, markerActions]);

  /** the mix's level now, for the meters */
  const levels = React.useCallback(() => player.current.levels(), [player]);

  return {
    /** the timeline's tracks with the heights they are drawn at */
    tracks: shownTracks,
    timeline: { solo: soloProp, markerLane, onAddMarker, rulerMenu, trackOverlay, snapPointsMs, onResizeTrack, onReplaceDrop },
    menuExtra,
    /** what can replace a clip (the inspector's Replace) */
    replaceEntries,
    headMenuExtra,
    onKey,
    levels,
    /** the film's markers retimed with the whole film (Change film speed) */
    retimeMarkersStep,
  };
}
