/** Into a film, one begun with things, and a sound heard with its shape: the parts what is known of things is built of (InfoActs), wherever they stand. */
import * as React from 'react';
import { ChevronDown, Film, Pause, Play, Plus, Sparkles } from 'lucide-react';
import type { Project } from '@/api';
import { useT } from '@/i18n';
import { useSpaceText } from '@/i18n/library-files';
import { posterUrl as projectPoster } from '@/lib/projects-page';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { beginWith, putInNew } from './begin';
import { useDesk, useTarget } from './desk';
import info from './info.module.css';
import css from './parts.module.css';
import { WaveOf } from './FileCell';
import { hear, hearAt, hearOn, useHearing } from './listen';
import { putWords } from './menu';
import page from './page.module.css';
import { openSkill } from './skill-dialog';
import { ItemWave } from './sound';
import { stretchOf, useStretch } from './stretch';
import type { Thing, ThingOf } from './things';
import { clock, fillIn, seconds } from './words';

/** File inspector actions distinguish adding whole files from placing selected ranges on the timeline. */
type FileAction = 'addToProject' | 'appendPart' | 'addAndAppend';

export function Put({ things, filePanel }: { things: readonly Thing[]; filePanel?: boolean }) {
  const t = useT();
  const desk = useDesk();
  const [only] = things;
  const part = useStretch((filePanel || desk.tools) && things.length === 1 && only?.kind === 'file' ? only.file.path : null);
  let action: FileAction | undefined;
  if (filePanel) {
    const hasPart = things.some(one => one.kind === 'file' && stretchOf(one.file.path));
    action = !hasPart ? 'addToProject' : things.length === 1 ? 'appendPart' : 'addAndAppend';
  }
  return <PutInto action={action} words={(film) => (film ? fillIn(putWords(things, t, part), { film }) : t('libraryPage.putNew'))}
    onPut={(film) => desk.put(things, film)} onNew={() => putInNew(desk, things)} />;
}

export function PutInto({ words, onPut, onNew, quiet, action }: {
  words: (film: string) => string;
  onPut: (film: Project) => Promise<unknown>;
  onNew: () => Promise<unknown>;
  quiet?: boolean;
  action?: FileAction | undefined;
}) {
  const t = useT();
  const text = useSpaceText();
  const { list, target, aim } = useTarget();
  const [menu, setMenu] = React.useState<{ x: number; y: number; top: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const run = async (work: () => Promise<unknown>) => { setBusy(true); try { await work(); } finally { setBusy(false); } };
  if (!list) return null;
  const label = words(target?.name ?? '');
  const createLabel = action ? text(action === 'addToProject' ? 'newAndAdd' : 'newAndAppend') : t('libraryPage.newFilm');
  // The file inspector asks for a project on each add. Other panels still select a default.
  const items: ContextMenuEntry[] = menu ? [
    ...(action ? list : list.slice(0, 12)).map((film) => ({
      id: film.id, label: film.name, icon: <FilmPicture film={film} />,
      ...(!action && { checked: film.id === target?.id }),
      onSelect: (): void => { if (action) void run(() => onPut(film)); else aim(film.id); },
    })),
    { id: 'new-line', separator: true as const },
    { id: 'new', label: createLabel, icon: <Plus size={14} />, onSelect: () => void run(onNew) },
  ] : [];
  const choose = {
    ref: trigger,
    'aria-haspopup': 'menu' as const,
    'aria-expanded': Boolean(menu),
    onClick: () => {
      const box = trigger.current!.getBoundingClientRect();
      setMenu(menu ? null : { x: box.right, y: box.bottom + 8, top: box.top - 8 });
    },
  };
  const select = menu ? <ContextMenu x={menu.x} y={menu.y} align="end" flipTo={menu.top} trigger={trigger} items={items}
    className={action ? info.projectMenu : ''} onClose={(escape) => { setMenu(null); if (escape) trigger.current?.focus(); }} /> : null;
  const add = () => void run(() => (target ? onPut(target) : onNew()));
  if (action) {
    if (!list.length) return <button type="button" className={info.main} disabled={busy} data-library-put="" onClick={() => void run(onNew)}>{createLabel}</button>;
    return <>
      <button type="button" className={info.main} {...choose} disabled={busy} data-library-put=""
        title={text(action === 'addToProject' ? 'addHint' : 'appendHint')}>
        {text(action)}<ChevronDown size={14} strokeWidth={1.8} aria-hidden />
      </button>
      {select}
    </>;
  }
  return (
    <span className={css.put} data-quiet={quiet || undefined}>
      <button type="button" disabled={busy} title={label} onClick={add} data-library-put=""><span>{label}</span></button>
      {target ? <button type="button" {...choose} aria-label={t('libraryPage.whichFilm')} title={t('libraryPage.whichFilm')}><ChevronDown size={14} strokeWidth={2} /></button> : null}
      {select}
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
      <button type="button" className={page.icon} aria-label={t(playing ? 'assetDrawer.pause' : 'assetDrawer.play')} title={t(playing ? 'assetDrawer.pause' : 'assetDrawer.play')} onClick={() => hear(thing)}>{playing ? <Pause size={16} fill="currentColor" strokeWidth={0} /> : <Play size={16} fill="currentColor" strokeWidth={0} />}</button>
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

/** A film begun with these: a template with the pictures picked beside it, else the page where one is begun, with all of them in hand. `quiet`: beside the button that puts them in. */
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
