/**
 * Chat's home (lib/app-mode), which New project in its sidebar opens: where someone who has never made a film has one
 * in a press or two. It is the person's own page, as a browser's new tab is: a line to say it on, with photos and
 * videos, and under it the few things they come for, as icons (Pad), over a picture they like (HomeWall). What stands
 * there and how it looks is changed on a card, which the brush at its corner opens (HomeCard; kept in lib/home-page).
 *
 * An icon pressed has the page to itself (Using, Tries): its name and what it does over the place to write, which asks
 * for what it needs, and a few things to say to it under that; it is sent as any sentence is. Either way a project is
 * made and its conversation begun with it (lib/scene-begin), which takes the place of this page. What was written and
 * picked here is kept while one looks at something else, and let go once it is a film. Over Christmas and the New Year
 * the page is dressed for them unless another picture was picked (lib/season, SeasonScene).
 *
 * The page has no bar: it runs to the window's top, which still drags the window.
 */
import * as React from 'react';
import { Brush, Plus } from 'lucide-react';
import { api } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { FIRST, LIGHTS, LOOK, groundOf, homePage, thingsFor, type HomeLook, type ThingId } from '@/lib/home-page';
import { useHomePhoto } from '@/lib/home-photo';
import { TAKES, dropped, heldAs, hold, holdFolder, keepNew, letGo, type HeldFile } from '@/lib/held-files';
import { studioHost, type HostDraft } from '@/lib/host';
import { takeHanded } from '@/lib/chat-hand';
import { installError } from '@/lib/install-error';
import { openProject } from '@/lib/navigate';
import { projectNameFrom } from '@/lib/project-name';
import { cardsOn } from '@/lib/scene-cards';
import { asksOf, linkIn, madeOf, pickedFirst, siteOf, type Picked, type Scene } from '@/lib/scenes';
import { seasonOf } from '@/lib/season';
import { sideHistory } from '@/lib/side-history';
import { useScriptsConsent } from '../SkillPage';
import { SidePageFrame } from '../SidePage';
import { Toast, useToast } from '../Toast';
import { Tooltip } from '../Tooltip';
import { ConnectorKeyDialog, connectConnector, useConnectorStates } from '../library/ConnectorPanel';
import { Composer } from './Composer';
import { useFileDialog, useFilesSaid } from './HeldFiles';
import { useHolding } from './holding';
import { HomeAdding } from './HomeAdding';
import { HomeCard, type Part } from './HomeCard';
import { HomeLooks } from './HomeLooks';
import { HomeShelf } from './HomeShelf';
import { HomeTop } from './HomeTop';
import { HomeWall } from './HomeWall';
import { Pad, pageOf } from './Pad';
import { SceneDialog, type OpenCard } from './SceneDialog';
import { SeasonFigures, SeasonGreeting, SeasonSky } from './SeasonScene';
import { ThingIcon, useThings, type Thing } from './things';
import { Tries } from './Tries';
import { Need, UseHead, UseTools } from './Using';
import { useBegin } from './use-begin';
import { beginningOf, connects, got, lackingOf, missingOf, placeholderOf, takesHeld, turnedOn } from './use-thing';
import styles from './ChatHome.module.css';
import home from './Home.module.css';

const NOTHING: HostDraft = { text: '', words: '', skills: [] };
/* what is being written, and what it is written for, kept while the home is put away for another */
let kept: { draft: HostDraft; files: readonly HeldFile[]; using: ThingId | null; picked: Picked } = { draft: NOTHING, files: [], using: null, picked: {} };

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
  const page = React.useSyncExternalStore(homePage.subscribe, homePage.get), { look } = page;
  const photo = useHomePhoto();
  const things = useThings(day);
  const ids = page.things ?? thingsFor(language);
  const shown = ids.filter((id) => things.waiting || things.of(id));
  const toast = useToast();
  /* which part of the card is open, and whether it is */
  const [part, setPart] = React.useState<Part>('looks');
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
  const lookAs = (part: Partial<HomeLook>) => change({ look: { ...homePage.get().look, ...part } });
  const undoable = (words: string) => { const before = homePage.get(); return () => toast.show(words, { label: t('homePage.undo'), run: () => homePage.set(before) }); };
  const takeOff = (thing: Thing) => { const tell = undoable(t('homePage.tookOff').replace('{name}', thing.name)); change({ things: ids.filter((id) => id !== thing.id) }); tell(); };
  const putOn = (thing: Thing) => { const tell = undoable(t('homePage.didPutOn').replace('{name}', thing.name)); change({ things: [...ids, thing.id] }); tell(); };
  const toggle = (thing: Thing) => change({ things: ids.includes(thing.id) ? ids.filter((id) => id !== thing.id) : [...ids, thing.id] });
  /* those not known here now keep their place at the end */
  const reorder = (order: readonly ThingId[]) => change({ things: [...order, ...ids.filter((id) => !order.includes(id))] });
  const reset = () => { const tell = undoable(t('homePage.didReset')); homePage.set({ things: null, look: LOOK }); tell(); };
  const changed = page.things !== null || JSON.stringify(look) !== JSON.stringify(LOOK);
  const seasonal = season && look.wall === 'season' ? season : null;
  /* the season's when it is over, or one's own picture where there is none (any more): the first of the lights */
  const wall = (look.wall === 'season' && !season) || (look.wall === 'own' && photo === null) ? { ...look, wall: LIGHTS[0] } : look;
  const dark = useDark();
  const ground = groundOf(wall, dark, photo?.tone);

  /* ── the one picked for what is written ── */
  const thing = using ? things.of(using) ?? null : null;
  /* asked for what is missing: it shakes, again each time; and what is, in words */
  const [asked, setAsked] = React.useState(0);
  const [wrong, setWrong] = React.useState<string | null>(null);
  const [getting, setGetting] = React.useState(false);
  const consent = useScriptsConsent();
  const connectors = useConnectorStates();
  const state = thing?.kind === 'plugin' ? connectors?.get(thing.plugin.connector ?? thing.plugin.id) : undefined;
  const unconnected = connects(thing) && !state?.connected;
  /* where its icon was as it was pressed, for it to come from (Using) */
  const from = React.useRef<DOMRect | undefined>(undefined);
  const use = (next: Thing | null, icon?: DOMRect) => {
    from.current = icon;
    setUsing(next?.id ?? null);
    setPicked(next?.kind === 'scene' ? pickedFirst(next.scene, language) : {});
    setAsked(0);
    setWrong(null);
    requestAnimationFrame(() => control.current?.focus());
  };
  const press = (next: Thing, icon?: DOMRect) => {
    setEditing(false);
    /* a template is seen before it is used: its own dialog takes the pictures and lays them out */
    if (next.kind === 'scene' && next.scene.kind === 'template') { show({ scene: next.scene }); return; }
    use(next, icon);
  };
  const holding = useHolding({ ids: shown, onPlace: (order) => reorder(order), onUse: (next) => press(next) });
  /* the card is about the home, which is there again for it */
  const edit = (on: Part) => { if (using) use(null); setPart(on); setEditing(true); };
  const lacking = thing && lackingOf(thing, files, draft.words);

  const done = () => { setDraft(NOTHING); setFiles([]); setUsing(null); setPicked({}); setAsked(0); setWrong(null); setRound((n) => n + 1); };
  const connect = async (): Promise<boolean> => {
    const id = thing && await turnedOn(thing);
    if (!id) return true;
    const result = await connectConnector(id);
    /* one that asks for a key has it asked for on a card of its own */
    if (result && !result.ok && !result.needsKey && !result.cancelled) setWrong(result.error);
    return Boolean(result?.ok);
  };
  /** What takes a moment before it can begin (a skill got, a connector signed in to), then `next`. */
  const prepare = (first: () => Promise<(() => void) | null>) => {
    setGetting(true);
    setWrong(null);
    void first().then((next) => next?.(), (error: unknown) => setWrong(installError(error, t))).finally(() => setGetting(false));
  };
  const send = (written: HostDraft) => {
    if (!thing) {
      const { text, words, skills } = written;
      begin({ name: projectNameFrom(words || (skills[0]?.title ?? ''), t('project.untitled')), text: text.trim(), skills, files }, done);
      return;
    }
    const missing = missingOf(thing, files, written.words, t);
    if (lacking || missing) {
      setAsked((n) => n + 1);
      setWrong(missing);
      if (lacking && lacking.ask !== 'video') dialog.open(TAKES[lacking.ask]);
      return;
    }
    const go = () => prepare(async () => {
      if (unconnected ? !(await connect()) : (await turnedOn(thing), false)) return null;
      /* one of ours goes without the skill it works by where that cannot be got; a skill picked is what was asked for */
      const skill = thing.kind === 'plugin' ? (thing.plugin.commandLine ? thing.skill : undefined) : thing.kind === 'scene' ? await got(thing.skill).catch(() => undefined) : await got(thing.skill);
      return () => begin({ ...beginningOf(thing, { draft: written, files, picked, skill }, said, language, t), files }, done);
    });
    if (thing.kind === 'skill' && thing.skill.installed === false) consent.ask(thing.skill, go); else go();
  };

  /* ── what what is held, or a link pasted, is good for ── */
  const link = siteOf(linkIn(draft.words));
  const hints = React.useMemo(() => {
    if (using) return [];
    if (OF_VIDEOS.has(link)) return [things.of(FIRST)].flatMap((one) => one ?? []);
    return madeOf(things.scenes, heldAs(files), day).slice(0, FOR_HELD).flatMap((scene) => things.of(`scene:${scene.id}`) ?? []);
  }, [using, link, files, things, day]);

  /* ── a skill seen as it comes out, or an idea for whoever has none ── */
  const ideas = React.useRef<Scene[]>([]);
  /* every idea once before any comes again: those that need nothing but words, which they bring */
  const idea = () => {
    if (!ideas.current.length) ideas.current = cardsOn(day, language).filter(({ kind, needs, words }) => kind === 'film' && (!needs || needs === 'line') && words[language]?.[3]).map((scene) => ({ scene, at: Math.random() })).sort((a, b) => a.at - b.at).map(({ scene }) => scene);
    const scene = ideas.current.pop();
    if (scene) show({ scene, idea: true });
  };
  const intro = () => { if (thing?.kind !== 'scene') { if (thing) pageOf(thing)?.(); } else show({ scene: thing.scene, ...(thing.scene.look && picked[thing.scene.look] ? { look: picked[thing.scene.look] } : {}), pasted: linkIn(draft.words) }); };

  /* ── a project with nothing in it ── */
  const [making, setMaking] = React.useState(false);
  const blank = () => {
    setMaking(true);
    void api.newProject(t('project.untitled')).then((project) => openProject(project.id), () => toast.showError(t('projects.localProjectFailed'))).finally(() => setMaking(false));
  };

  /* ── by the keys, wherever on the page one is: Escape has the home again, what is typed goes to the place to write ── */
  const away = React.useRef<(() => void) | null>(null);
  away.current = thing ? () => use(null) : null;
  const leave = (event: KeyboardEvent | React.KeyboardEvent): boolean => {
    if (event.key !== 'Escape' || !away.current || event.defaultPrevented || ('nativeEvent' in event ? event.nativeEvent : event).isComposing || document.querySelector('.of-menu, [aria-modal="true"]')) return false;
    event.preventDefault();
    event.stopPropagation();
    away.current();
    return true;
  };
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (leave(event) || event.key.length !== 1 || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const at = document.activeElement;
      if (writable(at) || (event.key === ' ' && at instanceof HTMLButtonElement) || (at && at !== document.body && (!at.closest('[data-chat-home]') || at.closest('[data-home-look]'))) || document.querySelector('[aria-modal="true"], .of-menu')) return;
      control.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /* the one picked is put away by Backspace too, with nothing written before it; down from an empty place to write is
     what stands under it */
  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown' && !draft.text && !event.defaultPrevented && !event.altKey && writable(event.target as Element) && !document.querySelector('.of-menu')) {
      event.preventDefault();
      document.querySelector<HTMLElement>(thing ? '[data-home-tries] button' : '[data-home-pad] [data-open]')?.focus();
      return;
    }
    if (!thing || event.key !== 'Backspace' || draft.text) return;
    event.preventDefault();
    event.stopPropagation();
    use(null);
  };

  const holdsFiles = (event: React.DragEvent) => event.dataTransfer.types.includes('Files');
  const wants = thing?.kind === 'scene' ? asksOf(thing.scene).find((ask) => ask in TAKES) : undefined;
  const unfit = thing && !takesHeld(thing, files) ? (wants ? t('chatHome.wrong').replace('{what}', t(`chatHome.what_${wants}`)) : t('chatHome.wrongNone')) : null;
  const about = thing && (thing.kind === 'scene' || pageOf(thing)) ? intro : undefined;
  return (
    <SidePageFrame kind="home" data={{ 'data-chat-home': '' }}>
      <div className={home.page} data-wall={wall.wall} data-ink={ground?.ink} data-season={seasonal ?? undefined} data-changing={editing || undefined} data-carrying={holding.held?.over ?? undefined} onKeyDown={leave}>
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
            <div className={styles.hero}>
              {seasonal ? <SeasonSky ground={composer} /> : null}
              <div className={styles.over}>
                {thing ? <UseHead thing={thing} from={from.current} onAbout={about} onClose={() => use(null)} /> : (
                  <h1>
                    {seasonal && look.top === 'question' ? <><b><SeasonGreeting words={t(`chatHome.greeting_${seasonal}`)} /></b><span>{t(`chatHome.question_${seasonal}`)}</span></> : <HomeTop top={look.top} />}
                  </h1>
                )}
              </div>
              <div ref={composer} className={styles.say} data-theme={ground?.paper && 'light'} data-chat-home-composer="" onKeyDown={onKey}
                data-composing={Boolean(draft.text || files.length || draft.skills.length || busy || over || opened) || undefined}>
                <Composer key={round} draft={draft} onDraft={setDraft} files={files} onFiles={take} onFolder={(path) => keep([holdFolder(path)])} onRemove={remove} busy={busy || getting} slim={!seasonal} control={control}
                  use={thing ? {
                    placeholder: placeholderOf(thing, language, t),
                    need: lacking ? <Need lacking={lacking} asked={asked} onFile={() => dialog.open(TAKES[lacking.ask])} /> : null,
                    tools: <UseTools thing={thing} picked={picked} asked={asked} connector={unconnected && !state?.open ? { state, busy: Boolean(state?.signingIn) || getting } : null}
                      onPick={(id, choice) => setPicked((now) => ({ ...now, [id]: choice }))} onConnect={() => prepare(async () => { await connect(); return null; })} />,
                  } : undefined}
                  onSend={send} />
                {seasonal && !thing ? <SeasonFigures gift={t('chatHome.idea')} onGift={idea} /> : null}
              </div>
              {failed ?? wrong ?? unfit ? <p role="alert" className={styles.failed} data-home-wrong="">{failed ?? wrong ?? unfit}</p> : null}
              {hints.length ? (
                <div className={home.hints} data-home-hints="">
                  <span>{t(files.length ? 'homePage.goodFor' : 'homePage.goodForLink')}</span>
                  {hints.map((one) => <button key={one.id} type="button" onClick={() => press(one)} data-hint={one.id}><ThingIcon thing={one} size={22} />{one.name}</button>)}
                </div>
              ) : null}
            </div>
            <div className={home.under}>
              <div inert={Boolean(thing)} data-away={thing ? '' : undefined}>
                <Pad ids={shown} of={things.of} look={look} column={composer} editing={editing} waiting={things.waiting} holding={holding} onUse={press} onRemove={takeOff} onMove={reorder} onAdd={() => edit('adding')} onEdit={() => edit('looks')} onUp={() => control.current?.focus()} />
                {look.shelf ? <HomeShelf things={things.popular} on={new Set(ids)} onUse={press} onKeep={putOn} onIdea={idea} /> : null}
              </div>
              {thing ? <Tries key={thing.id} thing={thing} onSay={(words) => control.current?.say(words)} onAbout={intro} /> : null}
            </div>
          </div>
        </div>
        <div className={home.corner} data-home-corner="">
          <button type="button" disabled={making} onClick={blank} data-home-blank=""><Plus size={17} strokeWidth={1.9} aria-hidden /><span>{t('homePage.blank')}</span></button>
          <Tooltip label={editing ? undefined : t('homePage.edit')} side="bottom"><button ref={brush} type="button" aria-label={t('homePage.edit')} aria-expanded={editing} onClick={() => (editing ? setEditing(false) : edit('looks'))} data-home-edit=""><Brush size={19} strokeWidth={1.8} aria-hidden /></button></Tooltip>
        </div>
        {editing || folding ? (
          <HomeCard open={editing} part={part} onPart={setPart} trigger={brush} onClose={() => setEditing(false)}>
            {part === 'looks' ? <HomeLooks look={look} wall={wall.wall} photo={photo} season={season} onLook={lookAs} onReset={changed ? reset : undefined} /> : <HomeAdding things={things} on={new Set(ids)} holding={holding} onToggle={toggle} />}
          </HomeCard>
        ) : null}
      </div>
      {opened ? <SceneDialog card={opened} held={files} onClose={() => setOpened(null)} from={origin} onAnother={idea}
        onBegun={(used) => { setOpened(null); setFiles(files.filter((f) => !used.includes(f))); setUsing(null); }} /> : null}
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
