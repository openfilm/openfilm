/**
 * What there is to put on Chat's home, on a panel of its own over the page: whatever one comes back to, by what it is, at
 * the side, or searched all at once. A press puts one on the home and another takes it off; the panel stays, so that
 * several can be put there one after another, and what is there has a tick. A song, a sound and a voice can be heard
 * first; an address and the words one says often are written here. A press outside it, or Escape, puts it away.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, AudioLines, Check, ChevronRight, Clapperboard, FileStack, Film, Folder, FolderPlus, Globe, LayoutTemplate, Loader2, MessageSquareQuote, PanelsTopLeft, Pause, Play, Plug, Plus, Search, Sparkles, UserRound, WandSparkles, X, type LucideIcon } from 'lucide-react';
import { api } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { addressOf, isThing, type ThingId } from '@/lib/home-page';
import { studioHost } from '@/lib/host';
import { fetchLibraryItem, useLibraryIndex } from '@/lib/library';
import { useLibraryPlaces } from '@/lib/library-places';
import { useRoles } from '@/lib/library-roles';
import { libraryUrl } from '@/lib/library-url';
import { languageOf, sampleUrl, useLibraryVoices, useServices, voiceAccess } from '@/lib/library-voices';
import { useOtherProjects } from '@/lib/other-projects';
import { CATEGORIES, type Category } from '@/lib/plugin-profile';
import { localMediaPaths } from '@/lib/resource-drag';
import { voiceWords } from '../library-page/voice-words';
import { ASSETS, assetThing, folderThing, isAsset, linkThing, projectThing, roleThing, voiceThing, wordsThing, type AssetSort } from './keeps';
import { sitesFor } from './sites';
import { ThingIcon, categoryOf, kindOf, type Thing, type Things } from './things';
import css from './AddPanel.module.css';

const MARKS = {
  picks: Sparkles, skills: WandSparkles, templates: LayoutTemplate, films: Clapperboard, assets: FileStack, voices: AudioLines, roles: UserRound,
  connectors: Plug, workbenches: PanelsTopLeft, folders: Folder, projects: Film, links: Globe, words: MessageSquareQuote,
} as const satisfies Record<string, LucideIcon>;
type Kind = keyof typeof MARKS;
const GROUPS: readonly { id: string; kinds: readonly Kind[] }[] = [
  { id: '', kinds: ['picks'] }, { id: 'make', kinds: ['skills', 'templates', 'films'] }, { id: 'use', kinds: ['assets', 'voices', 'roles'] },
  { id: 'tools', kinds: ['connectors', 'workbenches'] }, { id: 'own', kinds: ['folders', 'projects', 'links', 'words'] },
];
interface Section { title?: string; to?: Kind; things: readonly Thing[] }
/* the skills people come for first: whole films, then what is done to a video of one's own */
const RANK: readonly Category[] = ['recipe', 'edit', 'picture', 'sound', 'material', 'tool'];
const ORDER = [...CATEGORIES].sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b));
/* how many are drawn before the rest is come to */
const PAGE = 60;
const plain = (text: string) => text.toLowerCase().replace(/\s+/g, '');

/** All there is of each kind; null: it is still being read. */
function useAll(things: Things) {
  const t = useT();
  const language = useLanguage();
  const index = useLibraryIndex(), voices = useLibraryVoices(), services = useServices(), roles = useRoles(), projects = useOtherProjects(null), { folders, ready } = useLibraryPlaces();
  const [root, setRoot] = React.useState<string | null>(null);
  React.useEffect(() => { let live = true; void api.locations().then(({ saved }) => { if (live) setRoot(saved.path); }, () => { if (live) setRoot(''); }); return () => { live = false; }; }, []);
  return React.useMemo(() => {
    const access = voiceAccess(voices?.providers ?? [], services), by = new Map((voices?.providers ?? []).map((service) => [service.id, service]));
    const mine = language.split('-')[0]!;
    const spoken = [...(voices?.voices ?? [])].filter((voice) => !voice.pair && by.has(voice.provider)).sort((a, b) => Number(languageOf(b) === mine) - Number(languageOf(a) === mine) || Number(Boolean(b.featured)) - Number(Boolean(a.featured)));
    const assets = (index?.items ?? []).filter(isAsset).map((item) => assetThing(item, language, t));
    /* what of the library is here; while none of it has come, it is still being read (useThings asks again) */
    const come = (some: readonly Thing[]) => (index && (some.length || !index.away) ? some : null);
    return {
      away: Boolean(index?.away),
      kinds: {
        skills: things.waiting && !things.skills.length ? null : things.skills, templates: come(things.templates), films: things.films,
        assets: come(assets), voices: voices ? spoken.map((voice) => voiceThing(voice, by.get(voice.provider)!, access[voice.provider], voiceWords(voice, language, t, languageOf(voice) !== mine))) : null,
        roles: roles?.map((role) => roleThing(role, t(`libraryPage.role_${role.kind}`))) ?? null,
        connectors: things.waiting && !things.connectors.length ? null : things.connectors, workbenches: things.workbenches,
        folders: ready && root !== null ? folders.flatMap((folder) => { const path = folder.link?.to ?? localMediaPaths(root, [folder.path], true)[0]; return path ? [folderThing(path, folder.name)] : []; }) : null,
        projects: projects?.map(projectThing) ?? null,
        links: sitesFor(language).map((site) => linkThing(site.address, language === 'zh-CN' ? site.name.zh : site.name.en)),
        words: t('homePage.phrases').split('|').map((words) => wordsThing(words, '')),
      } satisfies Record<Exclude<Kind, 'picks'>, readonly Thing[] | null>,
      /* where one is heard */
      samples: new Map(spoken.map((voice) => [`voice:${voice.provider}/${voice.id}`, sampleUrl(voice)])),
    };
  }, [things, index, voices, services, roles, projects, folders, ready, root, language]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** One heard at a time; its file is got first where it is not on this computer. */
function useHearing(samples: ReadonlyMap<string, string | null>) {
  const audio = React.useRef<HTMLAudioElement | null>(null), asked = React.useRef('');
  const [now, setNow] = React.useState<{ id: string; coming: boolean } | null>(null);
  const stop = React.useCallback(() => { asked.current = ''; audio.current?.pause(); audio.current = null; setNow(null); }, []);
  React.useEffect(() => stop, [stop]);
  const hear = (thing: Thing) => {
    const on = now?.id === thing.id;
    stop();
    if (on) return;
    asked.current = thing.id;
    setNow({ id: thing.id, coming: true });
    const file = thing.id.slice('asset:'.length);
    const got = thing.kind === 'voice' ? Promise.resolve(samples.get(thing.id) ?? null) : fetchLibraryItem(file).then((here) => (here ? libraryUrl(file) : null));
    void got.then(async (src) => {
      if (asked.current !== thing.id) return;
      if (!src) { stop(); return; }
      const playing = audio.current = new Audio(src);
      playing.onended = stop;
      await playing.play();
      if (asked.current === thing.id) setNow({ id: thing.id, coming: false });
    }).catch(() => { if (asked.current === thing.id) stop(); });
  };
  return { now, hear, can: (thing: Thing) => (thing.kind === 'voice' ? Boolean(samples.get(thing.id)) : thing.kind === 'asset' && 'keep' in thing && thing.keep.sort !== 'sticker') };
}

/** An address, or words one says often, written here. */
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
      <button type="submit" disabled={!said.trim()}>{t('homePage.add')}</button>
      {wrong ? <p role="alert">{t(`homePage.${kind}Wrong`)}</p> : null}
    </form>
  );
}

export function AddPanel({ things, on, viewOf, onToggle, onClose }: {
  things: Things;
  /** what stands on the home, in its order */
  on: ReadonlySet<ThingId>;
  viewOf: (thing: Thing) => (() => void) | undefined;
  onToggle: (thing: Thing) => void; onClose: () => void;
}) {
  const t = useT();
  const { kinds, samples, away } = useAll(things);
  const [kind, setKind] = React.useState<Kind>('picks');
  const [sort, setSort] = React.useState<AssetSort>('music');
  const [asked, setAsked] = React.useState('');
  const [many, setMany] = React.useState(PAGE);
  const { now, hear, can } = useHearing(samples);
  const panel = React.useRef<HTMLDivElement>(null), list = React.useRef<HTMLDivElement>(null), search = React.useRef<HTMLInputElement>(null);
  const words = plain(asked);
  /* what is looked for is the library's, and none of it could be got yet */
  const late = away && (kind === 'assets' || kind === 'templates');

  /* ── what is shown ── */
  const sections = React.useMemo((): readonly Section[] | null => {
    if (words) {
      const has = (text: string) => plain(text).includes(words);
      return GROUPS.flatMap((group) => group.kinds).flatMap((id): Section[] => {
        if (id === 'picks') return [];
        /* those named so before those only told of so, or made by one named so */
        const found = (kinds[id] ?? []).filter((thing) => has(`${thing.name}${thing.said ?? thing.gist}`) || has(thing.id.slice(thing.id.indexOf(':') + 1))).sort((a, b) => Number(has(b.name)) - Number(has(a.name)));
        return found.length ? [{ title: t(`homePage.kind_${id}`), to: id, things: found.slice(0, 9) }] : [];
      });
    }
    if (kind === 'picks') {
      const some = (id: Exclude<Kind, 'picks'>, n: number): Section[] => { const all = kinds[id]?.slice(0, n) ?? []; return all.length ? [{ title: t(`homePage.kind_${id}`), to: id, things: all }] : []; };
      return [...some('skills', 6), ...some('templates', 3), ...some('films', 3), ...some('connectors', 6), ...some('assets', 3), ...some('voices', 3), ...some('links', 3), ...some('words', 3)];
    }
    const all = kinds[kind];
    if (!all) return null;
    if (kind === 'skills' || kind === 'connectors') return ORDER.flatMap((category) => { const some = all.filter((thing) => categoryOf(thing) === category); return some.length ? [{ title: t(`assetDrawer.skillCat_${category}`), things: some }] : []; });
    if (kind === 'assets') return [{ things: all.filter((thing) => 'keep' in thing && thing.keep.sort === sort) }];
    return [{ things: all }];
  }, [kinds, kind, sort, words, t]);
  React.useEffect(() => { list.current?.scrollTo({ top: 0 }); setMany(PAGE); }, [kind, sort, words]);
  const go = (next: Kind) => { setAsked(''); setKind(next); };

  /* ── how it is left ── */
  const latest = React.useRef(onClose);
  latest.current = onClose;
  React.useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    search.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('.of-menu')) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); latest.current(); return; }
      if (event.key !== 'Tab') return;
      const stops = [...(panel.current?.querySelectorAll<HTMLElement>('button, input') ?? [])].filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.offsetParent);
      const first = stops[0], last = stops.at(-1), at = document.activeElement;
      if (!panel.current?.contains(at) || at === (event.shiftKey ? first : last)) { event.preventDefault(); (event.shiftKey ? last : first)?.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); if (before?.isConnected) before.focus({ preventScroll: true }); };
  }, []);
  const view = (show: () => void) => { onClose(); show(); };
  const pickFolder = () => { void studioHost?.folders?.pick({ title: t('homePage.pickFolder') }).then((path) => { if (path) onToggle(folderThing(path)); }); };

  /* those of one's own that are on the home and in no list, to be taken off here as well */
  let left = many;
  const cell = (thing: Thing) => {
    const here = on.has(thing.id), show = viewOf(thing), heard = can(thing), playing = now?.id === thing.id;
    return (
      <div key={thing.id} className={css.cell} data-on={here || undefined}>
        <button type="button" aria-pressed={here} title={thing.said ?? thing.gist} onClick={() => onToggle(thing)} data-add={thing.id}>
          <span data-face=""><ThingIcon thing={thing} size={46} /></span>
          <span><b>{thing.name}</b><small>{thing.gist || kindOf(thing, t)}</small></span>
          <i>{here ? <Check size={14} strokeWidth={2.8} aria-hidden /> : <Plus size={16} strokeWidth={2} aria-hidden />}</i>
        </button>
        {heard ? <button type="button" className={css.hear} data-playing={playing || undefined} aria-label={t(playing ? 'homePage.quiet' : 'homePage.hear').replace('{name}', thing.name)} onClick={() => hear(thing)} data-hear="">{playing ? (now.coming ? <Loader2 size={17} className="animate-spin" aria-hidden /> : <Pause size={17} fill="currentColor" strokeWidth={0} aria-hidden />) : <Play size={17} fill="currentColor" strokeWidth={0} aria-hidden />}</button> : null}
        {show ? <button type="button" className={css.view} title={t('homePage.about')} aria-label={t('homePage.viewOne').replace('{name}', thing.name)} onClick={() => view(show)} data-view=""><ArrowUpRight size={15} strokeWidth={1.9} aria-hidden /></button> : null}
      </div>
    );
  };
  return createPortal(
    <div className={css.shade} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }} onDragOver={(event) => event.stopPropagation()} onDrop={(event) => event.stopPropagation()}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={t('homePage.addTitle')} className={css.panel} data-home-adding="">
        <nav aria-label={t('homePage.addTitle')}>
          <h2>{t('homePage.addTitle')}</h2>
          {GROUPS.map((group) => (
            <div key={group.id}>
              {group.id ? <h3>{t(`homePage.group_${group.id}`)}</h3> : null}
              {group.kinds.map((id) => { const Mark = MARKS[id]; return <button key={id} type="button" aria-current={!words && kind === id ? 'true' : undefined} onClick={() => go(id)} data-kind={id}><Mark size={17} strokeWidth={1.8} aria-hidden /><span>{t(`homePage.kind_${id}`)}</span></button>; })}
            </div>
          ))}
        </nav>
        <main>
          <header>
            <label><Search size={17} strokeWidth={1.9} aria-hidden /><input ref={search} value={asked} placeholder={t('homePage.search')} aria-label={t('homePage.search')} spellCheck={false} onChange={({ target }) => setAsked(target.value)} />
              {asked ? <button type="button" aria-label={t('homePage.clear')} onClick={() => { setAsked(''); search.current?.focus(); }}><X size={13} strokeWidth={2.2} aria-hidden /></button> : null}</label>
            <button type="button" aria-label={t('chatHome.close')} onClick={onClose} data-adding-close=""><X size={18} strokeWidth={1.8} aria-hidden /></button>
          </header>
          <div ref={list} onScroll={({ currentTarget: el }) => { if (el.scrollTop + el.clientHeight > el.scrollHeight - 600) setMany((n) => n + PAGE); }}>
            {words || kind === 'picks' ? null : (
              <div className={css.top}>
                <p>{t(`homePage.about_${kind}`)}</p>
                {kind === 'assets' ? <div role="tablist" aria-label={t('homePage.kind_assets')}>{ASSETS.map((id) => <button key={id} type="button" role="tab" aria-selected={sort === id} onClick={() => setSort(id)} data-sort={id}>{t(`assetDrawer.cat_${id}`)}</button>)}</div> : null}
                {kind === 'folders' && studioHost?.folders ? <button type="button" onClick={pickFolder} data-pick-folder=""><FolderPlus size={16} strokeWidth={1.8} aria-hidden />{t('homePage.pickFolder')}</button> : null}
              </div>
            )}
            {!words && (kind === 'links' || kind === 'words') ? <Written key={kind} kind={kind} onAdd={(thing) => { if (!on.has(thing.id)) onToggle(thing); }} /> : null}
            {sections === null && late ? <p className={css.none}>{t('libraryPage.listAway')}<br />{t('libraryPage.triesAgain')}</p> : null}
            {sections === null ? late ? null : <div className={css.grid} aria-busy="true">{Array.from({ length: 12 }, (_, i) => <span key={i} className={css.coming} />)}</div> : sections.map((section) => {
              const some = section.things.slice(0, Math.max(0, left));
              left -= some.length;
              return some.length ? (
                <section key={section.title ?? 'all'}>
                  {section.title ? <h4>{section.title}{section.to ? <button type="button" onClick={() => go(section.to!)} data-all={section.to}>{t('homePage.all')}<ChevronRight size={14} strokeWidth={2} aria-hidden /></button> : null}</h4> : null}
                  <div className={css.grid}>{some.map(cell)}</div>
                </section>
              ) : null;
            })}
            {sections && !sections.some((section) => section.things.length) ? <p className={css.none}>{t(words ? 'homePage.none' : `homePage.none_${kind === 'roles' || kind === 'folders' || kind === 'projects' ? kind : 'any'}`)}</p> : null}
          </div>
        </main>
      </div>
    </div>,
    document.body,
  );
}
