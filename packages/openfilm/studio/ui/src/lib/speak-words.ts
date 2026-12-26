/**
 * Words of the film to be read aloud (a line of words, a caption: their inspector's button). The library opens on its
 * voices with the words kept here: the voice picked there has them written in its dialog already (SpeakDialog; the
 * drawer's VoicesPane, and the foot of the Library beside a film, film-library/Foot), and what it says goes on the film
 * where the words are, not at the playhead. Kept until they are on the film as a sound, or put away.
 */
import * as React from 'react';
import { revealInLibrary } from './library-reveal';

/** What to say, and when it is on the film (ms). */
export interface WordsToSpeak { text: string; atMs: number }

let waiting: WordsToSpeak | null = null;
const listeners = new Set<() => void>();
const keep = (next: WordsToSpeak | null) => { waiting = next; for (const fn of listeners) fn(); };

/** Read these words aloud: the library's voices shown, to pick whose. */
export function speakWords(words: WordsToSpeak): void {
  keep(words);
  revealInLibrary('voice');
}
/** They are read, or not to be. */
export const wordsSpoken = (): void => keep(null);

export function useWordsToSpeak(): WordsToSpeak | null {
  return React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => waiting, () => null);
}
