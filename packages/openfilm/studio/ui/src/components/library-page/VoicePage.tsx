/**
 * 配音: who can read a film's words. One's own voice first; then the ready-made ones of one language at a time, the
 * person's own to begin with, by what they are good for, those people know first. A press plays a voice's own sample.
 */
import * as React from 'react';
import { ChevronDown, Mic } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import type { Shelf } from '@/lib/library-parts';
import { useLibraryVoices, voiceKey, type LibraryVoice } from '@/lib/library-voices';
import { usePrivateVoices } from '@/lib/private-voices';
import { kept } from '@/lib/sidebar-state';
import { inOrder, languageName, usesOf, VOICE_USES, wordOfUse } from '@/lib/voice-words';
import { ContextMenu } from '../ContextMenu';
import { CloneVoiceDialog } from '../library/CloneVoiceDialog';
import { VoiceBox } from './audio';
import { useDesk } from './desk';
import { Blank, Frame, Section } from './Frame';
import { OwnOf, useStarredOf } from './Own';
import page from './page.module.css';
import { partCell, partChips, showPart, useParted } from './parted';
import css from './tiles.module.css';
import { ownVoiceThing, voiceThing, type ThingOf } from './things';
import { voiceWords } from './voice-words';
import { Waiting } from './Waiting';

type Voice = ThingOf<'voice'>;
const NONE: readonly Voice[] = [];
const idOf = (thing: Voice): string => voiceKey(thing.voice);
const spokenBy = (voice: LibraryVoice): string => (voice.language ?? '').split('-')[0]!;

/** The language voices are shown in; '': the app's own. */
const spoken = kept<string>('openfilm.library.voice-language', (raw) => raw ?? '', (code) => code);

/* a dialogue's two are made in the project, where its lines are */
const order = (voices: readonly LibraryVoice[]) => inOrder(voices.filter((voice) => !voice.pair));

export function VoicePage() {
  const t = useT();
  const lang = useLanguage();
  const { projectId } = useDesk();
  const voices = useLibraryVoices()?.voices;
  const mine = usePrivateVoices();
  const [cloning, setCloning] = React.useState(false);
  const part = partCell.use().voice ?? '';
  const chosen = React.useSyncExternalStore(spoken.subscribe, spoken.get, () => '');
  const languages = React.useMemo(() => {
    const many = new Map<string, number>();
    for (const voice of voices ?? []) if (!voice.pair && voice.language) many.set(spokenBy(voice), (many.get(spokenBy(voice)) ?? 0) + 1);
    return [...many].sort((a, b) => b[1] - a[1]);
  }, [voices]);
  const own = lang.split('-')[0]!;
  const speaks = chosen && languages.some(([code]) => code === chosen) ? chosen : languages.some(([code]) => code === own) ? own : 'en';
  const everyone = React.useMemo(() => order(voices ?? []).map(voiceThing), [voices]);
  const all = React.useMemo(() => everyone.filter(({ voice }) => spokenBy(voice) === speaks), [everyone, speaks]);
  const shelves = React.useMemo<Shelf<Voice>[]>(() => {
    const of = new Map(all.map((thing) => [thing, usesOf(thing.voice)]));
    const uses = VOICE_USES.map(({ id }) => ({ id, name: wordOfUse(id, lang), things: all.filter((thing) => of.get(thing)!.includes(id)) })).filter((shelf) => shelf.things.length);
    const rest = all.filter((thing) => !of.get(thing)!.length);
    return rest.length ? [...uses, { id: 'other', name: t('libraryPage.moreVoices'), things: rest }] : uses;
  }, [all, lang, t]);
  const who = React.useMemo<Shelf<Voice>[]>(() => (['f', 'm'] as const).map((id) => ({ id, name: t(`libraryPage.voice_${id}`), things: all.filter((thing) => thing.voice.gender === id) })).filter((shelf) => shelf.things.length), [all, t]);
  const starred = useStarredOf(everyone, idOf);
  const ownOnes = React.useMemo(() => mine.voices.map(ownVoiceThing), [mine.voices]);
  const draw = (things: readonly Voice[]) => <div className={css.boxes}>{things.map((thing) => <VoiceBox key={thing.key} thing={thing} small={voiceWords(thing.voice, lang, t, false)} />)}</div>;
  const parted = useParted<Voice>({ of: `voice:${speaks}`, all: all.length ? all : NONE, shelves: part === 'f' || part === 'm' ? who : shelves, part: part === 'mine' ? '' : part, grid: 'voices', draw, onPart: (id) => showPart('voice', id) });
  const ownRow = (
    <div className={css.boxes}>
      {ownOnes.map((thing) => <VoiceBox key={thing.key} thing={thing} small={thing.voice.status === 'ready' ? t('libraryPage.myVoice') : thing.voice.problem ?? t(`myVoices.status.${thing.voice.status}`)} />)}
      <button type="button" className={`${css.box} ${css.voice} ${css.addVoice}`} data-library-clone="" onClick={() => setCloning(true)}>
        <Mic size={20} strokeWidth={1.7} aria-hidden />
        <span className={css.words}><b>{t('libraryPage.recordVoice')}</b><small>{t('libraryPage.recordVoiceNote')}</small></span>
      </button>
    </div>
  );
  return (
    <Frame at={`voice:${part}:${speaks}`} title={t('libraryKinds.voice')} say={t('libraryKinds.voiceSay')} order={part === 'mine' ? [...ownOnes, ...starred] : [...(part ? [] : ownOnes), ...parted.order]}
      chips={partChips(t('libraryPage.everything'), t('libraryPage.mine'), [...who, ...shelves])} chip={part} onChip={(id) => showPart('voice', id)}
      tools={part === 'mine' || languages.length < 2 ? undefined : <Spoken languages={languages} now={speaks} />}>
      {part === 'mine' ? <>{ownRow}{starred.length ? <OwnOf starred={starred} starredDrawn={<div className={css.boxes}>{starred.map((thing) => <VoiceBox key={thing.key} thing={thing} small={voiceWords(thing.voice, lang, t)} />)}</div>} /> : null}</>
        : !voices ? <Waiting as="rows" />
        : <>
          {part ? null : <><Section name={t('libraryPage.mine')} />{ownRow}</>}
          {all.length ? parted.body : <Blank title={t('libraryPage.noneHere')} />}
        </>}
      {cloning ? <CloneVoiceDialog from="record" services={mine.services} projectId={projectId} onClose={() => setCloning(false)} onSaved={() => { setCloning(false); void mine.reload(); }} /> : null}
    </Frame>
  );
}

/** Which language the voices speak: how many there are of each. */
function Spoken({ languages, now }: { languages: readonly (readonly [string, number])[]; now: string }) {
  const t = useT();
  const lang = useLanguage();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  return <>
    <button ref={trigger} type="button" className={`${page.button} ${page.quietButton} ${page.small}`} aria-haspopup="menu" aria-expanded={Boolean(at)} aria-label={`${t('libraryPage.language')} ${languageName(now, lang)}`} data-library-language=""
      onClick={() => { const box = trigger.current!.getBoundingClientRect(); setAt(at ? null : { x: box.right, y: box.bottom + 6 }); }}>{languageName(now, lang)}<ChevronDown size={14} strokeWidth={1.8} /></button>
    {at ? <ContextMenu x={at.x} y={at.y} align="end" trigger={trigger} onClose={() => setAt(null)}
      items={languages.map(([code, many]) => ({ id: code, label: languageName(code, lang), hint: many.toLocaleString(), checked: code === now, onSelect: () => spoken.set(code) }))} /> : null}
  </>;
}
