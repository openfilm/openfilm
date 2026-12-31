/** Chat and canvas share the home page. Keep the composer mounted as the mode changes
 * so that its draft, inline references and selected tools survive a round trip.
 * Under it are the activities and the two rows of OpenFilm's console (lib/home-cards), what the files held are good for
 * before them, and what others made. Each person puts away what they do not want there (HomeParts).
 */
import { KeepsakeSlot } from '@/components/KeepsakeNotice';
import { useKeepsakeScope } from '@/lib/keepsakes';
import * as React from 'react';
import { api } from '@/api';
import { useActivities } from '@/lib/activities';
import { connectService } from '@/studio';
import { setAppMode } from '@/lib/app-mode';
import { useLanguage, useT, type Language } from '@/i18n';
import { FIRST, homePage, isBare, PARTS, type HomePart, type ThingId } from '@/lib/home-page';
import { TAKES, addModeOf, dropped, heldAs, hold, holdFolder, keepNew, letGo, type HeldFile } from '@/lib/held-files';
import { itemByCid, prepareLibraryItem } from '@/lib/library';
import { studioHost, type HostComposerControl, type HostDraft } from '@/lib/host';
import { onHanded, takeHanded } from '@/lib/chat-hand';
import { installError } from '@/lib/install-error';
import { openProject } from '@/lib/navigate';
import { projectNameFrom } from '@/lib/project-name';
import { SCENES } from '@/lib/scene-cards';
import { asksOf, linkIn, madeOf, pickedFirst, siteOf, type Picked } from '@/lib/scenes';
import { placesOf } from '@/lib/scene-begin';
import { joined } from '@/lib/scene-say';
import { newYearOf, seasonOf } from '@/lib/season';
import { createSnow } from '@/lib/snow';
import { startOn } from '@/lib/workbench-start';
import { useScriptsConsent } from '../scripts-consent';
import { SidePageFrame } from '../SidePage';
import { Toast, useToast } from '../Toast';
import { ConnectorKeyDialog, connectConnector, useConnectorStates } from '../library/ConnectorPanel';
import { connectorFailure, ConnectorWebsite } from '../library/ConnectorFailure';
import { CanvasStart } from './CanvasStart';
import { Composer } from './Composer';
import { useFileDialog, useFilesSaid } from './HeldFiles';
import { useHearing } from './hearing';
import { HomeAir } from './HomeAir';
import { HomeTop } from './HomeTop';
import { HomeWall, useUnder } from './HomeWall';
import { measuresOf, standsAs, useLook } from './use-look';
import { HomeStyle } from './HomeStyle';
import { HomeSnow } from './HomeSnow';
import { createHomeMode } from './home-mode';
import { ModeSwitch, Stage } from './HomeStage';
import { FilmTrain } from './FilmTrain';
import { NewYear } from './NewYear';
import { useFestival } from '../festival/campaign';
import { FestivalBanner, FestivalPerks, HomeWishBox, usePerks } from '../festival/FestivalPerks';
import { OpenSource } from './OpenSource';
import { Inspiration } from './Inspiration';
import { isKeptThing, isTemplate, pageOf, triesOf, useThings, type Thing } from './things';
import { Starters } from './Starters';
import { ToolMenu } from './ToolMenu';
import { ToolsPanel, kindOf, listAt, placeOf, type Place } from './ToolsPanel';
import { useDoing } from './tools/do';
import { useTools } from './tools/use-tools';
import { Tray } from './Tray';
import { useBegin } from './use-begin';
import { beginningOf, connects, isSaid, lackingOf, missingOf, placeholderOf, runs, skillFor, takesHeld, turnedOn } from './use-thing';
import { isGoing, projectOfWatched, referenceOfWatched, watching } from './Watched';
import styles from './ChatHome.module.css';
import home from './Home.module.css';

const NOTHING: HostDraft = { text: '', words: '', skills: [] };
/* what is being written, and what is to go into it with what is chosen for each, kept while the home is put away for another */
type Choices = Readonly<Partial<Record<ThingId, Picked>>>;
let kept: { draft: HostDraft; files: readonly HeldFile[]; using: readonly ThingId[]; picked: Choices } = { draft: NOTHING, files: [], using: [], picked: {} };
const NO_HINTS: readonly Thing[] = [];

/* how many are named for the files held */
const FOR_HELD = 4;
/* the sites a video to follow is on (lib/scenes siteOf) */
const OF_VIDEOS = new Set(['douyin', 'rednote', 'bilibili', 'wechat', 'youtube', 'tiktok', 'instagram', 'x']);

/** What the page comes up with: what it had, and what was picked elsewhere for it (lib/chat-hand). */
function comeUp(language: Language): typeof kept {
  const handed = takeHanded();
  if (!handed) return kept;
  const { draft, using, picked } = kept, { uses } = handed, scene = uses && SCENES.find(({ id }) => `scene:${id}` === uses.id);
  /* another link to make a film like takes the place of the one before */
  const link = uses && linkIn(handed.words) === handed.words ? handed.words : '';
  const say = (before: string) => { const old = link && linkIn(before); return old ? before.replace(old, () => link) : [before.trim(), handed.words].filter(Boolean).join(' '); };
  const fresh = keepNew(kept.files, handed.files);
  kept = {
    draft: { ...draft, text: say(draft.text), words: say(draft.words) },
    /* a tool goes by the first of the files it can use: those that came with it */
    files: uses ? [...fresh, ...kept.files] : [...kept.files, ...fresh],
    using: uses ? [...using.filter((id) => id !== uses.id), uses.id] : using,
    picked: uses && scene ? { ...picked, [uses.id]: { ...(picked[uses.id] ?? pickedFirst(scene, language)), ...(scene.look && uses.look ? { [scene.look]: uses.look } : {}) } } : picked,
  };
  return kept;
}

const writable = (el: Element | null) => el instanceof HTMLElement && (el.isContentEditable || el.matches('input, textarea, select'));

export function ChatHome({ onOpenProject }: {
  onOpenProject: (id: string) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const said = useFilesSaid();
  const [day, setDay] = React.useState(() => new Date());
  React.useEffect(() => {
    const midnight = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
    const timer = window.setTimeout(() => setDay(new Date()), midnight.getTime() - Date.now());
    return () => window.clearTimeout(timer);
  }, [day]);
  const [mode] = React.useState(createHomeMode);
  const group = React.useId();
  const [draft, setDraft] = React.useState(() => comeUp(language).draft);
  const [files, setFiles] = React.useState(kept.files);
  const [using, setUsing] = React.useState(kept.using);
  const [picked, setPicked] = React.useState(kept.picked);
  /* the one in front in the drawer; none said: the last */
  const [front, setFront] = React.useState<ThingId | undefined>(undefined);
  /* a new one each time what was written became a film: the composer empty again */
  const [round, setRound] = React.useState(0);
  const [over, setOver] = React.useState(false);
  const { busy, failed, begin } = useBegin();
  const control = React.useRef<HostComposerControl>(null);
  /* the card open by the place to write, put away with what was typed for it; and what is written, as it is right after that */
  const card = React.useRef<{ shut: () => void; record: () => void }>(null);
  const written = React.useRef(draft);
  const onDraft = React.useCallback((next: HostDraft) => { written.current = next; setDraft(next); }, []);
  kept = { draft, files, using, picked };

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
  const take = (given: File[], folders: string[] = [], picked = false) => keep([
    ...hold(given, pathOf).filter((f) => f.kind !== 'file' || f.path).map(f => ({ ...f, mode: picked ? addModeOf(f.kind) : undefined })),
    ...folders.map(path => ({ ...holdFolder(path), mode: picked ? 'link' as const : undefined })),
  ]);
  const remove = (file: HeldFile) => { letGo([file]); setFiles(files.filter((f) => f !== file)); };
  const dialog = useFileDialog((given) => { take(given); control.current?.focus(); });

  const page = React.useSyncExternalStore(homePage.subscribe, homePage.get);
  const things = useThings(day, page.keeps);
  /* ── how it looks ── */
  const look = useLook(day), { now, ground } = look, bare = isBare(now.wall), hides = now.hides;
  useUnder(now.under && !bare);
  /* what stands on the page as a surface, by day or by night as what is behind it asks for */
  const sheets = { 'data-tone': look.sheet, ...(ground ? { 'data-theme': look.sheet } : {}), ...(bare && look.glass === 'solid' ? {} : { 'data-glass': look.glass }) };
  const toast = useToast();
  /* the parts of the home this person has put away; with no activity to tell of there is none to put away */
  const { visible: festivalEnabled, freeChat, preview } = useFestival();
  // Snapshot the promise shown on this render before connectors, uploads or project creation can wait.
  const offer = freeChat && !preview ? { freeOnly: true as const } : {};
  const shown = (part: HomePart) => !hides.includes(part), told = Boolean(useActivities()?.length) || festivalEnabled;
  const scope = useKeepsakeScope();
  const wishes = usePerks();
  const there = React.useMemo(() => PARTS.filter((part) => (part === 'activities' ? told : part !== 'wishes' || wishes)), [told, wishes]);
  /* where one is in the window of all the tools; none: it is put away */
  const [place, setPlace] = React.useState<Place | null>(null);
  const change = (next: Partial<typeof page>) => homePage.set({ ...homePage.get(), ...next });
  /* ── those picked for what is written ── */
  const used = using.flatMap((id) => things.of(id) ?? []);
  /* asked for what is missing: it shakes, again each time; and what is, in words */
  const [asked, setAsked] = React.useState(0);
  const [wrong, setWrong] = React.useState<React.ReactNode>(null);
  /* a film like a video is of that video's shape, unless another was picked for it */
  const known = React.useSyncExternalStore(watching.subscribe, () => watching.get()?.watched);
  React.useEffect(() => {
    const like = known && used.find((thing) => thing.kind === 'scene' && thing.scene.needs === 'video' && thing.scene.picks?.includes('shape'));
    if (!like || like.kind !== 'scene') return;
    const wide = known.w / known.h, shape = wide < 0.9 ? 'tall' : wide > 1.1 ? 'wide' : 'square', first = pickedFirst(like.scene, language).shape;
    setPicked((now) => ((now[like.id]?.shape ?? first) === first ? { ...now, [like.id]: { ...now[like.id], shape } } : now));
  }, [known?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  /* what takes a moment before it can begin: all of it, or the one connector being signed in to */
  const [getting, setGetting] = React.useState<ThingId | 'all' | null>(null);
  const consent = useScriptsConsent();
  const connectors = useConnectorStates();
  const stateOf = (thing: Thing) => (thing.kind === 'connector' ? connectors?.get(thing.plugin.connector ?? thing.plugin.id) : undefined);
  const unconnected = (thing: Thing) => connects(thing) && !stateOf(thing)?.connected;
  const write = () => requestAnimationFrame(() => control.current?.focus());
  const hearing = useHearing();
  const use = (next: Thing) => {
    /* one that is not on the home is known here by what is kept of it */
    if (isKeptThing(next)) change({ keeps: { ...homePage.get().keeps, [next.id]: next.keep } });
    /* one model makes the videos of a film, another its pictures: a second one of a kind takes the first one's place */
    const stays = next.kind === 'model' ? using.filter((id) => { const other = things.of(id); return other?.kind !== 'model' || other.verb !== next.verb; }) : using;
    if (!using.includes(next.id)) setUsing([...stays, next.id]);
    setFront(next.id);
    /* what a template's film is made from is got while the rest is said */
    if (next.kind === 'scene' && next.scene.template) for (const cid of [`template/${next.scene.template}`, ...(next.scene.music ? [`music/${next.scene.music}`] : [])]) { const item = itemByCid(cid); if (item) void prepareLibraryItem(item.id); }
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
    const now = written.current.text.trim(), before = triesOf(thing, language, t).find((line) => line !== words && now.includes(line));
    if (now.includes(words)) { write(); return; }
    control.current?.say(before ? now.replace(before, () => words) : [now, words].filter(Boolean).join(joined(language) ? (/[。！？，；.!?,;]$/.test(now) ? '' : '，') : /[.!?,;]$/.test(now) || !now ? ' ' : '. '));
  };
  /* ── the tools: the small card by the place to write, and the window of all of them ── */
  const tools = useTools(things, connectors);
  const aside = (then: () => void) => { card.current?.shut(); setPlace(null); mode.set('chat'); hearing.stop(); then(); };
  const doing = useDoing({
    tools, hearing, toast,
    onUse: (thing, words) => aside(() => { if (!using.includes(thing.id)) press(thing); else { setFront(thing.id); write(); } if (words) sayTo(words, thing); }),
    onWrite: (words) => aside(() => control.current?.say(words)),
    onSee: (thing, part) => { card.current?.shut(); hearing.stop(); setPlace((now) => ({ ...(now ? listAt(now) : { page: kindOf(thing), sift: '' }), thing: thing.id, part })); },
    onPublish: (kind, thing) => { card.current?.shut(); hearing.stop(); setPlace((now) => ({ ...(now ? listAt(now) : { page: kind, sift: '' }), publish: { kind, ...(thing ? { thing: thing.id } : {}) } })); },
    onMake: (how) => { card.current?.shut(); hearing.stop(); setPlace((now) => ({ ...(now ? listAt(now) : { page: 'kind' in how ? how.kind : 'voices' as const, sift: '' }), make: how })); },
  });
  /* the pictures held ride in the film's train, in place of ours */
  const [newYear] = React.useState(() => { const day = new Date(); return seasonOf(day) ? newYearOf(day) : null; });
  const snows = now.scene === 'snow' || (now.scene === 'season' && newYear !== null);
  const snow = React.useMemo(() => (snows ? createSnow() : null), [snows]);
  const riding = React.useMemo(() => files.flatMap((file) => (file.kind === 'image' && file.url ? [file.url] : [])), [files]);
  const lacking = lackingOf(used, files, draft.words), facing = used.find(({ id }) => id === front) ?? used.at(-1);

  /* ── an icon pressed ── */
  const [making, setMaking] = React.useState(false);
  /** A project with nothing in it, opened in Studio on `workbench`, with a template of its laid on it. */
  const blank = (workbench: string, template?: string) => {
    if (making) return;
    setMaking(true);
    void api.newProject(t('project.untitled')).then((project) => {
      startOn(project.id, workbench, template);
      setAppMode('studio');
      openProject(project.id);
    }, () => toast.showError(t('projects.localProjectFailed'))).finally(() => setMaking(false));
  };
  const press = (next: Thing) => {
    /* nobody can run it yet: its service is connected first, OpenFilm's own where that has it */
    if (next.kind === 'model' && !runs(next)) { connectService(next.entry.ways[0]?.via ?? 'openfilm'); return; }
    if (isKeptThing(next) && !isSaid(next)) {
      const to = next.keep.to ?? '';
      if (next.kind === 'project') onOpenProject(to);
      else if (next.kind === 'link') window.open(to, '_blank', 'noopener');
      /* a folder is held as one picked is; pressed again it is let go */
      else if (next.kind === 'folder') { const held = files.find((file) => file.key === to); if (held) remove(held); else take([], [to]); write(); }
      else control.current?.say([draft.text.trim(), to].filter(Boolean).join(' '));
      return;
    }
    if (using.includes(next.id)) putAway(next.id); else use(next);
  };
  /** All there is to say of one: on its page among the tools, or its own in the Community. */
  const view = (thing: Thing) => { if (thing.kind === 'film') pageOf(thing)?.(); else doing.see(thing); };
  /* handed over while the page is in front: a link sent from the browser, a video kept in the Library */
  const receive = React.useRef(() => {});
  receive.current = () => {
    const next = comeUp(language);
    aside(() => { setFiles(next.files); setUsing(next.using); setPicked(next.picked); setFront(undefined); setAsked(0); setWrong(null); if (control.current) control.current.say(next.draft.text); else onDraft(next.draft); });
  };
  React.useEffect(() => onHanded(() => receive.current()), []);

  const done = () => { onDraft(NOTHING); setFiles([]); setUsing([]); setPicked({}); setAsked(0); setWrong(null); setRound((n) => n + 1); };
  const connect = async (thing: Thing): Promise<boolean> => {
    const id = await turnedOn(thing);
    if (!id) return true;
    const result = await connectConnector(id);
    /* one that asks for a key has it asked for on a card of its own */
    if (result && !result.ok && !result.needsKey && !result.cancelled) {
      setWrong(result.unavailableStatus ? <>{connectorFailure(t, thing.name, result)}<ConnectorWebsite id={id} failure={result} /></> : result.error);
    }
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
      begin({ ...offer, name: projectNameFrom(words || (skills[0]?.title ?? ''), t('project.untitled')), text: text.trim(), skills, refs, files }, done);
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
      /* a template's film is there at once, the files in its places; what it has no place for is added in the conversation */
      const laid = used.find(isTemplate), scene = laid?.kind === 'scene' ? laid.scene : undefined, item = scene?.template ? itemByCid(`template/${scene.template}`) : null;
      const over = item && placesOf(item) ? files.filter(({ kind }) => kind === 'image' || kind === 'video').length > placesOf(item) : false;
      const template = laid && item ? { item, title: laid.name, music: item.music ? undefined : scene?.music, shape: picked[laid.id]?.frame } : undefined;
      return () => begin({ ...first, ...offer, text: over ? [first.text, t('chatHome.addTheRest')].join(joined(language) ? '' : ' ') : first.text, template, ...(watched ? { name: projectOfWatched(watched, t), refs: [...first.refs, referenceOfWatched(watched, t)] } : {}), files }, done);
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

  /* ── by the keys, wherever on the page one is: what is typed goes to the place to write ── */
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (mode.get() !== 'chat' || event.key.length !== 1 || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const at = document.activeElement;
      if (writable(at) || (event.key === ' ' && at instanceof HTMLButtonElement) || (at && at !== document.body && (!at.closest('[data-chat-home]') || at.closest('[data-home-tray], [data-home-inspiration]'))) || document.querySelector('[aria-modal="true"], .of-menu')) return;
      control.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);
  /* the arrow down from a place with nothing written goes to the tools. Taking words out never takes a tool away: that is
     for its own cross, or for Backspace on its tab (Tray) */
  const onKey = (event: React.KeyboardEvent) => {
    if ((event.target as Element).closest('[data-home-tray], .of-menu, dialog')) return;
    if (event.key === 'ArrowDown' && !draft.text && !event.defaultPrevented && !event.altKey && writable(event.target as Element) && !document.querySelector('.of-menu')) {
      event.preventDefault();
      document.querySelector<HTMLElement>('[data-tool-rail] [data-home-starter]')?.focus();
    }
  };

  const holdsFiles = (event: React.DragEvent) => event.dataTransfer.types.includes('Files');
  const wants = used.flatMap((thing) => (thing.kind === 'scene' ? asksOf(thing.scene) : [])).find((ask) => ask in TAKES);
  const unfit = takesHeld(used, files) ? null : wants ? t('chatHome.wrong').replace('{what}', t(`chatHome.what_${wants}`)) : t('chatHome.wrongNone');
  const trouble = failed ?? wrong ?? unfit;
  /* a voice put on the home is told of as it is among the tools now, in this language, not as it was when it was put there */
  const onHome = React.useMemo(() => ({ ...things, of: (id: ThingId) => (id.startsWith('voice:') ? tools.of(id) : undefined) ?? things.of(id) }), [things, tools]);
  /* a skill or a connector is installed before it is used; whatever else there is on the home is used as it is */
  const installs = (thing: Thing) => (thing.kind === 'scene' && !isTemplate(thing)) || thing.kind === 'skill' || thing.kind === 'connector';
  const getOf = (thing: Thing | undefined) => { if (!thing || !installs(thing)) return undefined; const { what, words, run } = doing.act(thing); return what === 'use' ? undefined : { words, run }; };
  /* turned off, it is on again once it is used */
  return (
    <SidePageFrame kind="home" data={{ 'data-chat-home': '' }}>
      <div className={home.page} style={measuresOf(now)} data-tinted={now.tint ? '' : undefined}>
        <HomeWall look={now} photo={look.photo} veil={ground?.veil ?? 'transparent'} />
        <div className="side-page-drag" />
        <div className={`${styles.body} ${home.over}`} data-scroller="" data-over={over || undefined}
          data-tone={look.tone} data-theme={ground ? look.tone : undefined} data-walled={ground ? '' : undefined}
          onDragOver={(event) => { if (!holdsFiles(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(true); }}
          onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
          onDrop={(event) => {
            setOver(false);
            if (event.defaultPrevented || !holdsFiles(event)) return;
            event.preventDefault();
            /* a folder is pointed at where it is */
            const { files: given, folders } = dropped(event.dataTransfer);
            mode.set('chat');
            take(given, folders.map(({ file }) => pathOf(file)).filter(Boolean));
          }}>
          {/* Keep only the window drag region pinned. The three actions scroll with the heading. */}
          {festivalEnabled && <FestivalPerks dressed={look} />}
          <KeepsakeSlot at="home" />
          <OpenSource dressed={look} />
          <HomeStyle dressed={look} there={there} season={newYear !== null} />
          <div className={styles.home} lang={language} data-chat-home-page="" data-bare={PARTS.every((part) => part === 'wishes' || !shown(part) || !there.includes(part)) || undefined}>
            {festivalEnabled && <FestivalBanner dressed={look} />}
            {now.wall === 'default' ? <HomeAir snowing={snow !== null || now.scene === 'none'} /> : null}
            <div className={styles.hero} data-top={now.top} data-font={now.font} data-weight={now.weight}>
              <HomeTop top={now.top} words={now.words} halves={now.halves} />
              <ModeSwitch mode={mode} group={group} />
            </div>
            <Stage mode={mode} group={group} sheets={{ className: home.sheets, ...sheets }} canvas={<CanvasStart busy={making} onCreate={blank} />}
              chat={(
                <div className={`${styles.say} ${home.sheets}`} {...sheets} data-chat-home-composer="" onKeyDown={onKey}
                  data-composing={Boolean(draft.text || files.length || draft.skills.length || busy || over) || undefined}>
                  {festivalEnabled && shown('wishes') && <HomeWishBox insert={text => aside(() => {
                    requestAnimationFrame(() => {
                      const editor = control.current;
                      if (editor?.write) editor.write(text);
                      else editor?.say([draft.text, text].filter(Boolean).join('\n'));
                    });
                  })} />}
                  <Composer key={round} mode={mode} draft={draft} onDraft={onDraft} files={files} onFiles={(given, picked) => take(given, [], picked)} onAssets={keep} onFolder={(path) => take([], [path], true)} onRemove={remove} busy={busy || getting === 'all'} slim={used.length > 0} control={control} card={card} hearing={hearing}
                    tools={(asking, own, onOwn, onRecord) => <ToolMenu tools={tools} doing={doing} hearing={hearing} own={own} onOwn={onOwn} onRecord={onRecord} asking={asking} onAll={(kind) => { card.current?.shut(); hearing.stop(); setPlace(placeOf(kind)); }} />}
                    use={facing && placeholderOf(facing, language, t)} onSend={send} />
                  <Tray things={used} front={front} onFront={setFront} picked={picked} onPick={(id, pick, choice) => setPicked((now) => ({ ...now, [id]: { ...now[id], [pick]: choice } }))}
                    files={files} words={draft.words} onFile={(ask) => dialog.open(TAKES[ask])} asked={asked} hearing={hearing}
                    connector={(thing) => (unconnected(thing) && !stateOf(thing)?.open ? { state: stateOf(thing), busy: Boolean(stateOf(thing)?.signingIn) || getting === thing.id } : null)} onConnect={(thing) => prepare(thing.id, async () => { await connect(thing); return null; })}
                    onSay={sayTo} onView={view} onRemove={(thing) => putAway(thing.id)} />
                  {trouble && <div className={home.below}><p role="alert" className={styles.failed} data-home-wrong="">{trouble}</p></div>}
                </div>
              )}>
              {now.scene === 'none' || now.scene === 'snow' ? null : now.scene === 'season' && newYear !== null && snow
                ? <NewYear year={newYear} rolling={Boolean(draft.text.trim() || files.length)} snow={snow} />
                : <FilmTrain rolling={Boolean(draft.text.trim() || files.length)} leaving={busy} pictures={riding} />}
            </Stage>
            {snow && <HomeSnow key={now.scene} snow={snow} mode={mode} leaving={busy} much={now.snow / 100} stands={`${standsAs(now)},${festivalEnabled && wishes && shown('wishes')}`} />}
            <Starters things={onHome} hints={trouble ? NO_HINTS : hints} hides={hides} sheets={{ className: home.sheets, ...sheets }} using={using} onPress={(item) => {
              /* what is to be installed is read of first; whatever else there is goes into what is being written at once */
              if (getOf(item)) { view(item); return; }
              mode.set('chat');
              if (installs(item) && !using.includes(item.id)) doing.use(item); else press(item);
            }} />
            {shown('ideas') && <Inspiration key={scope} />}
          </div>
        </div>
      </div>
      {place ? <ToolsPanel tools={tools} doing={doing} hearing={hearing} place={place} onPlace={setPlace} toast={toast} making={{ busy, failed }}
        onStart={(text, name, begun) => begin({ ...offer, name: projectNameFrom(name, t('project.untitled')), text, skills: [], refs: [], files: [] }, () => { begun(); setPlace(null); })}
        onGive={(file) => aside(() => { take([file]); write(); })} onClose={() => { hearing.stop(); setPlace(null); }} /> : null}
      {doing.dialogs}
      {dialog.input}
      {consent.dialog}
      <ConnectorKeyDialog />
      <Toast toast={toast.current} />
    </SidePageFrame>
  );
}
