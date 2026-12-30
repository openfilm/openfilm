/**
 * Words of the film waiting to be read aloud (lib/speak-words), told at the foot of the page of voices: the one picked
 * there says them. And the window in which words are asked for a voice (`speakingCell`).
 */
import * as React from 'react';
import { AudioLines } from 'lucide-react';
import { useT } from '@/i18n';
import { useLibrarySpot } from '@/lib/library-kinds';
import { letGoAll, usePicked } from '@/lib/library-picked';
import { useWordsToSpeak, wordsSpoken } from '@/lib/speak-words';
import { SpeakDialog } from '../library/SpeakDialog';
import { heardNow, stopHearing } from '../library-page/listen';
import type { Thing } from '../library-page/things';
import { speakingCell } from './film-desk';
import css from './room.module.css';
import { useSide } from './side';
import { accessOf, serviceOf, type Voices } from './tell';

/** `sought`: something is looked for: the page in front is of what was found. */
export function Foot({ voices, sought }: { voices: Voices; sought: boolean }) {
  const t = useT();
  const { speak, onServices } = useSide();
  const waiting = useWordsToSpeak();
  const toRead = speak ? waiting : null;
  const speaking = speakingCell.use();
  const here = useLibrarySpot().kind === 'voice' && !sought;
  React.useEffect(() => () => speakingCell.set(null), []);
  return <>
    {toRead && here ? (
      <div className={css.foot} role="status" data-words-to-speak="">
        <span className={css.mark}><AudioLines size={17} strokeWidth={1.7} aria-hidden /></span>
        <span className={css.words}><b title={toRead.text}>{toRead.text.replace(/\s+/g, ' ')}</b><small>{t('voiceSpeak.pickFor')}</small></span>
        <button type="button" className={css.quiet} onClick={wordsSpoken}>{t('voiceSpeak.putAway')}</button>
      </div>
    ) : null}
    {speaking && speak ? <SpeakDialog voice={speaking.voice} service={serviceOf(speaking.voice, voices).name} onClose={() => speakingCell.set(null)}
      {...(toRead ? { words: toRead.text, onAdded: wordsSpoken } : {})} onSpeak={async (text) => {
        const access = accessOf(speaking, voices);
        if (!access) { onServices(); return null; }
        return speak(speaking.voice, speaking.voiceModel ? { ...access, modelSelected: true } : access, text, toRead?.atMs);
      }} /> : null}
  </>;
}

/** What is heard and no longer picked (the pick was let go of, or went to something else) stops; gone from here, nothing is picked. */
export function useHeardAsPicked(): void {
  const { list } = usePicked<Thing>();
  React.useEffect(() => { const now = heardNow(); if (!list.length || (now && !list.some((thing) => thing.key === now))) stopHearing(); }, [list]);
  React.useEffect(() => () => { letGoAll('film'); stopHearing(); }, []);
}
