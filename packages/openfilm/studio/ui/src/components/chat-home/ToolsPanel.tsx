/**
 * All the tools there are (skills, voices, plugins, the services one has), on a panel over Chat's home, as the Library
 * names them in its Tools; and what one comes back to besides: a folder, an address, words one says often. By what they
 * are, at the side, or searched all at once; first of all those that people like.
 *
 * Its button uses one: it goes into what is being written, where it is then seen, the panel being put away for that; an
 * editor and an address are opened. A press on one tells what it is (its dialog comes over the panel, with the ones
 * beside it a step away) or, for a voice, lets it be heard. To have one at hand always it is put on the home, by its pin.
 * What is no tool is not here: sound, templates and looks are the Library's, films that others made the Community's.
 * The panel comes back where it was. A press outside it, or Escape, puts it away.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight, Folder, FolderPlus, Globe, Loader2, MessageSquareQuote, Pause, Pin, Play, Search, Sparkles, X, type LucideIcon } from 'lucide-react';
import { api } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { FIRST, addressOf, isThing, type ThingId } from '@/lib/home-page';
import { studioHost } from '@/lib/host';
import type { LibraryKind } from '@/lib/library-kinds';
import { useLibraryPlaces } from '@/lib/library-places';
import { languageOf, useLibraryVoices, useServices, voiceAccess } from '@/lib/library-voices';
import { CATEGORIES, type Category } from '@/lib/plugin-profile';
import { openPlugins } from '@/lib/plugins-window';
import { localMediaPaths } from '@/lib/resource-drag';
import { sideHistory } from '@/lib/side-history';
import { KindMark } from '../library-page/kind-mark';
import { voiceWords } from '../library-page/voice-words';
import type { Hearing } from './hearing';
import { folderThing, linkThing, voiceThing, wordsThing } from './keeps';
import { sitesFor } from './sites';
import { ThingCover, hasCover, usePlaying } from './ThingCover';
import { ThingIcon, categoryOf, hasMore, isKeptThing, isLink, isWorkbench, type Thing, type Things } from './things';
import css from './ToolsPanel.module.css';

/* the tools go by the names and the marks they have in the Library, and in its order */
const TOOLS = { skills: 'skill', voices: 'voice', workbenches: 'plugin', connectors: 'connector' } as const satisfies Record<string, LibraryKind>;
const MARKS = { picks: Sparkles, folders: Folder, links: Globe, words: MessageSquareQuote } as const satisfies Record<string, LucideIcon>;
type Kind = keyof typeof TOOLS | keyof typeof MARKS;
const isTool = (kind: Kind): kind is keyof typeof TOOLS => kind in TOOLS;
const called = (kind: Kind) => (isTool(kind) ? `libraryKinds.${TOOLS[kind]}` : `homePage.kind_${kind}`);
function Mark({ kind }: { kind: Kind }) {
  if (isTool(kind)) return <KindMark kind={TOOLS[kind]} />;
  const Drawn = MARKS[kind];
  return <Drawn size={17} strokeWidth={1.7} aria-hidden />;
}
const GROUPS: readonly { id: string; kinds: readonly Kind[] }[] = [
  { id: '', kinds: ['picks'] }, { id: 'tools', kinds: ['skills', 'voices', 'workbenches', 'connectors'] }, { id: 'shortcuts', kinds: ['folders', 'links', 'words'] },
];
const KINDS = GROUPS.flatMap((group) => group.kinds);
interface Section { title?: string; to?: Kind; cards?: boolean; things: readonly Thing[] }
/* the skills people come for first: whole films, then what is done to a video of one's own */
const RANK: readonly Category[] = ['recipe', 'edit', 'picture', 'sound', 'material', 'tool'];
const ORDER = [...CATEGORIES].sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b));
/* what is sifted by, within a kind; '': all of it */
type Sift = Category | 'f' | 'm' | '';
/* how many are drawn before the rest is come to */
const PAGE = 60;
const plain = (text: string) => text.toLowerCase().replace(/\s+/g, '');
/* where it was when it was put away */
let last: { kind: Kind; sift: Sift; top: number } = { kind: 'picks', sift: '', top: 0 };

/** All there is of each kind; null: it is still being read. */
function useAll(things: Things): Readonly<Record<Exclude<Kind, 'picks'>, readonly Thing[] | null>> {
  const t = useT();
  const language = useLanguage();
  const voices = useLibraryVoices(), services = useServices(), { folders, ready } = useLibraryPlaces();
  const [root, setRoot] = React.useState<string | null>(null);
  React.useEffect(() => { let live = true; void api.locations().then(({ saved }) => { if (live) setRoot(saved.path); }, () => { if (live) setRoot(''); }); return () => { live = false; }; }, []);
  return React.useMemo(() => {
    const access = voiceAccess(voices?.providers ?? [], services), by = new Map((voices?.providers ?? []).map((service) => [service.id, service]));
    const mine = language.split('-')[0]!;
    const spoken = [...(voices?.voices ?? [])].filter((voice) => !voice.pair && by.has(voice.provider)).sort((a, b) => Number(languageOf(b) === mine) - Number(languageOf(a) === mine) || Number(Boolean(b.featured)) - Number(Boolean(a.featured)));
    return {
      skills: things.waiting && !things.skills.length ? null : things.skills,
      voices: voices ? spoken.map((voice) => voiceThing(voice, by.get(voice.provider)!, access[voice.provider], voiceWords(voice, language, t, languageOf(voice) !== mine))) : null,
      workbenches: things.workbenches, connectors: things.waiting && !things.connectors.length ? null : things.connectors,
      folders: ready && root !== null ? folders.flatMap((folder) => { const path = folder.link?.to ?? localMediaPaths(root, [folder.path], true)[0]; return path ? [folderThing(path, folder.name)] : []; }) : null,
      links: sitesFor(language).map((site) => linkThing(site.address, language === 'zh-CN' ? site.name.zh : site.name.en)),
      words: t('homePage.phrases').split('|').map((words) => wordsThing(words, '')),
    };
  }, [things, voices, services, folders, ready, root, language]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** An address, or words one says often, written here to be on the home. */
function Written({ kind, onAdd }: { kind: 'links' | 'words'; onAdd: (thing: Thing) => void }) {
  const t = useT();
  const [said, setSaid] = React.useState(''), [name, setName] = React.useState(''), [wrong, setWrong] = React.useState(false);
  const first = React.useRef<HTMLInputElement>(null);
  const add = () => {
    const address = kind === 'links' ? addressOf(said) : '';
    const thing = kind === 'words' ? (said.trim() ? wordsThing(said, name) : null) : address ? linkThing(address, name) : null;
    if (!thing || !isThing(thing.id)) { setWrong(true); first.current?.focus(); return; }
    onAdd(thing);
    setSaid(''); setName(''); setWrong(false);
    first.current?.focus();
  };
  return (
    <form className={css.written} onSubmit={(event) => { event.preventDefault(); add(); }} data-written={kind}>
      <input ref={first} value={said} aria-invalid={wrong || undefined} placeholder={t(`homePage.${kind}Said`)} aria-label={t(`homePage.${kind}Said`)} spellCheck={false} onChange={({ target }) => { setSaid(target.value); setWrong(false); }} />
      <input value={name} placeholder={t('homePage.nameIt')} aria-label={t('homePage.nameIt')} spellCheck={false} onChange={({ target }) => setName(target.value)} />
      <button type="submit" disabled={!said.trim()}>{t('homePage.putOn')}</button>
      {wrong ? <p role="alert">{t(`homePage.${kind}Wrong`)}</p> : null}
    </form>
  );
}

/** What a tool does here, the same from one drawing to the next, so that only those that change are drawn again. */
interface Does { see: (thing: Thing) => void; hear: (thing: Thing) => void; use: (thing: Thing) => void; pin: (thing: Thing) => void }
interface OneProps {
  thing: Thing;
  /** it stands on the home; it is in what is being written */
  here: boolean; inIt: boolean;
  /** it can be heard; it is heard now, or being got */
  heard: boolean; sounds: 'on' | 'coming' | undefined;
  does: Does;
}

function Use({ thing, inIt, does }: Pick<OneProps, 'thing' | 'inIt' | 'does'>) {
  const t = useT();
  const words = t(isWorkbench(thing) || isLink(thing) ? 'homePage.open' : 'homePage.use');
  return (
    <button type="button" className={css.use} data-in={inIt || undefined} aria-label={inIt ? t('homePage.inIt').replace('{name}', thing.name) : `${words} ${thing.name}`} title={inIt ? t('homePage.inIt').replace('{name}', thing.name) : undefined} onClick={() => does.use(thing)} data-use={thing.id}>
      {inIt ? <Check size={15} strokeWidth={2.8} aria-hidden /> : words}
    </button>
  );
}

/** A line of its own: its icon, what it is called and does, its pin, and the button that uses it. */
const Row = React.memo(function Row({ thing, here, inIt, heard, sounds, does }: OneProps) {
  const t = useT();
  const more = hasMore(thing), said = thing.kind === 'words' && isKeptThing(thing) ? thing.keep.to : undefined;
  const label = heard ? t(sounds ? 'homePage.quiet' : 'homePage.hear').replace('{name}', thing.name) : more ? t('homePage.viewOne').replace('{name}', thing.name) : undefined;
  return (
    <div className={css.row} data-tool={thing.id} data-sounds={sounds} data-shortcut={!more || undefined}>
      <button type="button" className={css.what} title={said ?? thing.said ?? thing.gist} aria-label={label} {...(more ? { 'data-see': thing.id } : {})} {...(heard ? { 'aria-pressed': Boolean(sounds) } : {})}
        onClick={() => (heard ? does.hear : more ? does.see : does.use)(thing)}>
        <span className={css.face}>
          <ThingIcon thing={thing} size={48} />
          {heard ? <u data-hear={sounds ?? ''}>{sounds === 'coming' ? <Loader2 size={18} className="animate-spin" aria-hidden /> : sounds ? <Pause size={17} fill="currentColor" strokeWidth={0} aria-hidden /> : <Play size={17} fill="currentColor" strokeWidth={0} aria-hidden />}</u> : null}
        </span>
        <span>{said ? <q>{said}</q> : <><b>{thing.name.split(' · ')[0]}</b><small>{thing.gist}</small></>}</span>
      </button>
      <button type="button" className={css.pin} aria-pressed={here} aria-label={t(here ? 'homePage.takeOffOne' : 'homePage.putOnOne').replace('{name}', thing.name)} title={t(here ? 'homePage.takeOff' : 'homePage.putOn')} onClick={() => does.pin(thing)} data-pin={thing.id}><Pin size={15} strokeWidth={1.9} fill={here ? 'currentColor' : 'none'} aria-hidden /></button>
      <Use thing={thing} inIt={inIt} does={does} />
    </div>
  );
});

/** One with a picture of what it makes: the picture, which plays its film under the pointer, and its line under that. */
const Card = React.memo(function Card(props: OneProps) {
  const { thing, does } = props, t = useT(), { playing, on } = usePlaying();
  return (
    <div className={css.card} {...on}>
      <button type="button" className={css.picture} tabIndex={-1} aria-label={t('homePage.viewOne').replace('{name}', thing.name)} onClick={() => does.see(thing)}><ThingCover thing={thing} playing={playing} /></button>
      <Row {...props} />
    </div>
  );
});

/** The first of them all, across the whole of the page. */
function Hero({ thing, inIt, does }: OneProps) {
  const t = useT(), { playing, on } = usePlaying();
  return (
    <div className={css.hero} data-tool={thing.id} {...on}>
      <button type="button" aria-label={t('homePage.viewOne').replace('{name}', thing.name)} onClick={() => does.see(thing)} data-see={thing.id}>
        <i>{hasCover(thing) ? <ThingCover thing={thing} playing={playing} /> : null}</i>
        <span><ThingIcon thing={thing} size={60} /><b>{thing.name}</b><small>{thing.gist}</small></span>
      </button>
      <Use thing={thing} inIt={inIt} does={does} />
    </div>
  );
}

export function ToolsPanel({ things, on, using, hearing, covered, onView, onUse, onToggle, onClose }: {
  things: Things;
  /** what stands on the home; what is in what is being written */
  on: ReadonlySet<ThingId>; using: ReadonlySet<ThingId>;
  hearing: Hearing;
  /** a dialog is over it, whose keys they are */
  covered: boolean;
  /** what one is, and the ones it stands with here */
  onView: (thing: Thing, among: readonly Thing[]) => void;
  onUse: (thing: Thing) => void; onToggle: (thing: Thing) => void; onClose: () => void;
}) {
  const t = useT();
  const kinds = useAll(things);
  const [kind, setKind] = React.useState<Kind>(last.kind);
  const [sift, setSift] = React.useState<Sift>(last.sift);
  const [asked, setAsked] = React.useState('');
  const [many, setMany] = React.useState(() => PAGE + Math.ceil(last.top / 72) * 3);
  const panel = React.useRef<HTMLDivElement>(null), list = React.useRef<HTMLDivElement>(null), search = React.useRef<HTMLInputElement>(null);
  const words = plain(asked);

  /* ── what is shown ── */
  const first = things.popular.find(({ id }) => id === FIRST);
  const sections = React.useMemo((): readonly Section[] | null => {
    const named = (id: Kind) => t(called(id));
    if (words) {
      const has = (text: string) => plain(text).includes(words);
      return KINDS.flatMap((id): Section[] => {
        if (id === 'picks') return [];
        /* those named so before those only told of so, or made by one named so */
        const found = (kinds[id] ?? []).filter((thing) => has(`${thing.name}${thing.said ?? thing.gist}`) || has(thing.id.slice(thing.id.indexOf(':') + 1))).sort((a, b) => Number(has(b.name)) - Number(has(a.name)));
        return found.length ? [{ title: named(id), to: id, things: found.slice(0, 9) }] : [];
      });
    }
    if (kind === 'picks') {
      /* what people like, each once; then some of each kind that is none of those */
      const liked = things.popular.filter(({ id }) => id !== FIRST).slice(0, 9), told = new Set([FIRST, ...liked.map(({ id }) => id)]);
      const some = (id: Exclude<Kind, 'picks'>, n: number, of?: (thing: Thing) => boolean): Section[] => { const all = (kinds[id] ?? []).filter((thing) => !told.has(thing.id) && (!of || of(thing))).slice(0, n); return all.length ? [{ title: named(id), to: id, things: all, ...(of ? { cards: true } : {}) }] : []; };
      return [...(liked.length ? [{ title: t('homePage.popular'), things: liked }] : []), ...some('skills', 3, hasCover), ...some('voices', 6), ...some('connectors', 6)];
    }
    const all = kinds[kind];
    if (!all) return null;
    if (kind === 'skills' || kind === 'connectors') return ORDER.filter((category) => !sift || sift === category).flatMap((category) => { const some = all.filter((thing) => categoryOf(thing) === category); return some.length ? [{ ...(sift ? {} : { title: t(`assetDrawer.skillCat_${category}`) }), things: some }] : []; });
    return [{ things: kind === 'voices' && sift ? all.filter((thing) => isKeptThing(thing) && thing.keep.sort === sift) : all }];
  }, [kinds, things.popular, kind, sift, words, t]);
  /* what it is sifted by, each only where there is some of it */
  const sifts: readonly (readonly [Sift, string])[] = words ? [] : kind === 'voices' ? [['', t('homePage.all')], ['f', t('chatPick.voice_female')], ['m', t('chatPick.voice_male')]]
    : kind === 'skills' || kind === 'connectors' ? [['', t('homePage.all')] as const, ...ORDER.filter((category) => kinds[kind]?.some((thing) => categoryOf(thing) === category)).map((id) => [id, t(`assetDrawer.skillCat_${id}`)] as const)] : [];

  /* ── where one is in it: it begins at the top of another kind, and comes back where it was ── */
  const top = React.useRef(last.top), was = React.useRef('');
  React.useLayoutEffect(() => {
    const now = `${kind} ${sift} ${words}`;
    if (was.current === now || !sections) return;
    list.current?.scrollTo({ top: was.current ? 0 : top.current });
    if (was.current) setMany(PAGE);
    was.current = now;
  }, [kind, sift, words, sections]);
  React.useEffect(() => { last = { kind, sift, top: words ? 0 : top.current }; }, [kind, sift, words]);
  const go = (next: Kind) => { setAsked(''); setSift(''); setKind(next); };

  /* ── how it is left ── */
  const latest = React.useRef({ onClose, covered });
  latest.current = { onClose, covered };
  React.useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    search.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || latest.current.covered || document.querySelector('.of-menu')) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); latest.current.onClose(); return; }
      if (event.key !== 'Tab') return;
      const stops = [...(panel.current?.querySelectorAll<HTMLElement>('button, input') ?? [])].filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.offsetParent);
      const from = stops[0], to = stops.at(-1), at = document.activeElement;
      if (!panel.current?.contains(at) || at === (event.shiftKey ? from : to)) { event.preventDefault(); (event.shiftKey ? to : from)?.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); if (before?.isConnected) before.focus({ preventScroll: true }); };
  }, []);
  const pickFolder = () => { void studioHost?.folders?.pick({ title: t('homePage.pickFolder') }).then((path) => { if (path) { const folder = folderThing(path); if (!on.has(folder.id)) onToggle(folder); } }); };

  const now = React.useRef({ onView, onUse, onToggle, hear: hearing.hear, sections });
  now.current = { onView, onUse, onToggle, hear: hearing.hear, sections };
  const does = React.useMemo<Does>(() => ({
    see: (thing) => { const { sections: all, onView: show } = now.current; show(thing, all?.find((section) => section.things.includes(thing))?.things.filter(hasMore) ?? []); },
    hear: (thing) => now.current.hear(thing), use: (thing) => now.current.onUse(thing), pin: (thing) => now.current.onToggle(thing),
  }), []);
  const of = (thing: Thing) => ({ thing, here: on.has(thing.id), inIt: using.has(thing.id), heard: hearing.can(thing), sounds: hearing.now?.id === thing.id ? (hearing.now.coming ? 'coming' as const : 'on' as const) : undefined, does });
  let left = many;
  return createPortal(
    <div className={css.shade} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }} onDragOver={(event) => event.stopPropagation()} onDrop={(event) => event.stopPropagation()}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={t('homePage.allTools')} className={css.panel} data-home-tools="">
        <nav aria-label={t('homePage.allTools')}>
          <h2>{t('homePage.allTools')}</h2>
          <label><Search size={15} strokeWidth={2} aria-hidden /><input ref={search} value={asked} placeholder={t('homePage.search')} aria-label={t('homePage.search')} spellCheck={false} onChange={({ target }) => setAsked(target.value)} />
            {asked ? <button type="button" aria-label={t('homePage.clear')} onClick={() => { setAsked(''); search.current?.focus(); }}><X size={10} strokeWidth={3} aria-hidden /></button> : null}</label>
          {GROUPS.map((group) => (
            <div key={group.id}>
              {group.id ? <h3>{t(`homePage.group_${group.id}`)}</h3> : null}
              {group.kinds.map((id) => <button key={id} type="button" aria-current={!words && kind === id ? 'true' : undefined} onClick={() => go(id)} data-kind={id}><Mark kind={id} /><span>{t(called(id))}</span></button>)}
            </div>
          ))}
        </nav>
        <main>
          <button type="button" className={css.close} aria-label={t('chatHome.close')} onClick={onClose} data-tools-close=""><X size={15} strokeWidth={2.4} aria-hidden /></button>
          <div ref={list} className={css.all} onScroll={({ currentTarget: el }) => { top.current = el.scrollTop; if (!words) last = { ...last, top: el.scrollTop }; if (el.scrollTop + el.clientHeight > el.scrollHeight - 700) setMany((n) => n + PAGE); }}>
            <header>
              <div><h1>{t(words ? 'homePage.found' : called(kind))}</h1>{words || kind === 'picks' ? null : <p>{t(`homePage.about_${kind}`)}</p>}</div>
              {!words && kind === 'folders' && studioHost?.folders ? <button type="button" onClick={pickFolder} data-pick-folder=""><FolderPlus size={16} strokeWidth={1.8} aria-hidden />{t('homePage.pickFolder')}</button> : null}
              {!words && kind === 'workbenches' ? <button type="button" onClick={() => { onClose(); openPlugins({ line: 'plugins', sub: 'editors' }); }} data-to-store="">{t('homePage.morePlugins')}</button> : null}
            </header>
            {sifts.length > 2 ? <div className={css.sifts} role="tablist" aria-label={t(called(kind))}>{sifts.map(([id, name]) => <button key={id} type="button" role="tab" aria-selected={sift === id} onClick={() => setSift(id)} data-sort={id}>{name}</button>)}</div> : null}
            {!words && (kind === 'links' || kind === 'words') ? <Written key={kind} kind={kind} onAdd={(thing) => { if (!on.has(thing.id)) onToggle(thing); }} /> : null}
            {!words && kind === 'picks' && first ? <Hero {...of(first)} /> : null}
            {sections === null ? <div className={css.rows} aria-busy="true">{Array.from({ length: 15 }, (_, i) => <span key={i} className={css.coming} />)}</div> : sections.map((section) => {
              const some = section.things.slice(0, Math.max(0, left));
              left -= some.length;
              return some.length ? (
                <section key={section.title ?? 'all'}>
                  {section.title ? <h4>{section.title}{section.to ? <button type="button" onClick={() => go(section.to!)} data-all={section.to}>{t('homePage.all')}<ChevronRight size={14} strokeWidth={2} aria-hidden /></button> : null}</h4> : null}
                  <div className={section.cards ? css.cards : css.rows}>{some.map((thing) => (section.cards ? <Card key={thing.id} {...of(thing)} /> : <Row key={thing.id} {...of(thing)} />))}</div>
                </section>
              ) : null;
            })}
            {sections && !sections.some((section) => section.things.length) ? (
              <div className={css.none}>
                <p>{t(words ? 'homePage.none' : `homePage.none_${kind === 'folders' ? kind : 'any'}`)}</p>
                {words ? <><p>{t('homePage.notTools')}</p><button type="button" onClick={() => { onClose(); sideHistory.open({ page: 'library', place: null, at: '' }); }} data-to-library="">{t('homePage.toLibrary')}</button></> : null}
              </div>
            ) : null}
          </div>
        </main>
      </div>
    </div>,
    document.body,
  );
}
