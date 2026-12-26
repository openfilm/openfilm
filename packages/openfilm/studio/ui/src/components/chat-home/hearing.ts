/** A voice or something of the library heard on Chat's home: one at a time, its file got first where it is not on this computer. */
import * as React from 'react';
import { fetchLibraryItem } from '@/lib/library';
import { createPreviewPlayer } from '@/lib/library-player';
import { libraryUrl } from '@/lib/library-url';
import { sampleUrl, useLibraryVoices } from '@/lib/library-voices';
import { usePrivateVoices } from '@/lib/private-voices';
import type { Thing } from './things';

export interface Hearing {
  /** the one that is heard; `coming`: still being got, once that has taken long enough to be told of */
  now: { id: string; coming: boolean } | null;
  /** heard from its beginning; the one that is heard already stops */
  hear: (thing: Thing) => void;
  can: (thing: Thing) => boolean;
  /** anything else that sounds, by an id of its own and where its sound is */
  play: (id: string, src: string) => void;
  stop: () => void;
  /** likely to be heard next: its sound is got, so that a press is heard at once */
  warm: (thing: Thing) => void;
  /** where its sound is, once known */
  sourceOf: (thing: Thing) => string | null;
  /** how loud it is just now, from 0 to 1 */
  level: () => number;
  /** how far it is, from 0 to 1 */
  far: () => number;
}

/* a wait shorter than this is not seen as one (ms) */
const WAIT = 500;
const warmed = new Set<string>();

export function useHearing(): Hearing {
  const voices = useLibraryVoices(), mine = usePrivateVoices();
  const samples = React.useMemo(() => new Map([...(voices?.voices ?? []), ...mine.voices].map((voice) => [`voice:${voice.provider}/${voice.id}`, sampleUrl(voice)])), [voices, mine.voices]);
  const [player] = React.useState(() => createPreviewPlayer<{ id: string }>({ analyse: true }));
  const state = React.useSyncExternalStore(player.subscribe, player.getSnapshot);
  const asked = React.useRef('');
  /* what is being got before there is a sound to play */
  const [coming, setComing] = React.useState('');
  const stop = React.useCallback(() => { asked.current = ''; setComing(''); player.drop(); }, [player]);
  React.useEffect(() => player.close, [player]);
  /* over, or it could not be played: nothing is heard any longer */
  React.useEffect(() => { if (state.item && (state.status === 'error' || state.status === 'paused')) stop(); }, [state, stop]);
  const on = coming || (state.item && (state.status === 'loading' || state.status === 'playing') ? state.item.id : ''), waits = Boolean(coming) || state.status === 'loading';
  const [late, setLate] = React.useState('');
  React.useEffect(() => {
    if (!waits) return undefined;
    const timer = window.setTimeout(() => setLate(on), WAIT);
    return () => { window.clearTimeout(timer); setLate(''); };
  }, [on, waits]);
  const now = React.useMemo(() => (on ? { id: on, coming: waits && late === on } : null), [on, waits, late]);
  const play = (id: string, src: string) => {
    const was = now?.id === id;
    stop();
    if (!was) { asked.current = id; player.toggle({ id }, src); }
  };
  const hear = (thing: Thing) => {
    if (now?.id === thing.id) { stop(); return; }
    const sample = samples.get(thing.id);
    if (sample) { play(thing.id, sample); return; }
    stop();
    if (thing.kind === 'voice') return;
    asked.current = thing.id;
    setComing(thing.id);
    const file = thing.id.slice('asset:'.length);
    void fetchLibraryItem(file).then((here) => {
      if (asked.current !== thing.id) return;
      setComing('');
      if (here) player.toggle({ id: thing.id }, libraryUrl(file));
    }).catch(() => { if (asked.current === thing.id) stop(); });
  };
  const warm = (thing: Thing) => {
    const sample = samples.get(thing.id);
    if (!sample || warmed.has(sample)) return;
    warmed.add(sample);
    void fetch(sample).then((res) => res.arrayBuffer()).catch(() => warmed.delete(sample));
  };
  return {
    now, hear, play, stop, warm, level: player.readLevel,
    far: () => { player.tick(); const { time, duration } = player.getSnapshot(); return duration > 0 ? Math.min(1, time / duration) : 0; },
    sourceOf: (thing) => samples.get(thing.id) ?? null,
    can: (thing) => (thing.kind === 'voice' ? Boolean(samples.get(thing.id)) : thing.kind === 'asset' && 'keep' in thing && thing.keep.sort !== 'sticker'),
  };
}
