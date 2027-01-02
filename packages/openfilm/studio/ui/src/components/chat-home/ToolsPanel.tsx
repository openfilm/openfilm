/**
 * All the tools there are, in a window over Chat's home: skills, connectors and voices, each installed or used from where
 * it stands; and one's own of all three, which is where they are turned off and on, updated, published and uninstalled. Its head has the search and the one button to add by, and under them
 * the three kinds as tabs; at their end 我的, which has the same three show one's own alone, and what the list is sifted by. The voices have
 * no button to add by: the cloning of one's own stands at the head of theirs (tools/CloneCard). A skill or a connector
 * is opened in place of the list and left for it again, where it was; a voice is only heard. One's own skill or connector
 * is given to the Community here too (tools/Publish), and one more of one's own is brought in, made or recorded here
 * (tools/Bring, Create, Record), each a page of this window and never another over it. Where one is in it is told by who opened it (`place`), so that a
 * press on the small card (ToolMenu) or in a menu comes to the right page.
 */
import { useKeepsakeScope } from '@/lib/keepsakes';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronLeft, ChevronRight, CircleUser, Mic, Search, WandSparkles, X, type LucideIcon } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { COMMON_SCENES, type ThingId } from '@/lib/home-page';
import { TOOL_KINDS, found, type ToolKind } from '@/lib/home-tools';
import { VOICE_USES, wordOfUse } from '@/lib/voice-words';
import { CloneVoiceDialog } from '../library/CloneVoiceDialog';
import { KindGuide } from '../library/PublishGuide';
import { fillIn } from '../library-page/words';
import type { Hearing } from './hearing';
import { ThingIcon, madeBy, type Thing } from './things';
import { ActButton, MoreButton, OwnButtons, TagOf, useMore } from './tools/bits';
import { Bring } from './tools/Bring';
import { CloneCard } from './tools/CloneCard';
import { Create } from './tools/Create';
import { skillOf, type Doing, type Making, type SkillPart } from './tools/do';
import { useMade } from './tools/made';
import { PublishDone, PublishForm, PublishPick } from './tools/Publish';
import { voiceTongue } from './tools/shared';
import { Cards, FirstSkills, opens } from './tools/ToolCards';
import { PickList } from './tools/PickList';
import { Record as RecordPage } from './tools/Record';
import { ToolPage } from './tools/ToolPage';
import { PURPOSES, SKILL_SORTS, homeLanguage, says, siftsVoice, speaks, type Tools, type VoiceSift } from './tools/use-tools';
import bits from './tools/bits.module.css';
import css from './ToolsPanel.module.css';

export interface Place {
  page: ToolKind;
  /** one's own of it alone */
  mine?: boolean | undefined;
  /** what the list is sifted by; '': all of it */
  sift: string;
  /** opened, at a part of its page */
  thing?: ThingId; part?: SkillPart | undefined;
  /** given to the Community: one still to be chosen, one being written of, or one sent; `guide`: what it is to be, over what is written */
  publish?: { kind: ToolKind; thing?: ThingId; sent?: { name: string; again: boolean }; guide?: boolean };
  /** one more of one's own */
  make?: Making;
}
/* how many of each sort before the rest is asked for; how many are drawn at once */
const SOME = 4, FEW = 3, SIX = 6, MANY = 60, FOUND = 24;

/* where it was when it was put away, and how far down each list */
let last: Place = { page: 'skills', sift: '' };
const tops = new Map<string, number>();
/** Where the window opens: at a kind, or where it was left. */
export const placeOf = (at: ToolKind | true): Place => (at === true || (at === last.page && !last.mine) ? last : { page: at, sift: '' });
export const kindOf = (thing: Thing): ToolKind => (thing.kind === 'connector' ? 'connectors' : thing.kind === 'voice' ? 'voices' : 'skills');
/** The list a page of the window is opened from, and left for. */
export const listAt = ({ page, sift, mine }: Place): Place => ({ page, sift, mine });

/** `back`: it stands over one sort alone, and is pressed to have them all again. */
function Heading({ title, many, all, back, children }: { title: string; many?: number; all?: (() => void) | undefined; back?: () => void; children?: React.ReactNode }) {
  const t = useT();
  return <h4 className={css.heading}>{back ? <button type="button" className={css.up} data-sift-back="" title={t('homeTools.allSorts')} onClick={back}><ChevronLeft strokeWidth={1.8} aria-hidden /><b>{title}</b></button> : <b>{title}</b>}{all ? <button type="button" className={bits.words} onClick={all}>{fillIn(t('homeTools.allOf'), { n: String(many) })}<ChevronRight strokeWidth={1.7} aria-hidden /></button> : many ? <small>{many}</small> : null}{children}</h4>;
}
function Nothing({ Drawn, title, text, children }: { Drawn: LucideIcon; title: string; text: string; children?: React.ReactNode }) {
  return <div className={css.nothing}><span><Drawn strokeWidth={1.7} aria-hidden /></span><b>{title}</b><p>{text}</p>{children}</div>;
}

interface LibraryView {
  query: string;
  render: (body: React.ReactNode, header: { at: string; more: React.ReactNode; back?: () => void }) => React.ReactNode;
}

export function ToolsPanel({ tools, doing, hearing, place, onPlace, toast, making, onStart, onGive, onClose, library }: {
  tools: Tools; doing: Doing; hearing: Hearing;
  place: Place; onPlace: (next: Place) => void;
  toast: { show: (words: string) => void; showError: (words: string) => void };
  /** a conversation begun, in which one is made (`words` for it, named by `name`): whether it is beginning, and why it did not */
  making: { busy: boolean; failed: string | null };
  onStart: (words: string, name: string, begun: () => void) => void;
  /** a file for what is written */
  onGive: (file: File) => void;
} & ({ library: LibraryView; onClose?: never } | { library?: never; onClose: () => void })) {
  const t = useT(), language = useLanguage();
  const { page, sift, mine: owns = false } = place, here = listAt(place);
  const [asked, setAsked] = React.useState('');
  const [service, setService] = React.useState('');
  /* one's own are there whatever they speak, until a language is asked for */
  const [ownTongue, setOwnTongue] = React.useState('');
  const [many, setMany] = React.useState(MANY);
  const [saved, setSaved] = React.useState(false);
  const tongue = React.useSyncExternalStore(voiceTongue.subscribe, voiceTongue.get) || homeLanguage(language);
  const made = useMade(), more = useMore();
  const panel = React.useRef<HTMLDivElement>(null), body = React.useRef<HTMLDivElement>(null), search = React.useRef<HTMLInputElement>(null);
  const scope = useKeepsakeScope();
  const publish = scope ? place.publish : undefined, given = publish?.thing ? tools.of(publish.thing) : undefined, make = publish ? undefined : place.make, opened = !publish && !make && place.thing ? tools.of(place.thing) : undefined;
  /* a page of its own in place of the list */
  const inside = Boolean(publish || make || opened);
  const embedded = Boolean(library);
  const words = (library?.query ?? asked).trim();
  if (!embedded && !inside) last = here;

  /* ── going about ── */
  const go = (next: Place) => { hearing.stop(); setSaved(false); onPlace(next); };
  const listKey = ({ page: kind, sift: by, mine: own }: Place) => `${own ? 'mine ' : ''}${kind} ${by}`;
  const open = (next: ToolKind, by = '', own = owns) => { const to: Place = { page: next, sift: by, mine: own }; setAsked(''); setService(''); setOwnTongue(''); setMany(MANY); if (!embedded) tops.delete(listKey(to)); go(to); };
  const back = () => {
    if (publish?.guide) onPlace({ ...here, publish: { ...publish, guide: false } });
    else if (publish && !publish.sent && publish.thing) go({ ...here, publish: { kind: publish.kind } });
    else go(here);
  };
  const at = publish ? `publish ${publish.thing ?? ''} ${Boolean(publish.sent)} ${Boolean(publish.guide)}` : make ? `make ${make.what}` : opened ? `page ${opened.id}` : words ? `? ${words}` : listKey(here);
  React.useLayoutEffect(() => { body.current?.scrollTo({ top: tops.get(at) ?? 0 }); }, [at]);
  const keep = ({ currentTarget }: React.SyntheticEvent<HTMLDivElement>) => { if (!inside) tops.set(at, currentTarget.scrollTop); };
  const onScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const { currentTarget } = event;
    keep(event);
    if (currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 700) setMany((now) => (now < drawn.current ? now + MANY : now));
  };
  /* how many there are to draw where one is */
  const drawn = React.useRef(0);

  /* ── how it is left ── */
  const latest = React.useRef(() => {});
  latest.current = () => {
    const field = document.activeElement;
    /* what is being written is let go of first, and stays */
    if (make && (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.type !== 'checkbox' && field.value) field.blur();
    else if (inside) back();
    else if (asked) setAsked('');
    else onClose?.();
  };
  React.useEffect(() => {
    if (embedded) return;
    const before = document.activeElement as HTMLElement | null;
    search.current?.focus({ preventScroll: true });
    const covered = () => Boolean(document.querySelector('.of-menu, [data-popover-panel]')) || [...document.querySelectorAll('[aria-modal="true"]')].some((other) => other !== panel.current);
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || covered()) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); latest.current(); return; }
      if (event.key !== 'Tab') return;
      const stops = [...(panel.current?.querySelectorAll<HTMLElement>('button, input, textarea, a[href], [tabindex="0"]') ?? [])].filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.offsetParent);
      const from = stops[0], to = stops.at(-1), now = document.activeElement;
      if (!panel.current?.contains(now) || now === (event.shiftKey ? from : to)) { event.preventDefault(); (event.shiftKey ? to : from)?.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      /* opened from the small card, which is gone: back to its button */
      (before?.isConnected && before !== document.body ? before : document.querySelector<HTMLElement>('[data-home-tool-menu]'))?.focus({ preventScroll: true });
    };
  }, [embedded]);

  /* ── what there is ── */
  const skills = [...tools.skills, ...tools.off], voices = [...tools.own, ...(tools.voices ?? [])];
  const newer = (things: readonly Thing[]) => things.filter((thing) => madeBy(thing) !== 'mine' && doing.newer(thing));
  const updates: Readonly<Record<ToolKind, readonly Thing[]>> = { skills: newer(skills), connectors: newer(tools.connectors), voices: [] };
  const mine: Readonly<Record<ToolKind, readonly Thing[]>> = { skills: skills.filter(tools.mine), connectors: tools.connectors.filter(tools.mine), voices: voices.filter(tools.mine) };
  /* what there is for everyone: OpenFilm's, then the makers' by how many have them; what one made oneself is among one's own */
  const shop = {
    skills: [...skills.filter((thing) => madeBy(thing) === 'openfilm'), ...skills.filter((thing) => madeBy(thing) === 'community').sort((a, b) => (tools.installs(b) ?? 0) - (tools.installs(a) ?? 0))],
    connectors: tools.connectors.filter((thing) => madeBy(thing) !== 'mine'),
  };
  const shared = { tools, doing, hearing, onMore: (event: React.MouseEvent, thing: Thing) => more.open(event, doing.more(thing)) };
  const cards = (kind: ToolKind, things: readonly Thing[]) => <Cards kind={kind} things={things} {...shared} />;
  /* `first`: the kind one was at, before the others */
  const groups = (of: Readonly<Record<ToolKind, readonly Thing[]>>, most = Infinity, first?: ToolKind) => [...TOOL_KINDS].sort((a, b) => Number(b === first) - Number(a === first)).map((kind) => (of[kind].length ? <section key={kind}><Heading title={t(NAMES[kind])} many={of[kind].length} />{cards(kind, of[kind].slice(0, most))}</section> : null));

  const row = (thing: Thing, fresh = false) => {
    const update = fresh ? doing.newer(thing) : null, own = madeBy(thing) === 'mine' && skillOf(thing), waits = doing.act(thing).what === 'wait', on = tools.on(thing);
    const told = update ? [update.version, update.needsOpenFilm ? fillIn(t('gallery.verNeeds'), { version: update.needsOpenFilm }) : update.notes].filter(Boolean).join(language.startsWith('zh') || language === 'ja' ? '：' : ': ') : thing.gist;
    return (
      <div key={thing.id} className={css.row} data-see={thing.id} data-off={on ? undefined : ''} {...opens(() => doing.see(thing))} onContextMenu={(event) => shared.onMore(event, thing)}>
        <ThingIcon thing={thing} size={40} />
        <span className={css.told}><b>{thing.name}</b><small title={told}>{told}</small></span>
        <span className={css.does}>
          {own ? <><span className={bits.tag}>{made.word(thing)}</span>{publishing(thing)}</> : doing.tag(thing)?.tone ? <TagOf thing={thing} doing={doing} /> : null}
          {waits ? <ActButton thing={thing} doing={doing} quiet small /> : update ? <button type="button" className={bits.second} data-small="" data-act="update" disabled={Boolean(update.needsOpenFilm)} onClick={(event) => { event.stopPropagation(); doing.update(thing); }}>{t('homeTools.update')}</button> : null}
          <OwnButtons thing={thing} doing={doing} on={on} />
          <MoreButton thing={thing} doing={doing} onMore={shared.onMore} />
        </span>
      </div>
    );
  };
  /* one's own: given to the Community, given again as its next version, or taken back while it waits */
  const publishing = (thing: Thing, round?: boolean) => (!skillOf(thing) ? null : (
    <button type="button" className={bits.second} data-small={round ? undefined : ''} data-round={round ? '' : undefined} data-publish={thing.id} onClick={(event) => {
      event.stopPropagation();
      if (!made.waits(thing)) doing.publish(thing.kind === 'connector' ? 'connectors' : 'skills', thing);
      else void made.takeBack(thing).then(() => toast.show(t('homeTools.tookBack')), (error: unknown) => toast.showError(error instanceof Error ? error.message : String(error)));
    }}>{t(made.waits(thing) ? 'homeTools.takeBack' : made.standing(thing) === 'listed' ? 'homeTools.publishNext' : 'homeTools.publish')}</button>
  ));

  /* ── what the list is sifted by ── */
  const sifted = (next: string) => { const to = { ...here, sift: next }; setMany(MANY); if (!embedded) tops.delete(listKey(to)); go(to); };
  const whole = () => go({ ...here, sift: '' });
  /* those there is something of */
  const among = owns ? mine : shop;
  const SORTS: Partial<Record<ToolKind, ReadonlyArray<{ id: string; name: string }>>> = {
    skills: SKILL_SORTS.filter((sort) => among.skills.some((thing) => tools.sortOf(thing) === sort)).map((id) => ({ id, name: t(`assetDrawer.skillCat_${id}`) })),
    connectors: PURPOSES.filter((purpose) => among.connectors.some((thing) => tools.purposeOf(thing) === purpose)).map((id) => ({ id, name: t(`libraryPage.con_${id}`) })),
  };
  const sorts = SORTS[page], sortName = sorts?.find(({ id }) => id === sift)?.name ?? '';
  /* whose voice it is and what it is for: one of each at once, but two voices are no one's in particular, so nothing else goes with them */
  const WHO = [{ id: 'f', name: t('homeTools.sex_f') }, { id: 'm', name: t('homeTools.sex_m') }, { id: 'pair', name: t('homeTools.pairs') }], USES = VOICE_USES.map(({ id }) => ({ id: id as string, name: wordOfUse(id, language) }));
  const voiceSifts = (page === 'voices' ? sift.split('+').filter(Boolean) : []) as VoiceSift[];
  const who = WHO.find(({ id }) => voiceSifts.includes(id as VoiceSift)), use = USES.find(({ id }) => voiceSifts.includes(id as VoiceSift));
  const inSort = (thing: Thing) => !sift || (page === 'skills' ? tools.sortOf(thing) : tools.purposeOf(thing)) === sift;
  const inVoices = (thing: Thing) => voiceSifts.every((one) => siftsVoice(tools, thing, one)) && (!service || tools.voiceOf(thing)?.provider === service);
  const siftVoices = (by: string, what: string) => sifted([by, what].filter(Boolean).join('+'));

  const plainUpdates = updates[page].filter((thing) => { const update = doing.newer(thing); return update && !update.needsOpenFilm && !update.adds; });
  const listed = ((): React.ReactNode => {
    drawn.current = 0;
    if (words && library && page !== 'voices') {
      const matches = found(shop[page], words, says);
      return matches.length ? cards(page, matches) : <Nothing Drawn={Search} title={fillIn(t('homeTools.notFound'), { q: words })} text={t('homeTools.notFoundNote')} />;
    }
    if (words) {
      const heard = found(voices, words, says), some = { skills: found(skills, words, says), connectors: found(tools.connectors, words, says), voices: [...heard.filter((thing) => speaks(tools, thing, tongue)), ...heard.filter((thing) => !speaks(tools, thing, tongue))] };
      return some.skills.length || some.connectors.length || some.voices.length ? groups(some, FOUND, page)
        : <Nothing Drawn={Search} title={fillIn(t('homeTools.notFound'), { q: words })} text={t('homeTools.notFoundTeach')}><button type="button" className={bits.second} data-new="skills" onClick={() => doing.make({ what: 'create', kind: 'skills' })}><WandSparkles aria-hidden />{t('homeTools.createWith')}</button></Nothing>;
    }
    /* one's own: what waits to be updated first, each looked after where it stands */
    if (owns) {
      const some = page === 'voices' ? mine.voices.filter((thing) => (!ownTongue || speaks(tools, thing, ownTongue)) && inVoices(thing)) : mine[page].filter((thing) => inSort(thing) && !updates[page].includes(thing)), fresh = updates[page].filter(inSort);
      if (!some.length && !fresh.length) return <Nothing Drawn={CircleUser} title={t('homeTools.empty')} text={t('homeTools.noMineNote')}><button type="button" className={bits.second} data-tools-shop="" onClick={() => open(page, '', false)}>{t('homeTools.lookAround')}</button></Nothing>;
      return <>
        {fresh.length ? <section><Heading title={t('homeTools.isNewer')} many={fresh.length}>{plainUpdates.length > 1 ? <button type="button" className={bits.words} data-update-all="" onClick={() => plainUpdates.forEach(doing.update)}>{t('homeTools.updateAll')}</button> : null}</Heading>{fresh.map((thing) => row(thing, true))}</section> : null}
        {some.length ? <section>{sift && page !== 'voices' ? <Heading title={sortName} many={some.length} back={whole} /> : fresh.length ? <Heading title={t(NAMES[page])} many={some.length} /> : null}{page === 'voices' ? cards('voices', some) : some.map((thing) => row(thing))}</section> : null}
      </>;
    }
    const ofSort = page !== 'voices' && sift ? shop[page].filter(inSort) : [];
    if (page !== 'voices' && ofSort.length) return <section><Heading title={sortName} many={ofSort.length} back={whole} />{cards(page, ofSort)}</section>;
    if (page === 'skills') {
      /* where to begin; then every sort, as the Community has them */
      const first = COMMON_SCENES.flatMap((id) => shop.skills.find((thing) => thing.id === id) ?? []).slice(0, SOME);
      return <>
        <section><FirstSkills things={first} doing={doing} onMore={shared.onMore} /></section>
        {SKILL_SORTS.map((sort) => {
          const all = shop.skills.filter((thing) => tools.sortOf(thing) === sort), rest = all.filter((thing) => !first.includes(thing));
          /* the makers' most used has a place among the few that are shown */
          const made = rest.find((thing) => madeBy(thing) === 'community'), some = made && rest.indexOf(made) >= SOME ? [...rest.slice(0, SOME - 1), made] : rest;
          return some.length ? <section key={sort}><Heading title={t(`assetDrawer.skillCat_${sort}`)} many={all.length} all={all.length > SOME ? () => open('skills', sort) : undefined} />{cards('skills', some.slice(0, SOME))}</section> : null;
        })}
      </>;
    }
    if (page === 'connectors') {
      const purposes = PURPOSES.map((purpose) => ({ purpose, name: t(`libraryPage.con_${purpose}`), some: shop.connectors.filter((thing) => tools.purposeOf(thing) === purpose) })).filter(({ some }) => some.length), few = purposes.filter(({ some }) => some.length < FEW);
      return <>
        {purposes.filter((one) => !few.includes(one)).map(({ purpose, name, some }) => <section key={purpose}><Heading title={name} many={some.length} all={some.length > SIX ? () => open('connectors', purpose) : undefined} />{cards('connectors', some.slice(0, SIX))}</section>)}
        {few.length ? <section><Heading title={few.map(({ name }) => name).join(language.startsWith('zh') || language === 'ja' ? '、' : ', ')} />{cards('connectors', few.flatMap(({ some }) => some))}</section> : null}
        <p className={css.other}>{t('homeTools.anyService')}<button type="button" className={bits.words} data-new="connectors" onClick={() => doing.make({ what: 'bring', kind: 'connectors' })}>{t('homeTools.bringConnector')}<ChevronRight strokeWidth={1.7} aria-hidden /></button></p>
      </>;
    }
    const some = (tools.voices ?? []).filter((thing) => speaks(tools, thing, tongue) && inVoices(thing));
    drawn.current = some.length;
    /* said in the heading: what is listed, and how many there are of it */
    const named = [tools.languages.find(({ code }) => code === tongue)?.name ?? tongue, who?.name, use?.name, tools.library?.providers.find(({ id }) => id === service)?.name].filter(Boolean).join(' · ');
    return (
      <section>
        <Heading title={named} many={some.length} />
        {voiceSifts.includes('pair') ? <p className={css.note}>{t('homeTools.pairNote')}</p> : null}
        {some.length ? cards('voices', some.slice(0, many)) : tools.voices ? <Nothing Drawn={Mic} title={t('homeTools.noVoices')} text={t('homeTools.noVoicesNote')} /> : null}
      </section>
    );
  })();

  /* ── the bar over it ── */
  const backTo = words ? t('homeTools.foundOnes') : t(NAMES[page]);
  const skillGiven = given && skillOf(given);
  const making1 = !make ? '' : t(make.what === 'bring' ? `homeTools.bring${make.kind === 'skills' ? 'Skill' : 'Connector'}` : make.what === 'create' ? 'homeTools.createWith' : make.what === 'clone' ? 'homeTools.cloneVoice' : 'homeTools.record');
  /* brought in, or made: it is come to, and told of */
  const isIn = (thing: Thing | undefined, count: number) => {
    toast.show(thing ? fillIn(t('homeTools.broughtIn'), { name: thing.name }) : fillIn(t('homeTools.broughtMany'), { n: String(count) }));
    if (thing) go({ page: kindOf(thing), sift: '', mine: true, thing: thing.id }); else open(make && 'kind' in make ? make.kind : page, '', true);
  };
  const sortPicker = sorts ? <PickList id="sort" words={sortName || t('homeTools.allSorts')} label={t('homeTools.allSorts')} on={Boolean(sift)} value={sift} onChange={sifted} options={[{ id: '', name: t('homeTools.allSorts') }, ...sorts]} /> : null;
  const contents = <>
    {publish?.guide ? <KindGuide kind={publish.kind === 'connectors' || given?.kind === 'connector' ? 'plugin' : 'skill'} /> : null}
    {publish?.sent && given ? <PublishDone thing={given} name={publish.sent.name} again={publish.sent.again} onMore={() => open(kindOf(given), '', false)} onMine={() => open(kindOf(given), '', true)} />
      : publish && given && skillGiven ? <div key={given.id} hidden={Boolean(publish.guide)}><PublishForm thing={given} skill={skillGiven} catalog={[...tools.skills, ...tools.off, ...tools.connectors].map(skillOf)} made={made} onSaved={setSaved} onSent={(name, again) => go({ ...here, publish: { ...publish, sent: { name, again } } })} /></div>
        : publish ? publish.guide ? null : <PublishPick kind={publish.kind} tools={tools} made={made} onPick={(thing) => go({ ...here, publish: { kind: publish.kind, thing: thing.id } })} />
          : make ? <div className={css.make}>{
            make.what === 'bring' ? <Bring key={make.kind} kind={make.kind} tools={tools} onIn={isIn} />
              : make.what === 'create' ? <Create kind={make.kind} busy={making.busy} failed={making.failed} onStart={onStart} />
                : make.what === 'record' ? <RecordPage onGive={onGive} />
                  : <CloneVoiceDialog inPage={css.clone} from="record" services={[...tools.makers]} onClose={back} onSaved={(voice, now) => { tools.reloadOwn(); if (now) doing.use(tools.asThing(voice)); else { toast.show(fillIn(t('homeTools.broughtVoice'), { name: voice.name })); open('voices', '', true); } }} />
          }</div>
          : opened ? <ToolPage key={opened.id} thing={opened} part={place.part} onPart={(part) => onPlace({ ...place, part })} tools={tools} doing={doing} hearing={hearing} own={owns} publish={madeBy(opened) === 'mine' ? publishing(opened, true) : undefined} />
            : <>
              {page === 'voices' && !words ? <CloneCard onClone={() => doing.make({ what: 'clone' })} /> : null}
              {listed}
            </>}
  </>;
  // The Library already has its own navigation, search, keyboard handling and scroll container.
  if (library) {
    const actions = opened ? <MoreButton thing={opened} doing={doing} onMore={shared.onMore} /> : !inside && !words ? sortPicker : null;
    return <>
      {library.render(
        <div className={css.library} data-library-community={page} data-keep-picked="">
          {contents}
        </div>,
        { at, more: actions && <span className={css.libraryActions}>{actions}</span>, ...(inside ? { back } : {}) },
      )}
      {more.menu}
    </>;
  }
  return createPortal(
    <div className={css.shade} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }} onDragOver={(event) => event.stopPropagation()} onDrop={(event) => event.stopPropagation()}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={t('homePage.group_tools')} className={css.panel} data-home-tools="">
        <main>
          <header>
            {publish ? <>
              <button type="button" className={css.back} onClick={back} data-tools-back=""><ChevronLeft strokeWidth={1.8} aria-hidden />{publish.guide ? t('homeTools.guide') : publish.sent ? t('homeTools.publish') : given ? t(made.standing(given) === 'listed' ? 'homeTools.publishNext' : given.kind === 'connector' ? 'homeTools.publishConnector' : 'homeTools.publishSkill') : backTo}</button>
              {given && !publish.sent && !publish.guide && saved ? <span className={css.saved}><Check aria-hidden />{t('homeTools.savedItself')}</span> : null}
              {publish.sent || publish.guide ? null : <button type="button" className={bits.words} data-publish-guide-open="" onClick={() => onPlace({ ...here, publish: { ...publish, guide: true } })}>{t('homeTools.guide')}</button>}
            </> : make ? <button type="button" className={css.back} onClick={back} data-tools-back=""><ChevronLeft strokeWidth={1.8} aria-hidden />{making1}</button> : opened ? <>
              <button type="button" className={css.back} onClick={back} data-tools-back=""><ChevronLeft strokeWidth={1.8} aria-hidden />{backTo}</button>
              <MoreButton thing={opened} doing={doing} onMore={shared.onMore} />
              <span className={css.gap} />
            </> : <>
              <h2>{words ? fillIn(t('homeTools.looking'), { q: words }) : t('homePage.group_tools')}</h2>
              <label className={css.search} data-alone={page === 'voices' ? '' : undefined}><Search strokeWidth={1.8} aria-hidden /><input ref={search} value={asked} placeholder={t('homeTools.find_often')} aria-label={t('homePage.search')} spellCheck={false} onChange={({ target }) => setAsked(target.value)} />
                {asked ? <button type="button" aria-label={t('homePage.clear')} onClick={() => { setAsked(''); search.current?.focus(); }}><X strokeWidth={2.4} aria-hidden /></button> : null}</label>
              {page === 'voices' ? null : <button type="button" className={css.add} data-tools-add="" aria-haspopup="menu" aria-expanded={more.on} onClick={(event) => more.open(event, doing.adds(page), 'end')}>{t('homeTools.add')}<ChevronDown strokeWidth={2} aria-hidden /></button>}
            </>}
            <button type="button" className={bits.icon} data-tools-close="" aria-label={t('chatHome.close')} onClick={onClose}><X strokeWidth={1.8} aria-hidden /></button>
          </header>
          {inside ? null : (
            <div className={css.bar}>
              <nav aria-label={t('homePage.group_tools')}>{TOOL_KINDS.map((id) => (
                <button key={id} type="button" className={css.tab} data-kind={id} aria-current={!words && page === id ? 'page' : undefined} onClick={() => open(id)}>
                  {t(NAMES[id])}{id !== page && updates[id].length ? <i title={t('homeTools.isNewer')} /> : null}
                </button>
              ))}</nav>
              <div>
                <button type="button" className={css.own} data-tools-mine="" aria-pressed={owns && !words} onClick={() => open(page, '', words ? true : !owns)}>
                  {t('homeTools.mine')}{updates[page].length ? <i title={t('homeTools.isNewer')} /> : null}
                </button>
                {words ? null : sorts ? sortPicker : <>
                  <PickList id="who" words={who?.name ?? t('homeTools.anyVoice')} label={t('homeTools.anyVoice')} on={Boolean(who)} value={who?.id ?? ''} onChange={(id) => siftVoices(id, id === 'pair' ? '' : use?.id ?? '')} options={[{ id: '', name: t('homeTools.anyVoice') }, ...WHO]} />
                  <PickList id="use" words={use?.name ?? t('homeTools.anyUse')} label={t('homeTools.anyUse')} on={Boolean(use)} value={use?.id ?? ''} onChange={(id) => siftVoices(who && who.id !== 'pair' ? who.id : '', id)} options={[{ id: '', name: t('homeTools.anyUse') }, ...USES]} />
                  <PickList id="language" words={tools.languages.find(({ code }) => code === (owns ? ownTongue : tongue))?.name ?? (owns ? t('homeTools.anyLanguage') : tongue)} label={t('homeTools.otherLanguage')} find={t('homeTools.findLanguage')} value={owns ? ownTongue : tongue} on={owns && Boolean(ownTongue)}
                    onChange={(code) => { setMany(MANY); if (owns) setOwnTongue(code); else voiceTongue.set(code); }} options={[...(owns ? [{ id: '', name: t('homeTools.anyLanguage') }] : []), ...tools.languages.map(({ code, name, many: count }) => ({ id: code, name, more: code, ...(owns ? {} : { hint: String(count) }) }))]} />
                  <PickList id="service" words={tools.library?.providers.find(({ id }) => id === service)?.name ?? t('homeTools.allServices')} label={t('homeTools.allServices')} on={Boolean(service)} value={service} onChange={(id) => { setMany(MANY); setService(id); }} options={[{ id: '', name: t('homeTools.allServices') }, ...(tools.library?.providers ?? []).map(({ id, name }) => ({ id, name }))]} />
                </>}
              </div>
            </div>
          )}
          <div ref={body} className={css.body} onScroll={onScroll} onClickCapture={keep} onKeyDownCapture={keep} data-tools-body={at}>
            {contents}
          </div>
        </main>
      </div>
      {more.menu}
    </div>,
    document.body,
  );
}
const NAMES = { skills: 'libraryKinds.skill', connectors: 'libraryKinds.connector', voices: 'libraryKinds.voice' } as const satisfies Record<ToolKind, string>;
