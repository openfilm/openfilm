/**
 * The voice of someone, chosen where it stands: the one it has, a few that are at hand, and behind them all there are
 * (VoicePick) and one recorded by oneself. Each is heard with a press on its mark; a press on its name takes it.
 */
import * as React from 'react';
import { Check, ChevronDown, Mic } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { rolesNow, type RoleVoice } from '@/lib/library-roles';
import { useLibraryVoices, voiceKey, type LibraryVoice } from '@/lib/library-voices';
import { usePrivateVoices } from '@/lib/private-voices';
import { CloneVoiceDialog } from '../library/CloneVoiceDialog';
import { Popover } from '../Popover';
import { useDesk } from './desk';
import { stopHearing } from './listen';
import { useSaid } from './subject-acts';
import { HearVoice, VoiceWave } from './SubjectParts';
import css from './subjects.module.css';
import { ownVoiceThing, voiceThing } from './things';
import { voiceWords } from './voice-words';
import { keptVoice, VoicePick } from './VoicePick';

/** Names written as the app is read come first: 阿青 before Anna, for one who reads Chinese. */
const SCRIPT: Readonly<Record<string, RegExp>> = { zh: /\p{Script=Han}/u, ja: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u, ko: /\p{Script=Hangul}/u };
const before = (a: LibraryVoice, b: LibraryVoice) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)) || (b.uses ?? 0) - (a.uses ?? 0);
export interface AtHand { voice: RoleVoice; small: string }
/** One's own, those one's others speak with, then the ready-made ones of the app's language, women's and men's by turns. */
export function useAtHand(now: RoleVoice | undefined, most: number): readonly AtHand[] {
  const lang = useLanguage();
  const t = useT();
  const all = useLibraryVoices()?.voices;
  const mine = usePrivateVoices().voices;
  return React.useMemo(() => {
    const own = lang.split('-')[0];
    const ready = [...all ?? []].filter((one) => !one.pair && (one.language ?? '').split('-')[0] === own).sort((a, b) => Number(SCRIPT[own!]?.test(b.name) ?? 0) - Number(SCRIPT[own!]?.test(a.name) ?? 0) || before(a, b));
    const by = new Map([...all ?? []].map((one) => [voiceKey(one), one]));
    const small = (one: LibraryVoice) => voiceWords(one, lang, t, false);
    const [women, men] = [ready.filter((one) => one.gender === 'f'), ready.filter((one) => one.gender === 'm')];
    const list: AtHand[] = [
      ...mine.filter((one) => one.status === 'ready').slice(0, 2).map((one) => ({ voice: keptVoice(ownVoiceThing(one)), small: t('libraryPage.myVoice') })),
      ...rolesNow().flatMap(({ voice }) => { const one = voice && by.get(voice.key); return one ? [{ voice: voice!, small: small(one) }] : []; }).slice(0, 2),
      ...Array.from({ length: most }, (_, i) => [women[i], men[i]]).flat().flatMap((one) => (one ? [{ voice: keptVoice(voiceThing(one)), small: small(one) }] : [])),
    ];
    const seen = new Set(now ? [now.key] : []);
    return list.filter(({ voice }) => !seen.has(voice.key) && Boolean(seen.add(voice.key))).slice(0, most);
  }, [all, mine, now, most, lang, t]);
}

export function SubjectVoice({ name, voice, onChoose }: { name: string; voice: RoleVoice | undefined; onChoose: (voice: RoleVoice | null) => void }) {
  const { words } = useSaid();
  const { projectId } = useDesk();
  const [open, setOpen] = React.useState(false);
  const [wide, setWide] = React.useState<'all' | 'own' | null>(null);
  const mine = usePrivateVoices();
  const near = useAtHand(voice, 4);
  React.useEffect(() => () => stopHearing(), []);
  const take = (next: RoleVoice | null) => { setOpen(false); stopHearing(); if (next?.key !== voice?.key) onChoose(next); };
  const go = (to: 'all' | 'own') => { stopHearing(); setOpen(false); setWide(to); };
  const button = voice
    ? <button type="button" className={css.voiced} aria-haspopup="dialog" aria-expanded={open} title={voice.name} data-library-role-choose-voice="" onClick={() => setOpen(!open)}><span>{voice.name}</span><ChevronDown size={13} strokeWidth={1.8} /></button>
    : <button type="button" className={css.add} aria-haspopup="dialog" aria-expanded={open} data-library-role-choose-voice="" onClick={() => setOpen(!open)}><Mic size={15} strokeWidth={1.7} />{words('voiceAdd')}</button>;
  const row = ({ voice: one, small }: AtHand, on = false) => <div key={one.key} className={css.mi}><HearVoice voice={one} /><button type="button" onClick={() => take(one)}><b>{one.name}</b>{small ? <small>{small}</small> : null}</button>{on ? <Check size={15} strokeWidth={2} /> : null}</div>;
  return <>
    <div className={voice ? css.voice : undefined}>
      {voice ? <><HearVoice voice={voice} /><VoiceWave voice={voice} /></> : null}
      <Popover open={open} onOpenChange={setOpen} align="end" clampToViewport trigger={button}>
        <div className={css.voices} role="dialog" aria-label={words('voice')} data-library-role-voices-near="">
          {voice ? row({ voice, small: '' }, true) : null}
          {near.map((one) => row(one))}
          <hr />
          {voice ? <button type="button" className={css.mi} data-plain="" onClick={() => take(null)}>{words('voiceNone')}</button> : null}
          <button type="button" className={css.mi} data-plain="" data-library-role-voices-all="" onClick={() => go('all')}>{words('voiceMore')}</button>
          {mine.services.length ? <button type="button" className={css.mi} data-plain="" onClick={() => go('own')}>{words('voiceOwn')}</button> : null}
        </div>
      </Popover>
    </div>
    {wide === 'all' ? <VoicePick name={name} now={voice} onClose={() => setWide(null)} onChoose={onChoose} /> : null}
    {wide === 'own' ? <CloneVoiceDialog from="record" services={mine.services} projectId={projectId} onClose={() => setWide(null)} onSaved={(made) => { setWide(null); mine.reload(); onChoose({ key: `my:${made.uid}`, name: made.name }); }} /> : null}
  </>;
}
