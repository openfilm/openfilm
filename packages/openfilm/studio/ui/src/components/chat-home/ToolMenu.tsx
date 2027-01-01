/**
 * The composer's tools: the button, and the card it opens (tools/CardPair), as does a `/` typed in the words. The first
 * tab has those used last, then those to begin with, none of them twice. Skills, connectors and voices each have theirs:
 * what is installed, which is used from here at once, then a few there are to install. What is looked for is found in all
 * of them, those of the open tab first, and what is not installed last. The one the
 * pointer is on is seen beside it before it is used. At the foot, all the tools there are (ToolsPanel).
 */
import * as React from 'react';
import { AudioLines, ChevronRight, Loader2, Mic, Pause, Play, Plus, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { COMMON_SCENES, FIRST } from '@/lib/home-page';
import { TOOL_KINDS, forgetRecentTool, found, type ToolKind } from '@/lib/home-tools';
import type { OwnSkill } from '@/lib/conversation-tools';
import { mannersOf } from '@/lib/voice-words';
import { CommunitySkillsButton } from '../CommunitySkillsButton';
import { ToolsIcon } from '../ToolsIcon';
import { KindMark } from '../library-page/kind-mark';
import type { Hearing } from './hearing';
import { ThingIcon, type Thing } from './things';
import { KeepButton, Moves, TagOf, keepable, useMore } from './tools/bits';
import { CardPair, type CardGroup, type CardRow } from './tools/CardPair';
import type { Doing } from './tools/do';
import { Orb } from './tools/Orb';
import { PickList } from './tools/PickList';
import { voiceTongue, type Asking } from './tools/shared';
import { ToolSide } from './tools/ToolSide';
import { homeLanguage, says, siftsVoice, speaks, type Tools } from './tools/use-tools';
import bits from './tools/bits.module.css';
import card from './tools/CardPair.module.css';
import css from './ToolMenu.module.css';

export type { ToolKind };
type Tab = 'often' | ToolKind;
/* the rest is a search, or the window of all of them, away */
const MOST = 60, FOUND = 8, LATELY = 5, BEGIN = 5, MORE = 12, RECORD = 'record', CLONE = 'clone';
/* where it was left */
let last: Tab = 'often';

interface Props {
  tools: Tools; doing: Doing; hearing: Hearing;
  /** the skills there are here besides, which are named in the words */
  own: readonly OwnSkill[]; onOwn: (skill: OwnSkill) => void;
  asking: Asking;
  /** one's own voice, recorded as it is */
  onRecord: () => void;
  onAll: (kind: ToolKind | true) => void;
}

/** The card alone, for a button drawn elsewhere; `over`: it stands over that one. */
export function ToolCard({ tools, doing, hearing, own, onOwn, asking, onRecord, onAll, from, over }: Props & { from: React.RefObject<HTMLButtonElement | null>; over?: boolean }) {
  const t = useT(), language = useLanguage();
  /* asked for by a slash, all of them are looked in */
  const [tab, setTab] = React.useState<Tab>(asking.own ? last : 'often');
  const [sift, setSift] = React.useState('');
  const tongue = React.useSyncExternalStore(voiceTongue.subscribe, voiceTongue.get) || homeLanguage(language);
  const more = useMore();
  const asked = asking.asked.trim();
  const community = <CommunitySkillsButton className={bits.words} onOpen={() => onAll('skills')} />;
  const by = new Map<string, Thing | OwnSkill>();
  const onClone = () => doing.make({ what: 'clone' });
  const lately = tab === 'often' && !asked ? tools.recent.slice(0, LATELY) : [];
  const forget = (thing: Thing) => {
    if (hearing.now?.id === thing.id) hearing.stop();
    forgetRecentTool(thing.id);
  };
  const openMenu = (event: React.MouseEvent, thing: Thing) => {
    const entries = doing.more(thing);
    if (lately.includes(thing)) entries.unshift({ id: 'forget', label: t('homeTools.removeRecent'), icon: <X size={15} />, onSelect: () => forget(thing) });
    more.open(event, entries);
  };

  const row = (thing: Thing, where = ''): CardRow => {
    by.set(thing.id, thing);
    const act = doing.act(thing), voice = tools.voiceOf(thing), sounds = hearing.now?.id === thing.id ? hearing.now : null;
    const word = sounds && !sounds.coming ? <Moves />
      : act.what === 'install' ? <button type="button" className={bits.second} data-small="" data-act="install" onClick={(event) => { event.stopPropagation(); act.run?.(); }}>{act.words}</button>
      : where === 'often' ? (doing.tag(thing)?.tone ? <TagOf thing={thing} doing={doing} /> : t(`libraryKinds.${voice ? 'voice' : thing.kind === 'connector' ? 'connector' : 'skill'}`))
        : voice ? doing.tag(thing) ? <TagOf thing={thing} doing={doing} /> : [voice.gender === 'f' || voice.gender === 'm' ? t(`homeTools.sex_${voice.gender}`) : '', mannersOf(voice, language, 1)[0]].filter(Boolean).join(' · ')
          : <TagOf thing={thing} doing={doing} />;
    const action = act.run && act.what !== 'use' && act.what !== 'install' ? <button type="button" className={bits.words} data-act={act.what} onClick={(event) => { event.stopPropagation(); act.run?.(); }}>{act.words}</button>
      : keepable(thing, tools) ? <KeepButton thing={thing} tools={tools} doing={doing} small /> : undefined;
    return {
      /* OpenFilm's own are here already: one picked is switched on and used at once, as from its card on the home */
      key: thing.id, name: thing.name, use: thing.kind === 'scene' && act.what === 'install' ? () => doing.use(thing) : act.run, word,
      icon: voice ? (
        <button type="button" className={css.face} tabIndex={-1} data-hear={thing.id} data-on={sounds ? '' : undefined} disabled={!hearing.can(thing)} aria-label={t(sounds ? 'homePage.quiet' : 'homePage.hear').replace('{name}', thing.name)}
          onClick={(event) => { event.stopPropagation(); hearing.hear(thing); }}>
          <Orb voice={voice} size={24} />
          {sounds?.coming ? <Loader2 className="animate-spin" aria-hidden /> : sounds ? <Pause fill="currentColor" strokeWidth={0} aria-hidden /> : <Play fill="currentColor" strokeWidth={0} aria-hidden />}
        </button>
      ) : <ThingIcon thing={thing} size={24} />,
      acts: lately.includes(thing) ? <>{action}
        <button type="button" className={bits.icon} data-small="" data-remove-recent={thing.id} title={t('homeTools.removeRecent')} aria-label={t('homeTools.removeRecent') + ' ' + thing.name}
          onClick={(event) => { event.stopPropagation(); forget(thing); }}><X aria-hidden /></button>
      </> : action,
      onMenu: (event) => openMenu(event, thing),
    };
  };
  const from1 = (skill: OwnSkill) => t(skill.ours ? 'homeTools.ofProject' : 'homeTools.agentOwn');
  const ownRow = (skill: OwnSkill): CardRow => { by.set(`own:${skill.name}`, skill); return { key: `own:${skill.name}`, name: skill.title ?? skill.name, icon: <KindMark kind="skill" size={22} />, word: from1(skill), use: () => onOwn(skill) }; };
  const group = (title: string, things: readonly Thing[], where = '', rest: Partial<CardGroup> = {}): CardGroup[] => (things.length || rest.none ? [{ title, rows: things.map((thing) => row(thing, where)), ...rest }] : []);

  const { mine } = tools, all = [...tools.off, ...tools.skills];
  const ours = own.filter((skill) => skill.ours), agents = own.filter((skill) => !skill.ours);
  /* the one like any video before the others of its category */
  const firstOfAll = (things: readonly Thing[]) => [...things].sort((a, b) => Number(b.id === FIRST) - Number(a.id === FIRST));
  const said = (things: readonly Thing[]) => [...things.filter((thing) => speaks(tools, thing, tongue)), ...things.filter((thing) => !speaks(tools, thing, tongue))];
  const listed = ((): CardGroup[] => {
    if (asked) {
      const find = (things: readonly Thing[]) => found(things, asked, says), many = (kind: ToolKind) => (tab === kind ? MOST : FOUND);
      const others = find((tab === 'connectors' ? [...tools.connectors, ...all] : [...all, ...tools.connectors]).filter((thing) => !mine(thing)));
      const kinds: Readonly<Record<ToolKind, CardGroup[]>> = {
        skills: group(t('libraryKinds.skill'), find(all.filter(mine)).slice(0, many('skills') * 2)),
        connectors: group(t('libraryKinds.connector'), find(tools.connectors.filter(mine)).slice(0, many('connectors'))),
        voices: group(t('libraryKinds.voice'), said(find([...tools.own, ...(tools.voices ?? [])])).slice(0, many('voices'))),
      };
      const besides = found(own, asked, ({ name, title, description }) => ({ name: title ?? name, more: `${name} ${description}` })).slice(0, FOUND);
      return [
        ...(tab === 'often' ? [] : kinds[tab]), ...TOOL_KINDS.flatMap((kind) => (kind === tab ? [] : kinds[kind])),
        ...(besides.length ? [{ title: t(besides.every((skill) => skill.ours) ? 'homeTools.ofProject' : 'homeTools.agentOwns'), rows: besides.map(ownRow) }] : []),
        ...group(t('homeTools.toInstall'), others.slice(0, FOUND)),
      ];
    }
    if (tab === 'often') {
      const begin = COMMON_SCENES.flatMap((id) => all.find((thing) => thing.id === id && tools.on(thing)) ?? []).filter((thing) => !lately.includes(thing)).slice(0, BEGIN);
      return [...group(t('homeTools.lately'), lately, 'often'), ...group(t('homeTools.recommended'), begin, 'often')];
    }
    if (tab !== 'voices') {
      const those = tab === 'skills' ? firstOfAll(all) : tools.connectors;
      return [
        ...group(t('homeTools.mine'), those.filter(tools.on), '', tab === 'skills' ? { aside: community } : {}),
        ...(tab === 'skills' && ours.length ? [{ title: t('homeTools.ofProject'), rows: ours.map(ownRow) }] : []),
        ...(tab === 'skills' && agents.length ? [{ title: t('homeTools.agentOwns'), rows: agents.map(ownRow) }] : []),
        ...group(t('homeTools.toInstall'), those.filter((thing) => !mine(thing)).slice(0, MORE)),
      ];
    }
    const fits = (thing: Thing) => !sift || siftsVoice(tools, thing, sift as 'f' | 'm');
    /* one's own are there whatever language is listed */
    const spoken = (tools.voices ?? []).filter((thing) => speaks(tools, thing, tongue) && fits(thing) && !mine(thing));
    return [
      ...(sift ? [] : [{ rows: [
        { key: RECORD, name: t('homeTools.record'), icon: <span className={card.lead}><Mic strokeWidth={1.8} aria-hidden /></span>, word: t('homeTools.recordWord'), use: onRecord },
        { key: CLONE, name: t('homeTools.cloneVoice'), icon: <span className={card.lead}><AudioLines strokeWidth={1.8} aria-hidden /></span>, word: t('homeTools.cloneWord'), use: onClone },
      ] }]),
      ...group(t('homeTools.mine'), [...tools.own, ...(tools.voices ?? []).filter(mine)].filter(fits)),
      ...group(tools.languages.find(({ code }) => code === tongue)?.name ?? tongue, spoken.slice(0, MOST), '', {
        ...(tools.voices ? { none: t('homeTools.noneSpoken') } : {}),
        aside: <PickList words={t('homeTools.otherLanguage')} label={t('homeTools.otherLanguage')} find={t('homeTools.findLanguage')} value={tongue} onChange={voiceTongue.set} options={tools.languages.map(({ code, name, many }) => ({ id: code, name, hint: String(many), more: code }))} />,
      }),
    ];
  })();

  const NAMES = { often: t('homeTools.often'), skills: t('libraryKinds.skill'), connectors: t('libraryKinds.connector'), voices: t('libraryKinds.voice') } as const;
  const SIFTS = tab === 'voices' ? ['', 'f', 'm'] : [];
  const go = (next: string) => { last = next as Tab; setTab(last); setSift(''); };
  const at = React.useRef<string | null>(null);
  return <>
    <CardPair label={t('homePage.group_tools')} data={{ 'data-home-tool-list': tab }} from={from} over={over} keys={asking.keys} asked={asking.asked} own={asking.own} onAsked={asking.onAsked} find={t(`homeTools.find_${tab}`)} onClose={asking.onClose}
      tabs={(Object.keys(NAMES) as Tab[]).map((id) => ({ id, name: NAMES[id], sifts: id === 'voices' }))} tab={tab} onTab={go}
      sift={SIFTS.length ? { value: sift, onChange: setSift, options: SIFTS.map((id) => ({ id, name: t(`homeTools.sift_${id || 'all'}`) })) } : undefined}
      groups={listed} waiting={!listed.length && (tools.waiting || !tools.voices)}
      none={asked ? { title: t('homeTools.notFound').replace('{q}', asked), text: t('homeTools.notFoundNote') } : { title: t('homeTools.empty'), text: t('homeTools.emptyNote') }}
      left={tab === 'often' ? community : tab === 'voices' ? undefined : <button type="button" className={bits.words} data-tools-add={tab} aria-haspopup="menu" onClick={(event) => more.open(event, doing.adds(tab))}><Plus strokeWidth={1.7} aria-hidden />{t('homeTools.add')}</button>}
      right={<button type="button" className={bits.words} data-home-all-tools="" onClick={() => onAll(tab === 'often' ? true : tab)}>{t('homePage.allTools')}<ChevronRight strokeWidth={1.7} aria-hidden /></button>}
      stays={more.on || Boolean(hearing.now)}
      onShown={(key) => { const one = key ? by.get(key) : undefined; if (one && 'kind' in one) hearing.warm(one); if (hearing.now && at.current === hearing.now.id && key !== at.current) hearing.stop(); at.current = key; }}
      side={(key) => {
        const one = by.get(key);
        if (!one) return key === RECORD ? <>
          <div className={card.about}><div className={card.name}><h3>{t('homeTools.record')}</h3></div><p>{t('homeTools.recordNote')}</p></div>
          <footer><button type="button" className={bits.main} data-small="" data-record="" onClick={onRecord}>{t('homeTools.recordStart')}</button><kbd>{t('homeTools.enter')}</kbd></footer>
        </> : key === CLONE ? <>
          <div className={card.about}><div className={card.name}><h3>{t('homeTools.cloneVoice')}</h3></div><p>{t('homeTools.cloneNote')}</p></div>
          <footer><button type="button" className={bits.main} data-small="" data-clone="" onClick={onClone}>{t('homeTools.cloneStart')}</button><kbd>{t('homeTools.enter')}</kbd></footer>
        </> : null;
        if ('kind' in one) return <ToolSide key={key} thing={one} tools={tools} doing={doing} hearing={hearing} onMore={openMenu} />;
        return <>
          <div className={card.about}><div><div className={card.name}><KindMark kind="skill" size={20} /><h3>{one.title ?? one.name}</h3></div><div className={card.by}><span>{from1(one)}</span></div></div><p>{one.description}</p></div>
          <footer><button type="button" className={bits.main} data-small="" onClick={() => onOwn(one)}>{t('homePage.use')}</button><kbd>{t('homeTools.enter')}</kbd></footer>
        </>;
      }} />
    {more.menu}
  </>;
}

export function ToolMenu(props: Props) {
  const t = useT();
  const button = React.useRef<HTMLButtonElement>(null);
  const { asking: { open, onPress } } = props;
  return <>
    <button ref={button} type="button" data-home-tool-menu="" aria-haspopup="dialog" aria-expanded={open} onMouseDown={(event) => { if (open) event.preventDefault(); }} onClick={onPress}>
      <ToolsIcon /><span>{t('homePage.group_tools')}</span>
    </button>
    {open ? <ToolCard {...props} from={button} /> : null}
  </>;
}
