/**
 * A thing as large as the window, among those beside it: what it is said in a line, and what can be done with it. In
 * Studio a clip is looked through closely there: a part of it taken, which is what goes into the film then, and the
 * frame in sight kept as a photo. What was done is said over it, with the way back, and one stays where one was.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Heart, Images } from 'lucide-react';
import { lookup, useLanguage, useT } from '@/i18n';
import { isWords } from '@/lib/file-words';
import { useLibraryPlace } from '@/lib/library-place';
import { canUndoSaid, say, sayError, undoLast } from '@/lib/library-undo';
import { savedActions, savedSources } from '@/lib/saved';
import { AssetViewer, type Viewed } from '../viewer/AssetViewer';
import type { ClipWork } from '../viewer/ClipStage';
import { largeCell, useDesk, useStarred, useTarget } from './desk';
import { smallPicture } from './FileCell';
import { useFolders } from './folders';
import { looksLike, showLike } from './moments';
import { Notice, windowsCell } from './Notice';
import { nameIn, parentOf } from './own-files';
import page from './page.module.css';
import { showInFolder } from './reveal';
import { stockLine } from './Stock';
import { takeStretch, useStretch } from './stretch';
import { videoAt } from './follow';
import { fileThing, isMaterial, itemThing, type Thing, type ThingOf } from './things';
import { wordsCell } from './tried';
import { usedIn } from './used';
import { bytes, clock, feelOf, fillIn, listed } from './words';
import { putWords } from './menu';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { useStockSites, type Stock } from '@/lib/library-stock';
import { ownLookNow } from '@/lib/own-look';
import type { MediaSources, WorkspaceResource } from '@/lib/workspace-resources';

/* one of a free site, as it is there: its large picture, a clip's small file */
interface Far extends WorkspaceResource { stock: Stock }
const farOf = ({ key, name, stock }: ThingOf<'stock'>): Far => ({ path: key, name, dir: '', size: 0, mtimeMs: 0, kind: stock.kind, stock, ...(stock.w ? { w: stock.w } : {}), ...(stock.h ? { h: stock.h } : {}), ...(stock.durationMs ? { durationMs: stock.durationMs } : {}) });
const farSources: MediaSources = { file: (file) => (file as Far).stock.preview ?? (file as Far).stock.thumb, poster: (file) => (file as Far).stock.thumb, wave: () => '' };
/** The file it is, one's own: kept, or saved to look at. */
const fileOf = (thing: Thing): OwnFile | undefined => (thing.kind === 'file' ? thing.file : undefined);
const viewed = (thing: Thing, plain?: (file: OwnFile) => string): Viewed | null => {
  if (thing.kind === 'item') return { kind: 'item', item: thing.item };
  if (thing.kind === 'stock') return { kind: 'file', file: farOf(thing), sources: farSources, small: thing.stock.thumb };
  const file = fileOf(thing);
  /* a filter, a look for words of one's own: as the ready-made ones are seen */
  const look = file && ownLookNow(file)?.item;
  if (look) return { kind: 'item', item: look };
  return file ? { kind: 'file', file, sources: savedSources, name: plain?.(file), small: file.kind === 'image' ? smallPicture(file)[0] : undefined } : null;
};

/** The frame of a clip at a moment (s) kept as a photo beside it; `into`: the folder for it when nothing can be written there. */
async function keepFrame(file: OwnFile, at: number, into: string): Promise<void> {
  try {
    const path = await savedActions.keepFrame(file, at * 1000, into);
    const home = parentOf(path);
    say(home === parentOf(file.path) ? lookup('libraryPage.frameKept') : fillIn(lookup('libraryPage.frameKeptIn'), { name: nameIn(home) }), {
      undo: async () => { if (await savedActions.unmake(path) !== 'ok') throw new Error('remove'); },
      also: { label: lookup('libraryPage.seeIt'), run: () => { largeCell.set(null); showInFolder(path); } },
    });
  } catch { sayError(lookup('libraryPage.frameFailed')); }
}

export function Large() {
  const open = largeCell.use();
  /* the page is left with it open, by what was said over it: it is not to be there when one comes back */
  const place = useLibraryPlace();
  React.useEffect(() => () => largeCell.set(null, place), [place]);
  return open ? <Opened list={open.list} at={open.at} from={open.from} /> : null;
}

function Opened({ list, at, from }: { list: readonly Thing[]; at: number; from?: number | undefined }) {
  const t = useT();
  const lang = useLanguage();
  const { landing } = useFolders();
  const { list: films } = useTarget();
  const { byPath } = useLibraryWall();
  const sites = useStockSites();
  const words = wordsCell.use().text.trim();
  const shown = React.useMemo(() => list.flatMap((thing, i) => {
    const one = viewed(thing);
    if (i !== at || from === undefined || one?.kind !== 'file') return one ?? [];
    /* at the moment it was opened at: a clip goes there by itself, a recording from a line said in it */
    const { sources } = one;
    return one.file.kind === 'video' ? { ...one, from } : { ...one, sources: { ...sources, file: (file: WorkspaceResource) => `${sources.file(file)}#t=${from.toFixed(2)}` } };
  }), [list, at, from]);
  const now = shown[at];
  const clip = now?.kind === 'file' && now.file.kind === 'video';
  const part = useStretch(clip ? now.file.path : null);
  const close = React.useCallback(() => largeCell.set(null), []);
  const [id] = React.useState(() => Symbol('large'));
  React.useEffect(() => { windowsCell.set([...windowsCell.get(), id]); return () => windowsCell.set(windowsCell.get().filter((one) => one !== id)); }, [id]);
  React.useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const field = (event.target as Element | null)?.closest?.('input, textarea, video, audio, button');
      const back = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'z';
      /* Space puts it away as it brought it up; a clip and a sound play and stop with it */
      if (back ? !canUndoSaid() : event.key !== ' ' || field || document.querySelector('[data-viewer-clip], [data-viewer-sound]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (back) void undoLast({ undone: t('libraryPage.undone'), failed: t('libraryPage.undoFailed') });
      else if (!event.repeat) close();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [close, t]);
  const thingOf = (one: Viewed): Thing => list.find((thing) => (one.kind === 'item' ? (thing.kind === 'item' ? thing.item.id : thing.kind === 'file' ? ownLookNow(thing.file)?.item?.id : undefined) === one.item.id : (thing.kind === 'stock' ? thing.key : fileOf(thing)?.path) === one.file.path)) ?? (one.kind === 'item' ? itemThing(one.item, lang) : fileThing(one.file as OwnFile));
  return <>
    <AssetViewer list={shown} at={at} lang={lang} words={words} onAt={(next) => largeCell.set({ list, at: next })} onClose={close}
      about={(one) => {
        if (one.kind === 'item') return listed(feelOf(one.item, lang).slice(0, 3), lang);
        if ('stock' in one.file) return [stockLine((one.file as Far).stock, sites, lang), (one.file as Far).stock.credit].filter(Boolean).join(' · ');
        /* as it is by now: it may just have gone into a film */
        const file = byPath.get(one.file.path) ?? (one.file as OwnFile);
        return [file.durationMs ? clock(file.durationMs) : '', file.w && file.h ? `${file.w} × ${file.h}` : '', bytes(file.size), usedIn(file, films ?? [], t, lang)].filter(Boolean).join(' · ');
      }}
      actions={(one) => <Acts thing={thingOf(one)} />}
      work={(one): ClipWork | undefined => {
        const thing = thingOf(one);
        if (thing.kind !== 'file' || thing.file.bundle) return undefined;
        const { file } = thing;
        return { keep: (moment) => keepFrame(file, moment, landing), part: { now: part, take: (next) => takeStretch(file.path, next) } };
      }} />
    {createPortal(<div className={page.saidOver} data-clip={clip || undefined}><Notice of={id} /></div>, document.body)}
  </>;
}

function Acts({ thing }: { thing: Thing }) {
  const t = useT();
  const desk = useDesk();
  const { target } = useTarget();
  const starred = useStarred(thing);
  const own = thing.kind === 'file' ? thing.file : null;
  /* what cannot be shown here is shown where it is, to be opened in its own app */
  const shut = own?.kind === 'other' && !isWords(own.name) ? own.path : null;
  const looks = own && looksLike(own) ? own : null;
  /* kept by its cover: the video is where it was found */
  const video = own ? videoAt(own) : '';
  // File selections, including clip ranges, are added from the inspector after preview.
  const into = own ? null : desk.beside ? desk.beside.putWords([thing])
    : target && !(thing.kind === 'item' && thing.item.cat === 'template') ? fillIn(putWords([thing], t), { film: target.name }) : null;
  const like = t(looks?.kind === 'video' ? 'libraryPage.likeClip' : 'libraryPage.likePhoto');
  const round = 'grid h-9 w-9 place-items-center rounded-full text-white/85 transition hover:bg-white/15 hover:text-white';
  return <>
    {shut ? <button type="button" className="mx-1 h-8 rounded-[8px] px-3 text-[13px] font-medium text-white/85 transition hover:bg-white/15 hover:text-white" onClick={() => savedActions.reveal(shut)}>{t('exportTray.reveal')}</button> : null}
    {video ? <a className="mx-1 flex h-8 items-center rounded-[8px] px-3 text-[13px] font-medium text-white/85 transition hover:bg-white/15 hover:text-white" href={video} target="_blank" rel="noopener noreferrer" data-viewer-video="">{t('libraryPage.seeVideo')}</a> : null}
    {looks ? <button type="button" aria-label={like} title={like} className={round} onClick={() => { largeCell.set(null); showLike(looks.path); }}><Images size={17} strokeWidth={1.7} /></button> : null}
    <button type="button" aria-label={t(starred ? 'assetDrawer.unstar' : 'assetDrawer.star')} title={t(starred ? 'assetDrawer.unstar' : 'assetDrawer.star')} onClick={() => desk.star([thing])}
      className={round} style={starred ? { color: '#ffc53d' } : undefined}><Heart size={17} fill={starred ? 'currentColor' : 'none'} strokeWidth={starred ? 0 : 1.7} /></button>
    {into
      ? <button type="button" data-viewer-put="" className="mx-1 h-8 max-w-[260px] truncate rounded-[8px] bg-white px-3 text-[13px] font-medium text-black transition hover:bg-white/85"
        onClick={() => { /* a look is put on the film's own picture, in its editor; beside a film one sees it there */ if (desk.beside || !isMaterial(thing)) largeCell.set(null); void desk.put([thing]); }}>{into}</button> : null}
  </>;
}
