/**
 * Chat's home (lib/app-mode), which New project in its sidebar opens: where someone who has never made a film has one
 * in a press or two. It is the person's own page, as a browser's new tab is: a line to say it on, with photos and
 * videos, and under it the few things they come for, as icons (Pad), over a picture they like (HomeWall). How it looks
 * is changed on a card, which the brush at its corner opens (HomeCard); what stands on it is added on a panel of its own
 * (AddPanel). Both are kept in lib/home-page.
 *
 * An icon pressed goes into what is being written, as many of them as one likes: a chip for each stands over the words
 * (Using), which asks for what they need, and all of it is sent as any sentence is. What is no part of a sentence is
 * opened instead: a template's dialog, a project, an address. Either way a project is made and its conversation begun
 * with it (lib/scene-begin), which takes the place of this page. What was written and picked here is kept while one
 * looks at something else, and let go once it is a film. What goes into the place to write takes its room from what
 * stands over it: the icons under it stay where they are, so that the next can be pressed. Over Christmas
 * and the New Year the page is dressed for them unless another picture was picked (lib/season, SeasonScene).
 *
 * The page has no bar: it runs to the window's top, which still drags the window.
 */
import * as React from 'react';
import { Brush, Plus } from 'lucide-react';
import { api } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { FIRST, LIGHTS, LOOK, groundOf, homePage, thingsFor, type HomeLook, type Keeps, type ThingId } from '@/lib/home-page';
import { useHomePhoto } from '@/lib/home-photo';
import { TAKES, dropped, heldAs, hold, holdFolder, keepNew, letGo, type HeldFile } from '@/lib/held-files';
import { studioHost, type HostDraft } from '@/lib/host';
import { takeHanded } from '@/lib/chat-hand';
import { installError } from '@/lib/install-error';
import { openProject } from '@/lib/navigate';
import { projectNameFrom } from '@/lib/project-name';
import { asksOf, linkIn, madeOf, pickedFirst, siteOf, type Picked } from '@/lib/scenes';
import { seasonOf } from '@/lib/season';
import { sideHistory } from '@/lib/side-history';
import { startOn } from '@/lib/workbench-start';
import { useScriptsConsent } from '../scripts-consent';
import { SidePageFrame } from '../SidePage';
import { Toast, useToast } from '../Toast';
import { Tooltip } from '../Tooltip';
import { ConnectorKeyDialog, connectConnector, useConnectorStates } from '../library/ConnectorPanel';
import { AddPanel } from './AddPanel';
import { Composer } from './Composer';
import { useFileDialog, useFilesSaid } from './HeldFiles';
import { useHolding } from './holding';
import { HomeCard } from './HomeCard';
import { HomeLooks } from './HomeLooks';
import { HomeShelf } from './HomeShelf';
import { HomeTop } from './HomeTop';
import { HomeWall } from './HomeWall';
import { Pad } from './Pad';
import { SceneDialog, type OpenCard } from './SceneDialog';
import { SeasonFigures, SeasonGreeting, SeasonSky } from './SeasonScene';
import { ThingIcon, isKeptThing, isTemplate, isWorkbench, pageOf, useThings, type Thing } from './things';
import { Tries } from './Tries';
import { Chip, Need } from './Using';
import { useBegin } from './use-begin';
import { beginningOf, connects, isSaid, lackingOf, missingOf, placeholderOf, skillFor, takesHeld, turnedOn } from './use-thing';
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

export function ChatHome() {
  const t = useT();
  const language = useLanguage();
  const said = useFilesSaid();
  const [day] = React.useState(() => new Date());
  const season = seasonOf(day);
  const [draft, setDraft] = React.useState(() => comeUp().draft);
  const [files, setFiles] = React.useState(kept.files);
  const [using, setUsing] = React.useState(kept.using);
  const [picked, setPicked] = React.useState(kept.picked);
  const [opened, setOpened] = React.useState<OpenCard | null>(null);
  /* what it was opened from, which has the focus again after */
  const origin = React.useRef<HTMLElement | null>(null);
  const show = (card: OpenCard) => { if (!opened) origin.current = document.activeElement as HTMLElement | null; setOpened(card); };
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
  const take = (given: File[], folders: string[] = []) => keep([...hold(given, pathOf).filter((f) => f.kind !== 'file' || f.path), ...folders.map(holdFolder)]);
  const remove = (file: HeldFile) => { letGo([file]); setFiles(files.filter((f) => f !== file)); };
  const dialog = useFileDialog((given) => { take(given); control.current?.focus(); });

  /* ── what stands on it, and how it looks ── */
  const page = React.useSyncExternalStore(homePage.subscribe, homePage.get), { look, keeps } = page;
  const photo = useHomePhoto();
  const things = useThings(day, keeps);
  const ids = page.things ?? thingsFor(language);
  const shown = ids.filter((id) => things.waiting || things.of(id));
  const toast = useToast();
  const [adding, setAdding] = React.useState(false);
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
  const putOn = (thing: Thing) => { const tell = undoable(t('homePage.didPutOn').replace('{name}', thing.name)); stand([...ids, thing.id], thing); tell(); };
  const toggle = (thing: Thing) => { if (ids.includes(thing.id)) stand(ids.filter((id) => id !== thing.id)); else stand([...ids, thing.id], thing); };
  /* those not known here now keep their place at the end */
  const reorder = (order: readonly ThingId[]) => stand([...order, ...ids.filter((id) => !order.includes(id))]);
  /* how it looks as it came; what stands on it is the person's */
  const reset = () => { const tell = undoable(t('homePage.didReset')); change({ look: LOOK }); tell(); };
  const changed = JSON.stringify(look) !== JSON.stringify(LOOK);
  const seasonal = season && look.wall === 'season' ? season : null;
  /* the season's when it is over, or one's own picture where there is none (any more): the first of the lights */
  const wall = (look.wall === 'season' && !season) || (look.wall === 'own' && photo === null) ? { ...look, wall: LIGHTS[0] } : look;
  const dark = useDark();
  const ground = groundOf(wall, dark, photo?.tone);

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
  const use = (next: Thing) => {
    if (!using.includes(next.id)) setUsing([...using, next.id]);
    if (next.kind === 'scene') setPicked((now) => ({ ...now, [next.id]: now[next.id] ?? pickedFirst(next.scene, language) }));
    setAsked(0);
    setWrong(null);
    write();
  };
  const putAway = (gone: ThingId) => { setUsing(using.filter((id) => id !== gone)); setPicked(({ [gone]: _, ...rest }) => rest); setAsked(0); setWrong(null); write(); };
  const lacking = lackingOf(used, files, draft.words);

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
    if (next.kind === 'scene' && isTemplate(next)) { show({ scene: next.scene }); return; }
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
  const holding = useHolding({ ids: shown, onPlace: (order) => reorder(order), onUse: (next) => { if (!using.includes(next.id)) press(next); } });
  /** What shows what one is: a dialog that plays what it makes, or its page. */
  const viewOf = (thing: Thing) => (thing.kind === 'scene' ? () => { const { look: way } = thing.scene, chosen = way && picked[thing.id]?.[way]; show({ scene: thing.scene, ...(chosen ? { look: chosen } : {}), pasted: linkIn(draft.words) }); } : pageOf(thing));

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
      setAsked((n) => n + 1);
      setWrong(missing);
      if (first && first.ask !== 'video') dialog.open(TAKES[first.ask]);
      return;
    }
    const go = () => prepare('all', async () => {
      const skills = new Map<ThingId, NonNullable<Awaited<ReturnType<typeof skillFor>>>>();
      for (const thing of used) {
        if (unconnected(thing)) { if (!(await connect(thing))) return null; } else await turnedOn(thing);
        const skill = await skillFor(thing);
        if (skill) skills.set(thing.id, skill);
      }
      return () => begin({ ...beginningOf(used, { draft: written, files, picked, skills }, said, language, t), files }, done);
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
      if (writable(at) || (event.key === ' ' && at instanceof HTMLButtonElement) || (at && at !== document.body && (!at.closest('[data-chat-home]') || at.closest('[data-home-look]'))) || document.querySelector('[aria-modal="true"], .of-menu')) return;
      control.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  /* the last picked is put away by Backspace too, with nothing written before it; down from an empty place to write are
     the icons */
  const onKey = (event: React.KeyboardEvent) => {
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
  const trouble = failed ?? wrong ?? unfit, last = used.at(-1);
  /* what the season's present holds: the card people make then */
  const present = seasonal ? things.of(seasonal === 'christmas' ? 'scene:christmas-card' : 'scene:new-year-wishes') ?? things.of(FIRST) : undefined;
  return (
    <SidePageFrame kind="home" data={{ 'data-chat-home': '' }}>
      <div className={home.page} data-wall={wall.wall} data-ink={ground?.ink} data-season={seasonal ?? undefined} data-changing={editing || undefined} data-carrying={holding.held?.over ?? undefined}>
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
              {seasonal ? <SeasonSky ground={composer} /> : null}
              <div className={styles.over}>
                <h1>
                  {seasonal && look.top === 'question' ? <><b><SeasonGreeting words={t(`chatHome.greeting_${seasonal}`)} /></b><span>{t(`chatHome.question_${seasonal}`)}</span></> : <HomeTop top={look.top} />}
                </h1>
              </div>
              <div ref={composer} className={styles.say} data-theme={ground?.paper && 'light'} data-chat-home-composer="" onKeyDown={onKey}
                data-composing={Boolean(draft.text || files.length || draft.skills.length || busy || over || opened) || undefined}>
                <Composer key={round} draft={draft} onDraft={setDraft} files={files} onFiles={take} onFolder={(path) => take([], [path])} onRemove={remove} busy={busy || getting === 'all'} slim={!seasonal} control={control}
                  use={used.length ? {
                    placeholder: placeholderOf(used, language, t),
                    chips: (
                      <>
                        {used.map((thing) => (
                          <Chip key={thing.id} thing={thing} picked={picked[thing.id] ?? {}} asked={asked} connector={unconnected(thing) && !stateOf(thing)?.open ? { state: stateOf(thing), busy: Boolean(stateOf(thing)?.signingIn) || getting === thing.id } : null}
                            onPick={(id, choice) => setPicked((now) => ({ ...now, [thing.id]: { ...now[thing.id], [id]: choice } }))} onConnect={() => prepare(thing.id, async () => { await connect(thing); return null; })} onView={viewOf(thing)} onRemove={() => putAway(thing.id)} />
                        ))}
                        {lacking.map((one) => <Need key={one.calls ?? one.ask} lacking={one} asked={asked} onFile={() => dialog.open(TAKES[one.ask])} />)}
                      </>
                    ),
                  } : undefined}
                  onSend={send} />
                {seasonal ? <SeasonFigures gift={present?.name ?? ''} onGift={() => { if (present) viewOf(present)?.(); }} /> : null}
                {trouble ? <div className={home.below}><p role="alert" className={styles.failed} data-home-wrong="">{trouble}</p></div> : hints.length ? (
                  <div className={home.below} data-home-hints="">
                    <span>{t(files.length ? 'homePage.goodFor' : 'homePage.goodForLink')}</span>
                    {hints.map((one) => <button key={one.id} type="button" onClick={() => press(one)} data-hint={one.id}><ThingIcon thing={one} size={20} />{one.name}</button>)}
                  </div>
                ) : last && !draft.text ? <Tries key={last.id} thing={last} onSay={(words) => control.current?.say(words)} /> : null}
              </div>
            </div>
            <div className={home.under}>
              <Pad ids={shown} using={new Set([...using, ...files.filter((file) => file.folder).map((file): ThingId => `folder:${file.key}`)])} of={things.of} look={look} column={composer} waiting={things.waiting} holding={holding} onUse={press} viewOf={viewOf} onRemove={takeOff} onMove={reorder} onAdd={() => { setEditing(false); setAdding(true); }} onEdit={() => setEditing(true)} onUp={() => control.current?.focus()} />
              {look.shelf ? <HomeShelf things={things.popular} on={new Set(ids)} onView={(thing) => viewOf(thing)?.()} onKeep={putOn} /> : null}
            </div>
          </div>
        </div>
        <div className={home.corner} data-home-corner="">
          <button type="button" disabled={making} onClick={() => blank()} data-home-blank=""><Plus size={17} strokeWidth={1.9} aria-hidden /><span>{t('homePage.blank')}</span></button>
          <Tooltip label={editing ? undefined : t('homePage.edit')} side="bottom"><button ref={brush} type="button" aria-label={t('homePage.edit')} aria-expanded={editing} onClick={() => setEditing(!editing)} data-home-edit=""><Brush size={19} strokeWidth={1.8} aria-hidden /></button></Tooltip>
        </div>
        {editing || folding ? (
          <HomeCard open={editing} trigger={brush} onClose={() => setEditing(false)}>
            <HomeLooks look={look} wall={wall.wall} photo={photo} season={season} onLook={lookAs} onReset={changed ? reset : undefined} />
          </HomeCard>
        ) : null}
      </div>
      {adding ? <AddPanel things={things} on={new Set(ids)} viewOf={viewOf} onToggle={toggle} onClose={() => setAdding(false)} /> : null}
      {opened ? <SceneDialog card={opened} held={files} onClose={() => setOpened(null)} from={origin}
        onBegun={(taken) => { setOpened(null); setFiles(files.filter((f) => !taken.includes(f))); setUsing([]); setPicked({}); }} /> : null}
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
