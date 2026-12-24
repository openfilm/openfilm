/**
 * A clip's Sound section in the inspector, its Volume with its keyframes as the Transform's are (KeyframesSection):
 * a mark before its row, and ‹ ◇ › on the section's head. The number is the volume heard where the playhead is
 * (lib/clip-volume: its points' level times its `volume`), following it as it plays.
 *
 * Before it changes, Volume is the clip's own, for all of it; ◇ sets the first point at the playhead at the volume it
 * has, and from then on a volume changed sets a point there (or changes the one there). ◆ (on a point) takes it away
 * (the last: its volume stays, as the clip's own). The playhead off the clip: the points are shown, not set.
 */
import * as React from 'react';
import type { useT } from 'openfilm/studio/react';
import type { TimelineBlock } from '@openfilm/film/page';
import { clipKeys, keyLevelAt, volumeKeysEdits, volumeOf, volumeText, withKeyAt, withoutKey, type VolumeKeys } from '../lib/clip-volume';
import type { ClipEdit } from '../lib/film-clip-edits';
import { dbToVolume, volumeToDb } from '../lib/loudness';
import { useSteppedPlaybackTime, type PlaybackClock } from './LiveTime';
import { KeyMark, KeyNav } from './KeyframesSection';
import { Note, Section } from './inspector-fields';

type T = ReturnType<typeof useT>;
/** A change of a number as the inspector's fields give it: from what it was (dB here) to what it is now. */
type FieldApply = (was: number) => number;

/**
 * Where the playhead is, for the inspector's keyframes: paused, a store of it (it changes on seeks, and only this
 * field follows); playing, the film's clock. And going to a moment.
 */
export interface PlayheadHost {
  store: { get(): { ms: number; playing: boolean }; subscribe(fn: () => void): () => void };
  clock: PlaybackClock;
  onSeek: (ms: number) => void;
}

export interface VolumeKeysFieldProps {
  t: T;
  block: TimelineBlock;
  /** Its points (film.html's), or none. */
  keys: VolumeKeys | null;
  playhead: PlayheadHost;
  fps: number;
  /** The Volume slider, at `value` (linear), its change given as a change of dB, `nav` its mark before it; `keyed`: it changes over the clip's time. */
  field: (value: number, onCommit: (apply: FieldApply) => void, nav: React.ReactNode, keyed: boolean) => React.ReactNode;
  /** The clip's Volume without keyframes, as the field writes it. */
  plain: (apply: FieldApply) => ClipEdit[];
  commit: (edits: ClipEdit[]) => void;
}

export function VolumeKeysSection({ t, title, block, keys, playhead, fps, field, plain, commit, children }: VolumeKeysFieldProps & { title: string; children?: React.ReactNode }) {
  const paused = React.useSyncExternalStore(playhead.store.subscribe, playhead.store.get, playhead.store.get);
  const shown = React.useMemo(() => clipKeys(keys, block), [keys, block]);
  const frame = 1000 / (fps > 0 ? fps : 30);
  const lenMs = block.endMs - block.startMs;
  const volume = volumeOf(block);
  const keyed = shown.length > 0;
  /* what the field shows at a moment: whether the playhead is on the clip, the point there, the volume heard */
  const at = (ms: number) => {
    const on = ms >= block.startMs - frame / 2 && ms <= block.endMs + frame / 2;
    const local = Math.max(0, Math.min(lenMs, ms - block.startMs));
    const here = on ? shown.find((k) => Math.abs(k.ms - local) < frame / 2) ?? null : null;
    const prev = on ? [...shown].reverse().find((k) => k.ms < local - frame / 2) ?? null : null;
    const next = on ? shown.find((k) => k.ms > local + frame / 2) ?? null : null;
    return { on, local, here, prev, next, heard: volume * keyLevelAt(shown, local) };
  };
  /* re-rendered while playing only when what it shows changes (the dB to a tenth, the navigator) */
  const ms = useSteppedPlaybackTime(paused.playing ? playhead.clock : null, paused.ms, (now) => {
    const s = at(now);
    return `${s.on}:${s.here?.i ?? ''}:${s.prev?.i ?? ''}:${s.next?.i ?? ''}:${volumeText(s.heard)}`;
  });
  const { on, local, here, heard } = at(ms);
  const per = volume > 0 ? volume : 1;
  const write = (to: VolumeKeys | null, kept?: number) => commit(volumeKeysEdits(block, keys, to, kept));

  /* a volume changed: a point here when it changes over its time (the playhead on the clip), else its own */
  const onField = (apply: FieldApply) => {
    if (!keyed) { commit(plain(apply)); return; }
    if (!on) return;
    const next2 = dbToVolume(apply(volumeToDb(heard)));
    write(withKeyAt(keys, block, here ? here.ms : local, next2 / per, frame));
  };
  /* the stopwatch: on, the first point here at the volume it has; off, none, and the volume heard here its own */
  const stopwatch = () => {
    if (keyed) { write(null, heard); return; }
    if (!on) return;
    write(withKeyAt(null, block, local, 1, frame));
  };
  /* the navigator's middle: a point here added (at its level now) or taken away */
  const toggleHere = () => {
    if (!on || !keys) return;
    if (here) { const rest = withoutKey(keys, here.i); write(rest, rest ? undefined : volume * here.level); return; }
    write(withKeyAt(keys, block, local, keyLevelAt(shown, local), frame));
  };

  const keysNow = shown.map((k) => ({ t: k.ms / 1000, v: k.level }));
  const diamond = () => (keyed ? toggleHere() : stopwatch());
  const nav = <KeyNav t={t} keys={keysNow} on={on} at={local / 1000} frame={frame / 1000} onDiamond={diamond} onSeek={(s) => playhead.onSeek(block.startMs + s * 1000)} />;
  return (
    <Section id="sound" title={title} aside={nav}>
      <div className="contents" data-volume-keys-field={shown.length}>
        {field(keyed ? heard : volume, onField, <KeyMark t={t} keys={keysNow} on={on} at={local / 1000} frame={frame / 1000} onDiamond={diamond} />, keyed)}
        {keyed && !on ? <Note>{t('plugin.cut.inspector.keyOutside')}</Note> : null}
      </div>
      {children}
    </Section>
  );
}
