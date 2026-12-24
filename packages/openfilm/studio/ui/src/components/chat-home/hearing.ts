/** A voice or something of the library heard on Chat's home: one at a time, its file got first where it is not on this computer. */
import * as React from 'react';
import { fetchLibraryItem } from '@/lib/library';
import { libraryUrl } from '@/lib/library-url';
import { sampleUrl, useLibraryVoices } from '@/lib/library-voices';
import type { Thing } from './things';

export interface Hearing {
  /** the one that is heard, or being got (`coming`) */
  now: { id: string; coming: boolean } | null;
  /** heard from its beginning; the one that is heard already stops */
  hear: (thing: Thing) => void;
  can: (thing: Thing) => boolean;
}

export function useHearing(): Hearing {
  const voices = useLibraryVoices();
  const samples = React.useMemo(() => new Map((voices?.voices ?? []).map((voice) => [`voice:${voice.provider}/${voice.id}`, sampleUrl(voice)])), [voices]);
  const audio = React.useRef<HTMLAudioElement | null>(null), asked = React.useRef('');
  const [now, setNow] = React.useState<Hearing['now']>(null);
  const stop = React.useCallback(() => { asked.current = ''; audio.current?.pause(); audio.current = null; setNow(null); }, []);
  React.useEffect(() => stop, [stop]);
  const hear = (thing: Thing) => {
    const on = now?.id === thing.id;
    stop();
    if (on) return;
    asked.current = thing.id;
    setNow({ id: thing.id, coming: true });
    const file = thing.id.slice('asset:'.length);
    const got = thing.kind === 'voice' ? Promise.resolve(samples.get(thing.id) ?? null) : fetchLibraryItem(file).then((here) => (here ? libraryUrl(file) : null));
    void got.then(async (src) => {
      if (asked.current !== thing.id) return;
      if (!src) { stop(); return; }
      const playing = audio.current = new Audio(src);
      playing.onended = stop;
      await playing.play();
      if (asked.current === thing.id) setNow({ id: thing.id, coming: false });
    }).catch(() => { if (asked.current === thing.id) stop(); });
  };
  return { now, hear, can: (thing) => (thing.kind === 'voice' ? Boolean(samples.get(thing.id)) : thing.kind === 'asset' && 'keep' in thing && thing.keep.sort !== 'sticker') };
}
