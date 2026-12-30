/**
 * A link pasted: what is behind it, seen at once, and kept with one press. A page's pictures are ticked, all of them to
 * begin with; of a video its cover is kept, with where it is; a file is kept as it is. Under them stands where they go.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, File as FileIcon, Image as ImageIcon, Link2, LoaderCircle, Music2, Play, Sparkles, X } from 'lucide-react';
import { useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { boardOf, folderOf, useLibrarySpot } from '@/lib/library-kinds';
import { useLibraryPlaces } from '@/lib/library-places';
import { typedLink } from '@/lib/web-links';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { useLanding } from './adds';
import { addToOpenBoard, importedPictures } from './board-put';
import { useBoardText } from '@/i18n/library-boards';
import { LibraryIcon } from '../LibraryIcon';
import { FolderMark } from './folder-menu';
import { followVideo } from './follow';
import { awayWord, folderName, useFolders } from './folders';
import css from './link-box.module.css';
import page from './page.module.css';
import { showInFolder } from './reveal';
import { siteName } from './site-name';
import { hadPath, holds, keepFile, keepPictures, keepVideo, linkCell, lookBehind, type Finds, type Found, type FoundFile, type FoundPicture, type Into } from './web';
import { bytes, clock, fillIn } from './words';

export function LinkBox() {
  const open = linkCell.use();
  return open ? <Opened asked={open} /> : null;
}

/** How long a line stands before it is looked at while it is typed; what is pasted is looked at once (ms). */
const TYPED = 450;
interface Look { address: string; found: Found | null; /** there may be more */ more: boolean }

/** What is behind the link in the field, looked for again each time it is another. */
function useLook(address: string, typed: boolean): Look | null {
  const [look, setLook] = React.useState<Look | null>(null);
  React.useEffect(() => {
    if (!address) { setLook(null); return undefined; }
    const stop = new AbortController();
    setLook({ address, found: null, more: true });
    const timer = setTimeout(() => {
      const told = (more: boolean) => (found: Found) => { if (!stop.signal.aborted) setLook({ address, found, more }); };
      void lookBehind(address, stop.signal, told(true)).then(told(false), () => {});
    }, typed ? TYPED : 0);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [address, typed]);
  return look?.address === address ? look : null;
}

function Opened({ asked }: { asked: { address: string; into?: string } }) {
  const t = useT();
  const { kind, at } = useLibrarySpot();
  // Links opened from the Add menu, pasted and dropped all use this dialog.
  const board = kind === 'files' ? boardOf(at) : null;
  const [typed, setTyped] = React.useState(asked.address);
  const [byHand, setByHand] = React.useState(false);
  const field = React.useRef<HTMLInputElement>(null);
  const main = React.useRef<HTMLButtonElement>(null);
  const address = typedLink(typed);
  const look = useLook(address, byHand);
  const close = () => linkCell.set(null);
  React.useEffect(() => { const el = field.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }, []);
  const found = look?.found ?? null;
  const done = (keeping: Promise<readonly string[]>) => {
    close();
    if (board) void addToOpenBoard(board, importedPictures(keeping));
  };
  return createPortal(
    <div className={css.veil} onPointerDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className={css.box} role="dialog" aria-modal="true" aria-label={t('libraryPage.web_add')} data-library-link={!look ? '' : !found ? 'looking' : 'file' in found ? 'file' : 'failed' in found || !holds(found) ? 'none' : found.finds.video ? 'video' : 'pictures'}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          event.stopPropagation();
          if (event.key === 'Escape') { event.preventDefault(); close(); }
          else if (event.key === 'Enter' && event.target === field.current) { event.preventDefault(); if (main.current && !main.current.disabled) main.current.click(); else setByHand(false); }
        }}>
        <label className={css.line}>
          <Link2 size={18} strokeWidth={1.8} aria-hidden />
          <input ref={field} value={typed} placeholder={t('libraryPage.web_paste')} spellCheck={false} autoComplete="off" aria-label={t('libraryPage.web_add')}
            onPaste={() => setByHand(false)} onChange={(event) => { const native = event.nativeEvent as InputEvent; setByHand(native.inputType !== 'insertFromPaste'); setTyped(event.target.value); }} />
          {typed ? <button type="button" className={page.icon} aria-label={t('libraryPage.web_other')} title={t('libraryPage.web_other')} onClick={() => { setTyped(''); field.current?.focus(); }}><X size={15} strokeWidth={1.8} /></button> : null}
        </label>
        {!address ? <p className={css.hint}>{t('libraryPage.web_what')}</p>
          : !found ? <p className={css.wait} role="status"><LoaderCircle size={16} strokeWidth={2} aria-hidden />{t('libraryPage.web_looking')}</p>
          : 'file' in found && board && !['picture', 'video'].includes(found.file.media) ? <BoardOnlyMedia />
          : 'file' in found ? <OneFile key={address} file={found.file} into={asked.into} main={main} onKeep={done} />
          : 'finds' in found && found.finds.video ? <OneVideo key={address} finds={found.finds} into={asked.into} main={main} onKeep={done} />
          : 'finds' in found && found.finds.pictures.length ? <Pictures key={address} finds={found.finds} more={Boolean(look?.more)} into={asked.into} main={main} onKeep={done} />
          : <Nothing why={'failed' in found ? found.failed : null} />}
      </div>
    </div>, document.body,
  );
}

/** Why there is nothing, and what may still help. */
function Nothing({ why }: { why: Extract<Found, { failed: string }>['failed'] | null }) {
  const t = useT();
  /* seen only by who is signed in: the app's own browser is where one can be */
  const sign = studioHost?.web && (why === null || why === 'closed' || why === 'unread');
  return <div className={css.none} role="status"><b>{t(why ? `libraryPage.web_${why}` : 'libraryPage.web_none')}</b>{sign ? <p>{t('libraryPage.web_sign')}</p> : null}</div>;
}

/* ── what is found ── */

interface Of { into: string | undefined; main: React.RefObject<HTMLButtonElement | null>; onKeep: (keeping: Promise<readonly string[]>) => void }

function BoardOnlyMedia() {
  const words = useBoardText();
  return <p className={css.hint}>{words('onlySeen')}</p>;
}

function AlreadySaved({ path, main, onKeep }: Pick<Of, 'main' | 'onKeep'> & { path: string }) {
  const t = useT();
  const words = useBoardText();
  const { kind, at } = useLibrarySpot();
  const board = kind === 'files' && boardOf(at);
  return <button ref={main} type="button" className={`${page.button} ${page.full}`} onClick={() => {
    if (board) onKeep(Promise.resolve([path]));
    else { linkCell.set(null); showInFolder(path); }
  }}>{board ? words('putIn') : t('libraryPage.look')}</button>;
}

/** A picture as its page shows it; one whose site shows it only on its own pages comes by Studio, which asks for it as from there. */
function Seen({ at, of, or }: { at: string | undefined; of?: string | undefined; or: React.ReactNode }) {
  const [tries, setTries] = React.useState(0);
  const ways = at ? [at, `/api/saved/web/picture?${new URLSearchParams({ at, page: of ?? '' })}`] : [];
  const src = ways[tries];
  return src ? <img src={src} alt="" draggable={false} decoding="async" loading="lazy" referrerPolicy="no-referrer" onError={() => setTries(tries + 1)} /> : <>{or}</>;
}

/** The sizes there are, so that the small ones can be left out together: a slider, when there are both (px). */
const STEP = 100, MOST = 2000;
const large = ({ w, h }: FoundPicture): number => (w ? Math.min(w, h ?? w) : MOST);

function Pictures({ finds, more, into, main, onKeep }: Of & { finds: Finds; more: boolean }) {
  const t = useT();
  const to = useInto(into);
  const [least, setLeast] = React.useState(0);
  /* those that are not wanted; what is had already is not, until it is ticked */
  const [flipped, setFlipped] = React.useState<ReadonlySet<string>>(new Set());
  const mixed = finds.pictures.some((one) => large(one) < 600) && finds.pictures.some((one) => large(one) >= 600);
  const all = finds.pictures.filter((one) => large(one) >= least);
  const on = ({ url }: FoundPicture) => Boolean(hadPath(url)) === flipped.has(url);
  const wanted = all.filter(on);
  const flip = (urls: readonly string[]) => setFlipped((now) => { const next = new Set(now); for (const url of urls) if (!next.delete(url)) next.add(url); return next; });
  return <>
    <header className={css.head}>
      <div><b>{finds.title}</b><small>{[siteName(finds.url, t, finds.site), fillIn(t(finds.pictures.length > 1 ? 'libraryPage.web_pictures' : 'libraryPage.web_onePicture'), { n: finds.pictures.length })].join(' · ')}{more ? <i role="status"><LoaderCircle size={12} strokeWidth={2} aria-hidden />{t('libraryPage.web_more')}</i> : null}</small></div>
      {mixed ? <label className={css.least}><span>{t('libraryPage.web_noSmall')}</span><input type="range" min={0} max={MOST} step={STEP} value={least} aria-valuetext={least ? fillIn(t('libraryPage.web_least'), { n: least }) : t('libraryPage.web_anySize')} onChange={(event) => setLeast(Number(event.target.value))} /><em>{least ? fillIn(t('libraryPage.web_least'), { n: least }) : t('libraryPage.web_anySize')}</em></label> : null}
      {all.length > 1 ? <button type="button" className={`${page.button} ${page.small} ${page.quietButton}`} onClick={() => flip((wanted.length === all.length ? all : all.filter((one) => !on(one))).map(({ url }) => url))}>{t(wanted.length === all.length ? 'libraryPage.letAll' : 'libraryPage.pickAll')}</button> : null}
    </header>
    <div className={css.grid} data-few={all.length < 3 || undefined}>
      {all.map((one) => {
        const had = hadPath(one.url);
        const size = one.w && one.h ? `${one.w} × ${one.h}` : '';
        return (
          <button key={one.url} type="button" aria-pressed={on(one)} title={[one.name, size].filter(Boolean).join('\n') || undefined} aria-label={one.name ?? t('libraryPage.web_picture')} data-web-picture={one.url} onClick={() => flip([one.url])}>
            <Seen at={one.thumb} of={finds.url} or={<ImageIcon size={20} strokeWidth={1.5} />} />
            <i aria-hidden><Check size={13} strokeWidth={2.8} /></i>
            {had && !on(one) ? <small>{t('libraryPage.web_hadOne')}</small> : null}
          </button>
        );
      })}
      {all.length ? null : <p className={css.hint}>{t('libraryPage.web_allSmall')}</p>}
    </div>
    <Foot to={to}>
      <button ref={main} type="button" className={`${page.button} ${page.full}`} disabled={!wanted.length} data-web-keep="" onClick={() => onKeep(keepPictures(wanted, finds, to.into))}>{wanted.length > 1 ? fillIn(t('libraryPage.web_keepMany'), { n: wanted.length }) : t(wanted.length ? 'libraryPage.web_keep' : 'libraryPage.web_nonePicked')}</button>
    </Foot>
  </>;
}

function OneVideo({ finds, into, main, onKeep }: Of & { finds: Finds }) {
  const t = useT();
  const to = useInto(into);
  const video = finds.video!;
  const had = hadPath(finds.url);
  return <>
    <div className={css.one}>
      <span className={css.cover}><Seen at={video.orCover ?? video.cover} of={finds.url} or={null} /><Play size={24} fill="currentColor" strokeWidth={0} aria-hidden />{video.length ? <small>{clock(video.length)}</small> : null}</span>
      <div><b>{video.title}</b><span>{[siteName(finds.url, t, finds.site), video.by].filter(Boolean).join(' · ')}</span><p>{t(video.cover ? had ? 'libraryPage.web_had' : 'libraryPage.web_videoNote' : 'libraryPage.web_noCover')}</p></div>
    </div>
    <Foot to={had ? null : to}>
      <button type="button" className={`${page.button} ${page.soft}`} data-web-follow="" onClick={() => { linkCell.set(null); followVideo(finds.url); }}><Sparkles size={14} />{t('libraryPage.follow')}</button>
      {had ? <AlreadySaved path={had} main={main} onKeep={onKeep} />
        : <button ref={main} type="button" className={`${page.button} ${page.full}`} disabled={!video.cover} data-web-keep="" onClick={() => onKeep(keepVideo(video, finds, to.into))}>{t('libraryPage.web_keep')}</button>}
    </Foot>
  </>;
}

function OneFile({ file, into, main, onKeep }: Of & { file: FoundFile }) {
  const t = useT();
  const to = useInto(into);
  const [length, setLength] = React.useState(0);
  const had = hadPath(file.url);
  const about = [t(`libraryPage.kind_${({ picture: 'image', video: 'video', sound: 'audio', other: 'other' } as const)[file.media]}`), length ? clock(length) : '', file.size ? bytes(file.size) : ''].filter(Boolean).join(' · ');
  return <>
    <div className={css.one}>
      <span className={css.cover} data-plain={file.media === 'sound' || file.media === 'other' || undefined}>
        {file.media === 'picture' ? <Seen at={file.url} or={<ImageIcon size={24} strokeWidth={1.4} />} />
          : file.media === 'video' ? <video src={file.url} muted playsInline autoPlay loop preload="metadata" onLoadedMetadata={(event) => { const { duration } = event.currentTarget; if (Number.isFinite(duration)) setLength(duration * 1000); }} />
          : file.media === 'sound' ? <Music2 size={24} strokeWidth={1.4} /> : <FileIcon size={24} strokeWidth={1.4} />}
      </span>
      <div><b>{file.name}</b><span>{about}</span>{had ? <p>{t('libraryPage.web_had')}</p> : null}</div>
    </div>
    <Foot to={had ? null : to}>
      {had ? <AlreadySaved path={had} main={main} onKeep={onKeep} />
        : <button ref={main} type="button" className={`${page.button} ${page.full}`} data-web-keep="" onClick={() => onKeep(keepFile(file, to.into))}>{t('libraryPage.web_keep')}</button>}
    </Foot>
  </>;
}

/* ── where it goes ── */

interface To { into: Into; set: (path: string) => void }
/** The folder meant, else the one in front, else the library. */
function useInto(meant: string | undefined): To {
  const t = useT();
  const { at, kind } = useLibrarySpot();
  const landing = useLanding(kind === 'files' ? at : '');
  const [picked, set] = React.useState('');
  const folders = useFolders();
  const front = kind === 'files' && folderOf(at) ? landing : '';
  const path = picked || meant || front || landing;
  return { into: { path, name: folderName(path, folders, t) }, set };
}

/** Where it goes at the left, what is done at the right. */
function Foot({ to, children }: { to: To | null; children: React.ReactNode }) {
  const t = useT();
  const { top, landing } = useFolders();
  const { colors } = useLibraryPlaces();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [at, setAt] = React.useState<{ x: number; y: number } | null>(null);
  const items = (): ContextMenuEntry[] => [
    { id: 'files', icon: <LibraryIcon size={14} />, label: t('libraryKinds.files'), checked: to?.into.path === landing, onSelect: () => to?.set(landing) },
    ...(top.some(({ path, own }) => path !== landing && !awayWord(own ?? {})) ? [{ id: 'line', separator: true as const }] : []),
    ...top.filter(({ path, own }) => path !== landing && !awayWord(own ?? {})).map(({ path, name }) => ({ id: path, icon: <FolderMark color={colors[path]} size={14} />, label: name, checked: to?.into.path === path, onSelect: () => to?.set(path) })),
  ];
  return (
    <footer className={css.foot}>
      {to ? <button ref={trigger} type="button" className={`${page.button} ${page.quietButton} ${css.into}`} aria-haspopup="menu" aria-expanded={Boolean(at)} data-web-into={to.into.path}
        onClick={() => { const box = trigger.current!.getBoundingClientRect(); setAt(at ? null : { x: box.left, y: box.bottom + 6 }); }}><span>{t('libraryPage.web_into')}</span><b>{to.into.name}</b><ChevronDown size={14} strokeWidth={1.8} aria-hidden /></button> : <span />}
      {children}
      {at ? <ContextMenu x={at.x} y={at.y} trigger={trigger} onClose={() => setAt(null)} items={items()} /> : null}
    </footer>
  );
}
