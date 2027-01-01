/** Tools lists the full voice catalog. The film picker starts in the film editor's language. */
import * as React from 'react';
import { ChevronDown, Mic, Plus } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { useColumnText } from '@/i18n/library-columns';
import { useSpaceText } from '@/i18n/library-files';
import { handToChat } from '@/lib/chat-hand';
import { homePage } from '@/lib/home-page';
import { usedTool } from '@/lib/home-tools';
import { clearPicked, usePicked } from '@/lib/library-picked';
import { answers } from '@/lib/library-search';
import type { Shelf } from '@/lib/library-parts';
import { languageOf, useLibraryVoices, useServices, voiceAccess, voiceKey } from '@/lib/library-voices';
import { privateVoiceAccess, usePrivateVoices } from '@/lib/private-voices';
import { sideHistory } from '@/lib/side-history';
import { kept } from '@/lib/sidebar-state';
import { inOrder, languageName, usesOf, VOICE_USES, voiceFinds, wordOfUse } from '@/lib/voice-words';
import { voiceThing as chatVoice } from '../chat-home/keeps';
import { ContextMenu } from '../ContextMenu';
import { CloneVoiceDialog } from '../library/CloneVoiceDialog';
import { VoiceBox } from './audio';
import { putInNew } from './begin';
import { queryCell, useDesk, useTarget } from './desk';
import { Blank, Frame, Section } from './Frame';
import { hush } from './listen';
import { useStarredOf } from './Own';
import page from './page.module.css';
import { Grown, partCell, partChips, sentCell, showPart, useParted } from './parted';
import { FilmPicture } from './put-into';
import css from './tiles.module.css';
import { ownVoiceThing, voiceThing, type Thing, type ThingOf } from './things';
import { matchesVoice, ModelName, modelsOf, VoiceFilters, type VoiceModel } from './VoiceFilters';
import { voiceWords } from './voice-words';
import { fillIn } from './words';
import { Waiting } from './Waiting';

type Voice = ThingOf<'voice'>;
type Reader = Voice | ThingOf<'own-voice'>;
const NONE: readonly Voice[] = [];
const idOf = (thing: Voice): string => voiceKey(thing.voice);

/** A language picked beside a film must not narrow the desktop catalog. */
const languageFilter = (key: string) => kept<string>(key, raw => raw ?? '', code => code);
const filmLanguage = languageFilter('openfilm.library.voice-language');
const toolLanguage = languageFilter('openfilm.tools.voice-language');

export function VoicePage() {
  const t = useT();
  const lang = useLanguage();
  const { projectId, place } = useDesk();
  const catalog = useLibraryVoices();
  const voices = catalog?.voices;
  const services = useServices();
  const mine = usePrivateVoices();
  const [cloning, setCloning] = React.useState(false);
  const part = partCell.use().voice ?? '';
  const desktop = place === 'page';
  const spoken = desktop ? toolLanguage : filmLanguage;
  const chosen = React.useSyncExternalStore(spoken.subscribe, spoken.get, () => '');
  const [modelKey, setModelKey] = React.useState('');
  const models = React.useMemo(() => modelsOf(catalog?.providers ?? []), [catalog?.providers]);
  const model = desktop ? models.find(item => item.key === modelKey) : undefined;
  const [picked] = usePicked<Thing>().list;
  const sentKey = sentCell.use();
  const sent = !desktop && picked?.kind === 'voice' && picked.key === sentKey ? picked : null;
  const own = lang.split('-')[0]!;
  const { everyone, languages } = React.useMemo(() => {
    const many = new Map<string, number>();
    const local: Voice[] = [], others: Voice[] = [];
    // Dialogue pairs belong in the project editor. Keep the user's language first without hiding the others.
    for (const voice of inOrder((voices ?? []).filter(voice => !voice.pair))) {
      const code = languageOf(voice);
      if (code) many.set(code, (many.get(code) ?? 0) + 1);
      (code === own ? local : others).push(voiceThing(voice));
    }
    const languages = [...many].sort(([a, n], [b, m]) => Number(b === own) - Number(a === own) || m - n);
    return { everyone: local.concat(others), languages };
  }, [voices, own]);
  const fallback = desktop ? '' : languages.some(([code]) => code === own) ? own : 'en';
  const speaks = sent ? languageOf(sent.voice) ?? '' : chosen && languages.some(([code]) => code === chosen) ? chosen : fallback;
  const all = React.useMemo(() => {
    if (!speaks && !model) return everyone;
    const matching = everyone.filter(({ voice }) => matchesVoice(voice, model, speaks));
    return model ? matching.map(thing => ({ ...thing, voiceModel: model.id })) : matching;
  }, [everyone, speaks, model]);
  const shelves = React.useMemo<Shelf<Voice>[]>(() => {
    const of = new Map(all.map((thing) => [thing, usesOf(thing.voice)]));
    const uses = VOICE_USES.map(({ id }) => ({ id, name: wordOfUse(id, lang), things: all.filter((thing) => of.get(thing)!.includes(id)) })).filter((shelf) => shelf.things.length || (desktop && shelf.id === part));
    const rest = all.filter((thing) => !of.get(thing)!.length);
    return rest.length || (desktop && part === 'other') ? [...uses, { id: 'other', name: t('libraryPage.moreVoices'), things: rest }] : uses;
  }, [all, lang, t, desktop, part]);
  const who = React.useMemo<Shelf<Voice>[]>(() => (['f', 'm'] as const).map(id => ({
    id, name: t(`libraryPage.voice_${id}`), things: all.filter(thing => thing.voice.gender === id),
  })).filter(shelf => desktop || shelf.things.length), [all, t, desktop]);
  const starred = useStarredOf(desktop ? all : everyone, idOf);
  const ownOnes = React.useMemo(() => {
    const items = desktop ? mine.voices.filter(v => matchesVoice(v, model, speaks)) : mine.voices;
    return items.map(voice => model ? { ...ownVoiceThing(voice), voiceModel: model.id } : ownVoiceThing(voice));
  }, [mine.voices, desktop, model, speaks]);
  const options = React.useMemo(() => [...everyone.map(item => item.voice), ...mine.voices], [everyone, mine.voices]);
  const start = React.useCallback((thing: Reader, small: string) => {
    const voice = thing.voice;
    const service = catalog?.providers.find(item => item.id === voice.provider) ?? mine.services.find(item => item.id === voice.provider)
      ?? { id: voice.provider, name: voice.provider, models: [] };
    const access = thing.kind === 'own-voice' ? privateVoiceAccess(thing.voice, thing.voiceModel) : voiceAccess([service], services, thing.voiceModel)[voice.provider];
    const chosen = chatVoice(voice, service, access, small);
    if (!('keep' in chosen)) return;
    const home = homePage.get();
    homePage.set({ ...home, keeps: { ...home.keeps, [chosen.id]: chosen.keep } });
    hush();
    clearPicked();
    usedTool(chosen.id);
    handToChat({ files: [], words: '', uses: { id: chosen.id } });
    sideHistory.open({ page: 'home' });
  }, [catalog, mine.services, services]);
  const row = (thing: Reader, language: boolean) =>
    <VoiceRow key={thing.key} thing={thing} language={language} models={models} model={model} start={desktop ? start : undefined} />;
  const draw = (things: readonly Reader[], language = !speaks) => <div className={css.boxes}>{things.map(thing => row(thing, language))}</div>;
  const parted = useParted<Voice>({ of: `voice:${modelKey}:${speaks}`, all: all.length ? all : NONE, shelves: part === 'f' || part === 'm' ? who : shelves, part: part === 'mine' ? '' : part, grid: 'voices', flat: desktop || !!sent, draw, onPart: (id) => showPart('voice', id) });
  const words = useColumnText();
  const query = queryCell.use().trim();
  const filters = [...who, ...shelves];
  const chips = desktop ? [
    { id: '', label: words('all_voice'), count: all.length + ownOnes.length },
    { id: 'mine', label: t('libraryPage.mine'), count: ownOnes.length + starred.length },
    ...filters.map(({ id, name, things }) => ({ id, label: name, count: things.length })),
  ] : partChips(t('libraryPage.everything'), t('libraryPage.mine'), filters);
  const order = React.useMemo<readonly Reader[]>(() => part === 'mine' ? [...ownOnes, ...starred]
    : part ? parted.order : [...ownOnes, ...parted.order], [part, parted.order, ownOnes, starred]);
  const searching = desktop && Boolean(query);
  const index = React.useMemo(() => searching ? order.map(item => item.kind === 'voice' ? voiceFinds(item.voice, lang) : item.name) : null, [searching, order, lang]);
  const terms = query.split(/\s+/);
  const found = index ? order.filter((_, i) => answers(terms, index[i]!)) : null;
  const change = () => { hush(); clearPicked(); };
  const reset = () => { change(); setModelKey(''); spoken.set(''); };
  const choose = (id: string) => {
    if (desktop && !id) { reset(); queryCell.set(''); } else change();
    showPart('voice', id);
  };
  const ownRow = (
    <div className={css.boxes}>
      {ownOnes.map(thing => row(thing, false))}
      {!desktop && <button type="button" className={`${css.box} ${css.voice} ${css.addVoice}`} data-library-clone="" onClick={() => setCloning(true)}>
        <Mic size={20} strokeWidth={1.7} aria-hidden />
        <span className={css.words}><b>{t('libraryPage.recordVoice')}</b><small>{t('libraryPage.recordVoiceNote')}</small></span>
      </button>}
    </div>
  );
  const at = `voice:${part}:${modelKey}:${speaks}:${query}`;
  const empty = <Blank title={t('libraryPage.noneHere')} actions={desktop && (model || speaks)
    ? <button type="button" className={`${page.button} ${page.soft}`} onClick={reset}>{words('clear_filters')}</button> : null} />;
  return (
    <Frame at={at} title={t('libraryKinds.voice')} say={t('libraryKinds.voiceSay')} order={found ?? order}
      count={desktop && voices ? (found ?? order).length : undefined}
      chips={chips} chip={part} onChip={choose}
      band={desktop && <VoiceFilters models={models} model={model} voices={options} language={speaks}
        onModel={key => { change(); setModelKey(key); }} onLanguage={code => { change(); spoken.set(code); }}
        onClear={reset} onClone={() => setCloning(true)} />}
      tools={desktop || part === 'mine' || languages.length < 2 ? undefined :
        <Spoken languages={languages} now={speaks} onChange={code => spoken.set(code)} />}>
      {found ? found.length ? <Grown things={found} of={at} draw={things => draw(things, true)} />
        : <Blank title={fillIn(t('libraryPage.notFound'), { words: query })} />
        : part === 'mine' ? <>{ownRow}{starred.length ? draw(starred, true) : null}
          {desktop && !order.length ? model || speaks ? empty : <Blank title={t('libraryPage.recordVoice')}>{t('libraryPage.recordVoiceNote')}</Blank> : null}</>
        : !voices ? <Waiting as="rows" />
        : <>
          {part ? null : <>{(!desktop || ownOnes.length > 0) && <Section name={t('libraryPage.mine')} />}{ownRow}</>}
          {parted.order.length ? parted.body : !order.length ? empty : null}
        </>}
      {cloning ? <CloneVoiceDialog from="record" services={mine.services} projectId={projectId} onClose={() => setCloning(false)} onSaved={() => { setCloning(false); void mine.reload(); }} /> : null}
    </Frame>
  );
}

/** When another batch appears, previously drawn rows keep their labels and actions. */
const VoiceRow = React.memo(function VoiceRow({ thing, language, start, models, model }: {
  models: readonly VoiceModel[]; model: VoiceModel | undefined;
  thing: Reader; language: boolean; start: ((thing: Reader, small: string) => void) | undefined;
}) {
  const lang = useLanguage();
  const t = useT();
  const small = thing.kind === 'voice' ? voiceWords(thing.voice, lang, t, language)
    : thing.voice.status === 'ready' ? t('libraryPage.myVoice') : thing.voice.problem ?? t(`myVoices.status.${thing.voice.status}`);
  return <VoiceBox thing={thing} small={small} detail={start && <ModelName models={models} selected={model} voice={thing.voice} />} actions={start && <UseVoice thing={thing} onUse={() => start(thing, small)} />} />;
});

function UseVoice({ thing, onUse }: { thing: Reader; onUse: () => void }) {
  const t = useT();
  const words = useSpaceText();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = React.useState<DOMRect | null>(null);
  if (thing.kind === 'own-voice' && thing.voice.status !== 'ready') return null;
  return <span className={css.useVoice} onClick={event => event.stopPropagation()}>
    <button type="button" title={t('assetDrawer.useVoice')} data-voice-use="" onClick={onUse}>{t('homePage.use')}</button>
    <button type="button" ref={trigger} aria-haspopup="menu" aria-expanded={Boolean(menu)} title={words('addToProject')} aria-label={words('addToProject')}
      onClick={event => setMenu(menu ? null : event.currentTarget.getBoundingClientRect())}><ChevronDown size={14} strokeWidth={1.8} /></button>
    {menu && <VoiceProjects thing={thing} trigger={trigger} box={menu} onClose={() => setMenu(null)} />}
  </span>;
}

/** Only the menu that is open needs to read the projects. Selecting one opens its voice editor. */
function VoiceProjects({ thing, trigger, box, onClose }: { thing: Reader; trigger: React.RefObject<HTMLButtonElement | null>; box: DOMRect; onClose: () => void }) {
  const t = useT();
  const desk = useDesk();
  const { list } = useTarget();
  return <ContextMenu trigger={trigger} x={box.right} y={box.bottom + 5} flipTo={box.top - 5} align="end" onClose={onClose} items={[
    ...(list ?? []).map(film => ({ id: film.id, label: film.name, icon: <FilmPicture film={film} />, onSelect: () => void desk.put([thing], film) })),
    { id: 'new-line', separator: true },
    { id: 'new', label: t('libraryPage.newFilm'), icon: <Plus size={14} />, onSelect: () => void putInNew(desk, [thing]) },
  ]} />;
}

/** Which language the voices speak: how many there are of each. */
function Spoken({ languages, now, onChange }: {
  languages: readonly (readonly [string, number])[]; now: string; onChange: (code: string) => void;
}) {
  const t = useT();
  const lang = useLanguage();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  const label = (code: string) => code ? languageName(code, lang) : t('homeTools.anyLanguage');
  const item = (code: string, many: number) => ({
    id: code || 'all', label: label(code), shortcut: many.toLocaleString(), checked: code === now,
    onSelect: () => { clearPicked(); showPart('voice', ''); onChange(code); },
  });
  return <>
    <button ref={trigger} type="button" className={`${page.button} ${page.quietButton} ${page.small}`} aria-haspopup="menu" aria-expanded={Boolean(at)} aria-label={`${t('libraryPage.language')} ${label(now)}`} data-library-language=""
      onClick={() => { const box = trigger.current!.getBoundingClientRect(); setAt(at ? null : { x: box.right, y: box.bottom + 6 }); }}>{label(now)}<ChevronDown size={14} strokeWidth={1.8} /></button>
    {at ? <ContextMenu x={at.x} y={at.y} align="end" trigger={trigger} onClose={() => setAt(null)}
      items={languages.map(([code, many]) => item(code, many))} /> : null}
  </>;
}
