/**
 * Chat's home (lib/app-mode), which New project in its sidebar opens: where someone who has never made a film has one
 * in a press or two. It is the person's own page, as a browser's new tab is: a line to say it on, with photos and
 * videos, and under it the few tools they come for, as icons (Pad), over a picture they like (HomeWall). How it looks
 * is changed on a card, which the brush at its corner opens (HomeCard); all the other tools are on a panel, behind the
 * last of the icons (ToolsPanel), to be used from there or put here. Both are kept in lib/home-page. Neither moves
 * anything on the page.
 *
 * An icon pressed goes into what is being written, as many of them as one likes. Each kind of thing has one place: what
 * was pressed is in a drawer that comes out under the words (Tray), which shows what each does and asks for what it
 * needs; the files one brings are on a line over them; and all of it is sent as any sentence is. What is no part of a
 * sentence is opened instead: a template's dialog, a project, an address. Either way a project is made and its
 * conversation begun with it (lib/scene-begin), which takes the place of this page. What was written and picked here is
 * kept while one looks at something else, and let go once it is a film. What goes into the place to write takes its room
 * from what stands over it: the icons under it stay where they are, so that the next can be pressed. Over New Year the
 * page is dressed for it unless another picture was picked, and the date opens a greeting film (lib/season, SeasonScene).
 *
 * The page has no bar: it runs to the window's top, which still drags the window.
 */
import * as React from 'react';
import { Brush, Plus, Trash2 } from 'lucide-react';
import { api } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { FIRST, LOOK, PICTURES, frostOf, groundOf, homePage, isPicture, sameLook, surfaceOf, thingsFor, type HomeLook, type Keeps, type KeptLook, type ThingId } from '@/lib/home-page';
import { photoOn, useHomePhotos } from '@/lib/home-photo';
import { TAKES, dropped, heldAs, hold, holdFolder, keepNew, letGo, type HeldFile } from '@/lib/held-files';
import { studioHost, type HostDraft, type AddMode } from '@/lib/host';
import { takeHanded } from '@/lib/chat-hand';
import { installError } from '@/lib/install-error';
import { openProject } from '@/lib/navigate';
import { projectNameFrom } from '@/lib/project-name';
import { cardsOn } from '@/lib/scene-cards';
import { asksOf, inSeason, linkIn, madeOf, pickedFirst, siteOf, type Picked } from '@/lib/scenes';
import { newYearOf, seasonOf } from '@/lib/season';
import { joined } from '@/lib/scene-say';
import { sideHistory } from '@/lib/side-history';
import { startOn } from '@/lib/workbench-start';
import { useScriptsConsent } from '../scripts-consent';
import { SidePageFrame } from '../SidePage';
import { Toast, useToast } from '../Toast';
import { Tooltip } from '../Tooltip';
import { ConnectorKeyDialog, connectConnector, useConnectorStates } from '../library/ConnectorPanel';
import { Composer } from './Composer';
import { useFileDialog, useFilesSaid } from './HeldFiles';
import { useHearing } from './hearing';
import { useHolding } from './holding';
import { HomeCard } from './HomeCard';
import { HomeLooks } from './HomeLooks';
import { HomeShelf } from './HomeShelf';
import { HomeTop } from './HomeTop';
import { HomeWall, softOf, useUnder } from './HomeWall';
import { Pad } from './Pad';
import { SceneDialog, type OpenCard } from './SceneDialog';
import { SeasonCities, SeasonGreeting, SeasonSky } from './SeasonScene';
import { ThingDialog } from './ThingDialog';
import { ThingIcon, hasMore, isKeptThing, isLink, isTemplate, isWorkbench, triesOf, useThings, type Thing } from './things';
import { ToolsPanel } from './ToolsPanel';
import { Tray } from './Tray';
import { useBegin } from './use-begin';
import { beginningOf, connects, isSaid, lackingOf, missingOf, placeholderOf, skillFor, takesHeld, turnedOn } from './use-thing';
import { isGoing, projectOfWatched, referenceOfWatched, watching } from './Watched';
import styles from './ChatHome.module.css';
import home from './Home.module.css';

const NOTHING: HostDraft = { text: '', words: '', skills: [] };
/* what is being written, and what is to go into it with what is chosen for each, kept while the home is put away for another */
type Choices = Readonly<Partial<Record<ThingId, Picked>>>;
let kept: { draft: HostDraft; files: readonly HeldFile[]; using: readonly ThingId[]; picked: Choices } = { draft: NOTHING, files: [], using: [], picked: {} };
/* the place to write grows and goes back this long (HomeComposer) */
const GROWS = 300;

/* how many are named for the files held */
const FOR_HELD = 4;
/* the sites a video to follow is on (lib/scenes siteOf) */
const OF_VIDEOS = new Set(['douyin', 'rednote', 'bilibili', 'wechat', 'youtube', 'tiktok', 'instagram', 'x']);

/** What the page comes up with: what it had, and what was picked in the Library for it (lib/chat-hand). */
function comeUp(): typeof kept {
  const handed = takeHanded();
  if (!handed) return kept;
  const { draft } = kept;
  const say = (before: string) => [before.trim(), handed.words].filter(Boolean).join(' ');
  kept = { ...kept, draft: { ...draft, text: say(draft.text), words: say(draft.words) }, files: [...kept.files, ...keepNew(kept.files, handed.files)] };
  return kept;
}

const writable = (el: Element | null) => el instanceof HTMLElement && (el.isContentEditable || el.matches('input, textarea, select'));

/* what is seen in a dialog: a card of OpenFilm's own, or any other thing; and the ones beside it, in the row it was opened from */
interface Opened { card?: OpenCard; thing?: Thing | undefined; among: readonly Thing[] }

export function ChatHome({ onProjects }: { /** the page of every project */ onProjects: () => void }) {
  const t = useT();
  const language = useLanguage();
  const said = useFilesSaid();
  const [day, setDay] = React.useState(() => new Date());
  React.useEffect(() => {
    const midnight = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
    const timer = window.setTimeout(() => setDay(new Date()), midnight.getTime() - Date.now());
    return () => window.clearTimeout(timer);
  }, [day]);
  const season = seasonOf(day);
  const year = newYearOf(day);
  const greeting = season && cardsOn(day, language).find(scene => inSeason(scene, day) && (scene.id === 'new-year-wishes' || scene.instead === 'new-year-wishes'));
  const [draft, setDraft] = React.useState(() => comeUp().draft);
  const [files, setFiles] = React.useState(kept.files);
  const [using, setUsing] = React.useState(kept.using);
  const [picked, setPicked] = React.useState(kept.picked);
  /* the one in front in the drawer; none said: the last */
  const [front, setFront] = React.useState<ThingId | undefined>(undefined);
  const [opened, setOpened] = React.useState<Opened | null>(null);
  /* what it was opened from, which has the focus again after */
  const origin = React.useRef<HTMLElement | null>(null);
  const show = (next: Opened) => { if (!opened) origin.current = document.activeElement as HTMLElement | null; setOpened(next); };
  /* a new one each time what was written became a film: the composer empty again */
  const [round, setRound] = React.useState(0);
  const [over, setOver] = React.useState(false);
  const { busy, failed, begin } = useBegin();
  const composer = React.useRef<HTMLDivElement>(null);
  const control = React.useRef<{ focus: () => void; say: (words: string) => void }>(null);
  kept = { draft, files, using, picked };
  React.useEffect(() => { sideHistory.here({ page: 'home' }); }, []);

  /* ── the files held ── */
  const keep = (next: readonly HeldFile[]) => {
    const fresh = keepNew(files, next);
    letGo(next.filter((f) => !fresh.includes(f)));
    if (!fresh.length) return;
    setFiles([...files, ...fresh]);
    setWrong(null);
  };
  const pathOf = (file: File) => studioHost?.folders?.pathOf(file) ?? '';
  /* one that is no picture, video or sound is told by its path: with none there is nothing to tell */
  const take = (given: File[], folders: string[] = [], mode?: AddMode) => keep([
    ...hold(given, pathOf).filter((f) => f.kind !== 'file' || f.path).map(f => ({ ...f, mode })),
    ...folders.map(path => ({ ...holdFolder(path), mode })),
  ]);
  const remove = (file: HeldFile) => { letGo([file]); setFiles(files.filter((f) => f !== file)); };
  const dialog = useFileDialog((given) => { take(given); control.current?.focus(); });

  /* ── what stands on it, and how it looks ── */
  const page = React.useSyncExternalStore(homePage.subscribe, homePage.get), { look, keeps } = page;
  const photos = useHomePhotos(), photo = photoOn(photos, look, day);
  const things = useThings(day, keeps);
  const ids = page.things ?? thingsFor(language);
  const shown = ids.filter((id) => things.waiting || things.of(id));
  const toast = useToast();
  /* whether the panel of all the tools is open */
  const [tools, setTools] = React.useState(false);
  /* whether the card is open on which it is chosen how the page looks */
  const [editing, setEditing] = React.useState(false);
  /* the card is there a moment longer than it is open, to be seen going (HomeCard) */
  const [folding, setFolding] = React.useState(false);
  React.useEffect(() => {
    if (editing) { setFolding(true); return undefined; }
    const gone = window.setTimeout(() => setFolding(false), 170);
    return () => window.clearTimeout(gone);
  }, [editing]);
  const brush = React.useRef<HTMLButtonElement>(null);
  const change = (next: Partial<typeof page>) => homePage.set({ ...homePage.get(), ...next });
  /* these stand on it, in this order; of those that need it, what is kept (one in what is being written still is) */
  const stand = (order: readonly ThingId[], fresh?: Thing) => {
    const had = homePage.get().keeps, all: Keeps = fresh && isKeptThing(fresh) ? { ...had, [fresh.id]: fresh.keep } : had, stays = new Set([...order, ...using]);
    change({ things: order, keeps: Object.fromEntries(Object.entries(all).filter(([id]) => stays.has(id as ThingId))) });
  };
  const lookAs = (part: Partial<HomeLook>) => change({ look: { ...homePage.get().look, ...part } });
  const undoable = (words: string) => { const before = homePage.get(); return () => toast.show(words, { label: t('homePage.undo'), run: () => homePage.set(before) }); };
  const takeOff = (thing: Thing) => { const tell = undoable(t('homePage.tookOff').replace('{name}', thing.name)); stand(ids.filter((id) => id !== thing.id)); tell(); };
  const toggle = (thing: Thing) => { if (ids.includes(thing.id)) stand(ids.filter((id) => id !== thing.id)); else stand([...ids, thing.id], thing); };
  /* those not known here now keep their place at the end */
  const reorder = (order: readonly ThingId[]) => stand([...order, ...ids.filter((id) => !order.includes(id))]);
  /* how it looks as it came; what stands on it is the person's */
  const reset = () => { const tell = undoable(t('homePage.didReset')); change({ look: LOOK }); tell(); };
  const changed = !sameLook(look, LOOK);
  /* looks of one's own, kept to come back to */
  const keepLook = () => change({ kept: [...homePage.get().kept, { id: Date.now().toString(36), look: homePage.get().look }] });
  const dropLook = (gone: KeptLook) => change({ kept: homePage.get().kept.filter(({ id }) => id !== gone.id) });
  const seasonal = season && look.wall === 'season' ? season : null;
  /* the season's when it is over, or one's own picture where there is none (any more): the first of the pictures */
  const wall = (look.wall === 'season' && !season) || (look.wall === 'own' && photo === null) ? { ...look, wall: PICTURES[0] } : look;
  const dark = useDark(), frost = frostOf(wall);
  const ground = groundOf(wall, dark, photo?.tone);
  /* what stands on it as a surface is by day or by night as the app is, unless what is behind it asks for the other */
  const surface = surfaceOf(wall, ground, dark), sheet = { 'data-sheet': surface ?? (dark ? 'dark' : 'light'), 'data-theme': surface };
  useUnder(!look.under || wall.wall === 'none' ? false : seasonal ? 'season' : 'wall');

  /* ── those picked for what is written ── */
  const used = using.flatMap((id) => things.of(id) ?? []);
  /* asked for what is missing: it shakes, again each time; and what is, in words */
  const [asked, setAsked] = React.useState(0);
  const [wrong, setWrong] = React.useState<string | null>(null);
  /* what takes a moment before it can begin: all of it, or the one connector being signed in to */
  const [getting, setGetting] = React.useState<ThingId | 'all' | null>(null);
  const consent = useScriptsConsent();
  const connectors = useConnectorStates();
  const stateOf = (thing: Thing) => (thing.kind === 'plugin' ? connectors?.get(thing.plugin.connector ?? thing.plugin.id) : undefined);
  const unconnected = (thing: Thing) => connects(thing) && !stateOf(thing)?.connected;
  const write = () => requestAnimationFrame(() => control.current?.focus());
  const hearing = useHearing();
  const use = (next: Thing) => {
    /* one that is not on the home is known here by what is kept of it */
    if (isKeptThing(next)) change({ keeps: { ...homePage.get().keeps, [next.id]: next.keep } });
    if (!using.includes(next.id)) setUsing([...using, next.id]);
    setFront(next.id);
    if (next.kind === 'scene') setPicked((now) => ({ ...now, [next.id]: now[next.id] ?? pickedFirst(next.scene, language) }));
    setAsked(0);
    setWrong(null);
    write();
  };
  const putAway = (gone: ThingId) => {
    /* the one beside it comes to the front */
    if (gone === (front ?? using.at(-1))) setFront(using[using.indexOf(gone) + 1] ?? using[using.indexOf(gone) - 1]);
    if (hearing.now?.id === gone) { const heard = things.of(gone); if (heard) hearing.hear(heard); }
    setUsing(using.filter((id) => id !== gone)); setPicked(({ [gone]: _, ...rest }) => rest); setAsked(0); setWrong(null); write();
  };
  /* what one could say to it is written after what was; another of its sentences takes the place of the one before */
  const sayTo = (words: string, thing: Thing) => {
    const now = draft.text.trim(), before = triesOf(thing, language, t).find((line) => line !== words && now.includes(line));
    if (now.includes(words)) { write(); return; }
    control.current?.say(before ? now.replace(before, () => words) : [now, words].filter(Boolean).join(joined(language) ? (/[。！？，；.!?,;]$/.test(now) ? '' : '，') : /[.!?,;]$/.test(now) || !now ? ' ' : '. '));
  };
  const lacking = lackingOf(used, files, draft.words), facing = used.find(({ id }) => id === front) ?? used.at(-1);

  /* ── an icon pressed ── */
  const [making, setMaking] = React.useState(false);
  /** A project with nothing in it, on `workbench` when one was asked for. */
  const blank = (workbench?: string) => {
    if (making) return;
    setMaking(true);
    void api.newProject(t('project.untitled')).then((project) => { if (workbench) startOn(project.id, workbench); openProject(project.id); }, () => toast.showError(t('projects.localProjectFailed'))).finally(() => setMaking(false));
  };
  const press = (next: Thing) => {
    setEditing(false);
    /* a template is seen before it is used: its own dialog takes the pictures and lays them out */
    if (next.kind === 'scene' && isTemplate(next)) { view(next); return; }
    if (isWorkbench(next)) { blank(next.plugin.workbench); return; }
    if (isKeptThing(next) && !isSaid(next)) {
      const to = next.keep.to ?? '';
      if (next.kind === 'project') openProject(to);
      else if (next.kind === 'link') window.open(to, '_blank', 'noopener');
      /* a folder is held as one picked is; pressed again it is let go */
      else if (next.kind === 'folder') { const held = files.find((file) => file.key === to); if (held) remove(held); else take([], [to]); write(); }
      else control.current?.say([draft.text.trim(), to].filter(Boolean).join(' '));
      return;
    }
    if (using.includes(next.id)) putAway(next.id); else use(next);
  };
  const holding = useHolding({ ids: shown, onPlace: (order) => reorder(order), onUse: (next) => { if (!using.includes(next.id)) press(next); }, onOff: takeOff });
  /** All there is to say of one, in a dialog that plays what it makes; `among`: the ones it stands with, a step away there. */
  const view = (thing: Thing, among: readonly Thing[] = []) => {
    if (thing.kind !== 'scene') { show({ thing, among }); return; }
    const { look: way } = thing.scene, chosen = way && picked[thing.id]?.[way];
    show({ card: { scene: thing.scene, ...(chosen ? { look: chosen } : {}), pasted: linkIn(draft.words) }, thing, among });
  };
  const viewOf = (thing: Thing) => (hasMore(thing) ? () => view(thing) : undefined);

  const done = () => { setDraft(NOTHING); setFiles([]); setUsing([]); setPicked({}); setAsked(0); setWrong(null); setRound((n) => n + 1); };
  const connect = async (thing: Thing): Promise<boolean> => {
    const id = await turnedOn(thing);
    if (!id) return true;
    const result = await connectConnector(id);
    /* one that asks for a key has it asked for on a card of its own */
    if (result && !result.ok && !result.needsKey && !result.cancelled) setWrong(result.error);
    return Boolean(result?.ok);
  };
  /** What takes a moment before it can begin (a skill got, a connector signed in to), then `next`. */
  const prepare = (what: ThingId | 'all', first: () => Promise<(() => void) | null>) => {
    setGetting(what);
    setWrong(null);
    void first().then((next) => next?.(), (error: unknown) => setWrong(installError(error, t))).finally(() => setGetting(null));
  };
  const send = (written: HostDraft) => {
    if (!used.length) {
      const { text, words, skills, refs } = written;
      begin({ name: projectNameFrom(words || (skills[0]?.title ?? ''), t('project.untitled')), text: text.trim(), skills, refs, files }, done);
      return;
    }
    const [first] = lacking, missing = missingOf(used, files, written.words, t);
    if (first || missing) {
      /* the one that wants for it is come to */
      const wants = used.find((thing) => lackingOf([thing], files, written.words).length);
      if (wants) setFront(wants.id);
      setAsked((n) => n + 1);
      setWrong(missing);
      if (first && first.ask !== 'video') dialog.open(TAKES[first.ask]);
      return;
    }
    /* a link to a video to follow: what was sent waits until it was watched. Where nothing came of that, why is said first */
    const follows = used.some((thing) => thing.kind === 'scene' && thing.scene.needs === 'video') && !files.some(({ kind }) => kind === 'video') ? linkIn(written.words) : '';
    const go = () => prepare('all', async () => {
      const going = isGoing(watching.get()), watched = follows ? await watching.settled(follows) : null;
      if (follows && !watched && going && watching.get()?.why !== 'left') return null;
      const skills = new Map<ThingId, NonNullable<Awaited<ReturnType<typeof skillFor>>>>();
      for (const thing of used) {
        if (unconnected(thing)) { setFront(thing.id); if (!(await connect(thing))) return null; } else await turnedOn(thing);
        const skill = await skillFor(thing);
        if (skill) skills.set(thing.id, skill);
      }
      const first = beginningOf(used, { draft: written, files, picked, skills }, said, language, t);
      return () => begin({ ...first, ...(watched ? { name: projectOfWatched(watched, t), refs: [...first.refs, referenceOfWatched(watched, t)] } : {}), files }, done);
    });
    /* each that is not on this computer yet is asked about before it is got */
    used.reduceRight((next, thing) => (thing.kind === 'skill' && thing.skill.installed === false ? () => consent.ask(thing.skill, next) : next), go)();
  };

  /* ── what what is held, or a link pasted, is good for ── */
  const link = siteOf(linkIn(draft.words));
  const hints = React.useMemo(() => {
    if (using.length) return [];
    if (OF_VIDEOS.has(link)) return [things.of(FIRST)].flatMap((one) => one ?? []);
    return madeOf(things.scenes, heldAs(files), day).slice(0, FOR_HELD).flatMap((scene) => things.of(`scene:${scene.id}`) ?? []);
  }, [using, link, files, things, day]);

  /* ── the place to write takes its room from what stands over it (ChatHome.module.css `.hero[data-filled]`) ── */
  const hero = React.useRef<HTMLDivElement>(null);
  const empty = !using.length && !files.length && !draft.text;
  const [filled, setFilled] = React.useState(!empty);
  React.useEffect(() => {
    if (!empty) { setFilled(true); return undefined; }
    const back = window.setTimeout(() => setFilled(false), GROWS);
    return () => window.clearTimeout(back);
  }, [empty]);
  React.useLayoutEffect(() => {
    const el = hero.current;
    if (!el || filled || !empty) return undefined;
    const measure = () => el.style.setProperty('--rest', `${el.offsetHeight}px`);
    const seen = new ResizeObserver(measure);
    measure();
    seen.observe(el);
    return () => seen.disconnect();
  }, [filled, empty]);

  /* ── by the keys, wherever on the page one is: what is typed goes to the place to write ── */
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.length !== 1 || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const at = document.activeElement;
      if (writable(at) || (event.key === ' ' && at instanceof HTMLButtonElement) || (at && at !== document.body && (!at.closest('[data-chat-home]') || at.closest('[data-home-look], [data-home-tray]'))) || document.querySelector('[aria-modal="true"], .of-menu')) return;
      control.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  /* the last picked is put away by Backspace too, with nothing written before it; down from an empty place to write are
     the icons */
  const onKey = (event: React.KeyboardEvent) => {
    if ((event.target as Element).closest('[data-home-tray]')) return;
    if (event.key === 'ArrowDown' && !draft.text && !event.defaultPrevented && !event.altKey && writable(event.target as Element) && !document.querySelector('.of-menu')) {
      event.preventDefault();
      document.querySelector<HTMLElement>('[data-home-pad] [data-open]')?.focus();
      return;
    }
    const last = using.at(-1);
    if (!last || event.key !== 'Backspace' || draft.text) return;
    event.preventDefault();
    event.stopPropagation();
    putAway(last);
  };

  const holdsFiles = (event: React.DragEvent) => event.dataTransfer.types.includes('Files');
  const wants = used.flatMap((thing) => (thing.kind === 'scene' ? asksOf(thing.scene) : [])).find((ask) => ask in TAKES);
  const unfit = takesHeld(used, files) ? null : wants ? t('chatHome.wrong').replace('{what}', t(`chatHome.what_${wants}`)) : t('chatHome.wrongNone');
  const trouble = failed ?? wrong ?? unfit;
  /* the ones beside what is seen in the dialog */
  const beside = (by: 1 | -1) => { const at = opened?.thing ? opened.among.findIndex(({ id }) => id === opened.thing!.id) : -1, next = at < 0 ? undefined : opened!.among[at + by]; return next ? () => view(next, opened!.among) : undefined; };
  /* those in what is being written; those that stand here, for the small pages of the card; and what the last of the icons
     shows of what is behind it: the first of the tools that are not here */
  const inIt = new Set<ThingId>([...using, ...files.filter((file) => file.folder).map((file): ThingId => `folder:${file.key}`)]);
  const standing = React.useMemo(() => shown.flatMap((id) => things.of(id) ?? []), [things, shown.join(' ')]); // eslint-disable-line react-hooks/exhaustive-deps
  const more = things.popular.filter(({ id }) => !ids.includes(id)).slice(0, 4);
  const stood = (thing: Thing) => ({ on: ids.includes(thing.id), toggle: () => toggle(thing) });
  const close = () => setOpened(null);
  return (
    <SidePageFrame kind="home" data={{ 'data-chat-home': '' }}>
      <div className={home.page} data-wall={wall.wall} data-picture={wall.wall === 'own' || isPicture(wall.wall) || undefined} data-ink={ground?.ink} data-glass={look.glass} data-shape={look.shape} data-font={look.font} data-season={seasonal ?? undefined} data-carrying={holding.held?.over ?? (holding.held ? '' : undefined)}
        style={{ '--wide': look.wide / 100, '--corner': `${look.round}px`, '--place': `${look.place}vh`, '--title': look.title / 100 } as React.CSSProperties}>
        <HomeWall look={wall} photo={photo} veil={ground?.veil ?? 'none'} />
        <div className="side-page-drag" />
        <div className={styles.body} data-scroller="" data-over={over || undefined}
          onDragOver={(event) => { if (!holdsFiles(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(true); }}
          onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
          onDrop={(event) => {
            if (!holdsFiles(event)) return;
            event.preventDefault();
            setOver(false);
            /* a folder is pointed at where it is */
            const { files: given, folders } = dropped(event.dataTransfer);
            take(given, folders.map(({ file }) => pathOf(file)).filter(Boolean));
          }}>
          <div className={styles.home} lang={language} data-season={seasonal ?? undefined} data-chat-home-page="">
            <div ref={hero} className={styles.hero} data-filled={filled || !empty || undefined}>
              {seasonal ? <SeasonSky /> : null}
              {seasonal && (frost || look.light) ? <i className={home.frosted} style={{ '--soft': `${softOf(frost) / 2}px`, '--film': frost / 100, '--lit': Math.max(0, look.light) / 100, '--dim': Math.max(0, -look.light) / 100 } as React.CSSProperties} aria-hidden /> : null}
              <div className={styles.over}>
                <h1>
                  {seasonal && look.top === 'question' ? (
                    <>
                      {greeting && <SeasonGreeting year={year} label={t('chatHome.newYearCard')} onOpen={() => show({ card: { scene: greeting }, thing: things.of(`scene:${greeting.id}`), among: [] })} />}
                      <span>{t(`chatHome.greeting_${seasonal}`)}</span>
                    </>
                  ) : <HomeTop look={look} />}
                </h1>
              </div>
              <div ref={composer} className={styles.say} {...sheet} data-chat-home-composer="" onKeyDown={onKey}
                data-composing={Boolean(draft.text || files.length || draft.skills.length || busy || over || opened) || undefined}>
                <Composer key={round} draft={draft} onDraft={setDraft} files={files} onFiles={(given, mode) => take(given, [], mode)} onAssets={keep} onFolder={(path, mode) => take([], [path], mode)} onRemove={remove} busy={busy || getting === 'all'} slim={!seasonal || used.length > 0} control={control}
                  use={facing && placeholderOf(facing, language, t)} onSend={send} />
                <Tray things={used} front={front} onFront={setFront} picked={picked} onPick={(id, pick, choice) => setPicked((now) => ({ ...now, [id]: { ...now[id], [pick]: choice } }))}
                  files={files} words={draft.words} onFile={(ask) => dialog.open(TAKES[ask])} asked={asked} hearing={hearing}
                  connector={(thing) => (unconnected(thing) && !stateOf(thing)?.open ? { state: stateOf(thing), busy: Boolean(stateOf(thing)?.signingIn) || getting === thing.id } : null)} onConnect={(thing) => prepare(thing.id, async () => { await connect(thing); return null; })}
                  onSay={sayTo} onView={(thing) => view(thing, used)} onRemove={(thing) => putAway(thing.id)} />
                {seasonal && <SeasonCities />}
                {trouble ? <div className={home.below}><p role="alert" className={styles.failed} data-home-wrong="">{trouble}</p></div> : hints.length ? (
                  <div className={home.below} data-home-hints="">
                    <span>{t(files.length ? 'homePage.goodFor' : 'homePage.goodForLink')}</span>
                    {hints.map((one) => <button key={one.id} type="button" onClick={() => press(one)} data-hint={one.id}><ThingIcon thing={one} size={20} />{one.name}</button>)}
                  </div>
                ) : null}
              </div>
            </div>
            <div className={home.under}>
              <Pad ids={shown} using={inIt} of={things.of} look={look} sheet={sheet} column={composer} waiting={things.waiting} holding={holding} onUse={press} viewOf={viewOf} onRemove={takeOff} onMove={reorder} more={more} onMore={() => { setEditing(false); setTools(true); }} onEdit={() => setEditing(true)} onUp={() => control.current?.focus()} />
              {look.shelf ? <HomeShelf covers={look.covers} onAll={onProjects} /> : null}
            </div>
          </div>
        </div>
        <div className={home.corner} data-home-corner="">
          <button type="button" disabled={making} onClick={() => blank()} data-home-blank=""><Plus size={16} strokeWidth={1.9} aria-hidden /><span>{t('homePage.blank')}</span></button>
          <Tooltip label={editing ? undefined : t('homePage.edit')} side="bottom"><button ref={brush} type="button" aria-label={t('homePage.edit')} aria-expanded={editing} onClick={() => setEditing(!editing)} data-home-edit=""><Brush size={17} strokeWidth={1.8} aria-hidden /></button></Tooltip>
        </div>
        {holding.held ? <div className={home.off} data-home-off=""><Trash2 size={17} strokeWidth={1.8} aria-hidden />{t('homePage.dropOff')}</div> : null}
        {editing || folding ? (
          <HomeCard open={editing} trigger={brush} onClose={() => setEditing(false)}>
            <HomeLooks look={look} wall={wall.wall} photos={photos ?? []} photo={photo} year={season ? year : null} dark={dark} things={standing} kept={page.kept} onLook={lookAs} onKeep={keepLook} onDrop={dropLook} onReset={changed ? reset : undefined} />
          </HomeCard>
        ) : null}
      </div>
      {tools ? <ToolsPanel things={things} on={new Set(ids)} using={inIt} hearing={hearing} covered={Boolean(opened)} onView={view} onUse={(thing) => { if (!isLink(thing)) setTools(false); if (!inIt.has(thing.id)) press(thing); }} onToggle={toggle} onClose={() => setTools(false)} /> : null}
      {opened?.card ? <SceneDialog card={opened.card} held={files} stand={opened.thing && stood(opened.thing)} onClose={close} from={origin} onPrevious={beside(-1)} onNext={beside(1)}
        onBegun={(taken) => { setOpened(null); setTools(false); setFiles(files.filter((f) => !taken.includes(f))); setUsing([]); setPicked({}); }} />
        : opened?.thing ? <ThingDialog thing={opened.thing} {...stood(opened.thing)} onStand={stood(opened.thing).toggle} using={using.includes(opened.thing.id)} hearing={hearing} onClose={close} from={origin} onPrevious={beside(-1)} onNext={beside(1)}
          onUse={(words) => { const { thing } = opened; if (!thing) return; close(); setTools(false); if (!words || !using.includes(thing.id)) press(thing); if (words) sayTo(words, thing); }} /> : null}
      {dialog.input}
      {consent.dialog}
      <ConnectorKeyDialog />
      <Toast toast={toast.current} />
    </SidePageFrame>
  );
}

/** Whether the app is dark now, whichever way that was chosen (components/settings/theme `<html data-theme>`). */
function useDark(): boolean {
  return React.useSyncExternalStore((on) => {
    const seen = new MutationObserver(on);
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => seen.disconnect();
  }, () => document.documentElement.dataset.theme === 'dark');
}
