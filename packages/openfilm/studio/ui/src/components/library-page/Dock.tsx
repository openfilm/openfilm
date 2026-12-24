/**
 * The one bar at the foot of the Library, there while something is picked: what it is at the left, the few things that
 * can be done with it, and at its right end always the same, into the film. In Chat it holds all that was ticked, in
 * the order it was ticked, and its right end makes a film of it.
 */
import * as React from 'react';
import { AudioLines, ChevronDown, ChevronUp, Film, FolderInput, Images, Info, LayoutGrid, Pause, Play, Plus, Sparkles, Star, Trash2, Undo2, X } from 'lucide-react';
import type { Project } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { heldAs } from '@/lib/held-files';
import { clearPicked, letGo, usePicked } from '@/lib/library-picked';
import { skillsFor } from '@/lib/library-skills';
import { useStockSites } from '@/lib/library-stock';
import { posterUrl as projectPoster } from '@/lib/projects-page';
import { SAVED } from '@/lib/saved';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { Tooltip } from '../Tooltip';
import { alikeCell } from './alike';
import { useBarFit } from './bar-fit';
import { beginWith, putInNew } from './begin';
import { useDesk, useStarred, useTarget } from './desk';
import css from './dock.module.css';
import { WaveOf } from './FileCell';
import { moveEntries, useFolders } from './folders';
import { leftWords, useWas } from './gone';
import { turnInfo, useInfo } from './info-open';
import { hear, hearAt, heardNow, hearOn, stopHearing, useHearing, usePlaying } from './listen';
import { putWords } from './menu';
import { useStretch } from './stretch';
import { likeCell, looksLike, showLike } from './moments';
import { askToDelete, moveFiles, putBack, trashFiles } from './own-files';
import page from './page.module.css';
import { Picture } from './Picture';
import { openSkill } from './skill-dialog';
import { useSkills } from './Skills';
import { ItemWave } from './sound';
import { hasStrip, Strip } from './strip';
import { Follow } from './Liked';
import { isHeard, type Thing, type ThingOf } from './things';
import { stockLine } from './Stock';
import { usedIn } from './used';
import { voiceWords } from './voice-words';
import { clock, counted, feelOf, fillIn, listed, nameOfThing, partOf, seconds } from './words';

export function Dock() {
  const { chat } = useDesk();
  const { list } = usePicked<Thing>();
  /* what is heard goes on while it is picked, on any page; let go of, it stops */
  React.useEffect(() => { const now = heardNow(); if (now && !list.some((thing) => thing.key === now)) stopHearing(); }, [list]);
  React.useEffect(() => () => { clearPicked(); stopHearing(); }, []);
  const bar = useBarFit(6);
  const gone = list.filter((thing): thing is ThingOf<'gone'> => thing.kind === 'gone');
  if (!list.length) return null;
  return (
    <div className={css.place} data-keep-picked="">
      <div ref={bar} className={css.dock} role="toolbar" data-library-dock="">
        {gone.length === list.length ? <Thrown things={gone} /> : chat ? <Bag things={list} /> : list.length > 1 ? <Many things={list} /> : <One thing={list[0]!} />}
      </div>
    </div>
  );
}

const Words = ({ name, small }: { name: string; small?: React.ReactNode }) => <span className={css.words}><b title={name}>{name}</b>{small ? <small>{small}</small> : null}</span>;

function Icon({ label, on, starred, onClick, children, extra, menu }: { label: string; on?: boolean; starred?: boolean; onClick: (from: HTMLElement) => void; children: React.ReactNode; extra?: boolean; menu?: boolean }) {
  return <Tooltip label={label} side="top"><button type="button" className={page.icon} aria-label={label} aria-haspopup={menu ? 'menu' : undefined} data-lit={on || undefined} data-starred={starred || undefined} data-extra={extra || undefined} onClick={(event) => onClick(event.currentTarget)}>{children}</button></Tooltip>;
}
function StarButton({ things }: { things: readonly Thing[] }) {
  const t = useT();
  const desk = useDesk();
  const starred = useStarred(things[0]!) && things.length === 1;
  return <Icon label={t(starred ? 'assetDrawer.unstar' : 'assetDrawer.star')} starred={starred} onClick={() => desk.star(things)}><Star size={16} fill={starred ? 'currentColor' : 'none'} strokeWidth={starred ? 0 : 1.7} /></Icon>;
}
/** What is known of it; among one's files that is opened over them, where it stands for whatever is picked (Info). */
function InfoButton() {
  const t = useT();
  const { belongs, open } = useInfo();
  return belongs ? null : <Icon label={`${t('libraryPage.info')} ⌘I`} on={open} extra onClick={() => turnInfo(!open)}><Info size={16} strokeWidth={1.7} /></Icon>;
}

/** Into the film: the words do it, the chevron says which. */
export function Put({ things }: { things: readonly Thing[] }) {
  const t = useT();
  const desk = useDesk();
  const [only] = things;
  const part = useStretch(!desk.chat && things.length === 1 && only?.kind === 'file' ? only.file.path : null);
  return <PutInto words={(film) => (film ? fillIn(putWords(things, t, part), { film }) : t('libraryPage.putNew'))} onPut={(film) => desk.put(things, film)} onNew={() => putInNew(desk, things)} />;
}
/** `words`: what it says, of that film, or with none there is. `quiet`: on a page, where it is not the one main thing. */
export function PutInto({ words, onPut, onNew, quiet }: { words: (film: string) => string; onPut: (film: Project) => Promise<unknown>; onNew: () => Promise<unknown>; quiet?: boolean }) {
  const t = useT();
  const { list, target, aim } = useTarget();
  const [menu, setMenu] = React.useState<{ x: number; y: number; top: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const run = async (work: () => Promise<unknown>) => { setBusy(true); try { await work(); } finally { setBusy(false); } };
  if (!list) return null;
  const items: ContextMenuEntry[] = [
    ...list.slice(0, 12).map((film) => ({ id: film.id, label: film.name, checked: film.id === target?.id, icon: <FilmPicture film={film} />, onSelect: () => aim(film.id) })),
    { id: 'new-line', separator: true as const },
    { id: 'new', label: t('libraryPage.newFilm'), icon: <Plus size={14} />, onSelect: () => void run(onNew) },
  ];
  return (
    <span className={css.put} data-quiet={quiet || undefined}>
      <button type="button" disabled={busy} onClick={() => void run(() => (target ? onPut(target) : onNew()))} data-library-put=""><span>{words(target?.name ?? '')}</span></button>
      {target ? <button ref={trigger} type="button" aria-label={t('libraryPage.whichFilm')} title={t('libraryPage.whichFilm')} aria-expanded={Boolean(menu)} onClick={() => { const box = trigger.current!.getBoundingClientRect(); setMenu(menu ? null : { x: box.right, y: box.bottom + 8, top: box.top - 8 }); }}><ChevronDown size={14} strokeWidth={2} /></button> : null}
      {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" flipTo={menu.top} trigger={trigger} items={items} onClose={() => setMenu(null)} /> : null}
    </span>
  );
}
/** A film's cover, small; `square`: as wide as a mark is, where it stands among marks, and a mark itself while the film has none. */
export function FilmPicture({ film, square }: { film: { id: string; coverVersion?: string; openedAt?: number }; square?: boolean }) {
  const [gone, setGone] = React.useState(false);
  const src = projectPoster(film);
  if (square && (!src || gone)) return <Film size={16} strokeWidth={1.7} aria-hidden />;
  return <span style={{ display: 'block', overflow: 'hidden', width: square ? 18 : 28, height: square ? 18 : 16, borderRadius: square ? 4 : 3, background: 'var(--bg-field)' }}>{src && !gone ? <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={() => setGone(true)} /> : null}</span>;
}

/** What is heard, drawn: lit as far as it has been, a press goes there. */
export function Heard({ thing }: { thing: Thing }) {
  const t = useT();
  const { item, time, duration, status } = useHearing();
  const mine = item?.id === thing.key;
  const total = mine && duration ? duration : (thing.kind === 'item' ? thing.item.durationMs ?? 0 : thing.kind === 'file' ? thing.file.durationMs ?? 0 : 0) / 1000;
  const at = mine && total ? Math.min(1, time / total) : 0;
  const playing = mine && (status === 'playing' || status === 'loading');
  const shape = (color: string, clip?: string) => (thing.kind === 'item'
    ? <ItemWave item={thing.item} className={css.wide} quiet={color} {...(clip ? { style: { clipPath: clip } } : {})} />
    : thing.kind === 'file' ? <span className={css.wide} style={{ color, ...(clip ? { clipPath: clip } : {}) }}><Stretch><WaveOf file={thing.file} bars={90} /></Stretch></span> : null);
  return (
    <>
      <Icon label={t(playing ? 'assetDrawer.pause' : 'assetDrawer.play')} onClick={() => hear(thing)}>{playing ? <Pause size={16} fill="currentColor" strokeWidth={0} /> : <Play size={16} fill="currentColor" strokeWidth={0} />}</Icon>
      <span className={css.heard}>
        <div role="slider" tabIndex={0} aria-label={thing.name} aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(at * total)}
          onPointerDown={(event) => {
            const el = event.currentTarget;
            const to = (x: number) => { const box = el.getBoundingClientRect(); hearAt(Math.min(1, Math.max(0, (x - box.left) / box.width)) * total); };
            hearOn(thing);
            to(event.clientX);
            el.setPointerCapture(event.pointerId);
            const move = (e: PointerEvent) => to(e.clientX);
            const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
            el.addEventListener('pointermove', move);
            el.addEventListener('pointerup', up);
          }}>
          {shape('color-mix(in srgb, var(--text) 30%, transparent)')}
          {shape('var(--text)', `inset 0 ${(1 - at) * 100}% 0 0`)}
          {at > 0 ? <span className={css.now} style={{ left: `${at * 100}%` }} /> : null}
        </div>
        <small>{mine && time > 0 ? clock(time * 1000) : total ? (total < 10 ? seconds(total * 1000, t) : clock(total * 1000)) : ''}</small>
      </span>
    </>
  );
}
const Stretch = ({ children }: { children: React.ReactNode }) => <span style={{ display: 'grid', width: '100%', height: '100%' }}>{children}</span>;

function One({ thing }: { thing: Thing }) {
  const t = useT();
  const lang = useLanguage();
  const sites = useStockSites();
  const { list } = useTarget();
  const playing = usePlaying(thing.key);
  /* what it is stands beside the page then, and is not said twice */
  const { open: told } = useInfo();
  const small = (() => {
    if (thing.kind === 'file' || thing.kind === 'liked') {
      const { file } = thing;
      return [file.kind === 'video' && file.durationMs && !hasStrip(file) ? clock(file.durationMs) : '', thing.kind === 'liked' ? t('libraryPage.toLookAt') : usedIn(file, list ?? [], t, lang)].filter(Boolean).join(' · ');
    }
    if (thing.kind === 'item') return thing.item.cat === 'music' ? listed(feelOf(thing.item, lang).slice(0, 2), lang) : partOf(thing.item, lang);
    if (thing.kind === 'voice') return voiceWords(thing.voice, lang, t);
    if (thing.kind === 'stock') return stockLine(thing.stock, sites, lang);
    if (thing.kind === 'role') return [t(`libraryPage.role_${thing.role.kind}`), thing.role.voice?.name].filter(Boolean).join(' · ');
    return thing.kind === 'skill' ? thing.skill.gist : '';
  })();
  const music = thing.kind === 'item' && thing.item.cat === 'music';
  const alike = alikeCell.use();
  const template = thing.kind === 'item' && thing.item.cat === 'template';
  /* a picture or a clip of one's own: the others that look like it */
  const like = likeCell.use();
  const seen = thing.kind === 'file' && looksLike(thing.file) && like?.path !== thing.file.path ? thing.file : null;
  return (
    <>
      {told ? null : <div className={css.what}><Picture thing={thing} /><Words name={thing.name} small={small} /></div>}
      <div className={css.middle}>
        {thing.kind === 'voice' || thing.kind === 'own-voice' ? <button type="button" className={`${page.button} ${page.soft} ${page.small}`} onClick={() => hear(thing)}>{playing === 'playing' || playing === 'loading' ? <Pause size={14} fill="currentColor" strokeWidth={0} /> : <Play size={14} fill="currentColor" strokeWidth={0} />}{t(playing === 'playing' || playing === 'loading' ? 'assetDrawer.pause' : 'libraryPage.listen')}</button>
          /* a clip too, while a line said in it is heard */
          : isHeard(thing) || playing ? <Heard thing={thing} /> : thing.kind === 'file' && hasStrip(thing.file) ? <Strip thing={thing} /> : null}
        {seen ? <Icon label={t(seen.kind === 'video' ? 'libraryPage.likeClip' : 'libraryPage.likePhoto')} onClick={() => showLike(seen.path)}><Images size={16} strokeWidth={1.7} /></Icon> : null}
        {music && alike !== (thing as ThingOf<'item'>).item.id ? <button type="button" data-extra="" className={`${page.button} ${page.quietButton} ${page.small}`} onClick={() => alikeCell.set((thing as ThingOf<'item'>).item.id)}><AudioLines size={14} />{t('libraryPage.alike')}</button> : null}
        {thing.kind === 'role' ? null : <StarButton things={[thing]} />}
        {thing.kind === 'file' || thing.kind === 'item' || thing.kind === 'stock' ? <InfoButton /> : null}
      </div>
      <div className={css.end}>
        {thing.kind === 'file' ? <MakeOf files={[thing]} /> : thing.kind === 'role' ? <Make things={[thing]} quiet /> : null}
        {template || thing.kind === 'skill' ? <Make things={[thing]} /> : thing.kind === 'liked' ? <Follow thing={thing} /> : <Put things={[thing]} />}
      </div>
    </>
  );
}

/** Into one of the films there are: Chat's way, which film is asked each time. */
export function IntoFilm({ things }: { things: readonly Thing[] }) {
  const t = useT();
  const desk = useDesk();
  const { list } = useTarget();
  const [menu, setMenu] = React.useState<{ x: number; y: number; top: number } | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  if (!list?.length) return null;
  return <>
    <button ref={trigger} type="button" className={`${page.button} ${page.soft}`} style={{ height: 36 }} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-library-into=""
      onClick={() => { const box = trigger.current!.getBoundingClientRect(); setMenu(menu ? null : { x: box.right, y: box.bottom + 8, top: box.top - 8 }); }}>{t('libraryPage.intoFilm')}<ChevronUp size={14} strokeWidth={1.8} /></button>
    {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" flipTo={menu.top} trigger={trigger} onClose={() => setMenu(null)}
      items={list.slice(0, 8).map((film) => ({ id: film.id, label: film.name, icon: <FilmPicture film={film} />, onSelect: () => void desk.put(things, film) }))} /> : null}
  </>;
}

/** A film begun with these: a template with the pictures picked beside it, else Chat's own page with all of them in hand. `quiet`: beside the button that puts them in. */
export function Make({ things, quiet }: { things: readonly Thing[]; quiet?: boolean }) {
  const t = useT();
  const desk = useDesk();
  const [busy, setBusy] = React.useState(false);
  const withTemplate = things.some((thing) => thing.kind === 'item' && thing.item.cat === 'template');
  const skill = things.find((thing): thing is ThingOf<'skill'> => thing.kind === 'skill')?.skill;
  const [first] = things;
  const who = things.length === 1 && first?.kind === 'role' && first.role.kind === 'person';
  return <button type="button" className={`${page.button} ${quiet ? page.outlined : page.full}`} style={{ height: 36 }} disabled={busy} data-library-make=""
    onClick={() => { setBusy(true); void (skill ? openSkill(skill, things) : beginWith(desk, things)).finally(() => setBusy(false)); }}>
    <Sparkles size={14} />{t(skill ? 'libraryPage.useSkill' : withTemplate ? (things.length > 1 ? 'libraryPage.makeWithTemplate' : 'libraryPage.makeTemplate') : things.length > 1 ? 'libraryPage.makeThem' : who ? 'libraryPage.makeWho' : 'libraryPage.makeIt')}
  </button>;
}

/** What can be made of these: the skills they are enough for, the likeliest first; each opens with them in it. */
function MakeOf({ files }: { files: readonly ThingOf<'file'>[] }) {
  const t = useT();
  const desk = useDesk();
  const all = useSkills();
  const [menu, setMenu] = React.useState<{ x: number; y: number; top: number } | null>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const made = React.useMemo(() => skillsFor(all.map((thing) => thing.skill), heldAs(files.map(({ file }) => ({ kind: file.kind === 'image' || file.kind === 'video' || file.kind === 'audio' ? file.kind : 'file' }))), new Date()).slice(0, 8), [all, files]);
  if (!made.length) return null;
  return <>
    <button ref={trigger} type="button" data-extra="" className={`${page.button} ${page.quietButton} ${css.making}`} style={{ height: 36 }} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-library-make-of=""
      onClick={() => { const box = trigger.current!.getBoundingClientRect(); setMenu(menu ? null : { x: box.right, y: box.bottom + 8, top: box.top - 8 }); }}>
      <Sparkles size={14} />{t(files.length > 1 ? 'libraryPage.makeOfThem' : 'libraryPage.makeOfIt')}<ChevronUp size={14} strokeWidth={1.8} />
    </button>
    {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" flipTo={menu.top} trigger={trigger} onClose={() => setMenu(null)} items={[
      ...made.map((skill) => ({ id: skill.id, label: skill.look ? skill.gist : skill.title, onSelect: () => void openSkill(skill, files) })),
      { id: 'line', separator: true as const },
      { id: 'all', label: t('libraryPage.allSkills'), icon: <LayoutGrid size={14} />, onSelect: () => desk.go({ kind: 'skill', at: '' }) },
    ]} /> : null}
  </>;
}

function Many({ things }: { things: readonly Thing[] }) {
  const t = useT();
  const lang = useLanguage();
  const folders = useFolders();
  const { open: told } = useInfo();
  const [menu, setMenu] = React.useState<{ x: number; y: number; top: number } | null>(null);
  const files = things.filter((thing): thing is ThingOf<'file'> => thing.kind === 'file').map((thing) => thing.file);
  const own = files.length === things.length;
  /* saved to look at: they can be thrown away or put back among one's own, and not into a film */
  const liked = things.filter((thing): thing is ThingOf<'liked'> => thing.kind === 'liked').map((thing) => thing.file);
  const aside = liked.length === things.length;
  const template = things.some((thing) => thing.kind === 'item' && thing.item.cat === 'template');
  const skilled = things.some((thing) => thing.kind === 'skill');
  return (
    <>
      {told ? null : <div className={css.what}>
        <span className={css.heap}>{things.slice(0, 4).map((thing) => <Picture key={thing.key} thing={thing} square />)}</span>
        <Words name={fillIn(t('libraryPage.pickedN'), { n: things.length })} small={counted(things, t, lang)} />
      </div>}
      <div className={css.middle}>
        <StarButton things={things} />
        {own ? <>
          <Icon label={t('libraryPage.moveTo')} menu extra onClick={(from) => { const box = from.getBoundingClientRect(); setMenu(menu ? null : { x: box.right, y: box.bottom + 8, top: box.top - 8 }); }}><FolderInput size={16} strokeWidth={1.7} /></Icon>
          <Icon label={t('libraryPage.trash')} extra onClick={() => trashFiles(files)}><Trash2 size={16} strokeWidth={1.7} /></Icon>
        </> : aside ? <>
          <Icon label={t('libraryPage.toMine')} onClick={() => void moveFiles(liked, SAVED, t('libraryKinds.files'))}><FolderInput size={16} strokeWidth={1.7} /></Icon>
          <Icon label={t('libraryPage.trash')} onClick={() => trashFiles(liked)}><Trash2 size={16} strokeWidth={1.7} /></Icon>
        </> : null}
        <Icon label={t('libraryPage.pickNone')} onClick={clearPicked}><X size={16} strokeWidth={1.8} /></Icon>
      </div>
      <div className={css.end}>{own ? <MakeOf files={things as readonly ThingOf<'file'>[]} /> : null}{aside ? null : template || skilled ? <Make things={things} /> : <Put things={things} />}</div>
      {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" flipTo={menu.top} onClose={() => setMenu(null)} items={moveEntries(folders, files, t)} /> : null}
    </>
  );
}

/** Thrown away: put back is what most come for; deleted, once it was asked. */
function Thrown({ things }: { things: readonly ThingOf<'gone'>[] }) {
  const t = useT();
  const lang = useLanguage();
  const { chat } = useDesk();
  const { open: told } = useInfo();
  const was = useWas();
  const gone = things.map((thing) => thing.gone);
  const one = things.length === 1 ? things[0]! : null;
  return (
    <>
      {told ? null : <div className={css.what}>
        {one ? <Picture thing={one} /> : <span className={css.heap}>{things.slice(0, 4).map((thing) => <Picture key={thing.key} thing={thing} square />)}</span>}
        {one ? <Words name={nameOfThing(one, chat, t)} small={[fillIn(t('libraryPage.wasIn'), { place: was(one.gone) }), leftWords(one.gone.left, t)].join(' · ')} />
          : <Words name={fillIn(t('libraryPage.pickedN'), { n: things.length })} small={counted(things, t, lang)} />}
      </div>}
      <div className={css.middle}>
        <Icon label={t('libraryPage.deleteForGood')} onClick={() => askToDelete(gone)}><Trash2 size={16} strokeWidth={1.7} /></Icon>
        <Icon label={t('libraryPage.pickNone')} onClick={clearPicked}><X size={16} strokeWidth={1.8} /></Icon>
      </div>
      <div className={css.end}><button type="button" className={`${page.button} ${page.full}`} style={{ height: 36 }} data-library-put-back="" onClick={() => void putBack(gone)}><Undo2 size={14} strokeWidth={1.9} />{t('libraryPage.putBack')}</button></div>
    </>
  );
}

/** How many of them Chat's bar shows as pictures before it only says how many more. */
const SHOWN = 7;
function Bag({ things }: { things: readonly Thing[] }) {
  const t = useT();
  const lang = useLanguage();
  const putable = things.some((thing) => thing.kind !== 'liked' && thing.kind !== 'skill' && !(thing.kind === 'item' && thing.item.cat === 'template'));
  return (
    <>
      <div className={css.what}>
        <span className={css.bag}>
          {things.slice(0, SHOWN).map((thing) => {
            const name = nameOfThing(thing, true, t);
            return <button key={thing.key} type="button" aria-label={fillIn(t('libraryPage.letGo'), { name })} title={fillIn(t('libraryPage.letGo'), { name })} onClick={() => letGo(new Set([thing.key]))}><Picture thing={thing} square /><X size={14} strokeWidth={2.2} /></button>;
          })}
          {things.length > SHOWN ? <small>+{things.length - SHOWN}</small> : null}
        </span>
        <Words name={counted(things, t, lang)} />
      </div>
      <div className={css.middle}><button type="button" className={`${page.button} ${page.quietButton} ${page.small}`} onClick={clearPicked}>{t('libraryPage.clear')}</button></div>
      <div className={css.end}>
        {putable ? <IntoFilm things={things} /> : null}
        <Make things={things} />
      </div>
    </>
  );
}
