/**
 * The asset viewer: one thing large, over whatever it was opened from, on its own (bound to no plugin: the Library, the
 * Community and the chat's Assets open the same one, and so can any plugin). What it shows:
 *
 * - one of the library's things (`item`: OpenFilm's, the Community's): as it is used, playing when it moves, heard when
 *   it sounds, a look on its sample picture before and after, a text style in words;
 * - one of the person's files (`file`): a picture whole, and nearer when one looks closer (PictureStage); a clip, with
 *   all of it laid out under it to go along (ClipStage), and what can be done with it where the opener says so (`work`);
 *   a sound by all of its wave (SoundStage), a page by its poster, a document's words on a sheet, anything else by its
 *   kind's mark and its ending.
 *
 * Laid out to show one thing: the whole window dark, the thing as large as the window lets it be
 * (no card around it), its name and a line about it in a bar at the top with what can be done with it and the cross;
 * the arrows (and ← →) step through the others it was opened among; Esc, the cross or a press beside it closes it.
 *
 * Its stages (ItemStage, FileStage) are the Library's right-side preview too (`framed`: in a 16:10 box of the pane).
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { AudioLines, ChevronLeft, ChevronRight, File as FileIcon, Music, X } from 'lucide-react';
import { useT, type Language } from '@/i18n';
import { libraryUrl, nameOf, posterUrl, previewUrl, templatePreviewUrl, TEXT_COMPONENT, waveUrl, type LibraryItem } from '@/lib/library';
import type { MediaSources, WorkspaceResource } from '@/lib/workspace-resources';
import { GradientCover } from '../library/CommunityViews';
import { PLAIN } from '@/lib/plain-picture';
import { usePart } from '@/studio/parts';
import { KIND_ICON } from '../MediaPreview';
import { isWords } from '@/lib/file-words';
import { LiveTitle } from '../library-page/live-title';
import { ClipStage, type ClipWork } from './ClipStage';
import { PictureStage } from './PictureStage';
import { SoundStage } from './SoundStage';
import { WordsStage } from './WordsStage';

/** What the viewer shows: one of the library's things, or one of the person's files (with where its bytes come from). */
export type Viewed =
  | { kind: 'item'; item: LibraryItem }
  /** `name`: what it is called there, when that is not its file's name; `small`: a small picture of it that is there at once; `from`: a clip, from that moment on (s) */
  | { kind: 'file'; file: WorkspaceResource; sources: MediaSources; name?: string | undefined; small?: string | undefined; from?: number | undefined };

/** A thing's name, as the viewer's title says it. */
export const viewedName = (v: Viewed, lang: Language) => (v.kind === 'item' ? nameOf(v.item.name, lang) : v.name ?? v.file.name);
export const viewedKey = (v: Viewed) => (v.kind === 'item' ? v.item.id : v.file.path);

/* in the pane: a 16:10 box; in the viewer: the thing at its own shape, as large as the room lets it be */
const BOX = 'relative aspect-[16/10] w-full overflow-hidden rounded-[10px] bg-black';
const FREE = 'relative flex h-full w-full items-center justify-center';
const MEDIA_FREE = 'max-h-full max-w-full rounded-[6px] object-contain shadow-[0_20px_60px_rgba(0,0,0,0.5)]';
const MEDIA_BOX = 'absolute inset-0 h-full w-full object-contain';

/** A sound in the pane: its mark (or its cover), its player under it. */
function SoundBox({ src, cover, music, name }: { src: string; cover?: string | undefined; music: boolean; name: string }) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className={BOX}>{cover ? <img src={cover} alt="" className="absolute inset-0 h-full w-full object-cover" /> : <GradientCover hue={music ? 286 : 200} Icon={music ? Music : AudioLines} />}</div>
      <audio key={src} controls preload="auto" src={src} className="w-full" aria-label={name} />
    </div>
  );
}

/** One of the library's things large, as it is used: playing when it moves, heard when it sounds. */
export function ItemStage({ item, lang, framed = false, words }: { item: LibraryItem; lang: Language; framed?: boolean; /** one's own, which a title or a look of words is seen in */ words?: string | undefined }) {
  /* a text look's sample, as the plugin that sets text draws it (studio/parts) */
  const TextStyleSample = usePart('library.textSample');
  const t = useT();
  const [still, setStill] = React.useState(false);
  const name = nameOf(item.name, lang);
  if (item.kind === 'sound' || (item.kind === 'file' && item.media === 'audio')) {
    const heard = { src: libraryUrl(item.id), name, cover: item.cover ? libraryUrl(item.cover) : undefined };
    // Only sounds and music have wave PNGs. File packs contain the audio itself.
    return framed ? <SoundBox {...heard} music={item.cat === 'music'} /> : <SoundStage key={heard.src} {...heard} picture={item.kind === 'sound' ? waveUrl(item) : undefined} />;
  }
  if (item.kind === 'look') {
    /* the picture as it was, and with the look on it */
    const src = item.sample ? libraryUrl(item.sample) : PLAIN;
    return (
      <div className={framed ? 'grid grid-cols-2 gap-2' : 'grid w-[min(1100px,100%)] grid-cols-2 gap-4'}>
        {[false, true].map((on) => (
          <figure key={String(on)} className="m-0 min-w-0">
            <div className={framed ? BOX : 'relative aspect-video w-full overflow-hidden rounded-[8px] bg-black'}><img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" style={on ? { filter: item.filter } : undefined} /></div>
            <figcaption className={`mt-1.5 text-center text-[12px] ${framed ? 'text-[var(--text-faint)]' : 'text-white/55'}`}>{t(on ? 'assetDrawer.lookAfter' : 'assetDrawer.lookBefore')}</figcaption>
          </figure>
        ))}
      </div>
    );
  }
  if (item.kind === 'textstyle' || item.id === TEXT_COMPONENT) {
    return (
      <div className={framed ? BOX : 'relative aspect-video w-[min(960px,100%)] overflow-hidden rounded-[10px] bg-[var(--bg-field)]'}>
        {TextStyleSample ? <TextStyleSample lang={lang} vars={item.vars} {...(words ? { words } : item.id === TEXT_COMPONENT ? { words: name } : {})} /> : null}
      </div>
    );
  }
  if (!framed && item.cat === 'text' && item.kind === 'page') {
    return <div className="relative aspect-video max-h-full w-[min(1100px,100%)] overflow-hidden rounded-[10px]"><LiveTitle item={item} lang={lang} own={words} playing large /></div>;
  }
  /* a moving one plays (a template its example, a video itself); one with no moving picture, or whose picture is not
     there, its poster */
  const video = item.kind === 'group' ? templatePreviewUrl(item) : item.kind === 'file' && item.media === 'video' ? libraryUrl(item.id) : previewUrl(item);
  const picture = item.kind === 'file' && item.media === 'image';
  const sticker = item.cat === 'sticker';
  if (framed) {
    return (
      <div className={BOX}>
        <img src={posterUrl(item)} alt="" className={`${MEDIA_BOX} ${sticker ? 'p-6' : ''}`} />
        {still || picture ? null : <video key={video} src={video} autoPlay muted loop playsInline onError={() => setStill(true)} className={`${MEDIA_BOX} ${sticker ? 'p-6' : ''}`} />}
      </div>
    );
  }
  return (
    <div className={FREE} data-viewer-room="">
      {still || picture ? <img src={picture ? libraryUrl(item.id) : posterUrl(item)} alt="" className={`${MEDIA_FREE} ${sticker ? 'max-h-[60vh] shadow-none' : ''}`} />
        : <video key={video} src={video} poster={posterUrl(item)} autoPlay loop playsInline controls={item.kind === 'file'} muted={item.kind !== 'file'} onError={() => setStill(true)} className={MEDIA_FREE} />}
    </div>
  );
}

/** One of the person's files large: a picture whole, a clip or a sound played, a page by its poster. */
export function FileStage({ file, sources, framed = false, small, from, work }: { file: WorkspaceResource; sources: MediaSources; framed?: boolean; small?: string | undefined; from?: number | undefined; work?: ClipWork | undefined }) {
  const [broken, setBroken] = React.useState(false);
  const isBroken = React.useCallback(() => setBroken(true), []);
  const Icon = KIND_ICON[file.kind] ?? FileIcon;
  const ending = /\.([a-z0-9]{1,8})$/i.exec(file.name)?.[1]?.toUpperCase() ?? '';
  const mark = (
    <div className={`${framed ? 'absolute inset-0 bg-[var(--bg-field)]' : 'h-[min(320px,50vh)] w-[min(420px,80vw)] rounded-[14px] bg-white/5'} flex flex-col items-center justify-center gap-3 ${framed ? 'text-[var(--text-muted)]' : 'text-white/60'}`}>
      <Icon size={framed ? 34 : 56} strokeWidth={1.2} aria-hidden />
      {ending ? <span className="text-[12px] font-semibold tracking-wide opacity-70">{ending}</span> : null}
    </div>
  );
  if (file.kind === 'audio') return framed ? <SoundBox src={sources.file(file)} music={false} name={file.name} /> : <SoundStage key={sources.file(file)} src={sources.file(file)} name={file.name} wave={sources.wave(file)} />;
  if (file.kind === 'other' && !framed && !broken && isWords(file.name)) return <WordsStage src={sources.file(file)} name={file.name} onUnread={() => setBroken(true)} />;
  const picture = file.kind === 'image' ? sources.still?.(file) ?? sources.file(file) : file.kind === 'mg' ? sources.pagePoster?.(file) : undefined;
  if (!framed && !broken && file.kind === 'video') return <ClipStage file={file} sources={sources} from={from} work={work} onBroken={isBroken} />;
  if (!framed && !broken && picture) return <PictureStage src={picture} small={small} size={file.w && file.h ? { w: file.w, h: file.h } : undefined} onBroken={isBroken} />;
  if (!framed) return <div className={FREE} data-viewer-room="">{mark}</div>;
  return (
    <div className={BOX}>
      {broken ? mark : file.kind === 'video' ? <video key={file.path} src={sources.file(file)} poster={sources.poster?.(file)} controls playsInline onError={isBroken} className={MEDIA_BOX} />
        : picture ? <img src={picture} alt="" onError={isBroken} className={MEDIA_BOX} /> : mark}
    </div>
  );
}

/** The viewer over the window: the thing at `at` among `list`, its name and a line about it, what can be done with it. */
export function AssetViewer({ list, at, lang, onAt, onClose, about, actions, work, inPlace = false, words, quickLook = false }: {
  /** Space previews a pack file without toggling the underlying selection. */
  quickLook?: boolean;
  /** one's own words, which titles are seen in */
  words?: string | undefined;
  list: readonly Viewed[]; at: number; lang: Language; onAt: (at: number) => void; onClose: () => void;
  /** drawn where it is opened (a page on the window's top layer, which nothing on the body shows over); else over the
      whole window, the app's sidebar too */
  inPlace?: boolean;
  /** a line about the thing shown (whose, its kind, its size…), the opener's own */
  about?: (v: Viewed) => React.ReactNode;
  /** what can be done with the thing shown (got, kept as a favourite…), the opener's own */
  actions?: (v: Viewed) => React.ReactNode;
  /** a clip shown: that it is looked through frame by frame, and what is done with a part of it, the opener's own */
  work?: (v: Viewed) => ClipWork | undefined;
}) {
  const t = useT();
  const shown = list[Math.min(at, list.length - 1)];
  const dialog = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (!quickLook) return;
    const opener = document.activeElement as HTMLElement | null;
    dialog.current?.focus({ preventScroll: true });
    return () => { if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  }, [quickLook]);
  const step = React.useCallback((by: number) => { if (list.length > 1) onAt((at + by + list.length) % list.length); }, [at, list.length, onAt]);
  React.useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (quickLook && e.key === ' ' && !e.defaultPrevented && !e.isComposing && !e.metaKey && !e.ctrlKey && !e.altKey &&
          !(e.target as Element | null)?.closest?.('input, textarea, video, audio, [data-asset-viewer] button') &&
          !dialog.current?.querySelector('[data-viewer-clip], [data-viewer-sound]')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) onClose();
        return;
      }
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); onClose(); }
      else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !(e.target as Element | null)?.closest?.('input, [role="slider"]')) { e.preventDefault(); e.stopImmediatePropagation(); step(e.key === 'ArrowLeft' ? -1 : 1); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose, step, quickLook]);
  if (!shown) return null;
  const name = viewedName(shown, lang);
  const key = viewedKey(shown);
  const round = 'grid place-items-center rounded-full text-white/85 transition hover:bg-white/15 hover:text-white';
  const viewer = (
    <div ref={dialog} tabIndex={quickLook ? -1 : undefined} role="dialog" aria-modal="true" aria-label={name} data-asset-viewer={key} data-asset-preview={key}
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      className="fixed inset-0 z-[10050] flex flex-col bg-[rgba(10,10,12,0.94)] text-white backdrop-blur-md">
      {/* clear of the window's own buttons at the top left (macOS) */}
      <header className="flex h-14 shrink-0 items-center gap-4 pr-3" style={{ paddingLeft: 'max(24px, calc(var(--titlebar-logo-x, 0px) + 24px))' }} data-viewer-bar="">
        <div className="min-w-0 flex-1">
          <h3 className="m-0 truncate text-[14px] font-semibold leading-5">{name}</h3>
          {about ? <div className="mt-0.5 flex min-w-0 items-center gap-x-1.5 truncate text-[12px] leading-4 text-white/55">{about(shown)}</div> : null}
        </div>
        {list.length > 1 ? <span className="shrink-0 text-[12px] tabular-nums text-white/55">{at + 1} / {list.length}</span> : null}
        {actions ? <div className="flex shrink-0 items-center gap-1">{actions(shown)}</div> : null}
        <button type="button" aria-label={t('assetDrawer.closePreview')} onClick={onClose} className={`${round} h-9 w-9`}><X size={18} /></button>
      </header>
      {/* the thing as large as the window lets it be; a press beside it closes */}
      <main className="relative flex min-h-0 flex-1 items-center justify-center px-20 pb-12 pt-2"
        onMouseDown={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.viewerRoom != null) onClose(); }}>
        <div data-viewer-room="" className="flex h-full w-full min-w-0 items-center justify-center">
          {shown.kind === 'item' ? <ItemStage key={key} item={shown.item} lang={lang} words={words} /> : <FileStage key={key} file={shown.file} sources={shown.sources} small={shown.small} from={shown.from} work={work?.(shown)} />}
        </div>
        {list.length > 1 ? <>
          <button type="button" aria-label={t('assetDrawer.previous')} onClick={() => step(-1)} className={`${round} absolute left-5 top-1/2 h-11 w-11 -translate-y-1/2 bg-white/5`}><ChevronLeft size={22} /></button>
          <button type="button" aria-label={t('assetDrawer.next')} onClick={() => step(1)} className={`${round} absolute right-5 top-1/2 h-11 w-11 -translate-y-1/2 bg-white/5`}><ChevronRight size={22} /></button>
        </> : null}
      </main>
    </div>
  );
  return inPlace ? viewer : createPortal(viewer, document.body);
}
