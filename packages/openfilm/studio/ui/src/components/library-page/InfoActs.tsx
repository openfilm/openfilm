/**
 * What is done with what is picked, at the foot of what is known of it, the same for every kind: into a film first, kept
 * among one's own, all the rest behind one mark; files out of the library too, copied into a folder of one's own.
 */
import * as React from 'react';
import { Check, Ellipsis, Heart, Pause, Play, Plus, Upload } from 'lucide-react';
import { useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { useBoards } from '@/lib/library-boards';
import { say, sayError } from '@/lib/library-undo';
import { savedActions } from '@/lib/saved';
import { ContextMenu } from '../ContextMenu';
import { ColumnMark } from './asset-marks';
import { boardEntries, isPicture } from './board-put';
import { useBoardText } from '@/i18n/library-boards';
import { useDesk, useStarred } from './desk';
import { Heard, Make, Put } from './put-into';
import css from './info.module.css';
import { hear, usePlaying } from './listen';
import { menuCell } from './menu';
import { useSpaceText } from '@/i18n/library-files';
import { hasStrip, Strip } from './strip';
import { isHeard, materialOf, type Thing, type ThingOf } from './things';
import { fillIn } from './words';

/** What is done with what is picked, always in one place: the one main thing, then the rest as marks, the last of them for all there is. */
export function InfoActs({ things }: { things: readonly Thing[] }) {
  const words = useSpaceText();
  const files = things.filter((thing): thing is ThingOf<'file'> => thing.kind === 'file');
  const own = files.length === things.length;
  const paths = React.useMemo(() => files.map(({ file }) => file.path), [things]); // eslint-disable-line react-hooks/exhaustive-deps
  const making = things.some((thing) => thing.kind === 'skill' || (thing.kind === 'item' && thing.item.cat === 'template'));
  const more = words('more');
  return (
    <div className={css.foot}>
      <div className={css.acts} data-library-acts="" role="toolbar">
        {making ? <Make things={things} /> : <Put things={things} />}
        <Keep things={things} />
        {own && files.some(({ file }) => isPicture(file)) ? <ToBoard things={files} /> : null}
        <button type="button" className={css.act} aria-label={more} title={more} aria-haspopup="menu" data-library-info-more="" onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); menuCell.set({ x: box.right, y: box.bottom + 6, top: box.top - 6, things, of: event.currentTarget.closest('[data-library-info]'), end: true }); }}><Ellipsis size={16} strokeWidth={1.7} aria-hidden /></button>
      </div>
      {own ? <Export paths={paths} /> : null}
    </div>
  );
}

/** One's files are liked; what is ready-made is put among one's own, where one's own materials are already. */
function Keep({ things }: { things: readonly Thing[] }) {
  const t = useT();
  const desk = useDesk();
  const on = useStarred(things[0]!) && things.length === 1;
  const files = things.every((thing) => thing.kind === 'file');
  if (things.some((thing) => thing.kind === 'role' || thing.kind === 'brand' || thing.kind === 'skill' || materialOf(thing))) return null;
  const says = t(files ? (on ? 'assetDrawer.unstar' : 'assetDrawer.star') : on ? 'homeTools.unkeepIt' : 'homeTools.keepIt');
  return <button type="button" className={css.act} aria-label={says} title={says} aria-pressed={on} data-library-keep="" onClick={() => desk.star(things)}>
    {files ? <Heart size={16} fill={on ? 'currentColor' : 'none'} strokeWidth={1.7} aria-hidden /> : on ? <Check size={16} strokeWidth={2} aria-hidden /> : <Plus size={16} strokeWidth={1.8} aria-hidden />}
  </button>;
}

/** Onto a mood board: which one is asked, or a new one is made for them. */
function ToBoard({ things }: { things: readonly ThingOf<'file'>[] }) {
  const words = useBoardText();
  const boards = useBoards();
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  return <>
    <button type="button" className={css.act} aria-label={words('putIn')} title={words('putIn')} aria-haspopup="menu" aria-expanded={Boolean(menu)} data-library-to-board=""
      onClick={(event) => { const { left, bottom } = event.currentTarget.getBoundingClientRect(); setMenu({ x: left, y: bottom + 6 }); }}><ColumnMark name="board" /></button>
    {menu ? <ContextMenu x={menu.x} y={menu.y} items={boardEntries(things.map(({ file }) => file), boards ?? [])} onClose={() => setMenu(null)} /> : null}
  </>;
}

/** Copied into a folder of this computer the person chooses, as they are; one that is there already is never written over. */
export function Export({ paths }: { paths: readonly string[] }) {
  const words = useSpaceText();
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  const pick = studioHost?.folders?.pick;
  if (!pick || !paths.length) return null;
  const out = async () => {
    const to = await pick({ title: words('export'), button: words('export') });
    if (!to) return;
    setBusy(true);
    try {
      const { done, failed } = await savedActions.copyOut(paths, to);
      if (done.length) say(fillIn(words('exported'), { n: done.length.toLocaleString() }));
      if (failed.length) sayError(fillIn(words('exportLeft'), { n: failed.length.toLocaleString(), name: failed[0]! }));
    } catch { sayError(t('libraryPage.failed')); } finally { setBusy(false); }
  };
  return <button type="button" className={css.out} disabled={busy} aria-busy={busy || undefined} data-library-export="" onClick={() => void out()}><Upload size={15} strokeWidth={1.7} aria-hidden />{words('export')}</button>;
}

/** A clip from its beginning to its end, under its picture; a recording has this for its picture. */
export function Runs({ thing }: { thing: ThingOf<'file'> }) {
  if (thing.file.kind === 'audio') return <div className={`${css.runs} ${css.sound}`} data-library-info-view=""><Heard thing={thing} /></div>;
  return hasStrip(thing.file) ? <div className={css.runs}><Strip thing={thing} /></div> : null;
}

/** What is only heard: its shape, and how far along it is; a voice says what it says. */
export function Sounds({ thing }: { thing: Thing }) {
  const t = useT();
  const playing = usePlaying(thing.key);
  if (thing.kind === 'voice' || thing.kind === 'own-voice') {
    const on = playing === 'playing' || playing === 'loading';
    return <button type="button" className={`${css.out} ${css.hear}`} onClick={() => hear(thing)}>{on ? <Pause size={14} fill="currentColor" strokeWidth={0} aria-hidden /> : <Play size={14} fill="currentColor" strokeWidth={0} aria-hidden />}{t(on ? 'assetDrawer.pause' : 'assetDrawer.play')}</button>;
  }
  return isHeard(thing) ? <div className={css.runs}><Heard thing={thing} /></div> : null;
}
