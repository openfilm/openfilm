/** A voice's face: the gradient that is its own everywhere (lib/library-voices voicePalette), alive while it is heard. */
import * as React from 'react';
import { voicePalette, voicePaletteLook, type LibraryVoice } from '@/lib/library-voices';
import artwork from '../../library/AudioArtwork.module.css';
import { VoiceOrbCanvas } from '../../library/VoiceOrbCanvas';
import css from './bits.module.css';

export type Face = Pick<LibraryVoice, 'provider' | 'id' | 'gender' | 'age'>;
/** `live`: drawn as a sphere that breathes; `playing`: it moves with the sound, as loud as `level` says. */
export const Orb = React.memo(function Orb({ voice: { provider, id, gender, age }, size, live = false, playing = false, level }: { voice: Face; size: number; live?: boolean; playing?: boolean; level?: (() => number) | undefined }) {
  const palette = React.useMemo(() => voicePalette({ provider, id, gender, age } as LibraryVoice), [provider, id, gender, age]);
  const still = <span className={artwork.fallback} style={voicePaletteLook(palette)} />;
  return (
    <span className={`${artwork.orb} ${css.orb}`} style={{ width: size, height: size }} data-live={live || playing || undefined} aria-hidden>
      {live || playing ? <VoiceOrbCanvas palette={palette} playing={playing} {...(level ? { readLevel: level } : {})}>{still}</VoiceOrbCanvas> : still}
    </span>
  );
});
