/**
 * A voice for someone: one's own first, those one starred, then the ready-made ones of the app's language, those most
 * used first. A press plays one's sample and marks it; the button, Enter or a second press takes it.
 */
import * as React from 'react';
import { Search } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useLibraryFavorites } from '@/lib/library';
import type { RoleVoice } from '@/lib/library-roles';
import { answers } from '@/lib/library-search';
import { useLibraryVoices, voiceKey, voiceLook, type LibraryVoice } from '@/lib/library-voices';
import { usePrivateVoices } from '@/lib/private-voices';
import { voiceFinds } from '@/lib/voice-words';
import { hear, stopHearing, usePlaying } from './listen';
import page from './page.module.css';
import css from './roles.module.css';
import tiles from './tiles.module.css';
import { ownVoiceThing, voiceThing, type ThingOf } from './things';
import { voiceWords } from './voice-words';
import { fillIn } from './words';
import { Window } from './Window';

type Voice = ThingOf<'voice'> | ThingOf<'own-voice'>;
/** A voice as a role keeps it (openfilm/src/roles.mjs). */
export const keptVoice = (thing: Voice): RoleVoice => ({ key: thing.kind === 'own-voice' ? `my:${thing.voice.uid}` : voiceKey(thing.voice), name: thing.name });
/** The voice a role speaks with, as it is there now; null: its service, or the recording it was made of, is gone. */
export function useRoleVoice(voice: RoleVoice | undefined): Voice | null {
  const all = useLibraryVoices();
  const mine = usePrivateVoices().voices;
  return React.useMemo(() => {
    if (!voice) return null;
    if (voice.key.startsWith('my:')) { const one = mine.find(({ uid }) => `my:${uid}` === voice.key); return one ? ownVoiceThing(one) : null; }
    const one = [...all?.voices ?? [], ...all?.legacy ?? []].find((each) => voiceKey(each) === voice.key);
    return one ? voiceThing(one) : null;
  }, [voice, all, mine]);
}

/** How many are drawn: a list one looks through, not all two thousand. */
const MOST = 80;
const order = (a: LibraryVoice, b: LibraryVoice) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)) || (b.uses ?? 0) - (a.uses ?? 0);

export function VoicePick({ name, now, onClose, onChoose }: { name: string; now?: RoleVoice | undefined; onClose: () => void; onChoose: (voice: RoleVoice | null) => void }) {
  const t = useT();
  const lang = useLanguage();
  const all = useLibraryVoices()?.voices;
  const mine = usePrivateVoices().voices;
  const favorites = useLibraryFavorites();
  const [typed, setTyped] = React.useState('');
  const [who, setWho] = React.useState<'' | 'f' | 'm'>('');
  const [chosen, setChosen] = React.useState(now?.key ?? '');
  React.useEffect(() => () => stopHearing(), []);
  const own = lang.split('-')[0]!;
  const words = React.useMemo(() => typed.trim().toLowerCase().split(/\s+/).filter(Boolean), [typed]);
  const groups = React.useMemo(() => {
    const fits = (voice: LibraryVoice) => (!who || voice.gender === who);
    const ready = [...all ?? []].filter((voice) => !voice.pair && fits(voice) && (!words.length || answers(words, voiceFinds(voice, lang)))).sort(order);
    const speaks = (voice: LibraryVoice) => (voice.language ?? '').split('-')[0] === own;
    const starred = ready.filter((voice) => favorites.includes(voiceKey(voice)));
    const rest = ready.filter((voice) => !starred.includes(voice));
    /* looked for by words: those of other languages too, after the app's own */
    const shown = [...rest.filter(speaks), ...(words.length || !rest.some(speaks) ? rest.filter((voice) => !speaks(voice)) : [])];
    const ours = who ? [] : mine.filter((voice) => voice.status === 'ready' && (!words.length || answers(words, voice.name)));
    return [
      { id: 'mine', name: t('libraryPage.myVoice'), voices: ours.map(ownVoiceThing) as readonly Voice[] },
      { id: 'starred', name: t('libraryPage.starredVoices'), voices: starred.map(voiceThing) as readonly Voice[] },
      { id: 'all', name: t('libraryPage.moreVoices'), voices: shown.slice(0, MOST).map(voiceThing) as readonly Voice[] },
    ].filter((group) => group.voices.length);
  }, [all, mine, favorites, words, who, own, lang, t]);
  const every = React.useMemo(() => groups.flatMap((group) => group.voices), [groups]);
  const take = (thing: Voice | undefined) => { if (thing) { onChoose(keptVoice(thing)); onClose(); } };
  const current = every.find((thing) => keptVoice(thing).key === chosen);
  return (
    <Window label={fillIn(t('libraryPage.voiceFor'), { name })} width={600} onClose={onClose} data-library-role-voices="">
      <h2>{fillIn(t('libraryPage.voiceFor'), { name })}</h2>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <label className={css.find}><Search size={15} strokeWidth={1.8} /><input autoFocus value={typed} placeholder={t('libraryPage.searchVoices')} aria-label={t('libraryPage.searchVoices')} spellCheck={false}
          onChange={(event) => setTyped(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); take(current ?? every[0]); } }} /></label>
        {(['f', 'm'] as const).map((one) => <button key={one} type="button" className={`${page.button} ${page.quietButton}`} aria-pressed={who === one} onClick={() => setWho(who === one ? '' : one)}>{t(`libraryPage.voice_${one}`)}</button>)}
      </div>
      <div className={css.voices}>
        {groups.map((group) => (
          <React.Fragment key={group.id}>
            {groups.length > 1 ? <h3>{group.name}</h3> : null}
            {group.voices.map((thing) => { const { key } = keptVoice(thing); return <One key={thing.key} thing={thing} small={thing.kind === 'voice' ? voiceWords(thing.voice, lang, t, (thing.voice.language ?? '').split('-')[0] !== own) : t('libraryPage.myVoice')} chosen={chosen === key} onPress={() => { setChosen(key); hear(thing); }} onTake={() => take(thing)} />; })}
          </React.Fragment>
        ))}
        {all && !every.length ? <p>{t('libraryPage.noVoiceFound')}</p> : null}
      </div>
      <div className={css.foot}>
        {now ? <button type="button" className={`${page.button} ${page.quietButton}`} onClick={() => { onChoose(null); onClose(); }}>{t('libraryPage.noVoice')}</button> : null}
        <span />
        <button type="button" className={`${page.button} ${page.quietButton}`} onClick={onClose}>{t('libraryPage.cancel')}</button>
        <button type="button" className={`${page.button} ${page.full}`} disabled={!current} data-library-role-voice="" onClick={() => take(current)}>{t('libraryPage.useVoice')}</button>
      </div>
    </Window>
  );
}

function One({ thing, small, chosen, onPress, onTake }: { thing: Voice; small: string; chosen: boolean; onPress: () => void; onTake: () => void }) {
  const playing = usePlaying(thing.key);
  return (
    <button type="button" className={`${tiles.box} ${tiles.voice}`} data-picked={chosen || undefined} data-plays={playing === 'playing' || playing === 'loading' ? playing : undefined} aria-pressed={chosen} onClick={onPress} onDoubleClick={onTake}>
      <span className={tiles.orb} style={voiceLook(thing.voice)} />
      <span className={tiles.words} style={{ textAlign: 'start' }}><b title={thing.name}>{thing.name}</b><small title={small}>{small}</small></span>
    </button>
  );
}
